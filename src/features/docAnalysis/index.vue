<!-- 文档分析功能 - Dock 侧边栏主面板，含统计/列表/排版三 Tab -->
<template>
  <div class="doc-analysis-panel">
    <!-- 顶栏：主 Tab 切换 + 浮动窗口 / 设置 / 分析动作 -->
    <PanelHeader
      :active-tab="activeTab"
      :stats-loading="statsLoading"
      :is-floating="isFloating"
      :i18n="i18n"
      @update:active-tab="(v) => activeTab = v"
      @analyze="handleAnalyze"
      @open-settings="settingsVisible = true"
      @open-floating="openFloatingWindow"
    />

    <!-- 过滤栏：常驻搜索行 + 可折叠高级筛选 -->
    <FilterBar
      :options="filterOptions"
      :notebooks="notebooks"
      :is-querying="queryState.status === 'loading'"
      :i18n="i18n"
      @query="handleQuery"
      @reset="handleReset"
    />

    <!-- 统计面板 -->
    <div
      v-show="activeTab === 'stats'"
      class="tab-panel"
    >
      <StatsOverview
        :stats="docStats"
        :has-analyzed="hasAnalyzed"
        :stale="statsStale"
        :partial="statsPartial"
        :list-filters-active="hasListFilters"
        :active-filter="statsFilter"
        :depth-stats="depthStats"
        :effective-duplicate-groups="effectiveDuplicateGroups"
        :health-settings="healthSettings"
        :hide-zero="viewSettings.hideZero"
        :i18n="i18n"
        @selectCategory="handleSelectCategory"
        @selectBookmark="handleSelectBookmark"
        @selectPlatform="handleSelectPlatform"
        @selectDepth="handleSelectDepth"
      />
    </div>

    <!-- 文档列表面板 -->
    <DocListView
      v-show="activeTab === 'list'"
      :query-state="queryState"
      :filter-options="filterOptions"
      :stats-filter="statsFilter"
      :active-platform-filter="activePlatformFilter"
      :active-platform-name="activePlatformName"
      :visible-platforms="visiblePlatforms"
      :platform-unpublished-counts="platformUnpublishedCounts"
      :i18n="i18n"
      @open="openDoc"
      @attrs="handleShowAttrs"
      @sort-change="handleSortChange"
      @toggle-sort-order="toggleSortOrder"
      @clear-stats-filter="clearStatsFilter"
      @select-platform="handlePlatformFilter"
    />

    <!-- 发布面板 -->
    <div
      v-show="activeTab === 'publish'"
      class="tab-panel publish-tab-panel"
    >
      <PublishPanel
        :plugin="props.plugin"
        :doc-id="publishDocId"
        :i18n="i18n"
      />
    </div>

    <!-- 属性面板 -->
    <AttrsPanel
      :visible="attrsPanelVisible"
      :doc-id="attrsPanelDocId"
      :attrs="attrsData"
      :loading="attrsLoading"
      :error="attrsError"
      :i18n="i18n"
      @close="handleCloseAttrs"
      @changed="handleAttrsChanged"
      @publish="handlePublishDoc"
    />

    <!-- 统一设置弹窗（齿轮打开；健康度/排除/平台/查询默认统一保存） -->
    <SettingsPanel
      :visible="settingsVisible"
      :health-settings="healthSettings"
      :duplicate-name-filter="duplicateNameFilter"
      :view-settings="viewSettings"
      :platforms="PLATFORM_META"
      :filter-options="filterOptions"
      :notebooks="notebooks"
      :stats="docStats"
      :saving="settingsSaving"
      :i18n="i18n"
      @close="settingsVisible = false"
      @saved="handleSettingsSaved"
    />
  </div>
</template>

<script setup lang="ts">
import type { Plugin } from "siyuan"
import type {
  DocI18n,
  DocTabKey,
  SettingsDraft,
  ViewSettings,
} from "./types/index"
import {
  getFrontend,
} from "siyuan"
import {
  computed,
  onMounted,
  ref,
} from "vue"
import AttrsPanel from "./components/AttrsPanel/index.vue"
import DocListView from "./components/DocListView/index.vue"
import FilterBar from "./components/FilterBar/index.vue"
import PanelHeader from "./components/PanelHeader/index.vue"
import PublishPanel from "./components/PublishPanel/index.vue"
import SettingsPanel from "./components/SettingsPanel/index.vue"
import StatsOverview from "./components/StatsView/index.vue"
import { PLATFORM_META } from "./composables/platformMeta"
import { useAttrsPanel } from "./composables/useAttrsPanel"
import { useDocAnalysis } from "./composables/useDocAnalysis"
import { useSettingsPersist } from "./composables/useSettingsPersist"
import {
  DEFAULT_FILTER_OPTIONS,
  DEFAULT_VIEW_SETTINGS,
} from "./types/index"

interface Props {
  /** docAnalysis 分片 i18n（index.ts 传入 plugin.i18n.docAnalysis，扁平键值） */
  i18n: DocI18n
  plugin: Plugin
}

const props = defineProps<Props>()

/** 当前是否运行在独立浮动窗口中（思源 getFrontend()：desktop=主窗口 / desktop-window=新窗口） */
const isFloating = computed(() => {
  try {
    return getFrontend() === "desktop-window"
  } catch {
    return false
  }
})

/** 打开独立浮动窗口：经 __docAnalysis 挂载的 Manager 调度 */
const openFloatingWindow = () => {
  const manager = (props.plugin as any).__docAnalysis as
    | { openFloating: () => void }
    | undefined
  if (!manager) return
  void manager.openFloating()
}

const {
  notebooks,
  queryState,
  filterOptions,
  docStats,
  depthStats,
  statsLoading,
  hasAnalyzed,
  statsStale,
  statsPartial,
  statsFilter,
  effectiveDuplicateGroups,
  duplicateNameFilter,
  healthSettings,
  loadHealthSettings,
  saveHealthSettings,
  loadNotebooks,
  loadSavedOptions,
  saveOptions,
  loadDuplicateNameFilter,
  saveDuplicateNameFilter,
  queryDocs,
  analyzeDocStats,
  queryByStatsCategory,
  queryByBookmark,
  queryByMissingPlatform,
  queryByPlatformPublished,
  openDoc,
  updateSort,
  resetQueryState,
  loadPlatformMeta,
  savePlatformMeta,
  platformUnpublishedCounts,
  loadViewSettings,
  saveViewSettings,
} = useDocAnalysis(props.plugin)

/** 非隐藏平台（过滤栏显示用） */
const visiblePlatforms = computed(() => PLATFORM_META.value.filter((p) => !p.hidden))

/** 当前是否有只作用于列表的搜索条件；统计只按笔记本与设置口径计算 */
const hasListFilters = computed(() => {
  const options = filterOptions
  return Boolean(
    options.titleKeyword.trim()
    || options.contentKeyword.trim()
    || options.bookmarkName.trim()
    || options.wordCountMin > 0
    || options.wordCountMax > 0,
  )
})

const settingsVisible = ref(false)
/** 统一设置保存中：阻止重复提交，成功前保持弹窗打开 */
const settingsSaving = ref(false)

/** 视图偏好（隐藏零值等，由设置弹窗统一保存） */
const viewSettings = ref<ViewSettings>({ ...DEFAULT_VIEW_SETTINGS })

/** 统一设置持久化编排（SQL 层配置变化时自动重新分析） */
const { persistSettings } = useSettingsPersist({
  filterOptions,
  healthSettings,
  duplicateNameFilter,
  viewSettings,
  hasAnalyzed,
  getPlatforms: () => PLATFORM_META.value,
  saveOptions,
  saveViewSettings,
  savePlatformMeta,
  saveHealthSettings,
  saveDuplicateNameFilter,
  analyze: analyzeDocStats,
})

async function handleSettingsSaved(draft: SettingsDraft) {
  if (settingsSaving.value) return
  settingsSaving.value = true
  try {
    if (await persistSettings(draft)) settingsVisible.value = false
  } finally {
    settingsSaving.value = false
  }
}

/** 当前选中的平台过滤 */
const activePlatformFilter = ref("")

/** 当前列表结果的来源；用于数据写入后按原语义刷新，而不是猜成普通查询 */
type ListContext =
  | { kind: "plain" }
  | { kind: "stats", category: string }
  | { kind: "bookmark", value: string }
  | { kind: "platform-missing", matcher: string }
  | { kind: "platform-published", platformId: string }

const listContext = ref<ListContext | null>(null)

/** 当前过滤平台的显示名称 */
const activePlatformName = computed(() => {
  const meta = PLATFORM_META.value.find((p) => p.id === activePlatformFilter.value)
  return meta ? meta.name : activePlatformFilter.value
})

/** 切换平台过滤：点击显示该平台未发布的文档（列表 Tab 内调用，无需再切 Tab） */
function handlePlatformFilter(matcher: string) {
  if (activePlatformFilter.value === matcher) {
    activePlatformFilter.value = ""
    listContext.value = null
    // 清除过滤时同步重置列表结果，保持 chip 高亮与列表数据一致
    resetQueryState()
    return
  }
  activePlatformFilter.value = matcher
  listContext.value = { kind: "platform-missing", matcher }
  queryByMissingPlatform(matcher)
}

// Tab 切换
const activeTab = ref<DocTabKey>("stats")

// 发布面板状态
const publishDocId = ref<string | undefined>(undefined)

function handlePublishDoc(docId: string) {
  publishDocId.value = docId
  activeTab.value = "publish"
  // 关闭属性弹窗，避免全屏遮罩盖住发布面板
  handleCloseAttrs()
}

// 属性面板（打开/关闭/刷新与在途令牌由 useAttrsPanel 管理）
const {
  visible: attrsPanelVisible,
  docId: attrsPanelDocId,
  attrs: attrsData,
  loading: attrsLoading,
  error: attrsError,
  show: handleShowAttrs,
  close: handleCloseAttrs,
  refresh: handleRefreshAttrs,
} = useAttrsPanel(props.i18n.loadAttrsFailed)

/** 执行查询 */
function handleQuery() {
  statsFilter.value = ""
  activePlatformFilter.value = ""
  listContext.value = { kind: "plain" }
  queryDocs()
  activeTab.value = "list"
}

/** 执行分析 */
function handleAnalyze() {
  analyzeDocStats()
  activeTab.value = "stats"
}

/** 点击统计卡片 */
function handleSelectCategory(category: string) {
  activePlatformFilter.value = ""
  listContext.value = statsFilter.value === category ? null : { kind: "stats", category }
  queryByStatsCategory(category)
  activeTab.value = "list"
}

/** 点击深度柱状图 */
function handleSelectDepth(depth: number) {
  const category = `depth_${depth}`
  activePlatformFilter.value = ""
  listContext.value = statsFilter.value === category ? null : { kind: "stats", category }
  queryByStatsCategory(category)
  activeTab.value = "list"
}

/** 点击发布状态分区的平台分布行：查询已发布到该平台的文档 */
function handleSelectPlatform(platformId: string) {
  activePlatformFilter.value = ""
  listContext.value = { kind: "platform-published", platformId }
  queryByPlatformPublished(platformId)
  activeTab.value = "list"
}

/** 点击书签分布行：查询带该书签的文档，并切换到列表查看 */
function handleSelectBookmark(value: string) {
  activePlatformFilter.value = ""
  listContext.value = { kind: "bookmark", value }
  void queryByBookmark(value)
  activeTab.value = "list"
}

/** 重置统计下钻/平台过滤上下文并清空列表结果（不改持久化的重名排除设置） */
function resetStatsState() {
  statsFilter.value = ""
  activePlatformFilter.value = ""
  listContext.value = null
  resetQueryState()
}

/** 清除统计过滤 */
function clearStatsFilter() {
  resetStatsState()
}

/** 一键清空所有过滤条件 */
function handleReset() {
  Object.assign(filterOptions, DEFAULT_FILTER_OPTIONS)
  activePlatformFilter.value = ""
  resetStatsState()
}

/** 排序字段变更（来自 DocListView 转发） */
function handleSortChange(field: string) {
  updateSort(field, filterOptions.sortOrder)
}

/** 切换排序方向 */
function toggleSortOrder() {
  const newOrder = filterOptions.sortOrder === "asc" ? "desc" : "asc"
  updateSort(filterOptions.sortField, newOrder)
}

/**
 * 属性写入成功（如标记/取消发布）后，属性、列表与已分析的统计都需要重新取数；
 * 保留当前下钻/平台过滤语义，避免把用户正在看的列表重置成未筛选状态。
 */
async function handleAttrsChanged() {
  handleRefreshAttrs()
  if (hasAnalyzed.value) await analyzeDocStats()
  if (!queryState.hasQueried) return

  const context = listContext.value
  if (!context) return
  switch (context.kind) {
    case "stats":
      await queryByStatsCategory(context.category, { force: true })
      break
    case "bookmark":
      await queryByBookmark(context.value)
      break
    case "platform-missing":
      await queryByMissingPlatform(context.matcher)
      break
    case "platform-published":
      await queryByPlatformPublished(context.platformId)
      break
    case "plain":
      await queryDocs()
      break
  }
}

onMounted(async () => {
  await loadPlatformMeta()
  await loadNotebooks()
  await loadSavedOptions()
  await loadDuplicateNameFilter()
  await loadHealthSettings()
  viewSettings.value = await loadViewSettings()
})
</script>

<style lang="scss" scoped>
@use "./styles/panel.scss";
</style>
