// 提交信息前缀（Conventional Commit 头）的解析与改写（纯函数）
//
// 这段文法原先散在三处：checkCommitRule 的校验、fixSubjectLine 的修正、WorkingTreePanel
// 的类型按钮/未完成判定。三份正则各自演化时最容易出现「校验认、改写不认」的错位
// （例如 `feat(a)!:` 有人漏了 `!`），因此统一到本模块。
//
// 注意：`COMMIT_PREFIX_RE` 只认 ASCII 字母 type，与规则白名单 COMMIT_TYPE_VALUES 配套；
// `feat: 描述` 与 `feat:描述` 都算「有前缀」，冒号后的空格由校验规则（badSeparator）单独判定。

/** 前缀起始：`type` + 可选 `(scope)` + 可选 `!`，以冒号结尾 */
export const COMMIT_PREFIX_RE = /^([A-Za-z]+)(?:\(([^)]*)\))?(!)?:/

/** 改写用：额外吃掉冒号后的空白，保证替换后不会出现双空格 */
const PREFIX_WITH_GAP_RE = /^([A-Za-z]+)((?:\([^)]*\))?!?):\s*/i

/** 解析出的前缀片段 */
export interface ParsedCommitPrefix {
  /** 完整匹配文本（含冒号，不含其后的空白） */
  raw: string
  type: string
  scope?: string
  /** 破坏性标记 `!`（无则为空串） */
  bang: string
  /** 冒号之后的剩余文本（可能以空格开头） */
  rest: string
}

/**
 * 解析 Conventional Commit 前缀；不是 `type(scope)!:` 开头时返回 null。
 * @param text 待解析文本（通常是提交信息首行）
 */
export function parseCommitPrefix(text: string): ParsedCommitPrefix | null {
  const matched = COMMIT_PREFIX_RE.exec(text ?? "")
  if (!matched) return null
  return {
    raw: matched[0],
    type: matched[1],
    scope: matched[2],
    bang: matched[3] ?? "",
    rest: (text ?? "").slice(matched[0].length),
  }
}

/**
 * 提交信息是否「尚未填写完成」：空串 / 纯空白 / 只有 `type(scope)!:` 前缀而没有描述。
 * 未完成不报违规，也不允许提交（避免刚敲一个空格就飘红）。
 */
export function isIncompleteCommitMessage(text: string): boolean {
  const trimmed = (text ?? "").trim()
  if (!trimmed) return true
  const matched = PREFIX_WITH_GAP_RE.exec(trimmed)
  return matched !== null && matched[0].length === trimmed.length
}

/**
 * 按选中的提交类型改写前缀：已有前缀只换 type 单词（保留 scope 与 `!`），
 * 没有前缀则整体前置于描述之前。
 * @param current 当前输入
 * @param type 目标类型（Conventional Commit 标准单词，小写）
 */
export function applyCommitType(current: string, type: string): string {
  const matched = PREFIX_WITH_GAP_RE.exec(current ?? "")
  return matched
    ? `${type}${matched[2]}: ${(current ?? "").slice(matched[0].length)}`
    : `${type}: ${current ?? ""}`
}

/**
 * 套用提交模板：已有前缀则用模板整体替换前缀（保留其后的描述），否则前置。
 * @param current 当前输入
 * @param pattern 已替换过占位符的模板文本
 */
export function applyTemplatePrefix(current: string, pattern: string): string {
  const matched = PREFIX_WITH_GAP_RE.exec(current ?? "")
  return matched
    ? pattern + (current ?? "").slice(matched[0].length)
    : pattern + (current ?? "")
}
