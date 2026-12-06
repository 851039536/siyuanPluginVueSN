// 提交记录批量解析（HistoryRewriter / RebaseOps 共用）：
// 以 `git log --format=...` 输出为输入，切成带完整元数据的提交记录。
// 放在独立模块，避免两个历史重写入口各写一份格式串而悄悄分叉。

/** 日志记录（FMT 字段切分产物） */
export interface CommitRecord {
  hash: string
  tree: string
  parents: string[]
  an: string
  ae: string
  aI: string
  /** 作者 Unix epoch（%at，fast-import raw 时间格式用） */
  at: number
  cn: string
  ce: string
  cI: string
  /** 提交者 Unix epoch（%ct） */
  ct: number
  message: string
}

/** 字段：hash/tree/parents/作者三件套+epoch/提交者三件套+epoch/完整消息；\x1e 分记录 */
export const COMMIT_RECORD_FORMAT = "%H%x00%T%x00%P%x00%an%x00%ae%x00%aI%x00%at%x00%cn%x00%ce%x00%cI%x00%ct%x00%B%x1e"

/**
 * 按 \x1e 单字符分割：execGit 会剥离输出末尾换行，若按 "\x1e\n" 复合分割，
 * 最后一条记录的分隔符会残缺导致 \x1e 字节泄漏进消息字段。
 */
export function parseCommitRecords(raw: string): CommitRecord[] {
  return raw.split("\x1e")
    .map((r, i) => (i > 0 && r.startsWith("\n") ? r.slice(1) : r))
    .filter((r) => r.trim() !== "")
    .map((record) => {
      const f = record.split("\x00")
      return {
        hash: f[0],
        tree: f[1],
        parents: f[2] ? f[2].split(" ").filter(Boolean) : [],
        an: f[3],
        ae: f[4],
        aI: f[5],
        at: Number.parseInt(f[6] || "0", 10) || 0,
        cn: f[7],
        ce: f[8],
        cI: f[9],
        ct: Number.parseInt(f[10] || "0", 10) || 0,
        message: f[11] ?? "",
      }
    })
}
