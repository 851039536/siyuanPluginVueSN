/**
 * 工作区全文搜索纯逻辑：关键词 → 正则、按行收集匹配、行区间定位。
 *
 * 只读搜索的匹配口径与展示数据都在这里（不依赖 Node / Vue）；
 * 读盘、并发、防抖与取消在 composables/useWorkspaceSearch 中。
 */

/** 是否区分大小写 / 全词 / 正则（与 See 的命令面板式搜索选项同口径） */
export interface WorkspaceSearchOptions {
  caseSensitive: boolean
  wholeWord: boolean
  regex: boolean
}

/** 一处命中（按行定位；snippet 已去前导空白并截断，start/length 相对 snippet） */
export interface WorkspaceSearchMatch {
  /** 从 1 开始的行号 */
  line: number
  /** 从 1 开始的列号（UTF-16 码元 + 1，与 JS 字符串下标一致） */
  column: number
  snippet: string
  start: number
  length: number
}

/** 一个文件的全部命中（只保留有命中的文件） */
export interface WorkspaceSearchFileResult {
  path: string
  matches: WorkspaceSearchMatch[]
}

export type SearchPatternResult =
  | { ok: true, pattern: RegExp }
  | { ok: false, error: string }

export interface CollectMatchesOptions {
  wholeWord: boolean
}

export interface CollectMatchesResult {
  matches: WorkspaceSearchMatch[]
  /** 达到单文件上限，文件里可能还有更多命中 */
  truncated: boolean
}

/** 单文件最多扫出的命中数（防止一个文件刷满整个结果列表） */
export const WORKSPACE_SEARCH_MAX_MATCHES_PER_FILE = 20
/** 一次搜索最多汇总的命中数（命中上限后停止扫描其余文件） */
export const WORKSPACE_SEARCH_MAX_MATCHES = 300
/** 一次搜索最多处理的文件数（路径筛选之后、跳过图片之前；防止无命中查询扫完超大仓库） */
export const WORKSPACE_SEARCH_MAX_FILES = 5000

const MAX_SNIPPET_LENGTH = 200
/** 命中前保留的上下文字符数（长行只展示命中附近） */
const SNIPPET_CONTEXT = 60

/** 把字面量查询转义成正则源码，避免 `a.b` 之类被当成元字符 */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/**
 * 把查询编译成全局正则（逐行匹配时重复复用，调用方每次扫描前重置 lastIndex）。
 * @param query 原始查询串（不 trim：用户可能就是要搜空格）
 * @param options 大小写 / 正则开关；全词在匹配后按边界过滤
 */
export function compileSearchPattern(query: string, options: WorkspaceSearchOptions): SearchPatternResult {
  if (!query) return { ok: false, error: "查询为空" }
  const source = options.regex ? query : escapeRegExp(query)
  try {
    return { ok: true, pattern: new RegExp(source, options.caseSensitive ? "g" : "gi") }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/** 全词边界只认可 ASCII 单词字符：中文没有空格分词，按「任意边界都算命中」处理 */
function isWordChar(char: string): boolean {
  return char.length > 0 && /[A-Za-z0-9_]/.test(char)
}

function isWholeWord(line: string, start: number, length: number): boolean {
  const before = start > 0 ? line[start - 1]! : ""
  const after = start + length < line.length ? line[start + length]! : ""
  return !isWordChar(before) && !isWordChar(after)
}

/**
 * 把一行裁成展示片段：去前导空白，长行只保留命中附近并加省略号。
 * @returns snippet 与命中在 snippet 中的 start / length（命中本身超过片段长度时会被裁短）
 */
function buildSnippet(line: string, matchStart: number, matchLength: number): {
  snippet: string
  start: number
  length: number
} {
  const trimmedStart = line.length - line.trimStart().length
  const trimmed = line.slice(trimmedStart)
  const relativeStart = Math.max(0, matchStart - trimmedStart)
  const relativeEnd = relativeStart + matchLength
  if (trimmed.length <= MAX_SNIPPET_LENGTH) {
    return { snippet: trimmed, start: relativeStart, length: matchLength }
  }

  let windowStart = Math.max(0, relativeStart - SNIPPET_CONTEXT)
  let windowEnd = Math.min(trimmed.length, windowStart + MAX_SNIPPET_LENGTH)
  if (windowEnd < relativeEnd) {
    windowEnd = Math.min(trimmed.length, relativeEnd)
    windowStart = Math.max(0, windowEnd - MAX_SNIPPET_LENGTH)
  }
  // 命中本身比窗口还长（例如整行长串）：窗口从命中开头起，否则 start 会算成负数
  if (windowStart > relativeStart) {
    windowStart = relativeStart
    windowEnd = Math.min(trimmed.length, relativeStart + MAX_SNIPPET_LENGTH)
  }
  const prefix = windowStart > 0 ? "…" : ""
  const suffix = windowEnd < trimmed.length ? "…" : ""
  const snippet = `${prefix}${trimmed.slice(windowStart, windowEnd)}${suffix}`
  return {
    snippet,
    start: prefix.length + (relativeStart - windowStart),
    length: Math.max(0, Math.min(relativeEnd, windowEnd) - relativeStart),
  }
}

/**
 * 逐行收集匹配。零长度匹配（如正则 `^`、`a*`）直接跳过，避免死循环；
 * 全词过滤只影响是否收录，不影响正则继续向后找。
 * @param content 文件文本（可含 \r\n）
 * @param pattern compileSearchPattern 产出的全局正则（会改写其 lastIndex）
 * @param options 全词开关
 * @param maxMatches 单文件上限（默认 WORKSPACE_SEARCH_MAX_MATCHES_PER_FILE）
 */
export function collectSearchMatches(
  content: string,
  pattern: RegExp,
  options: CollectMatchesOptions,
  maxMatches: number = WORKSPACE_SEARCH_MAX_MATCHES_PER_FILE,
): CollectMatchesResult {
  const matches: WorkspaceSearchMatch[] = []
  if (!content) return { matches, truncated: false }

  const limit = Math.max(1, maxMatches)
  const lines = content.split("\n")
  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index]!
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw
    if (!line) continue

    pattern.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = pattern.exec(line)) !== null) {
      const length = match[0].length
      if (length === 0) {
        // 零长度命中也推进，保证循环前进
        pattern.lastIndex += 1
        if (pattern.lastIndex > line.length) break
        continue
      }
      const start = match.index
      if (options.wholeWord && !isWholeWord(line, start, length)) {
        pattern.lastIndex = start + 1
        continue
      }
      const snippet = buildSnippet(line, start, length)
      matches.push({
        line: index + 1,
        column: start + 1,
        snippet: snippet.snippet,
        start: snippet.start,
        length: snippet.length,
      })
      if (matches.length >= limit) return { matches, truncated: true }
    }
  }
  return { matches, truncated: false }
}

export interface TextLineRange {
  /** 行首在文本中的下标（含） */
  start: number
  /** 行尾在文本中的下标（不含换行符与 \r） */
  end: number
}

/**
 * 取文本中第 line 行（从 1 开始）的字符区间，供预览定位与高亮。
 * 找不到该行（行号越界 / 文本为空）时返回 null；空行返回 start === end 的区间。
 */
export function locateLineRange(content: string, line: number): TextLineRange | null {
  if (line < 1 || !content) return null
  let current = 1
  let start = 0
  for (let i = 0; i <= content.length; i++) {
    const atEnd = i === content.length
    if (!atEnd && content.charCodeAt(i) !== 10) continue
    if (current === line) {
      let end = i
      if (end > start && content.charCodeAt(end - 1) === 13) end -= 1
      return { start, end }
    }
    if (atEnd) break
    current += 1
    start = i + 1
  }
  return null
}
