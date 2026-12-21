// gitPush 报告指标引擎 — 提交节奏层：星期分布 / 时段分布 / 最长连续提交（纯函数）
import type { CommitRhythmStats, HourBucketStat, WeekdayStat } from "../types/report"
import { formatLocalDate } from "../utils/analysis"

/** 小时分桶步长（2 小时一桶，共 12 桶） */
const HOUR_BUCKET_STEP = 2

/** 7 项星期空桶（dow 0=周日 ~ 6=周六，count 全 0） */
function emptyWeekdayBuckets(): WeekdayStat[] {
  return Array.from({ length: 7 }, (_, dow) => ({ dow, count: 0 }))
}

/** 12 项时段空桶（每桶 2 小时，count 全 0） */
function emptyHourBuckets(): HourBucketStat[] {
  return Array.from({ length: 24 / HOUR_BUCKET_STEP }, (_, i) => ({
    start: i * HOUR_BUCKET_STEP,
    end: (i + 1) * HOUR_BUCKET_STEP,
    count: 0,
  }))
}

/** 提交节奏空结构（git 失败/零提交时报告填充用） */
export function emptyRhythmStats(): CommitRhythmStats {
  const weekday = emptyWeekdayBuckets()
  const hourly = emptyHourBuckets()
  return { weekday, hourly, topWeekday: weekday[1], peakHours: hourly[0], maxStreak: 0 }
}

/**
 * 组装提交节奏聚合（星期分布 + 时段分布 + 最长连续提交 + 高峰时段 + 最活跃星期）。
 * 全部为 0 时：最活跃星期取周一（dow=1），高峰时段取首桶（0-2），避免 UI 索引越界。
 */
export function buildRhythmStats(commits: ReadonlyArray<{ date: string }>): CommitRhythmStats {
  // 星期、2 小时时段、本地日历日去重共用一次 Date.parse/new Date。
  const weekdayCounts = new Array<number>(7).fill(0)
  const hourlyCounts = new Array<number>(24 / HOUR_BUCKET_STEP).fill(0)
  const days = new Set<string>()
  for (const c of commits) {
    const parsed = Date.parse(c.date)
    if (Number.isNaN(parsed)) continue
    const d = new Date(parsed)
    // 旧口径：时段统计对 ≤1970-01-01T00:00:00Z 的有效时刻也计桶；星期与连续天数只接受正时间戳
    const hour = d.getHours() + d.getMinutes() / 60
    hourlyCounts[Math.floor(hour / HOUR_BUCKET_STEP)]++
    if (parsed <= 0) continue
    weekdayCounts[d.getDay()]++
    // 本地日历日去重（与 aggregateDailyStats 口径统一；toISOString 取 UTC 日会在非零时区跨日错位）
    days.add(formatLocalDate(d))
  }
  return finalizeRhythmStats(weekdayCounts, hourlyCounts, days)
}

/**
 * 节奏聚合收尾段：桶计数 + 日历日去重集 → 展示结构（与单遍累加器 accumulate.ts 共用，
 * 保证峰值/连击口径单点维护；桶步长恒为 HOUR_BUCKET_STEP）
 */
export function finalizeRhythmStats(
  weekdayCounts: number[],
  hourlyCounts: number[],
  days: Set<string>,
): CommitRhythmStats {
  const weekday: WeekdayStat[] = weekdayCounts.map((count, dow) => ({ dow, count }))
  const hourly: HourBucketStat[] = hourlyCounts.map((count, i) => ({
    start: i * HOUR_BUCKET_STEP,
    end: (i + 1) * HOUR_BUCKET_STEP,
    count,
  }))
  const topWeekday = weekday.reduce((best, w) => (w.count > best.count ? w : best), weekday[1])
  const peakHours = hourly.reduce((best, h) => (h.count > best.count ? h : best), hourly[0])
  let maxStreak = 0
  if (days.size > 0) {
    const sorted = [...days].sort()
    maxStreak = 1
    let current = 1
    for (let i = 1; i < sorted.length; i++) {
      const gap = (Date.parse(sorted[i]) - Date.parse(sorted[i - 1])) / (24 * 60 * 60 * 1000)
      // gap < 2 视为相邻日历日（DST 时区相邻日跨度可能为 23/25h，避免严格 === 1 误断连续）
      if (gap < 2) {
        current++
        if (current > maxStreak) maxStreak = current
      } else {
        current = 1
      }
    }
  }
  return { weekday, hourly, topWeekday, peakHours, maxStreak }
}
