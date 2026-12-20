// 统计数据模块级单例状态：core 启动预载与 Dock 面板共享同一份数据
import type {
  ComputedRef,
  Ref,
} from "vue"
import type {
  StatisticsData,
  StatsOptions,
  StatsViewMode,
} from "../types"
import {
  computed,
  ref,
} from "vue"
import { getPeriodStats, getStatistics } from "../queries"

const loading = ref(false)
/** 正在进行的异步统计任务数：多个任务重叠时，最后一个结束才关闭 loading */
let loadingTaskCount = 0
const stats = ref<StatisticsData | null>(null)
const lastUpdateTime = ref("")
const statsError = ref<string | null>(null)
const viewMode = ref<StatsViewMode>("day")
const dayRange = ref<7 | 15 | 30 | 90 | 180 | 365>(7)
const monthYearRange = ref<1 | 2 | 3>(1)
const selectedYear = ref<number>(new Date().getFullYear())

const periodAvgWords = computed(() => {
  const dailyStats = stats.value?.dailyStats
  if (!dailyStats || dailyStats.length === 0) return 0
  const totalWords = dailyStats.reduce((sum, item) => sum + item.words, 0)
  return Math.round(totalWords / dailyStats.length)
})

function currentOptions(): StatsOptions {
  return {
    dayRange: dayRange.value,
    monthYearRange: monthYearRange.value,
    selectedYear: selectedYear.value,
  }
}

/**
 * 请求版本号：全量与时段刷新共用。
 * 每次发起请求自增，应用结果前校验，防止旧响应覆盖新结果（如双击刷新、
 * 全量刷新与视图切换的时段刷新交错）。
 */
let statsVersion = 0

/**
 * 全量刷新：core 启动预载、手动刷新、定时刷新共用入口。
 * 失败时保留旧 stats，仅记录 statsError 并向上抛出（供 dockPreload 标记失败态）。
 * 并发防重由 dockPreload 注册表 state（loading）承担，此处仅维护面板 UI 的 loading
 */
export async function refreshStatisticsData(): Promise<void> {
  const seq = ++statsVersion
  statsError.value = null
  try {
    const next = await getStatistics(viewMode.value, currentOptions())
    if (seq !== statsVersion) return
    stats.value = next
    lastUpdateTime.value = new Date().toLocaleString("zh-CN")
  } catch (error) {
    if (seq !== statsVersion) return
    console.error("刷新统计数据失败:", error)
    statsError.value = error instanceof Error ? error.message : String(error)
    throw error
  }
}

// 仅刷新时段统计（柱状图数据）：切换时间范围时避免重跑全量统计
export async function refreshPeriodStatistics(): Promise<void> {
  if (!stats.value) return
  const seq = ++statsVersion
  try {
    const period = await getPeriodStats(viewMode.value, currentOptions())
    if (seq !== statsVersion) return
    stats.value = {
      ...stats.value,
      ...period,
    }
    statsError.value = null
  } catch (error) {
    if (seq !== statsVersion) return
    console.error("刷新时段统计失败:", error)
    statsError.value = error instanceof Error ? error.message : String(error)
    throw error
  }
}

/**
 * 以引用计数方式包裹刷新任务：任务重叠（如全量刷新未结束时切换时段）时，
 * 先结束的任务不会把仍在进行的任务对应的 loading 提前关掉。
 */
export async function withStatisticsLoading<T>(task: () => Promise<T>): Promise<T> {
  loadingTaskCount++
  loading.value = true
  try {
    return await task()
  } finally {
    loadingTaskCount = Math.max(0, loadingTaskCount - 1)
    loading.value = loadingTaskCount > 0
  }
}

/** 插件卸载时重置模块级状态，避免跨插件实例残留旧数据 */
export function resetStatisticsState(): void {
  statsVersion++
  loadingTaskCount = 0
  loading.value = false
  stats.value = null
  statsError.value = null
  lastUpdateTime.value = ""
}

/** 供历史快照等协作模块读取当前统计数据（不暴露可变 ref） */
export function getCurrentStats(): StatisticsData | null {
  return stats.value
}

export function useStatistics(): {
  loading: Ref<boolean>
  stats: Ref<StatisticsData | null>
  statsError: Ref<string | null>
  lastUpdateTime: Ref<string>
  viewMode: Ref<StatsViewMode>
  dayRange: Ref<7 | 15 | 30 | 90 | 180 | 365>
  monthYearRange: Ref<1 | 2 | 3>
  selectedYear: Ref<number>
  periodAvgWords: ComputedRef<number>
  refreshPeriodOnly: () => Promise<void>
} {
  return {
    loading,
    stats,
    statsError,
    lastUpdateTime,
    viewMode,
    dayRange,
    monthYearRange,
    selectedYear,
    periodAvgWords,
    refreshPeriodOnly: refreshPeriodStatistics,
  }
}
