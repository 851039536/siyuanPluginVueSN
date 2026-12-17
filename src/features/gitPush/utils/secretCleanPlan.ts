// 敏感信息清理草稿：把用户选的处置方式/替换文本编译成 BFG 规则。
//
// 这里只处理“同一规则 + 同一原始值”的整组命中，不提供按提交或按行局部替换：
// BFG 的 --replace-text 本来就是全历史替换，伪装成逐条编辑会让用户误判影响范围。
import type { SecretFinding } from "../types/meta"
import { canCleanFinding } from "./secretScan"

/** BFG 默认替换值（旧行为保持不变，只有用户主动编辑才改变输出） */
export const DEFAULT_SECRET_REPLACEMENT = "***REMOVED***"
/** 自定义替换值上限（避免把规则文件写得失控；不是密钥长度限制） */
export const SECRET_REPLACEMENT_MAX_LENGTH = 200

/** 计划中的自动处置方式；手动处理不生成规则，也就不进计划 */
export type SecretPlanMode = "replace" | "deleteFile"

/** 当前结果下的一份草稿；不持久化，随结果失效 */
export interface SecretCleanDraft {
  mode: SecretPlanMode
  replacement: string
}

export type SecretReplacementError = "empty" | "multiline" | "tooLong" | "separator" | "same" | "unsupported"

/** 计划条目（含 finding 供执行时构造规则；模板只能读取 finding 的脱敏字段） */
export interface SecretCleanPlanItem {
  findingId: string
  finding: SecretFinding
  mode: SecretPlanMode
  replacement: string
  /** 非 null 时该条不能加入/执行计划 */
  error: SecretReplacementError | null
}

export interface SecretCleanPlanBuild {
  items: SecretCleanPlanItem[]
  replaceRules: string[]
  deleteFileGlobs: string[]
  invalidCount: number
}

/** 该命中是否可被纳入自动清理草稿（manual 或缺少可用规则时不可） */
export function canDraftSecretCleanup(finding: SecretFinding): boolean {
  if (!canCleanFinding(finding)) return false
  if (finding.action === "replace") return !!finding.replaceRule
  if (finding.action === "deleteFile") return !!finding.deleteFileGlob
  return false
}

/** 默认草稿：文本替换沿用 ***REMOVED***，敏感文件按名删除；其它返回 null */
export function defaultSecretCleanDraft(finding: SecretFinding): SecretCleanDraft | null {
  if (!canDraftSecretCleanup(finding)) return null
  if (finding.action === "replace") return { mode: "replace", replacement: DEFAULT_SECRET_REPLACEMENT }
  if (finding.action === "deleteFile") return { mode: "deleteFile", replacement: "" }
  return null
}

/** 取规则中的原始值（不会返回给界面；只在本模块拼接规则时使用） */
function originalOfReplaceRule(finding: SecretFinding): string | null {
  const rule = finding.replaceRule
  if (!rule) return null
  const at = rule.lastIndexOf("==>")
  if (at <= 0) return null
  return rule.slice(0, at)
}

/**
 * 校验用户输入。错误码由界面翻译成中文；不得把原文写进错误文案。
 * 单行要求来自 BFG 规则文件格式（一行一条），过长/包含分隔符都会破坏规则。
 */
export function validateSecretReplacement(
  finding: SecretFinding,
  replacement: string,
): SecretReplacementError | null {
  if (finding.action !== "replace") return "unsupported"
  const original = originalOfReplaceRule(finding)
  if (!original) return "unsupported"
  if (!replacement.trim()) return "empty"
  if (/[\r\n\u0000]/.test(replacement)) return "multiline"
  if (replacement.length > SECRET_REPLACEMENT_MAX_LENGTH) return "tooLong"
  if (replacement.includes("==>")) return "separator"
  if (replacement === original) return "same"
  return null
}

/**
 * 用自定义替换值重建 BFG 规则。
 *
 * 只有校验通过才返回；原文来自扫描器给的 replaceRule 前缀，既不落盘也不渲染。
 */
export function secretReplaceRule(finding: SecretFinding, replacement: string): string | null {
  if (validateSecretReplacement(finding, replacement) !== null) return null
  const original = originalOfReplaceRule(finding)
  return original ? `${original}==>${replacement}` : null
}

/** 把外部传入的草稿收敛到该 finding 真正允许的方式，避免手工构造的非法值进入 BFG */
function normalizedDraft(finding: SecretFinding, draft: SecretCleanDraft | undefined): SecretCleanDraft | null {
  const fallback = defaultSecretCleanDraft(finding)
  if (!fallback) return null
  if (!draft) return fallback
  if (finding.action === "replace" && draft.mode === "replace") {
    return { mode: "replace", replacement: draft.replacement }
  }
  if (finding.action === "deleteFile" && draft.mode === "deleteFile") {
    return { mode: "deleteFile", replacement: "" }
  }
  return fallback
}

/** 生成计划条目与去重后的 BFG 载荷；无效条目留在 items 里供界面指出，绝不进入规则 */
export function buildSecretCleanupPlan(
  findings: readonly SecretFinding[],
  drafts: Readonly<Record<string, SecretCleanDraft>>,
): SecretCleanPlanBuild {
  const items: SecretCleanPlanItem[] = []
  const replaceRules = new Set<string>()
  const deleteFileGlobs = new Set<string>()
  let invalidCount = 0

  for (const finding of findings) {
    const selected = drafts[finding.id]
    if (!selected) continue
    const draft = normalizedDraft(finding, selected)
    if (!draft) continue
    if (draft.mode === "deleteFile") {
      if (!finding.deleteFileGlob || !canDraftSecretCleanup(finding)) continue
      items.push({
        findingId: finding.id,
        finding,
        mode: "deleteFile",
        replacement: "",
        error: null,
      })
      deleteFileGlobs.add(finding.deleteFileGlob)
      continue
    }

    const error = validateSecretReplacement(finding, draft.replacement)
    items.push({
      findingId: finding.id,
      finding,
      mode: "replace",
      replacement: draft.replacement,
      error,
    })
    if (error) {
      invalidCount++
      continue
    }
    const rule = secretReplaceRule(finding, draft.replacement)
    if (rule) replaceRules.add(rule)
    else invalidCount++
  }

  return {
    items,
    replaceRules: [...replaceRules],
    deleteFileGlobs: [...deleteFileGlobs],
    invalidCount,
  }
}
