<!-- 数据统计主面板：Tab 切换（概览/热力图/活跃度/每日排行/趋势/分布/报告/里程碑） -->
<template>
  <div class="statistics-panel">
    <!-- 顶部操作栏 -->
    <StatisticsHeader
      :loading="loading"
      :last-update-time="lastUpdateTime"
      :storage-paths="storagePaths"
      :auto-refresh-interval="autoRefreshInterval"
      :i18n="i18n"
      @refresh="handleRefresh"
      @autoRefreshChange="handleAutoRefreshChange"
    />

    <!-- 统计数据加载失败提示（保留旧数据，可重试） -->
    <Message
      v-if="statsError"
      severity="error"
      class="statistics-load-error"
    >
      <div class="statistics-load-error__content">
        <!-- 文案："统计数据加载失败" -->
        <span>{{ i18n.loadError }}</span>
        <!-- 文案："重试" -->
        <Button
          size="xsmall"
          variant="ghost"
          icon="refresh"
          @click="handleRefresh"
        >
          {{ i18n.retry }}
        </Button>
      </div>
    </Message>

    <!-- 历史快照写盘失败提示（不阻断其他统计展示，下次保存成功后自动消失） -->
    <Message
      v-if="historySaveFailed"
      severity="warn"
      class="statistics-load-error"
    >
      {{ i18n.historySaveFailed }}
    </Message>

    <!-- Tab 栏 -->
    <div class="tab-bar">
      <button
        v-for="tab in TAB_CONFIGS"
        :key="tab.id"
        class="tab-item"
        :class="{ active: activeTab === tab.id }"
        @click="activeTab = tab.id"
      >
        {{ i18n[tab.labelKey] }}
        <span
          v-if="tab.id === 'milestones' && stats"
          class="tab-badge"
        >{{ milestonesAchievedCount }}</span>
      </button>
    </div>

    <!-- 加载状态 -->
    <div
      v-if="loading && !stats"
      class="loading-wrapper"
    >
      <Loader />
    </div>

    <!-- 主要内容：各 Tab 入口容器 -->
    <div
      v-else-if="stats"
      class="statistics-content"
    >
      <OverviewTab
        v-show="activeTab === 'overview'"
        v-model="viewMode"
        v-model:day-range="dayRange"
        v-model:month-year-range="monthYearRange"
        v-model:selected-year="selectedYear"
        :stats="stats"
        :changes="{
          createdChange,
          modifiedChange,
          notesChange,
          wordsChange,
        }"
        :period-avg-words="periodAvgWords"
        :queries="overviewQueries"
        :i18n="i18n"
      />

      <HeatmapTab
        v-show="activeTab === 'heatmap'"
        :stats="stats"
        :queries="heatmapQueries"
        :i18n="i18n"
      />

      <ActivityTab
        v-show="activeTab === 'activity'"
        :get-notebook-activity-trend="getNotebookActivityTrend"
        :i18n="i18n"
      />

      <DailyRankingTab
        v-show="activeTab === 'dailyRanking'"
        :active="activeTab === 'dailyRanking'"
        :get-daily-rankings="getDailyNotebookRankings"
        :i18n="i18n"
      />

      <TrendTab
        v-show="activeTab === 'trend'"
        :historical-data="historicalData"
        :get-trend-prediction="getTrendPrediction"
        :i18n="i18n"
      />

      <DistributionTab
        v-show="activeTab === 'notebookDistribution'"
        :active="activeTab === 'notebookDistribution'"
        :i18n="i18n"
      />

      <ReportTab
        v-show="activeTab === 'report'"
        :get-report-data="getReportData"
        :get-comparison-data="getComparisonData"
        :i18n="i18n"
      />

      <MilestonesTab
        v-show="activeTab === 'milestones'"
        :plugin="plugin"
        :stats="stats"
        :i18n="i18n"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import type { Plugin } from "siyuan"
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from "vue"
import Loader from "@/components/Loader.vue"
import Button from "@/components/Button.vue"
import Message from "@/components/Message.vue"
import { getDockPreloadState } from "@/utils/dockPreload"
import { runLoggedOperation } from "@/utils/operationLog"
import { resolvePluginDataDirSync } from "@/utils/pluginDataDir"
import ActivityTab from "./components/NotebookActivity/index.vue"
import DailyRankingTab from "./components/DailyRanking/index.vue"
import DistributionTab from "./components/NotebookDistribution/index.vue"
import HeatmapTab from "./components/heatmap/index.vue"
import MilestonesTab from "./components/milestones/index.vue"
import OverviewTab from "./components/overview/index.vue"
import ReportTab from "./components/report/index.vue"
import TrendTab from "./components/trend/index.vue"
import StatisticsHeader from "./components/common/StatisticsHeader.vue"
import { useHistoryData } from "./composables/useHistoryData"
import { useMilestoneStorage } from "./composables/useMilestoneStorage"
import { useStatistics, withStatisticsLoading } from "./composables/useStatistics"
import { refreshAllStatistics } from "./composables/useRefreshCoordinator"
import {
  getDateChangedDocs,
  getDateRangeChangeStats,
  getDeletedDocs,
  getDeletedDocsInRange,
  getRecentUpdatedDocs,
} from "./queries/docChangeStats"
import {
  getHeatmapActivityData,
  getHeatmapDailyDetail,
} from "./queries/heatmapStats"
import {
  getDailyNotebookRankings,
  getNotebookActivityTrend,
} from "./queries"
import {
  getComparisonData,
  getReportData,
  getTrendPrediction,
} from "./queries/reportStats"
import { MILESTONE_FIELD_MAP, MILESTONE_TYPES } from "./types/milestoneRules"
import {
  DEFAULT_STATISTICS_SETTINGS,
  STATISTICS_STORAGE_KEYS,
  StatisticsStorage,
  type StatisticsSettings,
} from "./types/storage"
import { countMilestonesReached } from "./utils/milestones"

interface Props {
  plugin: Plugin
  onAutoRefreshChange?: (settings: StatisticsSettings) => void
  i18n?: Record<string, any>
}

const props = defineProps<Props>()

const i18n = computed(() => props.i18n || {})

const TAB_CONFIGS = [
  {
    id: 'overview',
    labelKey: 'tabOverview',
  },
  {
    id: 'heatmap',
    labelKey: 'activityHeatmap',
  },
  {
    id: 'activity',
    labelKey: 'notebookActivity',
  },
  {
    id: 'dailyRanking',
    labelKey: 'dailyRankingTab',
  },
  {
    id: 'trend',
    labelKey: 'trendTab',
  },
  {
    id: 'notebookDistribution',
    labelKey: 'notebookDistributionTab',
  },
  {
    id: 'report',
    labelKey: 'reportTab',
  },
  {
    id: 'milestones',
    labelKey: 'milestones',
  },
] as const

type TabId = typeof TAB_CONFIGS[number]['id']

const activeTab = ref<TabId>("overview")

const {
  loading,
  stats,
  statsError,
  lastUpdateTime,
  viewMode,
  dayRange,
  monthYearRange,
  selectedYear,
  periodAvgWords,
  refreshPeriodOnly,
} = useStatistics()

// 面板共享的存储实例（历史快照/自动刷新设置读写共用）
const statisticsStorage = new StatisticsStorage(props.plugin)

const {
  historicalData,
  historySaveFailed,
  createdChange,
  modifiedChange,
  notesChange,
  wordsChange,
  loadHistoricalData,
} = useHistoryData()

// 里程碑自定义规则：与编辑弹窗共享同一份 composable 状态
const { customRules, initMilestoneStorage } = useMilestoneStorage()

const milestonesAchievedCount = computed(() => {
  const s = stats.value
  if (!s) return 0
  return MILESTONE_TYPES.reduce((sum, mt) => {
    const val = Number(s[MILESTONE_FIELD_MAP[mt.key]] ?? 0)
    return sum + countMilestonesReached(mt.key, val, customRules.value)
  }, 0)
})

// 下发给子入口的查询函数聚合对象
const overviewQueries = {
  getDateChangedDocs,
  getDateRangeChangeStats,
  getRecentUpdatedDocs,
  getDeletedDocs,
  getDeletedDocsInRange,
}

const heatmapQueries = {
  getHeatmapActivityData,
  getHeatmapDailyDetail,
}

const storagePaths = computed(() => {
  const key = STATISTICS_STORAGE_KEYS.HISTORY
  // 统一走插件数据目录解析（JSON 槽落盘无扩展名）
  const baseDir = resolvePluginDataDirSync(props.plugin)
  return [
    {
      key,
      desc: i18n.value.historyStorageDesc,
      path: baseDir ? `${baseDir}/${key}` : `data/storage/petal/${props.plugin.name}/${key}`,
    },
  ]
})

// ============================================================
// 定时自动刷新
// ============================================================

/** 当前自动刷新间隔（分钟，0 = 关闭），Header 下拉绑定值 */
const autoRefreshInterval = ref(0)

/** 启动时读取持久化设置：启用则立即应用定时器（加载起点在面板挂载，而非设置面板） */
async function initAutoRefresh(): Promise<void> {
  try {
    const settings = await statisticsStorage.loadSettings()
    autoRefreshInterval.value = settings.autoRefreshEnabled
      ? settings.refreshInterval
      : 0
    props.onAutoRefreshChange?.(settings)
  } catch (error) {
    console.error("加载统计自动刷新设置失败:", error)
  }
}

/** Header 下拉变更：interval 0 = 关闭，否则按分钟启动定时器 */
function handleAutoRefreshChange(interval: number): void {
  const settings: StatisticsSettings = {
    autoRefreshEnabled: interval > 0,
    refreshInterval: interval > 0 ? interval : DEFAULT_STATISTICS_SETTINGS.refreshInterval,
  }
  autoRefreshInterval.value = interval
  statisticsStorage
    .saveSettings(settings)
    .catch((error) => {
      console.error("保存统计自动刷新设置失败:", error)
    })
  props.onAutoRefreshChange?.(settings)
}

// 切换视图模式/时间范围时只重查时段统计（柱状图），避免重跑全量统计导致卡顿
watch([viewMode, dayRange, monthYearRange, selectedYear], async () => {
  try {
    await withStatisticsLoading(() => refreshPeriodOnly())
  } catch (error) {
    console.error("刷新时段统计失败:", error)
    statsError.value = error instanceof Error ? error.message : String(error)
  }
})

/**
 * 手动/兜底全量刷新：统一走协调器（核心统计 + 历史快照 + 广播自加载 Tab）。
 * `log` 仅在用户显式刷新时开启；面板启动兜底刷新与定时自动刷新不写操作日志。
 */
async function refreshData(options: { log?: boolean } = {}): Promise<void> {
  try {
    if (options.log) {
      await runLoggedOperation({
        module: "statistics",
        action: "stats.refresh",
        title: i18n.value.logRefresh,
      }, () => refreshAllStatistics(), {
        classifyResult: () => ({
          facts: [
            { label: i18n.value.logFactDays, value: String(stats.value?.dailyStats.length ?? 0) },
            { label: i18n.value.logFactHistory, value: String(historicalData.value.length) },
          ],
        }),
        classifyError: () => ({ error: i18n.value.logRefreshFailed || i18n.value.loadError }),
      })
    } else {
      await refreshAllStatistics()
    }
  } catch (error) {
    console.error("刷新统计数据失败:", error)
    statsError.value = error instanceof Error ? error.message : String(error)
  }
}

/** 用户显式全量刷新（头部刷新按钮 / 错误重试） */
async function handleRefresh(): Promise<void> {
  await refreshData({ log: true })
}

// 预载等待用 watcher：提升至组件作用域，卸载时必须停止（否则刷新失败时 watcher 泄露）
let preloadStopWatch: (() => void) | null = null
let unmounted = false

onMounted(async () => {
  const preloadState = getDockPreloadState("statistics")
  // 先建 watcher 再 await：避免等待期间卸载导致订阅在卸载后才注册而泄漏
  if (preloadState === "loading") {
    preloadStopWatch = watch(stats, async (s) => {
      if (!s) return
      preloadStopWatch?.()
      preloadStopWatch = null
      try {
        await loadHistoricalData()
      } catch (error) {
        console.error("加载历史数据失败:", error)
        statsError.value = error instanceof Error ? error.message : String(error)
      }
    })
  }

  await initMilestoneStorage(props.plugin)
  if (unmounted) return

  // 启动预载由 dockPreload 注册表统一执行（Dock init 懒加载，启动时不触发 onMounted）：
  // - ready → 仅补历史数据，避免重复全量刷新
  // - loading → 等待数据到达后补历史
  // - idle/error → 兜底全量刷新
  if (preloadState === "ready") {
    try {
      await loadHistoricalData()
    } catch (error) {
      console.error("加载历史数据失败:", error)
      statsError.value = error instanceof Error ? error.message : String(error)
    }
  } else if (preloadState !== "loading") {
    await refreshData()
  }
  if (unmounted) return
  await initAutoRefresh()
})

onBeforeUnmount(() => {
  unmounted = true
  preloadStopWatch?.()
  preloadStopWatch = null
})
</script>

<style scoped lang="scss">
@use "./styles/panel.scss";
</style>
