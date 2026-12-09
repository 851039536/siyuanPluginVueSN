// 全量刷新协调器：核心统计 → 历史快照 → 广播自加载 Tab。
// 面板手动刷新与定时刷新共用同一入口，避免两条路径语义不一致（定时刷新只刷核心统计）。

import {
  refreshStatisticsData,
  useStatistics,
} from "./useStatistics"
import { loadHistoricalData } from "./useHistoryData"
import { notifyStatisticsRefresh } from "./useStatisticsRefresh"
import { clearReportCache } from "../queries/reportStats"

/**
 * 全量刷新统计面板所需数据。
 * 核心统计失败时直接抛出（由调用方显示错误），历史快照不落盘。
 */
export async function refreshAllStatistics(): Promise<void> {
  const { loading } = useStatistics()
  loading.value = true
  try {
    // 报告缓存以会话为界：全量刷新时失效，避免展示刷新前的旧报告
    clearReportCache()
    await refreshStatisticsData()
    await loadHistoricalData()
    notifyStatisticsRefresh()
  } finally {
    loading.value = false
  }
}
