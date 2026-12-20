/**
 * 历史快照的纯计算：保留期裁剪、环比百分比、累计量增量。
 * 不依赖 Vue / 存储 / SQL，便于单测锁定边界行为。
 */
import { formatDate } from "./index"

/** 历史快照保留天数（含今天） */
export const MAX_HISTORY_DAYS = 730

/** 历史日期键格式（YYYY-MM-DD） */
const HISTORY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/

/**
 * 裁剪超出保留期的历史键（键为 YYYY-MM-DD，可直接字典序比较）。
 * 保留「今天往前共 MAX_HISTORY_DAYS 天」（含首尾），非法键一并丢弃。
 * 返回新对象，不修改入参。
 */
export function pruneHistory<T>(data: Record<string, T>, now: Date): Record<string, T> {
  const cutoff = new Date(now)
  cutoff.setDate(cutoff.getDate() - (MAX_HISTORY_DAYS - 1))
  const cutoffKey = formatDate(cutoff)
  const pruned: Record<string, T> = {}
  for (const key of Object.keys(data)) {
    if (HISTORY_KEY_RE.test(key) && key >= cutoffKey) pruned[key] = data[key]
  }
  return pruned
}

/**
 * 环比百分比：
 * - 当前值缺失 → null（无数据可比较）
 * - 无上一周期数据 → 今天有量记 100%，否则 null（不显示虚假变化）
 * - 上一周期为 0 → 今天有量记 100%，否则 0
 */
export function percentChange(current: number | undefined, previous: number | null): number | null {
  if (current === undefined) return null
  if (previous === null) return current > 0 ? 100 : null
  if (previous === 0) return current > 0 ? 100 : 0
  return ((current - previous) / previous) * 100
}

/**
 * 累计量增量（如总笔记数、总字数）：
 * - 当前值缺失 → null
 * - 无历史快照 → 今天有量时以当前总量作为增量，否则 null
 * - 有历史快照 → 当前值减历史值（可为负）
 */
export function snapshotDelta(current: number | undefined, previous: number | null): number | null {
  if (current === undefined) return null
  if (previous === null) return current > 0 ? current : null
  return current - previous
}
