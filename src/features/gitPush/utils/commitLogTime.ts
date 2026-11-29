/**
 * 提交日志的时间过滤
 *
 * 索引路径与「直接跑 git log」路径必须共用同一口径，否则两边结果不等价
 * （AGENTS.md 硬性约定 7：索引正确性红线）。
 */
import type { NumstatCommit } from "../reportMetrics"

/**
 * 按「相对天数」过滤提交。
 * @param commits 已按 git 顺序返回的提交
 * @param sinceDays 0 表示不过滤，直接返回原数组
 */
export function sliceByDays(commits: NumstatCommit[], sinceDays: number): NumstatCommit[] {
  if (sinceDays <= 0) return commits
  const cutoff = Date.now() - sinceDays * 24 * 60 * 60 * 1000
  return commits.filter((c) => {
    const t = Date.parse(c.date)
    // 日期解析失败时保守保留，宁可多返回也不能静默丢提交
    return Number.isNaN(t) ? true : t >= cutoff
  })
}
