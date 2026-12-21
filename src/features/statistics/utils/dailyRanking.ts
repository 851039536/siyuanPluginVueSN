// 每日累计排行纯计算：日期范围、字数/文件累计与完整名次

import type {
  DailyNotebookRanking,
  DailyNotebookRankRow,
  DailyNotebookTotalsRow,
  DailyRankingMetric,
} from "../types"
import { formatDate } from "./index"

/** 单次最多查询的连续自然日数 */
export const MAX_DAILY_RANKING_RANGE_DAYS = 31

/** SQL 时间桶：范围开始前的全部记录合并为基准累计值 */
export const DAILY_RANKING_BEFORE_BUCKET = "before"

export type DailyRankingRangeError =
  | "date-invalid"
  | "range-reversed"
  | "date-future"
  | "range-too-long"

export type DailyRankingDateResult =
  | { ok: true, dates: string[] }
  | { ok: false, reason: DailyRankingRangeError }

export interface DailyRankingNotebook {
  notebookId: string
  notebookName: string
  color: string
}

export interface DailyRankingAmountBucket {
  notebookId: string
  /** DAILY_RANKING_BEFORE_BUCKET 或 YYYY-MM-DD */
  bucket: string
  words?: number
  docs?: number
}

interface DateParts {
  year: number
  month: number
  day: number
}

function parseDateParts(dateStr: string): DateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr)
  if (!match) return null

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (year < 1000) return null

  const date = new Date(year, month - 1, day)
  date.setHours(0, 0, 0, 0)
  if (
    date.getFullYear() !== year
    || date.getMonth() !== month - 1
    || date.getDate() !== day
  ) {
    return null
  }
  return {
    year,
    month,
    day,
  }
}

/** 严格解析 YYYY-MM-DD 为本地零点 Date；非法日期（如 2 月 30 日）返回 null */
export function parseLocalDateString(dateStr: string): Date | null {
  const parts = parseDateParts(dateStr)
  if (!parts) return null
  return new Date(parts.year, parts.month - 1, parts.day)
}

function calendarDayNumber(parts: DateParts): number {
  return Math.floor(Date.UTC(parts.year, parts.month - 1, parts.day) / 86_400_000)
}

function formatCalendarDate(dayNumber: number): string {
  const date = new Date(dayNumber * 86_400_000)
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`
}

/**
 * 校验并展开本地自然日闭区间。
 * 用 UTC 仅做日历日加减，避免本地时区/夏令时使日期偏一天。
 */
export function resolveDailyRankingDates(
  startDate: string,
  endDate: string,
  options: { today?: string, maxDays?: number } = {},
): DailyRankingDateResult {
  const today = options.today ?? formatDate(new Date())
  const maxDays = options.maxDays ?? MAX_DAILY_RANKING_RANGE_DAYS
  const start = parseDateParts(startDate)
  const end = parseDateParts(endDate)
  if (!start || !end || !parseDateParts(today)) {
    return {
      ok: false,
      reason: "date-invalid",
    }
  }

  const startDay = calendarDayNumber(start)
  const endDay = calendarDayNumber(end)
  if (startDay > endDay) {
    return {
      ok: false,
      reason: "range-reversed",
    }
  }
  if (endDate > today) {
    return {
      ok: false,
      reason: "date-future",
    }
  }

  const span = endDay - startDay + 1
  if (span > maxDays) {
    return {
      ok: false,
      reason: "range-too-long",
    }
  }

  const dates: string[] = []
  for (let day = startDay; day <= endDay; day++) {
    dates.push(formatCalendarDate(day))
  }
  return {
    ok: true,
    dates,
  }
}

function validAmount(value: number | undefined): number {
  const amount = Number(value ?? 0)
  return Number.isFinite(amount) && amount > 0 ? amount : 0
}

/**
 * 将「起始日前基准值 + 范围内每日新增」滚动展开为每天的字数与文件累计。
 * 保留任一指标累计值大于 0 的全部笔记本；具体指标的上榜过滤、排序与名次由 rankDailyNotebooks 计算。
 */
export function buildDailyNotebookRankings(
  notebooks: DailyRankingNotebook[],
  buckets: DailyRankingAmountBucket[],
  dates: string[],
): DailyNotebookRanking[] {
  const directory = new Map<string, DailyRankingNotebook>()
  const cumulativeWords = new Map<string, number>()
  const cumulativeDocs = new Map<string, number>()
  for (const notebook of notebooks) {
    if (directory.has(notebook.notebookId)) continue
    directory.set(notebook.notebookId, notebook)
    cumulativeWords.set(notebook.notebookId, 0)
    cumulativeDocs.set(notebook.notebookId, 0)
  }

  const additions = new Map<string, Map<string, { words: number, docs: number }>>()
  for (const bucket of buckets) {
    if (!directory.has(bucket.notebookId)) continue
    const words = validAmount(bucket.words)
    const docs = validAmount(bucket.docs)
    if (words === 0 && docs === 0) continue

    if (bucket.bucket === DAILY_RANKING_BEFORE_BUCKET) {
      cumulativeWords.set(bucket.notebookId, (cumulativeWords.get(bucket.notebookId) ?? 0) + words)
      cumulativeDocs.set(bucket.notebookId, (cumulativeDocs.get(bucket.notebookId) ?? 0) + docs)
      continue
    }
    let dayAdditions = additions.get(bucket.bucket)
    if (!dayAdditions) {
      dayAdditions = new Map<string, { words: number, docs: number }>()
      additions.set(bucket.bucket, dayAdditions)
    }
    const current = dayAdditions.get(bucket.notebookId) ?? {
      words: 0,
      docs: 0,
    }
    current.words += words
    current.docs += docs
    dayAdditions.set(bucket.notebookId, current)
  }

  return dates.map((date) => {
    for (const [notebookId, amount] of additions.get(date) ?? []) {
      cumulativeWords.set(notebookId, (cumulativeWords.get(notebookId) ?? 0) + amount.words)
      cumulativeDocs.set(notebookId, (cumulativeDocs.get(notebookId) ?? 0) + amount.docs)
    }

    const rows: DailyNotebookTotalsRow[] = Array.from(directory.values())
      .map((notebook) => ({
        notebookId: notebook.notebookId,
        notebookName: notebook.notebookName,
        color: notebook.color,
        cumulativeWords: cumulativeWords.get(notebook.notebookId) ?? 0,
        cumulativeDocs: cumulativeDocs.get(notebook.notebookId) ?? 0,
      }))
      .filter((row) => row.cumulativeWords > 0 || row.cumulativeDocs > 0)
      .sort((a, b) => {
        return a.notebookId < b.notebookId ? -1 : 1
      })

    const totalWords = rows.reduce((sum, row) => sum + row.cumulativeWords, 0)
    const totalDocs = rows.reduce((sum, row) => sum + row.cumulativeDocs, 0)

    return {
      date,
      rows,
      totalWords,
      totalDocs,
    }
  })
}

/**
 * 按指定指标生成完整排行榜：只保留该指标累计值大于 0 的项；
 * 降序排列，同分共享名次并跳过后继名次，同分项按笔记本 ID 固定顺序。
 */
export function rankDailyNotebooks(
  rows: DailyNotebookTotalsRow[],
  metric: DailyRankingMetric,
): DailyNotebookRankRow[] {
  const valueOf = (row: DailyNotebookTotalsRow): number => (
    metric === "words" ? row.cumulativeWords : row.cumulativeDocs
  )
  const sorted = [...rows]
    .filter((row) => valueOf(row) > 0)
    .sort((a, b) => {
      const difference = valueOf(b) - valueOf(a)
      if (difference !== 0) return difference
      return a.notebookId < b.notebookId ? -1 : 1
    })

  let previousValue: number | null = null
  let rank = 0
  return sorted.map((row, index) => {
    const value = valueOf(row)
    if (value !== previousValue) rank = index + 1
    previousValue = value
    return {
      ...row,
      rank,
    }
  })
}
