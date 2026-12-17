// 敏感信息扫描的聚合与计划生成（纯函数/纯类）：去重、位置裁剪、排序、BFG 规则拼装
//
// 与 secretRules（怎么认）和 SecretScanOps（怎么读 git）分开：
// 这层可以在没有 git、没有 Vue 的单测里验证「同一条命中出现 100 次只占一行」等口径。
import type {
  SecretFinding,
  SecretFindingAction,
  SecretFindingLocation,
  SecretScanScope,
  SecretSeverity,
} from "../types/meta"
import { buildDeleteGlob, buildReplaceRule, downgradeSeverity, isLikelyFixturePath, secretFingerprint } from "./secretRules"
import type { SecretMatch } from "./secretRules"
import { fmtTemplate } from "./i18nFormat"
import {
  finalizeSecretEvidence,
  isValidSecretMarkerKey,
  secretOccurrenceDigest,
  secretResolutionKey,
  xorSecretEvidence,
} from "./secretResolution"

/** 「最近 N 个提交」快速范围（界面选项与 manager 默认值共用） */
export const SECRET_SCAN_RECENT_COMMITS = 2000

/**
 * 扫描范围下拉选项（单项目区块与全部项目排行共用）。
 *
 * 两处各写一份时，改动「最近 N 个提交」的文案会出现一处带数字、一处不带的漂移；
 * 文案真源仍是 zh_CN.json（`repoCleanSecretScope*`），这里只做键到 label 的组装。
 */
export function secretScopeOptions(
  i18n: Record<string, unknown>,
): Array<{ value: SecretScanScope, label: string }> {
  return [
    { value: "all", label: String(i18n.repoCleanSecretScopeAll ?? "") },
    {
      value: "recent",
      label: fmtTemplate(String(i18n.repoCleanSecretScopeRecent ?? ""), SECRET_SCAN_RECENT_COMMITS),
    },
  ]
}
/** 单轮最多保留的命中条数（防止恶意/极端仓库把内存与界面撑爆） */
export const SECRET_SCAN_MAX_FINDINGS = 300
/** 单条命中最多保存的位置样例（其余只累计次数） */
export const SECRET_SCAN_MAX_LOCATIONS = 5
/** 单个 diff 行的解析上限（超过视为异常文件，交给 manager 转成中文提示） */
export const SECRET_SCAN_MAX_LINE_LENGTH = 8 * 1024 * 1024
/**
 * 单行参与正则匹配的上限。
 *
 * 压缩后的 bundle / 单行 JSON 可能几百 KB 到几 MB：对它们跑 17 条规则 + 上下文脱敏
 * 会长时间占住渲染线程（用户感知为「卡死」）。超长行直接跳过并在结果里报数量，
 * 让用户知道“这里没扫”，而不是假装扫过。
 */
export const SECRET_SCAN_MAX_MATCH_LINE = 256 * 1024
/**
 * 单文件新增内容累计上限。
 *
 * 压缩产物、生成代码等文本文件可能有数 MB：逐行正则虽不卡死，但整份内容没有检查价值，
 * 且会把扫描时间拖长。超过上限后停止该文件后续匹配，并在结果里报数量（已扫过的行仍算）。
 */
export const SECRET_SCAN_MAX_FILE_BYTES = 2 * 1024 * 1024
/** 扫描超时：靠用户取消而不是超时兜底（Node setTimeout 上限内） */
export const SECRET_SCAN_TIMEOUT_MS = 6 * 60 * 60 * 1000
/** HEAD 复查最多读多少个文件（附加事实，失败不影响主结果） */
export const SECRET_SCAN_HEAD_MAX_FILES = 30
/** HEAD 复查只读小文件（避免把大仓库的二进制整块读进内存） */
export const SECRET_SCAN_HEAD_MAX_BYTES = 2 * 1024 * 1024

/** 命中位置输入（聚合前） */
export interface SecretLocationInput {
  path: string
  line: number
  commit: string
  commitSubject: string
  author: string
  /** ISO 时间 */
  committedAt: string
}

/** 命中上限哨兵：抛给 execGitLines 以 kill 子进程，manager 捕获后收尾为 limitReached */
export class SecretScanCapReached extends Error {
  constructor() {
    super("敏感信息命中数已达上限")
    this.name = "SecretScanCapReached"
  }
}

/** 严重度排序权重（越小越靠前） */
const SEVERITY_WEIGHT: Record<SecretSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
}

/**
 * 命中聚合器：同一「规则 + 原始值」只保留一条，累计次数并保留最多 N 个位置样例。
 *
 * 注意：`raw` 不出现在 SecretFinding 上，只用于生成 replaceRule；界面拿不到明文。
 */
export class SecretCollector {
  private readonly map = new Map<string, SecretFinding>()
  private readonly maxFindings: number
  private readonly markerKey: string
  /** 每条命中的全部出现位置摘要异或累加器（不保存位置，也不占 O(出现次数) 内存） */
  private readonly evidenceXor = new Map<string, string>()
  private limitHit = false

  constructor(maxFindings = SECRET_SCAN_MAX_FINDINGS, markerKey = "") {
    this.maxFindings = Math.max(1, Math.floor(maxFindings))
    this.markerKey = isValidSecretMarkerKey(markerKey) ? markerKey : ""
  }

  /** 当前条数 */
  get size(): number {
    return this.map.size
  }

  /** 是否已触发上限 */
  get limitReached(): boolean {
    return this.limitHit
  }

  /**
   * 加入一条命中。
   * @returns false = 已达上限（调用方应中止 git 进程）
   */
  add(match: SecretMatch, location: SecretLocationInput): boolean {
    const id = secretFingerprint(match.ruleId, match.raw)
    const existing = this.map.get(id)
    if (existing) {
      this.touch(existing, match, location)
      this.addEvidence(id, location)
      return true
    }
    if (this.map.size >= this.maxFindings) {
      this.limitHit = true
      return false
    }
    this.map.set(id, this.create(id, match, location))
    this.addEvidence(id, location)
    return true
  }

  /** 收尾：按严重度 / 次数 / 最近时间排序后的副本 */
  findings(): SecretFinding[] {
    for (const [id, finding] of this.map) {
      const accumulator = this.evidenceXor.get(id)
      if (!accumulator) continue
      const evidence = finalizeSecretEvidence(accumulator, finding.occurrences)
      if (evidence) finding.evidence = evidence
    }
    return [...this.map.values()].sort(compareFindings)
  }

  /** 累积全部出现位置的摘要（界面只展示前 5 条位置，但不能只摘要那 5 条） */
  private addEvidence(id: string, location: SecretLocationInput): void {
    // 没有本地密钥就没有可用于查找的标识；此时不白算位置摘要。
    if (!this.markerKey) return
    const digest = secretOccurrenceDigest(location.commit, location.path, location.line)
    if (!digest) return
    const previous = this.evidenceXor.get(id) ?? ""
    this.evidenceXor.set(id, xorSecretEvidence(previous, digest))
  }

  /** 首次创建 */
  private create(id: string, match: SecretMatch, location: SecretLocationInput): SecretFinding {
    const severity = isLikelyFixturePath(location.path) ? downgradeSeverity(match.severity) : match.severity
    const { action, replaceRule, deleteFileGlob } = resolveCleanup(match)
    const resolutionKey = this.markerKey
      ? secretResolutionKey(match.ruleId, match.raw, this.markerKey) ?? undefined
      : undefined
    return {
      id,
      ruleId: match.ruleId,
      category: match.category,
      severity,
      masked: match.masked,
      path: location.path,
      line: location.line,
      commit: location.commit,
      commitSubject: location.commitSubject,
      author: location.author,
      committedAt: location.committedAt,
      occurrences: 1,
      locations: [toLocation(location)],
      ...(match.context ? { context: match.context } : {}),
      action,
      ...(replaceRule ? { replaceRule } : {}),
      ...(deleteFileGlob ? { deleteFileGlob } : {}),
      ...(resolutionKey ? { resolutionKey } : {}),
    }
  }

  /** 重复命中：只累计次数与位置，severity/context 随「更早/更强」的出现修正 */
  private touch(finding: SecretFinding, match: SecretMatch, location: SecretLocationInput): void {
    finding.occurrences++
    // 首次命中没有上下文（理论上只发生在文件级命中）时，补一条可展示的行内容
    if (!finding.context && match.context) finding.context = match.context
    // 首条在测试/示例路径被降级，后续命中出现在生产路径时要升回真实严重度
    const observed = isLikelyFixturePath(location.path) ? downgradeSeverity(match.severity) : match.severity
    if (SEVERITY_WEIGHT[observed] < SEVERITY_WEIGHT[finding.severity]) finding.severity = observed
    // 首次命中时间取更早的（git log 默认新→旧，但调用方不保证顺序）
    if (location.committedAt && (!finding.committedAt || location.committedAt < finding.committedAt)) {
      finding.committedAt = location.committedAt
      finding.commit = location.commit
      finding.commitSubject = location.commitSubject
      finding.author = location.author
      finding.path = location.path
      finding.line = location.line
      // 上下文必须与顶部展示的路径/提交同源，否则会出现「路径是 A、命中行来自 B」
      if (match.context) finding.context = match.context
    }
    if (finding.masked !== match.masked && match.masked) finding.masked = match.masked
    if (finding.locations.length < SECRET_SCAN_MAX_LOCATIONS && !hasLocation(finding.locations, location)) {
      finding.locations.push(toLocation(location))
    }
  }
}

/** 生成清理载荷：替换规则 / 删除 glob / 手动 */
function resolveCleanup(match: SecretMatch): {
  action: SecretFindingAction
  replaceRule?: string
  deleteFileGlob?: string
} {
  if (match.action === "replace") {
    const rule = buildReplaceRule(match.raw)
    if (rule) return { action: "replace", replaceRule: rule }
    return { action: "manual" }
  }
  if (match.action === "deleteFile") {
    const glob = buildDeleteGlob(match.raw)
    if (glob) return { action: "deleteFile", deleteFileGlob: glob }
    return { action: "manual" }
  }
  return { action: "manual" }
}

function toLocation(location: SecretLocationInput): SecretFindingLocation {
  return {
    path: location.path,
    line: location.line,
    commit: location.commit,
    commitSubject: location.commitSubject,
    committedAt: location.committedAt,
  }
}

function hasLocation(locations: SecretFindingLocation[], location: SecretLocationInput): boolean {
  return locations.some((item) =>
    item.commit === location.commit && item.path === location.path && item.line === location.line,
  )
}

/** 排序：严重度 → 出现次数 → 最近提交时间 → 规则 id（稳定输出） */
export function compareFindings(a: SecretFinding, b: SecretFinding): number {
  const weight = SEVERITY_WEIGHT[a.severity] - SEVERITY_WEIGHT[b.severity]
  if (weight !== 0) return weight
  if (a.occurrences !== b.occurrences) return b.occurrences - a.occurrences
  if (a.committedAt !== b.committedAt) return b.committedAt.localeCompare(a.committedAt)
  if (a.ruleId !== b.ruleId) return a.ruleId.localeCompare(b.ruleId)
  return a.path.localeCompare(b.path)
}

/** 可自动进入清理计划的命中（manual 不给按钮） */
export function canCleanFinding(finding: SecretFinding): boolean {
  return finding.action !== "manual" && (!!finding.replaceRule || !!finding.deleteFileGlob)
}

/** 从命中集合拼出 BFG 计划载荷（去重；manual 被忽略） */
export function buildSecretCleanup(findings: readonly SecretFinding[]): {
  replaceRules: string[]
  deleteFileGlobs: string[]
} {
  const replaceRules = new Set<string>()
  const deleteFileGlobs = new Set<string>()
  for (const finding of findings) {
    if (finding.replaceRule) replaceRules.add(finding.replaceRule)
    if (finding.deleteFileGlob) deleteFileGlobs.add(finding.deleteFileGlob)
  }
  return {
    replaceRules: [...replaceRules],
    deleteFileGlobs: [...deleteFileGlobs],
  }
}

/** 严重度徽章的 Tag variant（与共享 Tag 的语义色对齐） */
export function secretSeverityVariant(severity: SecretSeverity): "danger" | "warning" | "secondary" {
  if (severity === "critical") return "danger"
  if (severity === "high") return "warning"
  return "secondary"
}
