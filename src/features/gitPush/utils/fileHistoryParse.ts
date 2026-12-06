// `git log --follow --name-status` 解析（纯函数）
//
// 输出约定：`--format=%x01%H%x00%s%x00%an%x00%aI` 让每个提交以 0x01 开头，
// 提交头之后是 `--name-status` 的状态行：
//   M\tpath           普通修改
//   R100\told\tnew    重命名（该提交中的路径是 new，改名前的提交则是 old）
// 历史按新 → 旧排列，因此每条记录都带有「该提交中文件的路径」，
// 供 `git show <hash> -- <path>` 取出对应版本的改动（跨重命名也能对上）。

import type { CompareCommit } from "./compareParse"

export interface FileHistoryCommit extends CompareCommit {
  /** 该提交中文件的路径（重命名前是旧路径） */
  path: string
}

/** 记录分隔符：格式串里的 %x01 */
const RECORD_SEPARATOR = "\x01"

/**
 * 解析文件历史。
 *
 * @param raw `git log --follow --name-status` 的原始输出
 * @param fallbackPath 状态行缺失时（如 merge 提交不展示文件差异）沿用的路径
 */
export function parseFileHistory(raw: string, fallbackPath = ""): FileHistoryCommit[] {
  const result: FileHistoryCommit[] = []
  if (!raw) return result

  let lastPath = fallbackPath
  for (const block of raw.split(RECORD_SEPARATOR)) {
    if (!block.trim()) continue
    const lines = block.split("\n").map((line) => line.replace(/\r$/, ""))
    const header = lines[0].split("\0")
    if (header.length < 2) continue
    const [hash, subject = "", author = "", date = ""] = header

    let path = ""
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i]
      if (!line.trim()) continue
      const fields = line.split("\t")
      // R/C 是三元组（状态 + 旧路径 + 新路径），取该提交中的新路径
      if (fields.length >= 3) {
        path = fields[2]
        break
      }
      if (fields.length === 2) {
        path = fields[1]
        break
      }
    }

    if (!path) path = lastPath
    lastPath = path
    result.push({
      hash,
      subject,
      author,
      date,
      path,
    })
  }

  return result
}
