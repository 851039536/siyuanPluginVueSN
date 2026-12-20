/**
 * 统计模块存储管理
 * 使用 PluginStorage 统一存储模式
 */
import type { Plugin } from "siyuan"
import type { HistoricalDataItem } from "./index"
import { PluginStorage } from "@/utils/pluginStorage"

/** 存储键常量 */
export const STATISTICS_STORAGE_KEYS = {
  HISTORY: "statistics-history",
  SETTINGS: "statistics-settings",
} as const

/** K 线图支持的指标（仅累计型指标具备开盘/收盘语义） */
export const KLINE_METRICS = ["totalWords", "totalNotes"] as const
export type KLineMetric = typeof KLINE_METRICS[number]

/**
 * 单指标日内采样：
 * open = 当日首次快照值，high/low = 期间采样包络；
 * close 即快照主体的最新值，不重复存储
 */
export interface OhlcSample {
  open: number
  high: number
  low: number
}

/** 历史快照映射：日期键（YYYY-MM-DD）→ 当日快照 */
export type HistorySnapshotMap = Record<string, HistoricalDataItem>

/** 统计面板设置 */
export interface StatisticsSettings {
  /** 是否开启定时自动刷新 */
  autoRefreshEnabled: boolean
  /** 自动刷新间隔（分钟） */
  refreshInterval: number
}

/** 统计设置默认值：默认关闭自动刷新，间隔 30 分钟 */
export const DEFAULT_STATISTICS_SETTINGS: StatisticsSettings = {
  autoRefreshEnabled: false,
  refreshInterval: 30,
}

/** 界面可选的刷新间隔（分钟），与 StatisticsHeader 下拉选项一致 */
export const REFRESH_INTERVAL_VALUES = [1, 5, 10, 30, 60, 120, 360] as const

/**
 * 归一化设置：只接受布尔开关与白名单内的间隔，其余（损坏/旧数据）回退默认值。
 * 避免非法间隔被 applyAutoRefresh 当成有效值启动高频定时器。
 */
export function normalizeStatisticsSettings(raw: unknown): StatisticsSettings {
  const source = (raw && typeof raw === "object" ? raw : {}) as {
    autoRefreshEnabled?: unknown
    refreshInterval?: unknown
  }
  const enabled = source.autoRefreshEnabled === true
  const interval = typeof source.refreshInterval === "number"
    && (REFRESH_INTERVAL_VALUES as readonly number[]).includes(source.refreshInterval)
    ? source.refreshInterval
    : DEFAULT_STATISTICS_SETTINGS.refreshInterval
  return {
    autoRefreshEnabled: enabled,
    refreshInterval: interval,
  }
}

/**
 * 统计存储管理类
 */
export class StatisticsStorage {
  private storage: PluginStorage

  constructor(plugin: Plugin) {
    this.storage = new PluginStorage(plugin)
  }

  /**
   * 加载历史统计数据（非对象或损坏结构回退为空映射）
   */
  async loadHistory(): Promise<HistorySnapshotMap> {
    const data = await this.storage.load<HistorySnapshotMap>(
      STATISTICS_STORAGE_KEYS.HISTORY,
    )
    if (!data || typeof data !== "object" || Array.isArray(data)) return {}
    return data
  }

  /**
   * 保存历史统计数据；写入失败时抛错，由调用方决定记日志或提示
   */
  async saveHistory(data: HistorySnapshotMap): Promise<void> {
    const ok = await this.storage.save(STATISTICS_STORAGE_KEYS.HISTORY, data)
    if (!ok) throw new Error("保存历史统计数据失败")
  }

  /**
   * 加载统计面板设置（未保存过或字段非法时按默认值返回）
   */
  async loadSettings(): Promise<StatisticsSettings> {
    const data = await this.storage.load<unknown>(STATISTICS_STORAGE_KEYS.SETTINGS)
    return normalizeStatisticsSettings(data)
  }

  /**
   * 保存统计面板设置（写入前归一化；失败时抛错）
   */
  async saveSettings(settings: StatisticsSettings): Promise<void> {
    const normalized = normalizeStatisticsSettings(settings)
    const ok = await this.storage.save(STATISTICS_STORAGE_KEYS.SETTINGS, normalized)
    if (!ok) throw new Error("保存统计设置失败")
  }
}
