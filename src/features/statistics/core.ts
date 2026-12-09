// 统计功能核心：Statistics 类（注册 Dock 面板、绑定事件、预载注册、定时/手动刷新）
import { Plugin } from "siyuan"
import {
  registerDockPreload,
  refreshDockPreload,
} from "@/utils/dockPreload"
import { emitCustomEvent } from "@/utils/eventBus"
import {
  createVueDockApp,
  type DockAppHandle,
} from "@/utils/vueAppHelper"
import { TimerRegistry, type TimerHandle } from "@/utils/timerRegistry"
import {
  resetStatisticsState,
} from "./composables/useStatistics"
import { refreshAllStatistics } from "./composables/useRefreshCoordinator"
import {
  resetHistoryState,
  setHistoryStorage,
} from "./composables/useHistoryData"
import { resetMilestoneStorage } from "./composables/useMilestoneStorage"
import StatisticsPanel from "./index.vue"
import {
  StatisticsStorage,
  type StatisticsSettings,
} from "./types/storage"

export class Statistics {
  private plugin: Plugin
  private handleOpenStatistics: (() => void) | null = null
  private readonly timers = new TimerRegistry()
  private refreshTimer: TimerHandle | null = null
  private dockHandle: DockAppHandle | null = null

  constructor(plugin: Plugin) {
    this.plugin = plugin
  }

  /** 应用自动刷新设置：开启则按间隔启动定时器，关闭则停止（由 Vue 面板变更设置时调用） */
  applyAutoRefresh(settings: StatisticsSettings): void {
    this.timers.clear(this.refreshTimer)
    this.refreshTimer = null
    if (settings.autoRefreshEnabled && settings.refreshInterval > 0) {
      this.refreshTimer = this.timers.setInterval(() => {
        void this.manualRefresh().catch((error) => {
          console.error("统计定时刷新失败:", error)
        })
      }, settings.refreshInterval * 60 * 1000)
    }
  }

  init(): void {
    // 注册启动预载（由插件启动链路 runAllDockPreloads 统一执行）。
    // labels 从 plugin.i18n.statistics 提取：启动预载时面板未挂载，无法从 props 取 i18n
    const pluginI18n = (this.plugin.i18n as Record<string, any>) || {}
    const i18n = pluginI18n.statistics || pluginI18n
    // 历史快照需要存储实例；面板未挂载时（启动预载/定时刷新）也要能落盘
    setHistoryStorage(new StatisticsStorage(this.plugin))
    registerDockPreload({
      id: "statistics",
      icon: "mdi:chart-bar",
      labels: {
        refreshing: i18n.statusRefreshing,
        done: i18n.statusRefreshDone,
        failed: i18n.statusRefreshFailed,
      },
      // 预载/定时/手动统一走全量协调器，保证历史快照与自加载 Tab 同步刷新
      refresh: refreshAllStatistics,
    })
    this.registerDock()
    this.bindEvents()
    // 启动即恢复自动刷新设置：不必打开一次面板才生效
    void this.restoreAutoRefresh()
  }

  /** 读取持久化的自动刷新设置并启动定时器（失败时保持关闭） */
  private async restoreAutoRefresh(): Promise<void> {
    try {
      const settings = await new StatisticsStorage(this.plugin).loadSettings()
      this.applyAutoRefresh(settings)
    } catch (error) {
      console.error("加载统计自动刷新设置失败:", error)
    }
  }

  private bindEvents(): void {
    this.handleOpenStatistics = () => {
      emitCustomEvent("dock-click", { dockId: "statistics-dock" })
    }
    window.addEventListener("openStatistics", this.handleOpenStatistics)
  }

  private registerDock(): void {
    // 取 statistics 分片，使组件内可用扁平键（i18n.wordsUnit 等）访问
    const pluginI18n = (this.plugin.i18n as Record<string, any>) || {}
    const i18n = pluginI18n.statistics || pluginI18n
    this.dockHandle = createVueDockApp(this.plugin, StatisticsPanel, {
      position: "RightBottom",
      width: 350,
      icon: "iconDatabase",
      title: i18n.title,
      type: "statistics-dock",
      i18n,
      extraProps: {
        onAutoRefreshChange: (settings: StatisticsSettings) => {
          this.applyAutoRefresh(settings)
        },
      },
    })
  }

  async manualRefresh(): Promise<void> {
    // 统一走 dockPreload 刷新入口：带状态栏三态提示与 loading 防重
    await refreshDockPreload("statistics")
  }

  destroy(): void {
    if (this.handleOpenStatistics) {
      window.removeEventListener("openStatistics", this.handleOpenStatistics)
      this.handleOpenStatistics = null
    }
    this.timers.clearAll()
    this.refreshTimer = null
    this.dockHandle?.unmount()
    this.dockHandle = null
    // 释放模块级单例，避免插件重载后持有旧 Plugin / 旧数据
    resetStatisticsState()
    resetHistoryState()
    resetMilestoneStorage()
  }
}
