// gitPush 对比解析（纯函数）：把 `git log A..B` 与 `git diff --name-status A...B` 的输出
// 转成 UI 直接消费的结构。
//
// 为什么不复用 parseCommitLog / parseWorktreeStatus：
//   · 对比日志只需要 4 个字段（hash / 标题 / 作者 / 时间），不需要 parents/refs 那一套；
//   · name-status 是「两个提交之间」的清单，没有工作区的暂存/未暂存维度，状态字母映射也不同。
import type { FileChangeStatus } from "../types/storage"

export interface CompareCommit {
  hash: string
  /** 提交标题（`%s`，单行） */
  subject: string
  author: string
  /** ISO 时间（`%aI`，调用方自行格式化） */
  date: string
}

export interface CompareFileEntry {
  /** 新路径（删除时是唯一路径） */
  path: string
  status: FileChangeStatus
  /** 重命名 / 复制时的原路径 */
  oldPath?: string
}

const STATUS_MAP: Record<string, FileChangeStatus> = {
  A: "added",
  D: "deleted",
  M: "modified",
  R: "renamed",
  C: "copied",
  T: "modified",
  U: "unmerged",
}

/** 解析 `--format=%H%x00%s%x00%an%x00%aI` 的提交列表 */
export function parseCompareLog(raw: string): CompareCommit[] {
  return raw.split("\n").filter(Boolean).map((line) => {
    const [hash, subject, author, date] = line.split("\0")
    return {
      hash: hash ?? "",
      subject: subject ?? "",
      author: author ?? "",
      date: date ?? "",
    }
  })
}

/**
 * 解析 `git diff --name-status` 输出。
 *
 * 格式：`M\tpath` / `A\tpath` / `D\tpath` / `R100\told\tnew`（三元组）。
 * 未知状态字母按 modified 处理（git 未来新增字母时不至于让整行消失）。
 */
export function parseNameStatus(raw: string): CompareFileEntry[] {
  const entries: CompareFileEntry[] = []
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue
    const parts = line.split("\t")
    const status = STATUS_MAP[(parts[0] ?? "").charAt(0)] ?? "modified"
    if (status === "renamed" || status === "copied") {
      const oldPath = parts[1] ?? ""
      const path = parts[2] ?? oldPath
      if (path) entries.push({ path, status, oldPath })
      continue
    }
    const path = parts[1] ?? ""
    if (path) entries.push({ path, status })
  }
  return entries
}
