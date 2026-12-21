// 每日累计排行纯计算：日期范围、创建口径累计与完整名次

import type {
  DailyNotebookRanking,
  DailyNotebookRankRow,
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

export interface DailyRankingWordBucket {
  notebookId: string
  /** DAILY_RANKING_BEFORE_BUCKET 或 YYYY-MM-DD */
  bucket: string
  words: number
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

/**
 * 将「起始日前基准值 + 范围内每日新增」滚动展开为每天完整榜单。
 * 只列出截至当日累计值大于 0 的笔记本；同分时同享名次并跳过后继名次。
 */
export function buildDailyNotebookRankings(
  notebooks: DailyRankingNotebook[],
  buckets: DailyRankingWordBucket[],
  dates: string[],
): DailyNotebookRanking[] {
  const directory = new Map<string, DailyRankingNotebook>()
  const cumulative = new Map<string, number>()
  for (const notebook of notebooks) {
    if (directory.has(notebook.notebookId)) continue
    directory.set(notebook.notebookId, notebook)
    cumulative.set(notebook.notebookId, 0)
  }

  const additions = new Map<string, Map<string, number>>()
  for (const bucket of buckets) {
    if (!directory.has(bucket.notebookId)) continue
    const words = Number(bucket.words)
    if (!Number.isFinite(words) || words <= 0) continue

    if (bucket.bucket === DAILY_RANKING_BEFORE_BUCKET) {
      cumulative.set(bucket.notebookId, (cumulative.get(bucket.notebookId) ?? 0) + words)
      continue
    }
    let dayAdditions = additions.get(bucket.bucket)
    if (!dayAdditions) {
      dayAdditions = new Map<string, number>()
      additions.set(bucket.bucket, dayAdditions)
    }
    dayAdditions.set(bucket.notebookId, (dayAdditions.get(bucket.notebookId) ?? 0) + words)
  }

  return dates.map((date) => {
    for (const [notebookId, words] of additions.get(date) ?? []) {
      cumulative.set(notebookId, (cumulative.get(notebookId) ?? 0) + words)
    }

    const sorted = Array.from(directory.values())
      .map((notebook) => ({
        notebook,
        words: cumulative.get(notebook.notebookId) ?? 0,
      }))
      .filter((item) => item.words > 0)
      .sort((a, b) => {
        if (b.words !== a.words) return b.words - a.words
        return a.notebook.notebookId < b.notebook.notebookId ? -1 : 1
      })

    let previousWords: number | null = null
    let rank = 0
    let totalWords = 0
    const rows: DailyNotebookRankRow[] = sorted.map((item, index) => {
      if (item.words !== previousWords) rank = index + 1
      previousWords = item.words
      totalWords += item.words
      return {
        notebookId: item.notebook.notebookId,
        notebookName: item.notebook.notebookName,
        color: item.notebook.color,
        cumulativeWords: item.words,
        rank,
      }
    })

    return {
      date,
      rows,
      totalWords,
    }
  })
}
