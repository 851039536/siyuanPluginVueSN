// 按分隔符扫描已排序文本（纯函数）：供 `git log --pretty=format:%x1e...` 这类记录流使用。
// 不在入口处 split 成整份数组，避免首条命中 known hash 时仍为剩余全部浪记提交分配子串。

export function countSeparators(raw: string, separator: string): number {
  if (!raw || !separator) return 0
  let count = 0
  let pos = 0
  for (;;) {
    const next = raw.indexOf(separator, pos)
    if (next < 0) return count
    count++
    pos = next + separator.length
  }
}

/**
 * 顺序产出 `raw.split(separator)` 的各段，但不一次创建整份段数组。
 * 分隔符为空时退化为单段，与 split("") 的异常语义无关——调用方只传非空记录分隔符。
 */
export function* iterateSeparated(raw: string, separator: string): Generator<string> {
  if (!separator) {
    yield raw
    return
  }
  let start = 0
  for (;;) {
    const next = raw.indexOf(separator, start)
    if (next < 0) {
      yield raw.slice(start)
      return
    }
    yield raw.slice(start, next)
    start = next + separator.length
  }
}
