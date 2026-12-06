// git blame 逐行归属解析（纯函数）
//
// 输入是 `git blame --line-porcelain` 的原始文本：每个源码行前有一组
// `<sha> <原始行号> <最终行号> [<行数>]` 头 + 若干元数据行，最后一行以 `\t` 开头才是源码内容。
// 本模块只做「文本 → 结构」的映射；行数上限、二进制判断、错误呈现都归调用方。

export interface BlameLine {
  /** 完整提交 hash（未提交行是 40 个 0） */
  hash: string
  /** 该行在文件中的行号（1-based，最终行号） */
  lineNumber: number
  /** 作者名（未提交行为 "Not Committed Yet"） */
  author: string
  /** 提交时间（ISO 8601；缺字段时为空串） */
  date: string
  /** 提交标题 */
  summary: string
  /** 源码内容（不含行尾换行；保留行首缩进） */
  text: string
}

/** 头部行：40 位 hash + 原始行号 + 最终行号（首行还会带本组行数） */
const HEADER_RE = /^([0-9a-f]{40}) (\d+) (\d+)(?: \d+)?$/

/**
 * 解析 porcelain 输出。
 *
 * 同一提交的多行会重复完整元数据（`--line-porcelain` 的约定），
 * 所以这里逐行读取、遇到以 `\t` 开头的行才落一条记录；
 * 元数据里出现的 `previous` / `filename` / `committer*` 对 UI 无用，直接忽略。
 */
export function parseBlamePorcelain(raw: string): BlameLine[] {
  const result: BlameLine[] = []
  if (!raw) return result

  let hash = ""
  let lineNumber = 0
  let author = ""
  let date = ""
  let summary = ""
  let pending = false

  for (const rawLine of raw.split("\n")) {
    // 内容行：`\t` 前缀之后才是源码原文（源码自身的行首缩进原样保留）
    if (rawLine.startsWith("\t")) {
      if (!pending) continue
      result.push({
        hash,
        lineNumber,
        author,
        date,
        summary,
        // CRLF 工作区里 git 可能带回 \r，展示层不需要它
        text: rawLine.slice(1).replace(/\r$/, ""),
      })
      pending = false
      continue
    }

    const line = rawLine.replace(/\r$/, "")
    const header = HEADER_RE.exec(line)
    if (header) {
      hash = header[1]
      lineNumber = Number(header[3])
      pending = true
      continue
    }

    if (line.startsWith("author ")) {
      author = line.slice("author ".length)
      continue
    }
    if (line.startsWith("author-time ")) {
      const seconds = Number(line.slice("author-time ".length))
      date = Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : ""
      continue
    }
    if (line.startsWith("summary ")) {
      summary = line.slice("summary ".length)
      continue
    }
    // boundary / previous / filename / committer* 等：当前 UI 不展示
  }

  return result
}
