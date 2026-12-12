// gitPush 提交列表本地搜索匹配（纯函数）：提交信息子串 + 提交 ID（完整 hash 或前几位前缀）
//
// 为什么单独成文件：LOG 面板的搜索框既要按信息找，也要按 ID 找 —— 用户从终端/聊天里
// 粘过来的通常就是提交 hash（或它的前 7 位），而列表行内展示的恰好是短 hash。
// 两套匹配规则放纯函数里才好单测（大小写、非十六进制关键字、空关键字都不该互相干扰）。
import type { CommitLogEntry } from "../types/storage"

/**
 * 一条提交是否命中关键字。
 *
 * - 提交信息：子串匹配（忽略大小写），关键字可以出现在信息任意位置；
 * - 提交 ID：前缀匹配（忽略大小写），`3f2a9c1` 能命中 `3f2a9c1...` 的完整 hash。
 *
 * 空关键字视为命中（过滤函数会直接短路，不会走到这里）。
 */
export function matchesCommitKeyword(entry: CommitLogEntry, keyword: string): boolean {
  const kw = keyword.trim().toLowerCase()
  if (!kw) return true
  if (entry.message.toLowerCase().includes(kw)) return true
  return entry.hash.toLowerCase().startsWith(kw)
}

/**
 * 按关键字过滤提交列表。
 *
 * 空关键字**原样返回入参数组**：调用方多是 computed，返回新数组会让依赖它的
 * `usePagedList` 误以为「换了结果集」而把页码重置回第一页。
 */
export function filterCommitsByKeyword(entries: CommitLogEntry[], keyword: string): CommitLogEntry[] {
  const kw = keyword.trim()
  if (!kw) return entries
  return entries.filter((entry) => matchesCommitKeyword(entry, kw))
}
