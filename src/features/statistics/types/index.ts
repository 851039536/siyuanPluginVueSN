/**
 * 统计模块类型导出
 */
import type { KLineMetric, OhlcSample } from "./storage"

export * from "./storage"
export * from "./rows"

/** 概览柱状图的视图模式 */
export type StatsViewMode = "day" | "week" | "month" | "year"

/** 时段统计的查询参数（全量与时段刷新共用） */
export interface StatsOptions {
  dayRange: number
  monthYearRange: number
  selectedYear: number
}

/**
 * 每日字数统计
 */
export interface DailyWordCount {
  date: string
  words: number
  dateLabel: string
}

/**
 * 变更文档详情
 */
export interface ChangedDoc {
  id: string
  title: string
  time?: string
}

/**
 * 单日新增/修改文档分组
 */
export interface DateChangedResult {
  newDocs: ChangedDoc[]
  modifiedDocs: ChangedDoc[]
}

/**
 * 被删除的文档（来源：思源数据历史，无法再打开）
 */
export interface DeletedDoc {
  title: string
  /** 删除时间 HH:MM */
  time?: string
  /** 所属日期 MM/DD（范围模式下展示） */
  date?: string
}

/** 热力图指标类型 */
export type HeatmapMetric = 'docsModified' | 'docsCreated' | 'blockEdits'

/**
 * 最近更新的文档
 */
export interface RecentUpdatedDoc {
  id: string
  title: string
  updated: string
  created: string
  notebookName: string
}

/**
 * 范围统计项（柱状图数据）
 */
export interface RangeStatItem {
  date: string
  newCount: number
  modifiedCount: number
}

/**
 * 块类型分布统计（label 为 i18n 键，渲染时查 i18n）
 */
export interface BlockTypeStat {
  name: string
  count: number
  label: string
}

/**
 * 统计数据接口
 */
export interface StatisticsData {
  totalNotes: number
  totalWords: number
  totalBlocks: number
  totalAssets: number
  totalTags: number
  totalBacklinks: number
  todayCreated: number
  todayModified: number
  avgWordsPerDoc: number
  dailyStats: DailyWordCount[]
  /** 当前周期的 i18n 键（periodDays7 等），由视图层映射为文案 */
  currentPeriod: string
  periodTotalWords: number
  blockTypeStats: BlockTypeStat[]
  notebookCount: number
  codeBlocks: number
  writingStreak: number
  activeDays: number
}

/**
 * 历史快照数据项（趋势视图/对比卡/历史表格共用）
 */
export interface HistoricalDataItem {
  date: string
  dateLabel: string
  totalNotes: number
  totalWords: number
  totalBlocks: number
  todayCreated: number
  todayModified: number
  /** 日内 OHLC 采样（旧数据缺失 → K 线走近似兜底） */
  ohlc?: Partial<Record<KLineMetric, OhlcSample>>
}

/**
 * 笔记本文档数统计项（分布柱状图/表格共用）
 */
export interface NotebookDocCount {
  name: string
  count: number
}

/**
 * 笔记本字数统计（饼图用）
 */
export interface NotebookWordStat {
  name: string
  words: number
  percentage: number
  color: string
}

/**
 * 笔记本每日活跃度数据
 */
export interface NotebookActivityItem {
  notebook: string
  data: DailyWordCount[]
  color: string
}

/**
 * 活跃度摘要统计
 */
export interface ActivitySummary {
  activeCount: number
  mostActive: string
  totalWords: number
  dailyAvg: number
}

/**
 * 笔记本排行行数据（按总字数降序）
 */
export interface NotebookRankingRow {
  notebook: string
  color: string
  totalWords: number
  activeDays: number
  dailyAvg: number
  percent: number
}

/** 每日累计排行的可选指标 */
export type DailyRankingMetric = "words" | "docs"

/**
 * 按日累计排行中的笔记本两项累计值（截至某日、按创建日期估算）
 */
export interface DailyNotebookTotalsRow {
  notebookId: string
  notebookName: string
  color: string
  cumulativeWords: number
  /** 截至当日的文档（文件）数 */
  cumulativeDocs: number
}

/**
 * 某指标下按日累计排行榜中的一行
 */
export interface DailyNotebookRankRow extends DailyNotebookTotalsRow {
  rank: number
}

/**
 * 某个本地自然日的完整笔记本累计排行榜
 */
export interface DailyNotebookRanking {
  /** 本地自然日 YYYY-MM-DD */
  date: string
  /** 截至当日估算字数或文件数大于 0 的全部笔记本；排序与名次按所选指标计算 */
  rows: DailyNotebookTotalsRow[]
  /** 当日所有上榜笔记本的估算字数合计 */
  totalWords: number
  /** 当日所有上榜笔记本的估算文件数合计 */
  totalDocs: number
}

/**
 * 报告期（结构化，文案由视图层按 i18n 模板组装）
 */
export interface ReportPeriod {
  kind: "year" | "month"
  year: number
  month?: number
}

/**
 * 报告数据
 */
export interface ReportData {
  period: ReportPeriod
  totalWords: number
  totalNotesCreated: number
  avgDailyWords: number
  activeDays: number
  maxWordsDay: { date: string, words: number }
  mostProductiveNotebook: { name: string, words: number }
  longestStreak: number
  monthlyBreakdown: Array<{ month: string, words: number, created: number }>
}

/**
 * 趋势预测数据
 */
export interface TrendPrediction {
  historical: DailyWordCount[]
  predicted: DailyWordCount[]
  slope: number
  intercept: number
  rSquared: number
  weeklyProjection: number
  monthlyProjection: number
}

/**
 * 对比分析数据
 */
export interface ComparisonData {
  periodA: ReportPeriod
  periodB: ReportPeriod
  a: ReportData
  b: ReportData
  deltas: {
    totalWords: number
    totalNotesCreated: number
    avgDailyWords: number
    activeDays: number
    longestStreak: number
  }
}
