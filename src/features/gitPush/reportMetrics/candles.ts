// gitPush 报告蜡烛图公共语义（纯函数）：涨跌分级、配色、实体范围与工作时间区。
// 页面 chart.js 与导出 HTML 的内联 SVG 共用同一份口径，避免两处各写一套后漂移。
import type { DailyCommitStat } from "../types/report"
import { REPORT_CHART_COLORS } from "../types/report"

/** 工作时间区（08:00-18:00）底色区间 */
export const WORK_START_HOUR = 8
export const WORK_END_HOUR = 18

/** 最低实体高度（小时）：单条提交（open==close）时外扩到该厚度保证实体可见 */
export const MIN_BODY_HOURS = 0.3

/** 蜡烛涨跌语义（首根视为持平） */
export type CandleTrend = "up" | "down" | "flat"

/**
 * 当前蜡烛相对前一根的提交量涨跌（首根视为持平）。
 * 注意：分桶压缩后「前一根」是前一个桶，不再是前一日；i18n 文案 reportCandlestickUp/Down
 * 写的是「较前日」，与本实现（较前一活跃日 / 前一桶）不严格一致，属下一轮文案项，此处不改文案。
 */
export function candleTrend(list: readonly Pick<DailyCommitStat, "count">[], index: number): CandleTrend {
  if (index <= 0) return "flat"
  const prev = list[index - 1]?.count
  const cur = list[index]?.count
  if (prev === undefined || cur === undefined) return "flat"
  if (cur > prev) return "up"
  if (cur < prev) return "down"
  return "flat"
}

/** 实体/影线颜色（按涨跌语义） */
export function candleColor(list: readonly Pick<DailyCommitStat, "count">[], index: number): string {
  const trend = candleTrend(list, index)
  if (trend === "up") return REPORT_CHART_COLORS.up
  if (trend === "down") return REPORT_CHART_COLORS.down
  return REPORT_CHART_COLORS.flat
}

/**
 * 实体柱范围 [下沿, 上沿]。
 * 正常取 [min(open, close), max(open, close)]；跨度过小时外扩到 MIN_BODY_HOURS 保证可见。
 * 外扩结果仍夹在 0~24 内，避免图表坐标越界。
 */
export function candleBodyRange(stat: Pick<DailyCommitStat, "open" | "close">): [number, number] {
  const lo = Math.min(stat.open, stat.close)
  const hi = Math.max(stat.open, stat.close)
  if (hi - lo >= MIN_BODY_HOURS) return [lo, hi]
  return [
    Math.max(0, lo - MIN_BODY_HOURS),
    Math.min(24, hi + MIN_BODY_HOURS),
  ]
}