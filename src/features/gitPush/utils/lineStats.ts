// gitPush 行数统计的纯计算（不碰 fs）：数行、按路径过滤并汇总为总数/文件数/按文件 Map。
// IO 策略由调用方决定：lineScan 拒绝符号链接，reportMetrics.countFileLines 跟随链接，二者不在这里统一。

/** 单文件行数（null = 不可读/超过调用方预算） */
export interface CountedLineEntry {
  path: string
  lines: number | null
}

/** 行数汇总结果 */
export interface LineCountSummary {
  totalLines: number
  fileCount: number
  fileLines: Map<string, number | null>
}

/**
 * 统计文本行数，语义等价于 `text.split("\n")` 后去掉末尾换行产生的空项：
 * 空文件 0；CRLF 只按 `\n` 计一次；没有末尾换行时最后一行也算；孤立 `\r` 不分成新行。
 * 逐字符扫 `\n`，避免为大文本创建一份行字符串数组。
 */
export function countTextLines(text: string): number {
  if (text.length === 0) return 0
  let lines = 0
  let pos = 0
  for (;;) {
    const next = text.indexOf("\n", pos)
    if (next < 0) break
    lines++
    pos = next + 1
  }
  return text[text.length - 1] === "\n" ? lines : lines + 1
}

/**
 * 一次遍历生成行数总数、可计数文件数与按路径的原始行数 Map。
 * 过滤只影响总数/文件数，Map 始终保留全部文件（含 null / 被过滤文件）以维持缓存契约。
 */
export function summarizeLineEntries(
  entries: Iterable<CountedLineEntry>,
  shouldInclude: (path: string) => boolean,
): LineCountSummary {
  let totalLines = 0
  let fileCount = 0
  const fileLines = new Map<string, number | null>()
  for (const entry of entries) {
    fileLines.set(entry.path, entry.lines)
    if (entry.lines !== null && shouldInclude(entry.path)) {
      totalLines += entry.lines
      fileCount++
    }
  }
  return { totalLines, fileCount, fileLines }
}
