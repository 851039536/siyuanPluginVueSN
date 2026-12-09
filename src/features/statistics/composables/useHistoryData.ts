// 历史数据状态管理：快照保存/加载、环比计算。
// 状态提升为模块级：定时刷新在面板未挂载时也能落盘当日快照。

import type { ComputedRef } from "vue"
import type { HistoricalDataItem } from "../types"
import {
  computed,
  ref,
} from "vue"
import { executeSql } from "../queries/executeSql"
import {
  type KLineMetric,
  type OhlcSample,
  type StatisticsStorage,
} from "../types/storage"
import {
  formatDate,
  formatYmd,
} from "../utils"
import { mergeOhlcSamples } from "../utils/candlestick"
import { getCurrentStats } from "./useStatistics"

/** 历史快照保留上限（2 年），超出后按日期裁剪，避免 JSON 槽无界增长 */
const MAX_HISTORY_DAYS = 730

const historicalData = ref<HistoricalDataItem[]>([])

// 最近有活跃数据的日期（非 0 新增/修改）：回溯最多 7 天，
// 避免前一天为 0 时显示"骤降/骤升"的误导性对比
const previousCounts = ref<{ created: number, modified: number } | null>(null)
let previousLoaded = false
const MAX_BACKTRACK_DAYS = 7

// 回溯查到最近一个历史快照（totalNotes / totalWords），最多 7 天
const previousSnapshot = ref<{ totalNotes: number, totalWords: number } | null>(null)
let previousSnapshotLoaded = false

// 请求时序计数：并发加载（手动刷新与预载回填）时丢弃过期结果
let loadSeq = 0

// 由插件启动链路注入（core.init），使面板未挂载时也能落盘
let historyStorage: StatisticsStorage | null = null

/** 绑定存储实例（插件启动时调用一次） */
export function setHistoryStorage(storage: StatisticsStorage): void {
  historyStorage = storage
}

/** 插件卸载时重置模块级状态 */
export function resetHistoryState(): void {
  loadSeq++
  historyStorage = null
  historicalData.value = []
  previousCounts.value = null
  previousSnapshot.value = null
  previousLoaded = false
  previousSnapshotLoaded = false
}

/**
 * 通过 SQL 查询指定日期的新建/修改文档数
 * 替代本地 JSON 快照，数据始终从数据库实时查询
 */
async function getDayCounts(date: Date): Promise<{ created: number, modified: number }> {
  const dateStr = formatYmd(date)
  const rows = await executeSql(`
    SELECT
      (SELECT COUNT(DISTINCT root_id) FROM blocks WHERE type='d' AND substr(created, 1, 8) = '${dateStr}') as created,
      (SELECT COUNT(DISTINCT root_id) FROM blocks WHERE type='d' AND substr(updated, 1, 8) = '${dateStr}' AND substr(created, 1, 8) != '${dateStr}') as modified
  `)
  const row = rows[0] || {}
  return {
    created: Number(row.created || 0),
    modified: Number(row.modified || 0),
  }
}

/** 回溯日列表（今天往前 1..MAX_BACKTRACK_DAYS），并行查询共用 */
function backtrackDates(): Date[] {
  const dates: Date[] = []
  for (let i = 1; i <= MAX_BACKTRACK_DAYS; i++) {
    const date = new Date()
    date.setDate(date.getDate() - i)
    dates.push(date)
  }
  return dates
}

/**
 * 回溯最近一个活跃日。
 * 各日查询相互独立，改为一次并行发出后按日期就近（i 小者优先）挑选首个活跃日。
 */
async function ensurePreviousActiveDayLoaded(): Promise<void> {
  if (previousLoaded) return
  const dates = backtrackDates()
  const countsList = await Promise.all(dates.map((d) => getDayCounts(d)))
  for (const counts of countsList) {
    if (counts.created > 0 || counts.modified > 0) {
      previousCounts.value = counts
      previousLoaded = true
      return
    }
  }
  previousCounts.value = null
  previousLoaded = true
}

/**
 * 回溯最近一个历史快照（totalNotes / totalWords），最多 7 天。
 * @param preloaded 调用方已读取的历史数据；传入则复用，避免重复读存储
 */
async function ensurePreviousSnapshotLoaded(preloaded?: Record<string, any>): Promise<void> {
  if (previousSnapshotLoaded) return
  try {
    const historyData: Record<string, any> = preloaded ?? (await historyStorage?.loadHistory()) ?? {}
    for (let i = 1; i <= MAX_BACKTRACK_DAYS; i++) {
      const date = new Date()
      date.setDate(date.getDate() - i)
      const dateKey = formatDate(date)
      const entry = historyData[dateKey]
      if (entry) {
        previousSnapshot.value = {
          totalNotes: entry.totalNotes ?? 0,
          totalWords: entry.totalWords ?? 0,
        }
        previousSnapshotLoaded = true
        return
      }
    }
  } catch (error) {
    console.error("加载历史快照失败:", error)
  }
  previousSnapshotLoaded = true
}

/** 裁剪超出保留窗口的历史键（键为 YYYY-MM-DD，可直接字典序比较） */
function pruneHistory(data: Record<string, any>, now: Date): Record<string, any> {
  const cutoff = new Date(now)
  cutoff.setDate(cutoff.getDate() - MAX_HISTORY_DAYS)
  const cutoffKey = formatDate(cutoff)
  const pruned: Record<string, any> = {}
  for (const key of Object.keys(data)) {
    if (key >= cutoffKey) pruned[key] = data[key]
  }
  return pruned
}

const createdChange = computed(() => {
  const prev = previousCounts.value?.created ?? null
  const today = getCurrentStats()?.todayCreated
  if (today === undefined) return null
  if (prev === null) return today > 0 ? 100 : null
  if (prev === 0) return today > 0 ? 100 : 0
  return ((today - prev) / prev) * 100
})

const modifiedChange = computed(() => {
  const prev = previousCounts.value?.modified ?? null
  const today = getCurrentStats()?.todayModified
  if (today === undefined) return null
  if (prev === null) return today > 0 ? 100 : null
  if (prev === 0) return today > 0 ? 100 : 0
  return ((today - prev) / prev) * 100
})

const notesChange = computed(() => {
  const prev = previousSnapshot.value?.totalNotes ?? null
  const today = getCurrentStats()?.totalNotes
  if (today === undefined) return null
  if (prev === null) return today > 0 ? today : null
  return today - prev
})

const wordsChange = computed(() => {
  const prev = previousSnapshot.value?.totalWords ?? null
  const today = getCurrentStats()?.totalWords
  if (today === undefined) return null
  if (prev === null) return today > 0 ? today : null
  return today - prev
})

/**
 * 将当前 stats 快照写入本地 JSON，供趋势/热力图使用
 * 替代原来的 60 秒定时采集，改为用户主动刷新时写入
 * @param seq 发起时的请求序号，写回前比对，过期则放弃（避免并发读改写相互覆盖）
 * @param preloaded 调用方已读取的历史数据；传入则复用，避免重复读存储
 */
async function saveTodaySnapshot(seq: number, preloaded?: Record<string, any>): Promise<void> {
  const s = getCurrentStats()
  if (!s || !historyStorage) return
  try {
    const today = new Date()
    const dateKey = formatDate(today)
    const existingData = preloaded ?? await historyStorage.loadHistory()
    // 时序控制：已有更新的加载发起，放弃本次写入
    if (seq !== loadSeq) return
    // 复用调用方读到的快照对象时不得原地改写：saveTodaySnapshot 的写入对象
    // 同时被 getHistoricalStatistics 读取，原地改写会让"今日"条目既是旧值又是新值。
    // 故浅拷贝一份再合并，保证读侧看到的是刷新前的稳定视图。
    const nextData = preloaded ? { ...preloaded } : existingData
    // 合并当日旧条目的日内采样（首次写入时旧条目为空 → 采样以当前值为起点）
    const prevOhlc = existingData[dateKey]?.ohlc
    const currentOhlcValues: Record<KLineMetric, number> = {
      totalWords: s.totalWords,
      totalNotes: s.totalNotes,
    }
    nextData[dateKey] = {
      date: dateKey,
      dateLabel: `${today.getMonth() + 1}/${today.getDate()}`,
      totalNotes: s.totalNotes,
      totalWords: s.totalWords,
      totalBlocks: s.totalBlocks,
      todayCreated: s.todayCreated,
      todayModified: s.todayModified,
      ohlc: mergeOhlcSamples(prevOhlc, currentOhlcValues),
    }
    await historyStorage.saveHistory(pruneHistory(nextData, today))
  } catch (error) {
    console.error("保存今日快照失败:", error)
  }
}

/** 构造历史快照记录（统一为 HistoricalDataItem，视图层趋势/热力图/表格共用） */
function createHistoryRecord(
  date: Date,
  totalNotes: number,
  totalWords: number,
  totalBlocks: number,
  todayCreated: number,
  todayModified: number,
  ohlc?: Partial<Record<KLineMetric, OhlcSample>>,
): HistoricalDataItem {
  return {
    date: formatDate(date),
    dateLabel: `${date.getMonth() + 1}/${date.getDate()}`,
    totalNotes,
    totalWords,
    totalBlocks,
    todayCreated,
    todayModified,
    ohlc,
  }
}

async function getHistoricalStatistics(preloaded?: Record<string, any>): Promise<HistoricalDataItem[]> {
  try {
    const historyData: Record<string, any> = preloaded ?? (await historyStorage?.loadHistory()) ?? {}
    const today = new Date()
    const result: HistoricalDataItem[] = []
    let lastKnownStats: Pick<HistoricalDataItem, "totalNotes" | "totalWords" | "totalBlocks"> | null = null

    let daysToProcess = 30
    const dateKeys = Object.keys(historyData).sort()
    if (dateKeys.length > 0) {
      const earliestDate = new Date(dateKeys[0])
      const diffTime = today.getTime() - earliestDate.getTime()
      daysToProcess = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1
    }

    for (let i = daysToProcess - 1; i >= 0; i--) {
      const date = new Date(today)
      date.setDate(today.getDate() - i)
      const dateKey = formatDate(date)
      const isToday = i === 0

      const dayData = historyData[dateKey]
      const isValidData = dayData && (dayData.totalWords > 0 || dayData.totalNotes > 0)

      if (isValidData) {
        const record = createHistoryRecord(
          date,
          dayData.totalNotes ?? 0,
          dayData.totalWords ?? 0,
          dayData.totalBlocks ?? 0,
          dayData.todayCreated ?? 0,
          dayData.todayModified ?? 0,
          dayData.ohlc,
        )
        result.push(record)
        lastKnownStats = {
          totalNotes: record.totalNotes,
          totalWords: record.totalWords,
          totalBlocks: record.totalBlocks,
        }
      } else if (isToday) {
        const s = getCurrentStats()
        const record = s
          ? createHistoryRecord(
              date,
              s.totalNotes,
              s.totalWords,
              s.totalBlocks,
              s.todayCreated,
              s.todayModified,
            )
          : lastKnownStats
            ? createHistoryRecord(
                date,
                lastKnownStats.totalNotes,
                lastKnownStats.totalWords,
                lastKnownStats.totalBlocks,
                0,
                0,
              )
            : createHistoryRecord(date, 0, 0, 0, 0, 0)
        result.push(record)
        if (s) {
          lastKnownStats = {
            totalNotes: s.totalNotes,
            totalWords: s.totalWords,
            totalBlocks: s.totalBlocks,
          }
        }
      } else {
        const record = lastKnownStats
          ? createHistoryRecord(
              date,
              lastKnownStats.totalNotes,
              lastKnownStats.totalWords,
              lastKnownStats.totalBlocks,
              0,
              0,
            )
          : createHistoryRecord(date, 0, 0, 0, 0, 0)
        result.push(record)
      }
    }

    return result
  } catch (error) {
    console.error("获取历史统计数据失败:", error)
    return []
  }
}

/** 加载历史数据：回填环比、写入今日快照、构建趋势序列（模块级入口，定时刷新可复用） */
export async function loadHistoricalData(): Promise<void> {
  const storage = historyStorage
  if (!storage) return
  const seq = ++loadSeq
  // 每次刷新时重置缓存，获取最新数据
  previousLoaded = false
  previousSnapshotLoaded = false

  // 单次读取历史数据并在三个消费点间复用（原实现读 3 次存储）
  let snapshot: Record<string, any>
  try {
    snapshot = await storage.loadHistory()
  } catch (error) {
    console.error("加载历史数据失败:", error)
    snapshot = {}
  }
  if (seq !== loadSeq) return

  // 回溯最近活跃日（SQL）与回溯最近快照（本地存储）互不依赖，并行执行
  await Promise.all([
    ensurePreviousActiveDayLoaded(),
    ensurePreviousSnapshotLoaded(snapshot),
  ])
  if (seq !== loadSeq) return

  // 先写入当天快照，确保趋势/热力图数据是最新的
  await saveTodaySnapshot(seq, snapshot)
  if (seq !== loadSeq) return

  try {
    const data = await getHistoricalStatistics(snapshot)
    if (seq !== loadSeq) return
    historicalData.value = [...data].reverse()
  } catch (error) {
    console.error("加载历史数据失败:", error)
  }
}

export function useHistoryData(): {
  historicalData: typeof historicalData
  createdChange: ComputedRef<number | null>
  modifiedChange: ComputedRef<number | null>
  notesChange: ComputedRef<number | null>
  wordsChange: ComputedRef<number | null>
  loadHistoricalData: () => Promise<void>
} {
  return {
    historicalData,
    createdChange,
    modifiedChange,
    notesChange,
    wordsChange,
    loadHistoricalData,
  }
}
