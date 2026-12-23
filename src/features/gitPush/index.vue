<!-- gitPush Git 项目管理主面板（Dock 侧栏 / 独立窗口 tab 双形态） -->
<template>
  <div
    ref="panelRootEl"
    class="git-push-panel"
  >
    <!-- 头部 -->
    <PanelHeader
      v-model:currentView="currentView"
      v-model:showPlatformMenu="showPlatformMenu"
      v-model:showAddMenu="showAddMenu"
      v-model:searchQuery="searchQuery"
      :i18n="i18n"
      :project-count="projectCount"
      :is-floating="isFloating"
      :show-project-search="currentView === 'list'"
      :progress="progressState"
      :show-command-palette="true"
      :gitea-site-url="giteaSiteUrl"
      @open-settings="openSettings"
      @open-add-project="showAddDialog = true"
      @open-scan="handleOpenScan"
      @export-for-desktop="exportForDesktop"
      @open-web="openRepoWebUrl"
      @open-floating="openFloatingWindow"
      @open-command-palette="showCommandPalette = true"
    />

    <!-- 操作聚合 Dock：全局任务与多卡片并发任务统一展示，避免用户逐卡查找 -->
    <PipelineDock
      v-if="hasDockLanes"
      :lanes="dockGlobalLanes"
      :groups="dockProjectGroups"
      :i18n="i18n"
    />

    <!-- 统计中心内部分区（项目状态 / 提交分析 / 规则检查 / 行数排行 / 代码报告同一行） -->
    <SectionTabs
      v-if="isStatisticsView"
      v-model="statisticsTab"
      class="gp-statistics-tabs"
      :items="statisticsTabItems"
      :aria-label="i18n.statsGroup"
    />

    <!-- ========== 统计中心 · 项目状态 ========== -->
    <StatsPanel
      v-if="currentView === 'stats'"
      :i18n="i18n"
      :stats="statsView"
      :audit-rows="auditRows"
      :auditing="auditing"
      :refreshing="statsRefreshing"
      :loading="statsLoading"
      :loading-progress="statsLoadProgress"
      :loaded="statsLoaded"
      :coverage="statsCoverage"
      :refreshed-at="statsRefreshedAt"
      :pipeline-lanes="statsPipelineLanes"
      @view-project="onViewProject"
      @refresh="refreshStatsData"
      @load="loadStatsData"
      @open-consistency="showConsistencyDialog = true"
    />

    <!-- ========== 统计中心 · 提交分析 / 规则检查 / 行数排行（共用容器与 git 抓取） ========== -->
    <CommitAnalysisPanel
      v-if="currentView === 'analysis'"
      :i18n="i18n"
      :active-tab="analysisSubTab"
      :projects="projects"
      :stats="analysisStats"
      :rule-check-stats="commitRuleStats"
      :analyzing="analysisAnalyzing"
      :analyzed="analysisAnalyzed"
      :analyzed-at="analysisAnalyzedAt"
      :line-analyzed-at="lineAnalyzedAt"
      :view-settings="analysisViewSettings"
      :rule-config="ruleConfig"
      :rule-check-project-id="effectiveRuleCheckProjectId"
      :project-ranking="projectLineRanking"
      :line-stats-summary="lineStatsSummary"
      :line-analyzing="lineAnalyzing"
      :line-analyzed="lineAnalyzed"
      :line-stale="lineStatsStale"
      :line-failed-count="lineFailedCount"
      :fetch-failures="fetchFailures"
      :truncated-project-ids="truncatedProjectIds"
      :stale-hint="analysisStale ? i18n.analysisStaleHint : ''"
      :selected-extensions="selectedExtensions"
      :line-detail-project-id="lineDetailProjectId"
      :line-detail-refreshing="lineDetailRefreshing"
      :get-project-file-lines="getProjectFileLines"
      :refresh-project="refreshLineStatsProjectWithPipeline"
      :pipeline-lanes="analysisPipelineLanes"
      @run-analysis="runAnalysisWithPipeline"
      @commits-rewritten="handleCommitsRewritten"
      @run-line-stats="runLineStatsWithPipeline"
      @update-view-settings="updateViewSettings"
      @update-selected-extensions="updateSelectedExtensions"
      @update-project="setRuleCheckProject"
      @view-project="onViewProject"
      @open-line-detail="lineDetailProjectId = $event"
      @close-line-detail="lineDetailProjectId = ''"
    />

    <!-- ========== 统计中心 · 代码报告 ========== -->
    <CodeReportPanel
      v-if="currentView === 'report'"
      :i18n="i18n"
      :report="reportData"
      :running="reportRunning"
      :refreshing="reportRefreshing"
      :generated="reportGenerated"
      :projects="projects"
      :project-id="reportProjectId"
      :range="reportRange"
      :current-project="reportCurrentProject"
      :get-file-patch="fetchFilePatch"
      :exporting="reportExporting"
      :pipeline-lanes="reportPipelineLanes"
      @run-report="runReportWithPipeline"
      @change-project="setProjectWithPipeline"
      @change-range="setRangeWithPipeline"
      @export-html="exportReportHtml"
    />

    <!-- ========== 仓库清理视图 ========== -->
    <!-- 用 v-show 而非 v-if：切去别的页面不能取消进行中的体检/敏感扫描，也不能丢掉已扫结果。
         组件自身的 onBeforeUnmount 仍只在主面板卸载时取消，行为边界与“应用关闭才丢”一致。 -->
    <RepoCleanPanel
      v-show="currentView === 'repoclean'"
      :i18n="i18n"
      :manager="props.manager"
      :projects="projects"
      :scheduler="scheduler"
      :context-project-id="activeProjectId"
      @update:project-id="activeProjectId = $event"
    />

    <!-- ========== 流水线关系图（静态阶段网络 + 运行中高亮） ========== -->
    <PipelineGraphPanel
      v-if="currentView === 'pipeline'"
      :i18n="i18n"
      :lanes="allPipelines"
      :history="stageHistory"
      :failures="lastFailures"
      @locate-failure="handlePipelineFailure"
    />

    <!-- ========== 列表视图 ========== -->
    <!-- 展示偏好与项目数据都恢复后再挂卡片：否则已保存的手风琴会先按详细模式渲染一轮 -->
    <div
      v-if="currentView === 'list' && !listStartupReady"
      class="gp-loading"
      role="status"
      aria-busy="true"
    >
      {{ i18n.loading }}
    </div>
    <ListView
      v-else-if="currentView === 'list'"
      v-model:view-mode="viewMode"
      v-model:active-category="activeCategory"
      v-model:show-archived="showArchived"
      v-model:git-ops-paused="gitOpsPaused"
      v-model:card-layout="cardLayout"
      v-model:card-compact="cardCompact"
      :i18n="i18n"
      :grouped-projects="groupedProjects"
      :filtered-groups="filteredGroups"
      :empty-hint="listEmptyHint"
      :all-tags="allTags"
      :selected-tags="selectedTagList"
      :search-active="searchActive"
      :search-result-count="searchResultCount"
      :batch-push-running="batchPushRunning"
      :batch-push-done="batchPushDone"
      :batch-push-total="batchPushTotal"
      :batch-push-eligible="batchPushEligible"
      :remote-refreshing="refreshingAllRemotes"
      :remote-refresh-done="refreshingAllRemotesDone"
      :remote-refresh-targets="remoteRefreshTargets.length"
      :sync-progress="needsSyncProgress"
      :remote-check-scope-text="remoteCheckScopeText"
      @toggle-tag="toggleTag"
      @clear-tag-filter="clearTags"
      @clear-search="clearSearch"
      @batch-push="handleBatchPush"
      @cancel-batch-push="cancelBatchPush"
      @refresh-remotes="handleRefreshRemotes"
      @cancel-sync-check="needsSyncCheck.cancel()"
      @focus-project="activeProjectId = $event"
    />
    <!-- 列表视图结束 -->

    <AddProjectDialog
      v-model:visible="showAddDialog"
      :i18n="i18n"
      :categories="categories"
      :on-add="handleAddFromDialog"
      :on-clone-and-add="handleAddFromClone"
    />
    <Teleport to="body">
      <Transition name="gp-dialog-fade">
        <SettingsDialog
          v-if="showSettings"
          :i18n="i18n"
          :manager="props.manager"
          :concurrency="gitConcurrency"
          :network-timeout="networkTimeout"
          :local-timeout="localTimeout"
          :remote-check-platforms="remoteCheckPlatforms"
          :rule-config="ruleConfig"
          :push-branch-mode="pushBranchMode"
          :compare-base-branch="compareBaseBranch"
          :gitea-site-url="giteaSiteUrl"
          :success-auto-close-seconds="successAutoCloseSeconds"
          :view-settings="analysisViewSettings"
          :year-options="settingsYearOptions"
          :probe-config="probeConfig"
          :probe-watched-count="probeWatchedCount"
          :probe-workspace-watched-count="probeWorkspaceWatchedCount"
          :probe-network-last-at="probeNetworkStatus.lastAt"
          :probe-network-failures="probeNetworkStatus.failures"
          :categories="categories"
          @close="showSettings = false"
          @save="setGitConcurrency"
          @save-network-timeout="setNetworkTimeout"
          @save-local-timeout="setLocalTimeout"
          @save-remote-check-platforms="saveRemoteCheckPlatforms"
          @save-rule-config="updateCommitRuleConfig"
          @save-branch-mode="handleSaveBranchMode"
          @save-compare-base="setCompareBaseBranch"
          @save-gitea-site-url="handleSaveGiteaSiteUrl"
          @save-success-auto-close-seconds="saveSuccessAutoCloseSeconds"
          @update-view-settings="updateViewSettings"
          @save-probe-config="saveProbeConfig"
          @probe-now="handleProbeNow"
          @add-category="handleAddCategory"
          @update-category="handleUpdateCategory"
          @delete-category="handleDeleteCategory"
        />
      </Transition>
    </Teleport>
    <!-- 通用确认弹窗（删除/丢弃/恢复/分类/拉取等需二次确认的操作）：Teleport 到 body，避免被面板 overflow 裁切/被 body 浮层盖住 -->
    <Teleport to="body">
      <ConfirmDialog
        :visible="genericConfirm.visible"
        :header="genericConfirm.title"
        :message="genericConfirm.message"
        :accept-label="genericConfirm.confirmText"
        :reject-label="i18n.cancel"
        @confirm="doGenericConfirm"
        @cancel="cancelGenericConfirm"
      />
    </Teleport>
    <Teleport to="body">
      <Transition name="gp-dialog-fade">
        <ScanImportDialog
          v-if="showScanDialog"
          v-model:scan-dirs="scanDirs"
          :i18n="i18n"
          :scanning="scanning"
          :error="scanError"
          :results="scanResults"
          :selection="scanSelection"
          @close="handleCloseScan"
          @start-scan="handleStartScan"
          @toggle-select-all="handleToggleSelectAll"
          @toggle-item="toggleScanItem"
          @import-selected="handleImportSelected"
        />
      </Transition>
    </Teleport>
    <Teleport to="body">
      <Transition name="gp-dialog-fade">
        <EditProjectDialog
          v-if="editDialogProjectId"
          :project-id="editDialogProjectId"
          :starred="!!editDialogProject?.starred"
          :star-saving="starSaving.has(editDialogProjectId)"
          :manager="manager"
          :i18n="i18n"
          @close="editDialogProjectId = ''"
          @saved="handleEditSaved"
          @urls-updated="handleUrlsUpdated"
          @toggle-star="toggleStar(editDialogProjectId)"
        />
      </Transition>
    </Teleport>
    <Teleport to="body">
      <Transition name="gp-dialog-fade">
        <MarkdownPreviewDialog
          v-if="markdownPreviewProject"
          :project="markdownPreviewProject"
          :i18n="i18n"
          :initial-file="markdownPreviewInitialFile"
          @close="closeMarkdownPreview"
        />
      </Transition>
    </Teleport>
    <Teleport to="body">
      <Transition name="gp-dialog-fade">
        <GitConfigDialog
          v-if="showGitConfig"
          :i18n="i18n"
          :manager="props.manager"
          :scope="gitConfigScope"
          :project-path="gitConfigProjectPath"
          :title="gitConfigTitle"
          @close="closeGitConfig"
        />
      </Transition>
    </Teleport>
    <!-- 远程与本地一致性分析弹窗（自包含：仅传 manager + i18n，内部自行取项目快照与分析） -->
    <Teleport to="body">
      <Transition name="gp-dialog-fade">
        <ConsistencyAuditDialog
          v-if="showConsistencyDialog"
          :i18n="i18n"
          :manager="props.manager"
          :scheduler="scheduler"
          @close="showConsistencyDialog = false"
          @view-project="handleViewProjectFromConsistency"
        />
      </Transition>
    </Teleport>
    <CommandPalette
      v-if="showCommandPalette"
      :i18n="i18n"
      :commands="paletteCommands"
      @close="showCommandPalette = false"
    />

    <!-- 带操作按钮的提示（撤销入口）；普通提示仍走思源 showMessage -->
    <GitPushToaster />
  </div>
</template>

<script setup lang="ts">
import type {
  GitProject,
  GitPushManager,
  PanelView,
  PlatformKey,
  ProbeConfig,
} from "./types"
import type { CloneProjectDraft, ProjectAddPayload, ProjectClonePhase } from "./types/projectAdd"
import type { OpFailureInfo } from "./types/pipeline"
import type { GiteaSiteUpdatePlan, GiteaSiteUpdateResult } from "./types/giteaSiteUpdate"
import type { CloneRunContext } from "./composables/useRepoClone"
import type { Plugin } from "siyuan"
import {
  getFrontend,
  showMessage,
} from "siyuan"
import {
  computed,
  onMounted,
  onUnmounted,
  provide,
  ref,
  watch,
} from "vue"
import { getErrorMessage } from "@/utils/stringUtils"
import { buildYearOptions, findProject, platformLabel } from "./utils"
import { fmtTemplate } from "./utils/i18nFormat"
import { formatNeedsSyncText } from "./utils/needsSyncText"
import { ANALYSIS_STAGE_PLAN, isLaneTerminal, REPORT_STAGE_PLAN, STATS_STAGE_PLAN } from "./utils/opPipeline"
import { remediationForFailure } from "./utils/pipelineRemediation"
import {
  buildStatisticsTabItems,
  isStatisticsView as checkStatisticsView,
  readStatisticsTab,
  type AnalysisSubTabId,
  type StatisticsTabId,
} from "./utils/statisticsTabs"
import type { PaletteCommand } from "./utils/commandPalette"
import AddProjectDialog from "./components/common/AddProjectDialog.vue"
import CommandPalette from "./components/common/CommandPalette.vue"
import ConfirmDialog from "@/components/ConfirmDialog.vue"
import ConsistencyAuditDialog from "./components/common/ConsistencyAuditDialog.vue"
import EditProjectDialog from "./components/common/EditProjectDialog.vue"
import ListView from "./components/ListView/index.vue"
import MarkdownPreviewDialog from "./components/common/MarkdownPreviewDialog.vue"
import PanelHeader from "./components/common/PanelHeader.vue"
import PipelineDock from "./components/common/PipelineDock.vue"
import ScanImportDialog from "./components/common/ScanImportDialog.vue"
import SectionTabs from "./components/common/SectionTabs.vue"
import SettingsDialog from "./components/common/SettingsDialog.vue"
import StatsPanel from "./components/StatsView/index.vue"
import CommitAnalysisPanel from "./components/CommitAnalysis/index.vue"
import CodeReportPanel from "./components/CodeReport/index.vue"
import RepoCleanPanel from "./components/RepoCleanPanel/index.vue"
import PipelineGraphPanel from "./components/PipelineGraph/index.vue"
import GitConfigDialog from "./components/common/GitConfigDialog.vue"
import GitPushToaster from "./components/GitPushToaster.vue"
import { useGitPush } from "./composables/useGitPush"
import { useGitProbe } from "./composables/useGitProbe"
import { provideWorkspaceWatchLeases } from "./composables/useWorkspaceWatchLease"
import { useNeedsSyncCheck } from "./composables/useNeedsSyncCheck"
import { useBatchProgress } from "./composables/useBatchProgress"
import { useBatchPush } from "./composables/useBatchPush"
import { usePushStatusView } from "./composables/usePushStatusView"
import { useTerminalLaunch } from "./composables/useTerminalLaunch"
import {
  useProjectFilters,
} from "./composables/useProjectFilters"
import { useCardCompact } from "./composables/useCardCompact"
import { useCardLayout } from "./composables/useCardLayout"
import { initializeListStartup } from "./utils/listStartup"
import { useCompareBaseBranch } from "./composables/useCompareBaseBranch"
import { useGiteaSiteUrl } from "./composables/useGiteaSiteUrl"
import { useScanImport } from "./composables/useScanImport"
import { useProjectTransferExport } from "./composables/useProjectTransferExport"
import { useGitConfigDialog } from "./composables/useGitConfigDialog"
import { useGitHandlers } from "./composables/useGitHandlers"
import { useRefreshOps } from "./composables/useRefreshOps"
import { useRepoLinkAudit } from "./composables/useRepoLinkAudit"
import { useCommitAnalysis } from "./composables/useCommitAnalysis"
import { useCodeReport } from "./composables/useCodeReport"
import { useReportExport } from "./composables/useReportExport"
import { PIPELINE_SCOPE_KEY } from "./composables/usePipelineScope"
import { PIPELINE_HIGHLIGHT_KEY } from "./composables/usePipelineHighlight"
import { CARD_SERVICES_KEY, PLATFORM_META } from "./types"
import { GLOBAL_PIPELINE_SCOPE } from "./types/pipeline"
import type { OpPipelineGroup, OpPipelineLane } from "./types/pipeline"
import type { ViewMode } from "./types"
import { TimerRegistry, type TimerHandle } from "@/utils/timerRegistry"
import { clampProbeConfig, DEFAULT_PROBE_CONFIG } from "./types/probeConfig"
import {
  clampSuccessAutoCloseSeconds,
  DEFAULT_SUCCESS_AUTO_CLOSE_SECONDS,
} from "./types/feedbackPrefs"
import { clampRemoteCheckPlatforms, DEFAULT_REMOTE_CHECK_PLATFORMS } from "./types/remoteCheckPlatforms"
import {
  openLocalPath,
  openRepoWebUrl,
} from "./utils"
// 直连纯模块（并发池），避免把整个 utils 桶的运行时依赖卷进来
import { poolProcess } from "./utils/runtime"

const props = defineProps<{
  i18n: Record<string, any>
  plugin: Plugin
  manager: GitPushManager
  /** 承载模式：dock = 侧边栏面板；tab = 独立页签/浮动窗口 */
  mode?: "dock" | "tab"
}>()

/** i18n 取值 + {n} 占位替换（i18n 是唯一文案数据源，不设兜底；占位替换委托 fmtTemplate 单一真源） */
function tf(key: string, ...args: (string | number)[]): string {
  return fmtTemplate(props.i18n[key] as string, ...args)
}

/** 当前是否运行在独立浮动窗口中（思源 getFrontend()：desktop=主窗口 / desktop-window=新窗口） */
const isFloating = computed(() => {
  try {
    return getFrontend() === "desktop-window"
  } catch {
    return false
  }
})

/** 打开独立浮动窗口：经 GitPushManager 调度（openTab + openWindow 官方 API） */
const openFloatingWindow = () => {
  void props.manager.openFloating()
}

const {
  projects,
  categories,
  groupedProjects,
  getPushStatus,
  isPushing,
  pushOutputs,
  isPulling,
  pullOutputs,
  opPipelines,
  globalPipelines,
  allPipelines,
  stageHistory,
  lastFailures,
  runLocalPipeline,
  runGlobalPipeline,
  pushStatuses,
  workingTrees,
  committing,
  loadProjects,
  loadWorkingTree,
  stageItem,
  stageAllItems,
  getStagedOverview,
  unstageItem,
  unstageAllItems,
  stageHunkItem,
  unstageHunkItem,
  discardHunkItem,
  discardFile,
  discardFiles,
  doCommit,
  amendCommit,
  undoLastOp,
  generateCommitMsg,
  deepGenerateCommitMsg,
  addProject,
  addClonedProject,
  removeProject,
  pushToAll,
  classifyPushRejections,
  retryRejectedRemotes,
  pullBehindTargets,
  forcePushToAll,
  pushSingle,
  pullSingle,
  smartPullSingle,
  cancelPush,
  clearRemoteOutput,
  addCategory: addCategoryFn,
  deleteCategory: deleteCategoryFn,
  updateCategory: updateCategoryFn,
  switchBranch,
  deleteBranch,
  createBranch,
  renameBranch,
  setBranchUpstream,
  previewMerge,
  mergeBranch,
  continueMerge,
  listCompareRefs,
  compareRefs,
  compareFile,
  cherryPickCommit,
  revertCommit,
  searchCommits,
  startScan,
  importScanResults,
  scanning,
  scanResults,
  gitConcurrency,
  loadGitConcurrency,
  setGitConcurrency,
  networkTimeout,
  loadNetworkTimeout,
  setNetworkTimeout,
  localTimeout,
  loadLocalTimeout,
  setLocalTimeout,
  stashLoading,
  doStashSave,
  doStashPop,
  doStashApply,
  doStashDrop,
  generateStashDesc,
  // 查询调度器（单飞/新鲜度/脏标记唯一权威）
  scheduler,
  ensureProjectStatus,
  refreshProjectStatus,
  // 卡片自持数据脏标记（下沉数据的父层写入通道）
  bumpCardRefresh,
  // Tag 管理（仅写操作，列表数据已下沉卡片）
  createTagOp,
  deleteTagOp,
  pushTagOp,
  // 冲突操作（仅写操作，冲突列表已下沉卡片）
  abortMergeOp,
  resolveConflictOp,
  // 提交信息模板
  commitTemplates,
  loadCommitTemplates,
  // 统计视图数据
  projectCount,
  needsSyncProjects,
  uncommittedProjects,
  statsView,
  // 项目聚合管理
  starredProjects,
  allTags,
  starSaving,
  updateProjectMeta,
  toggleStar,
} = useGitPush(props.manager, props.i18n)

// 全局流水线作用域：卡片外的视图（仓库体检等）经 inject 使用同一套 lane 与运行入口
provide(PIPELINE_SCOPE_KEY, {
  lanes: globalPipelines,
  run: runGlobalPipeline,
})

// 卡片 ↔ Dock 联动高亮：只保存当前悬停的 lane 键，匹配逻辑在各组件按 scope 计算
const focusedPipelineLane = ref("")
provide(PIPELINE_HIGHLIGHT_KEY, {
  focused: focusedPipelineLane,
  focus: (key: string) => { focusedPipelineLane.value = key },
  blur: (key: string) => {
    // 快速移出时可能已进入另一条 lane，只清自己
    if (focusedPipelineLane.value === key) focusedPipelineLane.value = ""
  },
})

/** 项目 id → 名称（Dock 分组标题与平铺前缀用） */
const projectNameById = computed(() => new Map(projects.value.map((p) => [p.id, p.name])))

/** 当前视图自己负责展示的全局任务：不再进 Dock，避免同一条 lane 渲染两遍 */
function isGlobalLaneOwnedByView(op: OpPipelineLane["op"]): boolean {
  switch (currentView.value) {
    case "stats": return op === "stats"
    case "analysis": return op === "analysis" || op === "lineStats"
    case "report": return op === "report"
    case "repoclean": return op === "repoScan"
    default: return false
  }
}

/**
 * Dock 全局 lane：当前视图自己的全局任务由视图内联展示，避免同一条 lane 渲染两遍；
 * 关系图页已在画布与图例中展示全部 lane，Dock 再列一遍是重复信息。
 */
const dockGlobalLanes = computed<OpPipelineLane[]>(() => {
  if (currentView.value === "pipeline") return []
  const lanes = opPipelines.value[GLOBAL_PIPELINE_SCOPE] ?? []
  return lanes
    .filter((lane) => lane.visible && !isLaneTerminal(lane.status) && !isGlobalLaneOwnedByView(lane.op))
    .map((lane) => ({
      ...lane,
      id: `global:${lane.id}`,
      label: `${props.i18n.pipelineGlobalScope ?? "全局"} · ${lane.label}`,
    }))
    .sort((a, b) => a.label.localeCompare(b.label))
})

/**
 * Dock 项目 lane 分组：多项目并发时按项目折叠（Dock 内只报计数），单项目仍平铺。
 * lane 保持原 id，跨项目唯一性由 OpPipeline 的 scope 前缀保证（同时供联动高亮使用）。
 */
const dockProjectGroups = computed<OpPipelineGroup[]>(() => {
  if (currentView.value === "pipeline") return []
  const groups: OpPipelineGroup[] = []
  for (const [projectId, lanes] of Object.entries(opPipelines.value)) {
    if (projectId === GLOBAL_PIPELINE_SCOPE) continue
    // Dock 只表达「正在跑」；终态 lane 由各视图自身短暂展示后清理
    const running = lanes
      .filter((lane) => lane.visible && !isLaneTerminal(lane.status))
      .sort((a, b) => a.label.localeCompare(b.label))
    if (running.length === 0) continue
    groups.push({
      id: projectId,
      label: projectNameById.value.get(projectId) ?? projectId,
      lanes: running,
    })
  }
  return groups.sort((a, b) => a.label.localeCompare(b.label))
})

/** Dock 是否渲染：没有在跑的 lane 时整条不出现，避免常驻空条 */
const hasDockLanes = computed(() =>
  dockGlobalLanes.value.length > 0 || dockProjectGroups.value.length > 0,
)

/** 统计中心手动刷新的全局 lane（首次加载不接 lane，避免预算早退造成假结束） */
const statsPipelineLanes = computed(() =>
  globalPipelines.value.filter((lane) => lane.op === "stats"),
)

/** 卡片加载提交日志后回传最近活动时间（原 useGitOps.loadCommitLog 的副作用） */
async function recordCommitActivity(id: string, isoTime: string) {
  const project = findProject(projects, id)
  // 时间未变即早退：连 store 调用都省掉（store 侧虽已会跳过落盘，但仍要排一次项目写锁）。
  // 绝大多数「刷新日志」并不产生新提交，这条早退覆盖的正是那批高频无变化调用。
  if (project && project.lastActivity === isoTime) return
  await props.manager.recordLastActivity(id, isoTime).catch(() => {})
  if (project) {
    project.lastActivity = isoTime
    projects.value = [...projects.value]
  }
}

const showAddDialog = ref(false)
const showSettings = ref(false)

/** 打开设置汇总弹窗：先预载显示设置，防止未进分析视图时以默认值覆盖已保存设置 */
function openSettings() {
  showSettings.value = true
  void loadViewSettings()
  // 同步监听状态：该值仅用于弹窗内解释「文件监听是否真的生效」，按需刷新即可
  probeWatchedCount.value = gitProbe.getWatchedCount()
  probeWorkspaceWatchedCount.value = gitProbe.getWorkspaceWatchedCount()
}

/** 远程与本地一致性分析弹窗 */
const showConsistencyDialog = ref(false)

/** 一致性弹窗内点击项目：关闭弹窗并跳转项目卡片 */
function handleViewProjectFromConsistency(projectId: string) {
  showConsistencyDialog.value = false
  onViewProject(projectId)
}

// ── 命令面板（Ctrl+Shift+P）：视图切换 / 全局动作 / 项目定位的统一入口 ──
const showCommandPalette = ref(false)

/** 视图命令元数据：顺序即空查询下的展示顺序，图标与顶部视图入口保持一致 */
const PALETTE_VIEWS: readonly { view: PanelView, labelKey: string, icon: string }[] = [
  { view: "list", labelKey: "listView", icon: "mdi:view-list" },
  { view: "stats", labelKey: "statsStatusTab", icon: "mdi:chart-bar" },
  { view: "analysis", labelKey: "analysisView", icon: "mdi:chart-timeline-variant" },
  { view: "report", labelKey: "reportView", icon: "mdi:chart-finance" },
  { view: "repoclean", labelKey: "repoCleanView", icon: "mdi:broom" },
  { view: "pipeline", labelKey: "pipelineGraphView", icon: "mdi:graph-outline" },
]

/**
 * 命令列表：只编排已有入口，不新增业务语义（异步、确认弹窗、写锁都在原处理器里）。
 * 列表视图专属的批量动作在加入时判断当前视图，避免在统计页执行「当前列表」语义的命令。
 * 与桌面端的差异：插件只有「导出项目配置（给桌面端）」，没有导入入口。
 */
const paletteCommands = computed<PaletteCommand[]>(() => {
  const groupLabels: Record<PaletteCommand["group"], string> = {
    view: tf("commandGroupView"),
    action: tf("commandGroupAction"),
    config: tf("commandGroupConfig"),
    project: tf("commandGroupProject"),
  }
  const commands: PaletteCommand[] = []
  const add = (command: Omit<PaletteCommand, "groupLabel">): void => {
    commands.push({ ...command, groupLabel: groupLabels[command.group] })
  }

  for (const meta of PALETTE_VIEWS) {
    if (meta.view === currentView.value) continue
    add({
      id: `view:${meta.view}`,
      group: "view",
      title: tf("commandSwitchView", String(props.i18n[meta.labelKey] ?? "")),
      icon: meta.icon,
      run: () => { currentView.value = meta.view },
    })
  }

  add({
    id: "action:add-project",
    group: "action",
    title: tf("commandAddProject"),
    keywords: ["add", "new"],
    icon: "mdi:plus",
    run: () => { showAddDialog.value = true },
  })
  add({
    id: "action:scan-import",
    group: "action",
    title: tf("commandScanImport"),
    keywords: ["import", "scan"],
    icon: "mdi:file-find-outline",
    run: () => { void handleOpenScan() },
  })
  add({
    id: "action:consistency",
    group: "action",
    title: tf("consistencyTitle"),
    keywords: ["audit", "remote", "branch", "分支", "远程"],
    icon: "mdi:source-branch",
    run: () => { showConsistencyDialog.value = true },
  })
  if (currentView.value === "list") {
    add({
      id: "action:refresh-remotes",
      group: "action",
      title: tf("commandRefreshRemotes"),
      keywords: ["fetch", "remote"],
      icon: "mdi:refresh",
      run: () => { void handleRefreshRemotes() },
    })
    if (batchPushEligible.value > 0) {
      add({
        id: "action:batch-push",
        group: "action",
        title: tf("commandBatchPush", batchPushEligible.value),
        keywords: ["push", "all"],
        icon: "mdi:upload",
        run: () => { void handleBatchPush() },
      })
    }
  }

  add({
    id: "config:settings",
    group: "config",
    title: tf("commandOpenSettings"),
    keywords: ["preferences", "settings"],
    icon: "mdi:cog-outline",
    run: openSettings,
  })
  add({
    id: "config:export",
    group: "config",
    title: String(props.i18n.exportForDesktop ?? ""),
    keywords: ["export", "json", "desktop"],
    icon: "mdi:download-outline",
    run: () => { void exportForDesktop() },
  })

  for (const project of projects.value) {
    // 归档项目默认不显示：命令点下去只会得到「已定位但列表里没有」的空结果，干脆不列出
    if (project.archived && !showArchived.value) continue
    add({
      id: `project:${project.id}`,
      group: "project",
      title: tf("commandViewProject", project.name),
      keywords: [project.path],
      icon: "mdi:folder-open",
      run: () => onViewProject(project.id),
    })
  }

  return commands
})

/**
 * 命令面板快捷键：Ctrl+Shift+P（macOS 兼容 Meta）。
 * 插件侧与桌面端不同：Dock 隐藏时组件仍保持挂载，若全局监听不设可见性闸门，
 * 在思源任意界面按快捷键都会弹出一个不属于当前上下文的命令面板。
 */
function handleCommandPaletteShortcut(event: KeyboardEvent): void {
  if (event.repeat || event.isComposing) return
  if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey) return
  if (event.code !== "KeyP" && event.key.toLowerCase() !== "p") return
  if (showCommandPalette.value) {
    event.preventDefault()
    showCommandPalette.value = false
    return
  }
  if (!panelVisible.value) return
  if (document.querySelector('[aria-modal="true"]')) return
  event.preventDefault()
  showCommandPalette.value = true
}

const showAddMenu = ref(false)
const showPlatformMenu = ref(false)
/** 拉取二次确认：复用通用确认弹窗，正文 {0} 填充平台名 */
function confirmPullSingle(id: string, key: PlatformKey) {
  const label = PLATFORM_META.find((pm) => pm.key === key)?.label ?? key
  showConfirm(
    props.i18n.pullConfirm,
    props.i18n.pullConfirmBody.replace("{0}", label),
    () => { pullSingle(id, key) },
    props.i18n.pullConfirm,
  )
}
/** 判断拉取二次确认：说明「内容一致则合并、仅旧副本才覆盖、有独有提交则不动」，正文 {0} 填充平台名 */
function confirmSmartPull(id: string, key: PlatformKey) {
  const label = PLATFORM_META.find((pm) => pm.key === key)?.label ?? key
  showConfirm(
    props.i18n.smartPullConfirm,
    props.i18n.smartPullConfirmBody.replace("{0}", label),
    () => { smartPullSingle(id, key) },
    props.i18n.smartPullConfirm,
  )
}
/** 通用确认弹窗状态 */
interface ConfirmState {
  visible: boolean
  title: string
  message: string
  confirmText?: string
  onConfirm: () => void
}
const genericConfirm = ref<ConfirmState>({
  visible: false,
  title: "",
  message: "",
  onConfirm: () => {},
})

/** 打开通用确认弹窗 */
function showConfirm(title: string, message: string, onConfirm: () => void, confirmText?: string) {
  genericConfirm.value = { visible: true, title, message, onConfirm, confirmText }
}

/** 执行确认回调并关闭 */
function doGenericConfirm() {
  genericConfirm.value.onConfirm()
  genericConfirm.value.visible = false
}

/** 取消确认 */
function cancelGenericConfirm() {
  genericConfirm.value.visible = false
}

// ── 批量加载旋转进度指示器（数据经 PanelHeader 头部最右侧展示；runBatch 编排已下沉 useBatchProgress，批内并发跟随 git 并发设置）──
const { state: progressState, runBatch: runBatchWithProgress } = useBatchProgress({
  getBatchSize: () => props.manager.getGitConcurrency(),
})

/**
 * 统一自动批量加载入口：仅对尚未具备目标数据的项目入队。
 * 跨触发器去重由调度器单飞承担（同 (项目, 域) 在飞时共享同一 Promise），
 * 配合 useBatchProgress 的 runChain 串行化，既不重复发 git 子进程，也不破坏进度计数。
 */
async function runProjectLoadBatch(
  candidates: GitProject[],
  loader: (id: string) => Promise<void>,
  /** 已具备数据的判据（缺省：pushStatus 与 workingTree 两域齐备即跳过） */
  isLoaded: (id: string) => boolean = (id) => scheduler.has(id, "pushStatus") && scheduler.has(id, "workingTree"),
) {
  const pending = candidates.filter((p) => !isLoaded(p.id))
  if (pending.length === 0) return
  await runBatchWithProgress(pending, tf("loadingLabel"), async (p) => {
    await loader(p.id)
  })
}

/** 当前视图（顶层入口：列表 / 统计 / 清理；统计中心内含 stats / analysis / report 三分区） */
const currentView = ref<PanelView>("list")

/**
 * 跨视图「当前项目」：列表里正在展开的项目、从统计/分析跳转的项目，都收敛到这里。
 *
 * 仓库清理等「单项目视图」用它决定默认展示哪个项目，切换项目时再回写，
 * 避免各视图各自持久化一份、彼此不知道对方在看哪个项目（会话内内存态，不落盘）。
 */
const activeProjectId = ref("")

/** 统计中心分区配置（label 已渲染为 i18n 文案；纯逻辑见 utils/statisticsTabs） */
const statisticsTabItems = computed(() => buildStatisticsTabItems(props.i18n))

/** 当前是否处于统计中心（决定是否渲染内部分区 Tab 条） */
const isStatisticsView = computed(() => checkStatisticsView(currentView.value))

/**
 * 提交分析物理视图内部的当前视角。规则检查/行数排行已提升为顶部一级入口，
 * 但仍复用 analysis 面板，避免为它们各建一份抓取/缓存状态。
 */
const analysisSubTab = ref<AnalysisSubTabId>("overview")

// 离开 analysis 面板后回落提交概览；下次从顶栏/命令面板进入时不会莫名停在旧子视角。
watch(currentView, (view) => {
  if (view !== "analysis") analysisSubTab.value = "overview"
})

/** 统计中心分区的 v-model 代理：一级入口与物理视图/内部视角双向映射 */
const statisticsTab = computed<StatisticsTabId>({
  get: () => readStatisticsTab(currentView.value, analysisSubTab.value),
  set: (tab) => {
    if (tab === "rulecheck" || tab === "linestats") {
      analysisSubTab.value = tab
      currentView.value = "analysis"
      return
    }
    if (tab === "analysis") {
      analysisSubTab.value = "overview"
      currentView.value = "analysis"
      return
    }
    currentView.value = tab
  },
})

/** 用户是否在本会话主动请求过项目状态加载（只决定“零覆盖时展示加载态还是空态”） */
const statsLoadRequested = ref(false)
/**
 * 统计页状态覆盖度。`pushStatus` 与 `workingTree` 都是共享缓存，不能再用页面本地的
 * “点过加载”布尔值决定是否展示：列表卡片已加载过的项目，进入统计页应直接可见。
 */
const statsCoverage = computed(() => {
  // 两个查询是普通 Map 的 has/loadedAt，需显式订阅调度器的成功版本
  void scheduler.queryVersion.value
  let ready = 0
  for (const project of projects.value) {
    if (scheduler.has(project.id, "pushStatus") && scheduler.has(project.id, "workingTree")) ready++
  }
  return {
    ready,
    total: projects.value.length,
  }
})
/** 至少有一份可展示数据，或用户已发起加载（失败/进行中也保留页面，不闪回空态） */
const statsLoaded = computed(() =>
  statsLoadRequested.value || statsCoverage.value.ready > 0,
)
/**
 * 数据新鲜度取共享调度器的成功时间，而不是统计页按钮的完成时间。
 * 多项目状态分批加载时取最旧的一次成功，避免把“部分新、部分旧”说成整批刚刷新。
 */
const statsRefreshedAt = computed(() => {
  void scheduler.queryVersion.value
  let oldest = Number.POSITIVE_INFINITY
  for (const project of projects.value) {
    const statusAt = scheduler.loadedAt(project.id, "pushStatus")
    const treeAt = scheduler.loadedAt(project.id, "workingTree")
    if (statusAt === undefined || treeAt === undefined) continue
    oldest = Math.min(oldest, statusAt, treeAt)
  }
  return Number.isFinite(oldest) ? new Date(oldest).toISOString() : ""
})
/** 当前选中的分类 ID（空串 = 用户尚未选择，此时不加载任何项目；每次打开面板均从空串开始） */
const activeCategory = ref<string>("")

/**
 * 按分类 TAB 过滤后的分组。
 * 空串 = 未选择（渲染空态引导用户选择），**不是**「全部」——后者会在首屏一次性加载所有项目状态。
 */
const visibleGroups = computed(() => {
  if (!activeCategory.value) return []
  return groupedProjects.value.filter((g) => g.category.id === activeCategory.value)
})

const {
  searchQuery,
  activeQuery,
  searchActive,
  searchResultCount,
  viewMode,
  showArchived,
  gitOpsPaused,
  filteredGroups,
  loadGitOpsPaused,
  loadShowArchived,
  selectedTags,
  toggleTag,
  clearTags,
  clearSearch,
} = useProjectFilters({
  gitOpsPausedStorage: props.manager.storage.gitOpsPaused,
  showArchivedStorage: props.manager.storage.showArchived,
  projects,
  needsSyncProjects,
  uncommittedProjects,
  starredProjects,
  visibleGroups,
  allGroups: groupedProjects,
})

/** 已选标签（Set → 数组，供列表工具栏 chips 做包含判断） */
const selectedTagList = computed(() => [...selectedTags.value])

// ── 批量推送（当前列表内所有待推送项目；串行执行，复用项目级推送进度与取消通道）──
const {
  running: batchPushRunning,
  done: batchPushDone,
  total: batchPushTotal,
  run: runBatchPush,
  cancel: cancelBatchPush,
  collectTargets: collectBatchPushTargets,
} = useBatchPush({
  visibleProjects: () => filteredGroups.value.flatMap((g) => g.projects),
  pushStatuses,
  isPushing,
  pushToAll,
  cancelPush,
})

/** 当前列表内待推送项目数（按钮计数与禁用判据；批次运行中按钮已切换为取消） */
const batchPushEligible = computed(() => collectBatchPushTargets().length)

/**
 * 「刷新远程」的目标集合：全部项目（**不含当前隐藏的归档项目**），而不是当前列表。
 *
 * 「需同步」的判据来自 `refs/remotes/*`，只有 fetch 才更新；
 * 远端被回退时，原本不在「需同步」列表里的项目会变成领先，只刷列表就永远看不到它。
 * 与「需同步」视图的后台检查（useNeedsSyncCheck）同一口径 —— 那条链路也跳过归档项目：
 * 归档项目默认不展示，为它付网络往返没有意义（重新显示归档后，下一次刷新会自然补上）。
 */
const remoteRefreshTargets = computed(() => projects.value.filter((p) => showArchived.value || !p.archived))

/** 卡片布局偏好（详细 / 手风琴，持久化；工具栏切换即保存） */
const { cardLayout, loadCardLayout } = useCardLayout(props.manager.storage.cardLayout)

/** 卡片紧凑密度（隐藏次要信息行，持久化；工具栏切换即保存） */
const { cardCompact, loadCardCompact } = useCardCompact(props.manager.storage.cardCompact)

/** 列表首屏门控：恢复展示偏好与项目数据之前不挂载卡片，防止先按临时默认布局渲染 */
const listStartupReady = ref(false)

/** Compare / 创建 PR 深链的基线分支（设置弹窗内显式保存） */
const { compareBaseBranch, loadCompareBaseBranch, setCompareBaseBranch } = useCompareBaseBranch(
  props.manager.storage.compareBaseBranch,
)

/** 自建 Gitea 站点地址（设置弹窗内显式保存） */
const { giteaSiteUrl, loadGiteaSiteUrl, setGiteaSiteUrl } = useGiteaSiteUrl(
  props.manager.storage.giteaSiteUrl,
)

/** 每次站点保存递增：旧扫描/旧提示晚到时不覆盖用户刚改的新值 */
let giteaSiteUpdateSeq = 0
/** 连续保存被合并时，从最早尚未迁移的站点地址开始扫描，避免漏掉中间旧地址 */
let pendingGiteaSiteFrom: string | null = null

/**
 * 保存 Gitea 站点地址：只有磁盘保存成功且地址确实变化时才扫描旧项目地址。
 * 扫描只读；发现受影响项目后经通用确认弹窗由用户点击确认，绝不自动改写 git remote。
 */
async function handleSaveGiteaSiteUrl(value: string): Promise<void> {
  const seq = ++giteaSiteUpdateSeq
  const previous = pendingGiteaSiteFrom ?? giteaSiteUrl.value
  pendingGiteaSiteFrom = previous
  if (!(await setGiteaSiteUrl(value))) {
    if (seq === giteaSiteUpdateSeq) pendingGiteaSiteFrom = null
    return
  }
  const next = giteaSiteUrl.value
  if (seq !== giteaSiteUpdateSeq) return
  if (next === previous) {
    pendingGiteaSiteFrom = null
    return
  }

  let plan: GiteaSiteUpdatePlan
  try {
    plan = await props.manager.scanGiteaSiteUpdates(previous, next)
  } catch (e) {
    if (seq !== giteaSiteUpdateSeq) return
    // 保留最早旧站点：扫描失败后用户继续改址还能再次检查
    showMessage(tf("giteaSiteUpdateCheckFailed", getErrorMessage(e)), 5000, "error")
    return
  }
  if (seq !== giteaSiteUpdateSeq || giteaSiteUrl.value !== next) return

  if (!plan.items.length) {
    pendingGiteaSiteFrom = null
    if (plan.unreadable.length) {
      showMessage(
        tf("giteaSiteUpdateUnreadableOnly", plan.unreadable.length, giteaUpdateNames(plan.unreadable.map((p) => p.projectName))),
        5000,
        "info",
      )
    } else {
      showMessage(tf("giteaSiteNoUpdates"), 2500, "info")
    }
    return
  }

  const lines = [tf("giteaSiteUpdateIntro", next, plan.items.length)]
  for (const item of plan.items.slice(0, 8)) {
    lines.push(tf(
      "giteaSiteUpdateProjectLine",
      item.projectName,
      item.link ? 1 : 0,
      item.remotes.length,
    ))
  }
  if (plan.items.length > 8) lines.push(tf("giteaSiteUpdateMore", plan.items.length - 8))
  if (plan.unreadable.length) {
    lines.push(tf(
      "giteaSiteUpdateUnreadable",
      plan.unreadable.length,
      giteaUpdateNames(plan.unreadable.map((p) => p.projectName)),
    ))
  }
  lines.push(tf("giteaSiteUpdateWarning"))
  showConfirm(
    tf("giteaSiteUpdateTitle"),
    lines.join("\n"),
    () => { void applyGiteaSiteUpdates(plan) },
    tf("giteaSiteUpdateConfirm"),
  )
}

/** 旧地址项目清单里最多展示几个名字，避免确认弹窗被长项目列表撑爆 */
function giteaUpdateNames(names: string[]): string {
  return names.length > 5 ? `${names.slice(0, 5).join("、")}…` : names.join("、")
}

/** 执行已确认的 Gitea 换址计划；逐项报告失败与扫描后被手动修改而跳过的项 */
async function applyGiteaSiteUpdates(plan: GiteaSiteUpdatePlan): Promise<void> {
  showMessage(tf("giteaSiteUpdating"), 2000, "info")
  let result: GiteaSiteUpdateResult
  try {
    result = await props.manager.applyGiteaSiteUpdates(plan)
  } catch (e) {
    showMessage(tf("giteaSiteUpdateRunFailed", getErrorMessage(e)), 6000, "error")
    return
  }
  // 已执行过本轮迁移（成败均计）：结束旧站点跟踪，后续改址从刚保存的地址继续比较
  if (pendingGiteaSiteFrom === plan.oldSiteUrl) {
    pendingGiteaSiteFrom = null
  }
  if (result.updatedLinks > 0 || result.updatedRemotes > 0) {
    // 与编辑弹窗的链接变更同口径：刷新项目快照，卡片才能立刻拿到新的 giteaUrl
    await loadProjects()
  }
  const parts = [tf(
    "giteaSiteUpdateDone",
    result.updatedProjectIds.length,
    result.updatedLinks,
    result.updatedRemotes,
  )]
  if (result.skipped > 0) parts.push(tf("giteaSiteUpdateSkipped", result.skipped))
  if (result.failed.length > 0) {
    const first = result.failed[0]
    parts.push(tf(
      "giteaSiteUpdateFailedCount",
      result.failed.length,
      `${first.projectName}：${first.message}`,
    ))
  }
  showMessage(parts.join("；"), result.failed.length > 0 ? 6000 : 3500, result.failed.length > 0 ? "error" : "info")
}

/**
 * 「需同步」视图的专用补载。
 *
 * 视图把「需推送 / 需拉取」合并为一个入口：ahead 可由本地状态直接判定，
 * 但 behind 的比较基准是 `refs/remotes/*`，**只有 fetch 才会更新**
 * （checkPushStatus 是纯本地比对，见 RemoteOps 注释）。因此仅加载本地状态不够：
 * 远程有新提交但本地从未 fetch 时，behind 恒为 0，视图会永远空。
 *
 * ⚠️ 性能红线（两次事故后固化，勿回退）：
 *   1. **绝不能在 await 链里做全量 fetch**。fetch 是网络往返（单项目超时上限 240s），
 *      N 个项目串下来把「切视图」变成分钟级等待，表现为整个面板假死。
 *   2. **绝不能复用 useBatchProgress.runBatch**。它的 runChain 是跨批次全局串行锁，
 *      一批长网络任务会把后续「切分类 / 切视图 / 首屏加载」的批次全部堵住。
 *   3. **同一进入流程内不得跑两批全量**。早期实现「本地 ensure 一批 + 后台 fetch 一批」
 *      同时并发，等于 3N 级进程（每项目 status + for-each-ref + rev-parse）同时起飞，
 *      正是「一进视图 CPU 打满」的直接原因。
 *
 * 现在的策略（本地池收尾后进入远程阶段；每个项目只重算一次 pushStatus）：
 *   ① 本地 ensure（有缓存立即返回，无缓存按渲染预算等）→ 渲染；
 *   ② 远程检查（后台、全局远程任务池限 6 并发、单飞）→ 只补查过期远程；
 *     项目内远程并行 fetch，全部远程 settle 后回填一次 pushStatus；手动刷新优先并抢占后台任务；
 *   ③ 全程不并行跑第 ①② 步的全量。
 *
 * 编排细节（阶段进度、取消、预算、单分支 fetch、每远程 5min 新鲜度）已下沉到
 * `useNeedsSyncCheck`；本文件只负责把本地补载与视图生命周期接进去。
 */
/**
 * 首屏渲染预算（ms）：统计页全量加载、智能视图补载、「需同步」本地补载共用。
 *
 * 本地查询不联网，预算内完成的先渲染，其余在后台继续、由 Vue 增量渲染；
 * 绝不能整段 await 全量，否则会把切视图变成分钟级等待。三处语义相同，用一个常量避免漂移。
 */
const RENDER_BUDGET_MS = 800

/** 「需同步」后台检查平台白名单（持久化；默认全选，保持旧行为） */
const remoteCheckPlatforms = ref<PlatformKey[]>([...DEFAULT_REMOTE_CHECK_PLATFORMS])
/** 需同步视图展示当前生效的检查平台范围，避免用户忘记只勾了部分平台 */
const remoteCheckScopeText = computed(() => remoteCheckPlatforms.value.map((key) => platformLabel(key)).join(" / "))

/**
 * 智能视图补载的令牌与卸载标记。
 *
 * `smartViewLoadToken`：每进入一次视图（或暂停恢复补载 / 取消检查）递增。池内每个项目
 * 发起前比对令牌，代数不符即跳过剩余项目 —— 用户切走视图后不再继续 spawn git。
 * `smartViewAborted`：面板卸载后彻底停手（在飞的几条自然结束，结果仍然有效）。
 */
let smartViewLoadToken = 0
let smartViewAborted = false

const needsSyncCheck = useNeedsSyncCheck({
  projects,
  scheduler,
  isPaused: () => gitOpsPaused.value,
  showArchived: () => showArchived.value,
  enabledPlatforms: () => remoteCheckPlatforms.value,
  loadLocal: (list, hooks) => ensureSmartViewData(list, {
    budgetMs: RENDER_BUDGET_MS,
    statusOnly: true,
    onProgress: hooks.onProgress,
    onSettled: hooks.onSettled,
  }),
  // 取消/切视图/重排时作废本地池的剩余项目（远程由 composable 自己的 AbortController 中止）
  stopLocal: () => { smartViewLoadToken++ },
})
const { progress: needsSyncProgress } = needsSyncCheck

/**
 * 进入「需同步」视图：先按本地缓存渲染，再**后台**发起一轮远程检查。
 *
 * 返回值为「本地状态已就绪」——调用方（viewMode watch）只为它 await，
 * 远程检查不参与 await，避免阻塞首屏。
 *
 * ⚠️ 关键顺序（勿调换）：
 *   1) **先按本地已有 refs/remotes 算一遍**（0 网络）。用户本地通常已有上次 fetch 的结果，
 *      这一步立刻就能给出 behind>0 的项目——不必等网络。
 *   2) 再发起后台网络检查逐项目刷新，结果到了自然增量更新。
 *   早期实现把 1 和 2 混在一起（都走 refreshRemote），导致「不 fetch 就没有数据 + 等很久」。
 */
async function ensureNeedsSyncData(opts?: { restart?: boolean }): Promise<void> {
  if (gitOpsPaused.value) return
  // ⚠️ viewMode 与 currentView 相互独立：切到统计/报告后 viewMode 仍是 needsSync。
  // 项目集合变化、编辑保存、导入等入口只判断 viewMode，若不在这里再守一道，
  // 用户在统计页改项目就会静默发起一轮全量 fetch（那里没有进度条，也没人需要这批网络请求）。
  if (currentView.value !== "list") return
  // 本地按缓存渲染（0 网络）；远程检查由 useNeedsSyncCheck 在本地池**真正结束**后串行启动，
  // 不再用「渲染预算到期」当远程起点（那会让本地 git 与网络 fetch 并发抢资源）。
  //
  // 幂等：同一项目集的一轮还在跑时 start() 直接复用 —— 切视图回来不会重置进度或重排；
  // restart 只用于「id 集合没变但项目状态已变」的入口（编辑远程 / 导入配置）。
  if (opts?.restart) await needsSyncCheck.restart()
  else await needsSyncCheck.start()
}

/**
 * 智能视图补载池（需同步 / 有变更 / 收藏 / 归档共用）。
 *
 * 目标：切视图只做「一次、非阻塞、可中断」的补齐，**绝不重复扫全量**。
 *
 * 三条硬约束（都来自事故，勿回退）：
 *   1. **不进 `useBatchProgress.runBatch`**。它的 `runChain` 是跨批次全局串行锁：
 *      一批 N 个项目的加载没跑完，随后「切视图 / 切分类 / 首屏」的批次全部排在它后面，
 *      表现就是「从『有变更』切回『收藏』，还在转圈加载所有仓库」——本函数存在的首要原因。
 *   2. **缓存优先**。缺哪个域才补哪个（`scheduler.has`）；两域齐备的项目一个进程都不发，
 *      全缓存命中时整趟 0 个 git 进程。
 *   3. **可中断**。进入即递增 `smartViewLoadToken`，切走 / 取消检查 / 暂停 / 卸载后剩余项目不再发起。
 *
 * 等待策略：只 await 一个渲染预算（默认 800ms），超时即返回，其余在后台继续，
 * 完成后由 Vue 增量渲染。既不「等全量才渲染」，也不「完全不等」。
 *
 * @param opts.statusOnly 只补 pushStatus（需同步的判据只需 ahead/behind）
 * @param opts.workingTreeOnly 只补 workingTree（有变更的判据只需文件状态；省掉一次 for-each-ref）
 * @param opts.onProgress 每项目结束（含失败）回调；供「需同步」进度条展示 x/y
 * @param opts.onSettled 本地池**真正结束**时回调（缓存全命中立即触发）——
 *   「需同步」据此把远程检查的起点从「预算到期」改为「本地结束」，避免本地/网络并发
 */
async function ensureSmartViewData(
  list: GitProject[],
  opts?: {
    budgetMs?: number
    statusOnly?: boolean
    workingTreeOnly?: boolean
    onProgress?: (done: number, total: number) => void
    onSettled?: () => void
  },
): Promise<void> {
  let settled = false
  const settle = (): void => {
    if (settled) return
    settled = true
    opts?.onSettled?.()
  }
  // 先取令牌：本次进入即刻作废上一轮（切走前的视图 / 被取消的「需同步」）的剩余项目。
  // 必须放在暂停/空列表早退之前：否则切到空目标视图时，旧池会继续跑完整批。
  const token = ++smartViewLoadToken
  if (gitOpsPaused.value || smartViewAborted || list.length === 0) {
    settle()
    return
  }

  const budgetMs = opts?.budgetMs ?? RENDER_BUDGET_MS
  /** 本轮是否已失效（被更新的视图切换 / 取消检查 / 暂停 / 卸载取代） */
  const isStale = (): boolean => token !== smartViewLoadToken || gitOpsPaused.value || smartViewAborted

  // 统计页正在后台全量加载：最多等一个预算窗口（它的结果会直接进缓存），
  // 剩下的交给调度器单飞 —— 同 (项目, 域) 在飞时这里不会重复起 git 进程。
  // 绝不整段 await：那会把切换视图变成分钟级等待。
  if (statsLoadFull) {
    await raceWithBudget(statsLoadFull, budgetMs)
    if (isStale()) {
      settle()
      return
    }
  }

  // 缓存优先：`has()` 只表示「曾成功加载过」。项目路径 / 远程被编辑时
  // `handleEditSaved` 会调 `scheduler.clearProject(id)` 清记录，故陈旧缓存不会卡住这里。
  const pending = list.filter((p) => {
    if (opts?.statusOnly) return !scheduler.has(p.id, "pushStatus")
    if (opts?.workingTreeOnly) return !scheduler.has(p.id, "workingTree")
    return !(scheduler.has(p.id, "pushStatus") && scheduler.has(p.id, "workingTree"))
  })
  if (pending.length === 0) {
    settle()
    return
  }

  const concurrency = Math.max(1, props.manager.getGitConcurrency())
  let done = 0
  const work = poolProcess(pending, concurrency, async (p) => {
    // 预算到期后这批仍在后台跑：切视图 / 暂停 / 卸载时立即停手
    if (isStale()) return
    try {
      if (opts?.statusOnly) await scheduler.loadPushStatus(p.id)
      else if (opts?.workingTreeOnly) await scheduler.loadWorkingTree(p.id)
      else await ensureProjectStatus(p.id)
    } catch {
      // 单项目失败静默：不阻断其余项目，也不影响渲染（失败详情由卡片 / 统计入口呈现）
    } finally {
      done++
      opts?.onProgress?.(done, pending.length)
    }
  }).finally(settle)
  await raceWithBudget(work, budgetMs)
}

/**
 * 列表视图空态文案（null = 渲染卡片列表）。
 *
 * ⚠️ 本值同时充当「是否渲染列表」的开关（ListView 用 v-if="emptyHint" / v-else）：
 *   只要它非 null，**卡片列表整体不渲染**。因此这里必须先判断「是否真的没有命中项目」——
 *   历史 bug：合并前的「需拉取」视图一进入就返回「正在检查…」，导致检查期间即便已有 behind>0 的项目
 *   也被整块遮住，表现为「等很久、什么都没有」（用户实际反馈）。
 *
 * 规则：只有 `filteredGroups` 为空时才给提示；有数据就返回 null 让列表正常渲染。
 * 「需同步」的分阶段文案直接读 needsSyncProgress（与进度条同一数据源）。
 */
const listEmptyHint = computed(() => {
  // 零项目：列表区不能留白（头部仍有「+」入口，但用户需要知道它在那儿）
  if (projects.value.length === 0) return props.i18n.noProjectsHint as string
  // 已有命中项目 → 永远不要遮挡列表（无论后台是否还在检查）
  if (filteredGroups.value.length > 0) return null
  // 搜索态零命中：给出明确空态，而不是让列表区空白（历史 bug）
  if (searchActive.value) return tf("searchNoMatch", activeQuery.value)
  if (viewMode.value === "needsSync") {
    // 暂停中不会有任何检查在跑：不能继续显示「正在检查…」；phase → 文案的映射在 utils/needsSyncText
    const hint = formatNeedsSyncText({
      progress: needsSyncProgress,
      i18n: props.i18n,
      mode: "empty",
      paused: gitOpsPaused.value,
    })
    // 本分支绝不能返回 null：该值同时是「是否渲染列表」的开关，null 会让列表区整块空白
    // （历史 bug 的形态）。未知 phase / 缺文案时退到最保守的提示。
    return hint ?? (props.i18n.needsSyncNotFetched as string)
  }
  if (viewMode.value !== "all") {
    // 智能视图空态：命中集为空时给出可执行提示，不能把整个列表区留白。
    // 收藏是默认落地视图，文案已存在（viewModeStarredEmpty），不另建重复键。
    if (viewMode.value === "starred") return props.i18n.viewModeStarredEmpty as string
    if (viewMode.value === "uncommitted") {
      // 「有变更」依赖异步 git status：数据没就绪（或已暂停，永远不会就绪）时
      // 不能断言「没有变更」，否则首屏会显示一个持续数秒的假空态。
      if (gitOpsPaused.value) return props.i18n.gitOpsPausedTip as string
      const loaded = projects.value.every((p) => scheduler.has(p.id, "workingTree"))
      return loaded ? (props.i18n.uncommittedEmpty as string) : null
    }
    if (viewMode.value === "archived") return props.i18n.archivedEmpty as string
    return null
  }
  if (activeCategory.value) return null
  return props.i18n.selectCategoryHint
})

// ── 仓库链接一致性校验（仅在进入统计视图时执行；见审查报告 §P0-2 的门控要求）──
const {
  auditRows,
  auditing,
  runAudit,
  runAuditIfChanged,
} = useRepoLinkAudit(props.manager, projects, {
  // 手动加载模式：用户尚未点击加载时不跑链接审计（进入页面零自动 git 调用）
  enabled: () => currentView.value === "stats" && statsLoaded.value,
  isPaused: () => gitOpsPaused.value,
})

// ── 提交分析（批量读取各项目提交日志；结果持久化，首次进入复用缓存，无缓存时自动分析一次）──
const {
  analysisStats,
  commitRuleStats,
  analyzing: analysisAnalyzing,
  analyzed: analysisAnalyzed,
  analyzedAt: analysisAnalyzedAt,
  // 行数统计域（独立进度/时间戳/失败计数：不再与提交分析互相覆盖）
  lineAnalyzing,
  lineAnalyzed,
  lineAnalyzedAt,
  lineFailedCount,
  fetchFailures,
  truncatedProjectIds,
  runAnalysis,
  runLineStatsAnalysis,
  ensureAnalysis,
  ensureLineStats,
  viewSettings: analysisViewSettings,
  loadViewSettings,
  updateViewSettings,
  effectiveRuleCheckProjectId,
  setRuleCheckProject,
  loadRuleCheckPrefs,
  ruleConfig,
  updateCommitRuleConfig,
  projectLineRanking,
  lineStatsStale,
  lineStatsSummary,
  selectedExtensions,
  updateSelectedExtensions,
  getProjectFileLines,
  refreshLineStatsProject,
  lineDetailRefreshing,
  staleCommitProjectIds,
} = useCommitAnalysis(props.manager, projects, scheduler)

/** 行数统计视图：项目详情弹窗目标项目 id（非空即打开弹窗，关闭时清空） */
const lineDetailProjectId = ref("")

/** 提交分析 / 行数统计的全局 lane（同一时刻两域共用运行锁，通常只有一条） */
const analysisPipelineLanes = computed(() =>
  globalPipelines.value.filter((lane) => lane.op === "analysis" || lane.op === "lineStats"),
)

/**
 * 提交分析（手动触发）：用全局 lane 包住真实抓取与聚合。
 * 已在分析中时仍调用原函数（它会排队/拒绝），但不新建 lane，避免显示一条并未执行的分析。
 */
async function runAnalysisWithPipeline(projectId?: string | string[]) {
  if (analysisAnalyzing.value || lineAnalyzing.value) {
    await runAnalysis(projectId)
    return
  }
  await runGlobalPipeline("analysis", tf("pipelineAnalysis"), ANALYSIS_STAGE_PLAN, async (stepper) => {
    stepper.step("prepare")
    stepper.step("analysisScan")
    const ran = await runAnalysis(projectId, (stage) => stepper.step(stage))
    // 被在途分析拒绝：本次没有真正执行，收 lane 而不是画成完成
    if (!ran) stepper.skip()
  })
}

/** 行数统计（手动触发）：与提交分析共用一份运行锁，在途时直接交回原函数排队 */
async function runLineStatsWithPipeline() {
  if (analysisAnalyzing.value || lineAnalyzing.value) {
    await runLineStatsAnalysis()
    return
  }
  await runGlobalPipeline("lineStats", tf("pipelineLineStats"), ANALYSIS_STAGE_PLAN, async (stepper) => {
    stepper.step("prepare")
    stepper.step("analysisScan")
    const ran = await runLineStatsAnalysis((stage) => stepper.step(stage))
    if (!ran) stepper.skip()
  })
}

/** 行数详情单项目刷新：同样展示一条短 lane，步骤与全量分析一致（只是目标为单项目） */
async function refreshLineStatsProjectWithPipeline(projectId: string) {
  if (lineDetailRefreshing.value || analysisAnalyzing.value || lineAnalyzing.value) {
    await refreshLineStatsProject(projectId)
    return
  }
  await runGlobalPipeline("lineStats", tf("pipelineLineStats"), ANALYSIS_STAGE_PLAN, async (stepper) => {
    stepper.step("prepare")
    stepper.step("analysisScan")
    const ran = await refreshLineStatsProject(projectId, () => stepper.step("analysisAggregate"))
    if (!ran) stepper.skip()
  })
}

// ── 代码统计报告（单项目 git numstat 统计：团队总览/贡献度/技术债务/热点；进入视图自动生成）──
const {
  reportData,
  running: reportRunning,
  refreshing: reportRefreshing,
  generated: reportGenerated,
  projectId: reportProjectId,
  range: reportRange,
  currentProject: reportCurrentProject,
  runReport,
  setRange,
  setProject,
  ensureReport,
  fetchFilePatch,
  markStale: markReportStale,
} = useCodeReport(props.manager, projects, props.i18n)

/** 代码报告全局 lane（手动生成 / 切项目 / 切范围；自动后台刷新不显示，避免首屏被动画遮挡） */
const reportPipelineLanes = computed(() =>
  globalPipelines.value.filter((lane) => lane.op === "report"),
)

/** 统一包装报告生成：已有一轮在跑时交回原函数排队，不新建重复 lane */
async function runReportWithPipeline() {
  if (reportRunning.value || reportRefreshing.value) {
    await runReport()
    return
  }
  try {
    await runGlobalPipeline("report", tf("pipelineReport"), REPORT_STAGE_PLAN, async (stepper) => {
      stepper.step("prepare")
      stepper.step("reportScan")
      const outcome = await runReport({ onStage: (stage) => stepper.step(stage) })
      // 被在途请求挡下 / 项目范围已变：真正产出由补跑完成，本次 lane 不再画成完成
      if (outcome !== "ran") stepper.skip()
    })
  } catch {
    // 报告面板已展示失败态；lane 由 runLocalPipeline 收敛为 fail
  }
}

/** 切换时间范围：内部会重算报告，同样用 lane 表达真实扫描与聚合 */
async function setRangeWithPipeline(range: Parameters<typeof setRange>[0]) {
  if (reportRunning.value || reportRefreshing.value) {
    await setRange(range)
    return
  }
  try {
    await runGlobalPipeline("report", tf("pipelineReport"), REPORT_STAGE_PLAN, async (stepper) => {
      stepper.step("prepare")
      stepper.step("reportScan")
      const outcome = await setRange(range, (stage) => stepper.step(stage))
      if (outcome !== "ran") stepper.skip()
    })
  } catch {
    // 同上：失败态由报告面板呈现
  }
}

/** 切换项目：清空旧报告后重算，展示与新项目一致的 lane */
async function setProjectWithPipeline(projectId: string) {
  if (reportRunning.value || reportRefreshing.value) {
    await setProject(projectId)
    return
  }
  try {
    await runGlobalPipeline("report", tf("pipelineReport"), REPORT_STAGE_PLAN, async (stepper) => {
      stepper.step("prepare")
      stepper.step("reportScan")
      const outcome = await setProject(projectId, (stage) => stepper.step(stage))
      if (outcome !== "ran") stepper.skip()
    })
  } catch {
    // 同上：失败态由报告面板呈现
  }
}

// 报告只依赖当前项目的本地历史与路径配置；fetch 修改 remoteRefs、只暂存改 workspace
// 都不应让本地历史报告过期。版本来自共享账本，多个观察方各自比较，不消费任何脏集。
watch(
  () => {
    const id = reportCurrentProject.value?.id ?? ""
    if (!id) return ""
    return `${id}|${scheduler.revisionOf(id, "config")}|${scheduler.revisionOf(id, "history")}`
  },
  () => { markReportStale() },
)

// 提交分析 / 行数统计：只按各自真实输入版本判断过期，不自动跑昂贵扫描；
// 行数统计按 workspace + history + 扩展名筛选，提交分析只看 history + config。
const analysisStale = computed(() =>
  analysisAnalyzed.value && staleCommitProjectIds.value.length > 0,
)
// 行数统计的过期判定由 composable 统一维护（输入版本 + 项目集合 + 跨会话待复核）

// ── 报告导出（单文件 HTML，含内联 SVG 图表）──
const { exporting: reportExporting, exportHtml: exportReportHtml } = useReportExport({
  i18n: props.i18n,
  report: reportData,
  currentProject: reportCurrentProject,
  generated: reportGenerated,
  running: reportRunning,
})

const {
  detectedTerminals,
  scanTerminals,
  handleOpenTerminal,
} = useTerminalLaunch({
  openFolder: (path: string) => { void openLocalPath(path) },
})

// ── 扫描导入 ──
const {
  showScanDialog,
  scanError,
  scanSelection,
  scanDirs,
  handleOpenScan,
  handleCloseScan,
  handleStartScan,
  handleToggleSelectAll,
  toggleScanItem,
  handleImportSelected,
} = useScanImport({
  scanResults,
  activeCategory,
  startScan,
  importScanResults,
  loadProjects,
  getScanDirs: () => props.manager.getScanDirs(),
  setScanDirs: (dirs: string[]) => props.manager.setScanDirs(dirs),
  tf,
})

// ── 项目配置导出（给 GitDesk 桌面端）──
const { exportForDesktop } = useProjectTransferExport({
  manager: props.manager,
  i18n: props.i18n,
})

// ── Git 配置弹窗（项目级入口；全局配置走设置弹窗 GitConfigSection 分区）──
const {
  showGitConfig,
  gitConfigScope,
  gitConfigProjectPath,
  gitConfigTitle,
  handleOpenProjectGitConfig,
  closeGitConfig,
} = useGitConfigDialog({ manager: props.manager, projects })

// ── Git 操作 handler 集群 ──
const {
  commitOutputs,
  commitSuccessTokens,
  clearCommitOutput,
  generatingMsgs,
  gitOpLoading,
  genStashDescLoading,
  generatedStashMsg,
  tagPushLoading,
  handleGitOp,
  handleDiscard,
  handleHunkAction,
  handleDiscardMany,
  handleGenStashDesc,
  handleStashConfirmMsg,
  handleStashPop,
  handleStashApply,
  handleStashDrop,
  handleCreateTag,
  handleDeleteTag,
  handlePushTag,
  handleAbortMerge,
  handleContinueMerge,
  handleResolveConflict,
  handleCommit,
  handleAmend,
  handleGenerateMsg,
  handleDeepGenerateMsg,
  handleStageGenerateCommit,
} = useGitHandlers({
  projects, showConfirm, safeGitOp, tf,
  discardFile, discardFiles, stageAllItems, getStagedOverview, doCommit, undoLastOp, generateCommitMsg, deepGenerateCommitMsg,
  getCommitRuleConfig: () => ruleConfig.value,
  amendCommit,
  stageHunkItem, unstageHunkItem, discardHunkItem,
  doStashSave, doStashPop, doStashApply, doStashDrop, generateStashDesc,
  createTagOp, deleteTagOp, pushTagOp,
  abortMergeOp, resolveConflictOp, continueMerge,
  bumpCardRefresh, loadWorkingTree,
  runLocalPipeline,
})

// ── 刷新操作集群 ──
const {
  remoteStatusLoading,
  remotePlatformLoading,
  refreshingWorkingTree,
  refreshingAllRemotes,
  refreshingAllRemotesDone,
  handleRefreshWorkingTree,
  handleRefreshRemoteStatus,
  handleRefreshRemotePlatform,
  handleRefreshAllRemotes,
} = useRefreshOps({
  projects,
  getConcurrency: () => props.manager.getGitConcurrency(),
  // 监听开启时批量可省掉每项目一次 git remote -v（.git/config 变化由探测层自愈）
  isWatchEnabled: () => probeConfig.value.watch.enabled,
  tf,
  scheduler,
  runLocalPipeline,
})

// ── 实时探测（三层：.git 文件监听 → 工作区轮询 → 网络慢轮询）──
// 只负责决定「何时」调用既有 scheduler 入口，去重/单飞/新鲜度仍归调度器，不新增派发路径。
const probeConfig = ref<ProbeConfig>(DEFAULT_PROBE_CONFIG)
/** 上次自动网络轮询结果（仅本次会话；不落盘，也不进入项目导入导出） */
const probeNetworkStatus = ref<{ lastAt: number | null, failures: number }>({
  lastAt: null,
  failures: 0,
})

/** 读取并归一化探测配置（逐字段钳位兜底） */
async function loadProbeConfig() {
  try {
    probeConfig.value = await props.manager.getProbeConfig()
  } catch {
    // 存储读取失败时回落到默认配置：探测是增强能力，
    // 不能因一次读取失败中断 onMounted 后续流程（否则 start() 永不执行，探测整体静默失效）
    probeConfig.value = DEFAULT_PROBE_CONFIG
  }
}

/** 读取「需同步」后台检查平台白名单（失败回落默认全部） */
async function loadRemoteCheckPlatforms() {
  try {
    remoteCheckPlatforms.value = await props.manager.getRemoteCheckPlatforms()
  } catch {
    remoteCheckPlatforms.value = [...DEFAULT_REMOTE_CHECK_PLATFORMS]
  }
}

/**
 * 保存探测配置并让运行中的探测立即按新配置重排（无需重启面板）。
 * 用 try/finally 保证即使持久化失败也把新配置应用到运行中的探测，
 * 避免出现「内存已改、实际仍在按旧配置跑」的不一致。
 */
async function saveProbeConfig(next: ProbeConfig) {
  probeConfig.value = clampProbeConfig(next)
  try {
    await props.manager.setProbeConfig(probeConfig.value)
  } catch {
    // 落盘失败不回滚内存值：本次会话仍按用户选择生效，下次启动回落到已持久化的旧值
  } finally {
    gitProbe.applyConfig()
  }
}

/**
 * 推送/提交成功结果自动关闭秒数。
 * 默认 5 秒；0 表示不自动关闭。读取失败沿用默认，保存失败保留本次会话内存值。
 */
const successAutoCloseSeconds = ref(DEFAULT_SUCCESS_AUTO_CLOSE_SECONDS)

async function loadSuccessAutoCloseSeconds() {
  try {
    successAutoCloseSeconds.value = await props.manager.getSuccessAutoCloseSeconds()
  } catch {
    successAutoCloseSeconds.value = DEFAULT_SUCCESS_AUTO_CLOSE_SECONDS
  }
}

async function saveSuccessAutoCloseSeconds(seconds: number) {
  successAutoCloseSeconds.value = clampSuccessAutoCloseSeconds(seconds)
  try {
    await props.manager.setSuccessAutoCloseSeconds(successAutoCloseSeconds.value)
  } catch {
    // 与其它设置一致：落盘失败不回退本次会话选择，下次启动读取已持久化值
  }
}

/**
 * 保存「需同步」检查平台并让当前轮按新白名单重排。
 * 落盘失败不回滚内存值（本次会话按用户选择生效，下次启动回落旧值）。
 */
async function saveRemoteCheckPlatforms(next: PlatformKey[]) {
  const normalized = clampRemoteCheckPlatforms(next)
  const changed = normalized.join(",") !== remoteCheckPlatforms.value.join(",")
  remoteCheckPlatforms.value = normalized
  try {
    await props.manager.setRemoteCheckPlatforms(normalized)
  } catch {
    // 落盘失败不回滚内存值，保持与其它设置一致的会话内生效语义
  }
  gitProbe.applyConfig()
  if (changed && currentView.value === "list" && viewMode.value === "needsSync" && panelVisible.value) {
    void ensureNeedsSyncData({ restart: true })
  }
}

/**
 * 已建立 .git 文件监听的项目数。
 * 设置弹窗打开时刷新一次即可——该值仅用于解释「监听是否真的生效」，
 * 不需要实时跟随（每秒轮询一次反而增加无谓开销）。
 */
const probeWatchedCount = ref(0)
/** 已建立工作区根监听的项目数；由探测层计数变化回调刷新，不引入新的轮询。 */
const probeWorkspaceWatchedCount = ref(0)

/** 面板根元素（可见性门控用：Dock 隐藏时祖先 display:none，不能只看 document.visibilityState） */
const panelRootEl = ref<HTMLElement | null>(null)

/**
 * 面板是否真实可见。
 *
 * document.visibilityState 对「Dock 被隐藏 / 被其他 Dock 顶掉 / 页签切走」全部返回 visible，
 * 故必须叠加元素级判据，否则关闭面板后探测仍全天候轮询（审查报告 §P0-3）。
 *
 * ⚠️ 默认 true 而非「检测结果」：首帧 ref 尚未绑定（null）时不能据此判定为不可见，
 * 否则一旦 IntersectionObserver 不可用就永久停机（探测再也起不来）。初始值只是乐观缺省，
 * 真正的判定由 syncPanelVisible() 在挂载后立即执行并持续校正。
 */
const panelVisible = ref(true)

function detectPanelVisible(): boolean {
  const el = panelRootEl.value
  if (!el) return true // 首帧/已卸载：不据此停机，避免永久关停探测
  if (!el.isConnected) return false
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return false
  const check = (el as HTMLElement & { checkVisibility?: (opts?: Record<string, unknown>) => boolean }).checkVisibility
  if (typeof check === "function") {
    try {
      return check.call(el, { checkOpacity: false, checkVisibilityCSS: true })
    } catch {
      // 老内核不支持参数对象时退回无参调用
      try { return check.call(el) } catch { /* 落到下方兜底 */ }
    }
  }
  return el.getClientRects().length > 0
}

/**
 * 统一可见性校正入口（唯一真源）：
 * 元素级检测 → 写 panelVisible → 通知探测层。观察器、visibilitychange、挂载时都走这里，
 * 避免两条可见性信号（document / 元素）互相漂移。
 */
function syncPanelVisible(): void {
  const visible = detectPanelVisible()
  if (panelVisible.value === visible) {
    // 状态未变也要喂给 probe：panelVisible 的初值可能与 probe 内部 lastVisible 不同步
    gitProbe.setVisible(visible)
    return
  }
  panelVisible.value = visible
  gitProbe.setVisible(visible)
}

/** 视图是否在前台：文档可见 + 面板元素真实可见（独立窗口页签模式同样适用） */
function isProbeActive(): boolean {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return false
  return panelVisible.value
}

/**
 * 根元素可见性观察：Dock/页签显隐（class 切换 display:none）会触发 intersection 变化。
 *
 * ⚠️ 必须等 ref 真正绑定后再 observe：onMounted 内此时已绑定，故直接 observe；
 * 若元素缺失/环境不支持 IntersectionObserver，则退化为仅依赖 window focus/blur +
 * document.visibilitychange 的校正（不会永久停机）。
 */
let panelVisibilityObserver: IntersectionObserver | null = null
function setupPanelVisibilityObserver(): void {
  const el = panelRootEl.value
  if (typeof IntersectionObserver === "undefined" || !el) return
  panelVisibilityObserver = new IntersectionObserver((entries) => {
    // 取最后一条（同一次回调里同一元素可能有多次状态变化）
    const last = entries[entries.length - 1]
    if (!last) return
    panelVisible.value = last.isIntersecting && detectPanelVisible()
    gitProbe.setVisible(panelVisible.value)
  }, { threshold: 0 })
  panelVisibilityObserver.observe(el)
}

/** 文档可见性变化（最小化/切窗口）：与元素级检测合并后统一喂给探测层 */
function handleDocumentVisibilityChange(): void {
  if (panelRootEl.value) syncPanelVisible()
}


/**
 * 当前应在探测层保持轮询的项目集合（**当前可见**，不是「曾经展示过」）。
 *
 *   - 列表视图：当前实际渲染卡片的项目（视图/分类/搜索/标签过滤后的 `filteredGroups`）；
 *   - 统计视图已由用户加载：数据覆盖全部项目，保留原有全量轮询；
 *   - 其余视图没有项目摘要卡片，停止后台探测，避免不可见项目长期占用定时器与 git 进程。
 */
const probeVisibleProjectIds = computed<Set<string>>(() => {
  if (currentView.value === "list") {
    const ids = new Set<string>()
    for (const group of filteredGroups.value) {
      for (const project of group.projects) ids.add(project.id)
    }
    return ids
  }
  if (currentView.value === "stats" && statsLoadRequested.value) {
    return new Set(projects.value.map((p) => p.id))
  }
  return new Set()
})

/** 根监听租约：卡片报告视口相交/展开，探测层再按可见性与上限裁剪。 */
const workspaceWatchLeases = provideWorkspaceWatchLeases()

const gitProbe = useGitProbe({
  manager: props.manager,
  projects,
  scheduler,
  getConfig: () => probeConfig.value,
  isPaused: () => gitOpsPaused.value,
  isActive: isProbeActive,
  enabledPlatforms: () => remoteCheckPlatforms.value,
  isProjectDisplayed: (id) => probeVisibleProjectIds.value.has(id),
  onNetworkResult: (result) => {
    probeNetworkStatus.value = { lastAt: result.at, failures: result.failed }
  },
  onWatchCountChange: ({ git, workspace }) => {
    probeWatchedCount.value = git
    probeWorkspaceWatchedCount.value = workspace
  },
})
/** 可见项目集合变化：同步探测层轮询范围（新可见项目回基准间隔，隐藏项目退出轮询） */
watch(probeVisibleProjectIds, () => {
  gitProbe.refreshVisibility()
})
watch(workspaceWatchLeases.candidates, (ids) => {
  gitProbe.setWorkspaceWatchCandidates(ids)
}, { immediate: true })
/** 手动「立即检测」：清空预筛基准强制真查一轮 */
async function handleProbeNow() {
  probeWatchedCount.value = gitProbe.getWatchedCount()
  probeWorkspaceWatchedCount.value = gitProbe.getWorkspaceWatchedCount()
  await gitProbe.probeNow()
}
/** 项目编辑弹窗状态 */
const editDialogProjectId = ref("")
/** Markdown 文档预览弹窗状态 */
const markdownPreviewProject = ref<GitProject | null>(null)
const markdownPreviewInitialFile = ref<string | undefined>(undefined)

/** 打开 Markdown 文档预览弹窗 */
function openMarkdownPreview(project: GitProject, fileName: string) {
  markdownPreviewProject.value = project
  markdownPreviewInitialFile.value = fileName
}

/** 关闭 Markdown 文档预览弹窗 */
function closeMarkdownPreview() {
  markdownPreviewProject.value = null
  markdownPreviewInitialFile.value = undefined
}

// 项目脚本入口已并入工作区浏览器底部面板（卡片按钮直接打开该面板），故不再持有独立弹窗状态

onMounted(async () => {
  document.addEventListener("click", closeIdeMenuOnOutside)
  document.addEventListener("visibilitychange", handleDocumentVisibilityChange)
  document.addEventListener("keydown", handleCommandPaletteShortcut)
  await initializeListStartup({
    loadPreferences: async () => {
      await Promise.all([
        loadGitOpsPaused(), // 暂停状态决定恢复后是否允许补载
        loadShowArchived(), // 归档是否可见影响首屏项目集合
        loadCardLayout(), // 手风琴 / 详细必须在第一张卡片挂载前确定
        loadCardCompact(), // 密度同样影响卡片首帧
        loadSuccessAutoCloseSeconds(), // 成功结果倒计时时长影响首帧后的自动收起
      ])
    },
    loadProjects,
    markReady: () => { listStartupReady.value = true },
  })
  loadCommitTemplates()
  scanTerminals() // 扫描当前平台可用的内置终端
  await loadCompareBaseBranch() // 恢复 Compare 深链基线分支（默认 main）
  await loadGiteaSiteUrl() // 恢复 Gitea 站点地址（默认沿用原地址）
  loadGitConcurrency()
  loadNetworkTimeout()
  loadLocalTimeout()
  await loadRemoteCheckPlatforms()
  // 预载提交规则检查偏好（含描述最短字数阈值），保证设置弹窗打开即显示已保存值
  void loadRuleCheckPrefs()
  // 实时探测配置：必须在 start() 之前加载，否则会按默认值建立监听与定时器
  await loadProbeConfig()
  // 可见性门控：先做一次元素级校正并挂观察器，再启动探测（探测启动时 isActive() 已是真实状态）
  setupPanelVisibilityObserver()
  syncPanelVisible()
  // 默认视图是「收藏」：viewMode 的初值不会触发 watch(viewMode)，首屏在这里补一次，
  // 等价于用户点选「收藏」（补载池按域取数、预算内先渲染）。
  if (viewMode.value !== "all") void ensureListViewData()
  gitProbe.start()
  // start 只按当前（可能已就绪的）可见集合排一次定时器；这里显式同步一次，避免首屏数据早于 start 时漏排
  gitProbe.refreshVisibility()
  // 不自动选择分类：等用户点选分类 TAB 后由 watch(activeCategory) 按需加载该分类。
  // 默认「收藏」视图的命中项目已在上方按域补载，其余视图/分类一律等到用户点选再加载
  //（原 200ms initTimer 已随之移除）。
})

onUnmounted(() => {
  document.removeEventListener("click", closeIdeMenuOnOutside)
  document.removeEventListener("visibilitychange", handleDocumentVisibilityChange)
  document.removeEventListener("keydown", handleCommandPaletteShortcut)
  panelVisibilityObserver?.disconnect()
  panelVisibilityObserver = null
  // 后台远程检查：中止在飞 fetch 并清理轮次计时器
  needsSyncCheck.dispose()
  // 智能视图补载：置中断标记，池内剩余项目不再 spawn 本地 git（在飞的几条自然结束）
  smartViewAborted = true
  smartViewLoadToken++
  // 渲染预算定时器随卸载清理（避免卸载后回调仍触发；统计页与智能视图共用）
  statsLoadTimers.clearAll()
  // 统计页后台状态加载：置中断标记（在飞 git 调用自然结束，剩余不再发起）
  statsLoadAborted = true
  // 探测持有 fs.watch 句柄与定时器，必须随组件卸载释放（否则多窗口/反复开关面板会累积泄漏）
  gitProbe.destroy()
})

/**
 * 项目集合变化时同步探测。
 *
 * ⚠️ 用 `id:path` 签名而非 `projects.length`：只比长度会漏掉「删除一个又新增一个」
 *    （长度不变）与「项目改了路径」（长度不变）这两类集合变更，探测会继续监听旧 gitdir
 *    直到 5 分钟后的周期性重建。签名同时含 path，故改路径也能立即重解析。
 */
const projectProbeSignature = computed(() =>
  projects.value.map((p) => `${p.id}:${p.path}`).join("|"),
)
watch(projectProbeSignature, () => {
  gitProbe.syncProjects()
  gitProbe.refreshVisibility()
  // 项目集合/路径变化后，旧轮结果不再可信：先静默取消，再按当前项目集重排。
  // 新鲜度由 scheduler.clearProject（编辑/删除）与「新项目没有时间戳」自然决定，
  // 不再维护「本会话查过」布尔（它无法覆盖取消/部分失败/集合变化）。
  needsSyncCheck.cancel({ silent: true })
  if (viewMode.value === "needsSync") void ensureNeedsSyncData()
})

/** 暂停期间探测不执行（isPaused 已由 getConfig/isPaused 注入），恢复时立即补一轮并重排定时器 */
watch(gitOpsPaused, (paused) => {
  // 暂停即中止「需同步」的本地/远程检查（恢复时由下方 watch 重新 start）
  if (paused) {
    needsSyncCheck.cancel({ silent: true })
    // 暂停时也立即释放文件源，不能只让回调早退而把句柄留到恢复。
    gitProbe.applyConfig()
  }
  if (!paused) {
    void gitProbe.probeNow()
    // 暂停期间网络定时器不保留；恢复后按剩余间隔重排（已到期则立即补一轮）
    gitProbe.applyConfig()
  }
})

/**
 * 显示/隐藏归档项目会改变「需同步」远程检查的队列：
 * 隐藏时归档项目不入队；重新显示后若不重排，只落后、从未查过的归档项目永远不会补查。
 */
watch(showArchived, () => {
  if (currentView.value !== "list" || viewMode.value !== "needsSync") return
  needsSyncCheck.cancel({ silent: true })
  void ensureNeedsSyncData()
})

/** 点击外部关闭顶栏菜单（添加/平台过滤；卡片内菜单由 ProjectCard 自行管理） */
function closeIdeMenuOnOutside(e: MouseEvent) {
  const target = e.target as HTMLElement | null
  if (target && !target.closest(".gp-add-wrap")) {
    showAddMenu.value = false
  }
  if (target && !target.closest(".gp-platform-wrap")) {
    showPlatformMenu.value = false
  }
}

/**
 * 补齐给定项目集的状态最小数据集（pushStatus + workingTree），用于**用户主动选择分类**的路径。
 * commitLog/branches/stash 不在列表视图中展示，无需加载。
 * 分支名由调度器解析一次并缓存分发给两个查询；在途与已加载均由调度器去重。
 *
 * ⚠️ 只给「点分类 TAB」这类**显式、一次性、用户盯着进度**的场景用。
 * 智能视图（收藏 / 归档 / 需同步 / 有变更）一律走 `ensureSmartViewData`：
 * 本函数经 `runProjectLoadBatch` → `useBatchProgress.runChain` 全局串行，
 * 一批长任务会把后续视图切换的补载堵在队列里，且切走不会停手。
 */
async function ensureStatusFor(list: GitProject[]) {
  if (gitOpsPaused.value) return
  await runProjectLoadBatch(list, (id) => ensureProjectStatus(id))
}

/**
 * 加载当前分类列表视图所需的最小状态数据（分类切换 / 切回列表 / 首次进入共用）。
 * 未选择分类时不加载任何项目——首屏零 git 调用，等用户点选分类后再按需加载该分类。
 */
async function loadCurrentCategoryList() {
  const catId = activeCategory.value
  if (!catId) return
  // 分类切换是显式动作：先作废智能视图补载池的剩余项目，避免两套全量池并行扫同一批仓库
  smartViewLoadToken++
  const list = projects.value.filter((p) => p.categoryId === catId)
  await ensureStatusFor(list)
}

/** 切换分类时懒加载该分类下项目的数据（仅列表视图需要；非列表视图由统计视图统一加载，避免看不见的预加载） */
watch(activeCategory, async (catId) => {
  if (!catId || gitOpsPaused.value) return
  if (currentView.value !== "list") return
  await loadCurrentCategoryList()
})

/** 统计页后台状态加载中（工具条状态文案 + 刷新按钮禁用） */
const statsLoading = ref(false)
/** 统计页后台加载进度（已尝试/总数；仅状态文案使用） */
const statsLoadProgress = ref({ done: 0, total: 0 })
/** 在途的全量加载 Promise（重复进入 / 智能视图复用，避免重复派发） */
let statsLoadFull: Promise<void> | null = null
/** 卸载标记：卸载后剩余项目不再发起 git 查询（已完成结果仍有效） */
let statsLoadAborted = false
/** 渲染预算定时器（统计页全量加载与智能视图补载共用；随组件卸载统一清理） */
const statsLoadTimers = new TimerRegistry()

/** 统计视图全量刷新中（工具条刷新按钮转圈禁用） */
const statsRefreshing = ref(false)
// statsRefreshedAt 由共享调度器的成功时间派生（见上方），页面不再单独记账

/** 预算等待器：返回可取消的 Promise，work 先完成时清掉定时器 */
function createBudgetWaiter(ms: number): { promise: Promise<void>, cancel: () => void } {
  let handle: TimerHandle | null = null
  const promise = new Promise<void>((resolve) => {
    handle = statsLoadTimers.setTimeout(resolve, ms)
  })
  return {
    promise,
    cancel: () => {
      if (handle !== null) {
        statsLoadTimers.clear(handle)
        handle = null
      }
    },
  }
}

/**
 * 预算竞速：最多等 `ms`，超时即返回；被等的任务**继续在后台跑**（不取消）。
 *
 * 统计页与智能视图补载共用：两者都是「预算内先渲染、其余后台增量补」，
 * 差别只在超时后调用的后续动作，不需要两套等待实现。
 */
async function raceWithBudget(task: Promise<unknown>, ms: number): Promise<void> {
  const waiter = createBudgetWaiter(ms)
  try {
    await Promise.race([task, waiter.promise])
  } finally {
    // task 先完成时必须清掉预算定时器，否则每次进入都会留下一个未触发的句柄
    waiter.cancel()
  }
}

/**
 * 统计页状态加载（缓存优先 + 渲染预算）。
 *
 * 关键点：
 * - 已有缓存的项目直接参与渲染，不等待任何 git；
 * - 未缓存项目用**独立并发池**加载，不占 useBatchProgress 的全局批次锁
 *   （否则切到列表/分析时，新批次会排队等这批长任务完成）；
 * - 预算到期即返回（剩余项目后台继续），调用方据此立即恢复视图切换能力。
 */
async function ensureStatsDataLoadedBudgeted(budgetMs: number): Promise<void> {
  if (gitOpsPaused.value) return
  const list = projects.value
  if (list.length === 0) return

  // 已有在途后台加载：复用同一轮，不再派发第二批
  if (statsLoadFull) {
    const waiter = createBudgetWaiter(budgetMs)
    try {
      await Promise.race([statsLoadFull, waiter.promise])
    } finally {
      waiter.cancel()
    }
    return
  }

  const pending = list.filter((p) => !(scheduler.has(p.id, "pushStatus") && scheduler.has(p.id, "workingTree")))
  if (pending.length === 0) return

  statsLoading.value = true
  statsLoadProgress.value = { done: 0, total: pending.length }
  const concurrency = Math.max(1, props.manager.getGitConcurrency())
  const work = poolProcess(pending, concurrency, async (p) => {
    // 暂停/卸载后不再发起剩余项目（已完成的结果仍保留）
    if (gitOpsPaused.value || statsLoadAborted) return
    try {
      await ensureProjectStatus(p.id)
    } catch {
      // 单项目失败静默：不阻断其余项目（失败详情由卡片/统计刷新入口呈现）
    } finally {
      statsLoadProgress.value = {
        ...statsLoadProgress.value,
        done: statsLoadProgress.value.done + 1,
      }
    }
  })
    .catch((e: unknown) => {
      console.warn("[gitPush] 项目状态后台加载失败", e)
    })
    .finally(() => {
      statsLoading.value = false
      if (statsLoadFull === work) statsLoadFull = null
    })
  statsLoadFull = work

  const waiter = createBudgetWaiter(budgetMs)
  try {
    await Promise.race([work, waiter.promise])
  } finally {
    waiter.cancel()
  }
}

/** 链接审计排队中（同一轮只排一次） */
let statsAuditPending = false

/**
 * 链接一致性审计：不再进入即跑。
 *
 * 它与状态加载共用同一个本地 git 池，进入即跑会让首屏峰值从 2N 变成 3N，
 * 且与状态查询互相抢槽位。这里改为等状态全量加载完成后再后台跑；
 * 由于是用户手动加载触发的链路，即使期间切走统计页也会跑完（force 绕过 enabled）。
 *
 * @param opts.onlyIfChanged true = 仅当项目指纹（含 *Url）变化时重跑；
 *   用于「切回统计页」——链接编辑发生在列表视图时 watch 被 enabled 门控挡掉，
 *   回到统计页必须按指纹补审，否则矩阵长期停留在旧结果。
 */
function scheduleStatsAudit(opts?: { onlyIfChanged?: boolean }): void {
  // 同一轮只排一次：加载/刷新/切回统计页在等待状态加载期间合并
  if (statsAuditPending) return
  statsAuditPending = true
  const full = statsLoadFull ?? Promise.resolve()
  void (async () => {
    try {
      await full
    } catch {
      // 状态加载失败不影响审计（审计自身按项目隔离失败）
    }
    statsAuditPending = false
    if (gitOpsPaused.value) return
    try {
      if (opts?.onlyIfChanged) await runAuditIfChanged()
      else await runAudit({ force: true })
    } catch (e: unknown) {
      console.warn("[gitPush] 仓库链接一致性校验失败", e)
    }
  })()
}

/**
 * 手动加载项目状态（进入页面不自动加载）。
 * 首次加载与全量刷新都由用户点击触发；同一面板会话内已加载过则再次进入直接展示缓存。
 */
async function loadStatsData() {
  if (statsLoading.value || statsRefreshing.value) return
  if (gitOpsPaused.value) {
    showMessage(props.i18n.gitOpsPausedTip, 3000, "info")
    return
  }
  statsLoadRequested.value = true
  await ensureStatsDataLoadedBudgeted(RENDER_BUDGET_MS)
  scheduleStatsAudit()
}

/**
 * 手动全量刷新（已加载状态下点击工具条）：强制重查全部项目的状态最小数据集。
 * 与首次加载的区别是不走缓存短路——调度器 refresh 模式会强制重查，
 * 批内并发仍受 git 并发设置约束，进度经 runBatchWithProgress 复用头部旋转指示器。
 */
async function refreshStatsData() {
  if (statsRefreshing.value || projects.value.length === 0) return
  if (gitOpsPaused.value) {
    showMessage(props.i18n.gitOpsPausedTip, 3000, "info")
    return
  }
  statsLoadRequested.value = true
  statsRefreshing.value = true
  try {
    await runGlobalPipeline(
      "stats",
      tf("pipelineStatsRefresh"),
      STATS_STAGE_PLAN,
      async (stepper) => {
        stepper.step("prepare")
        // 后台首次加载仍在跑时先等它：同一批项目被两套批次重复遍历没有收益
        const inFlight = statsLoadFull
        if (inFlight) await inFlight
        stepper.step("statsQuery")
        let done = 0
        const total = projects.value.length
        await runBatchWithProgress(projects.value, tf("refreshingLabel"), async (p) => {
          try {
            await scheduler.loadStatus(p.id, { mode: "refresh" })
          } finally {
            // 失败也计入已处理数：只报真实完成量，不推测剩余耗时
            done++
            stepper.detail(tf("statsLoadingProgress", done, total))
          }
        })
      },
    )
    scheduleStatsAudit()
  } finally {
    statsRefreshing.value = false
  }
}

/** 切换视图时按目标视图补齐数据：列表→当前分类状态；统计→不自动加载（由用户点击）；分析→复用缓存或首次自动分析；行数统计→复用缓存（无缓存需手动分析）；报告→自动生成一次 */
watch(currentView, async (view) => {
  // 不再因「离开列表 / 切到统计等视图」中止「需同步」检查：一轮有 60s 预算，
  // 让它跑完比「切走中止、切回重排」更省；面板不可见时另有 watch(panelVisible) 兜底。
  if (view === "list") {
    // 按当前 viewMode 补载：智能视图（需同步 / 有变更 / 收藏 / 归档）各有自己的命中域，
    // 不能一律回落到「当前分类」—— 否则从统计页切回列表时，需同步/有变更可能只加载
    // 了分类项目，甚至打断还在后台跑的智能补载池。
    await ensureListViewData()
  }
  // 项目状态采用手动加载模式：进入只展示会话内已有数据或未加载空态，
  // 不发起任何 git（含链接审计）；由用户点击「加载项目状态」触发。
  // 但已加载过时切回统计页需要按项目指纹补审：链接/路径编辑通常发生在列表视图，
  // 那时的项目 watch 被 enabled 门控挡掉，不补审会让矩阵长期陈旧。
  if (view === "stats" && statsLoaded.value && !gitOpsPaused.value) {
    scheduleStatsAudit({ onlyIfChanged: true })
  }
  if (view === "analysis" && !gitOpsPaused.value) await ensureAnalysis()
  // 行数排行与提交分析共用 analysis 物理视图；其缓存加载是纯本地存储读取、不触发 git，
  // 故与 ensureAnalysis 一并无条件执行（暂停 git 操作时仍须恢复过滤选择与上次行数数据，否则重启后勾选丢失）
  if (view === "analysis") await ensureLineStats()
  if (view === "report" && !gitOpsPaused.value) await ensureReport()
})

/**
 * 智能视图额外需要状态数据的项目集。
 *
 * 收藏 / 归档视图不依赖分类过滤，历史上漏在 viewMode 补载清单之外：
 * 既没有发起状态查询，也没有进入任何加载池，卡片摘要因此长期没有数据。
 * 现在由 ensureListViewData 统一补载，可见卡片出现后自然进入探测层的可见集合。
 */
function viewModeStatusProjects(mode: ViewMode): GitProject[] | null {
  if (mode === "starred") return starredProjects.value
  if (mode === "archived") return projects.value.filter((p) => p.archived)
  return null
}

/**
 * 当前列表视图应做的补载（currentView 切回列表 / viewMode 切换 / 解除暂停三处共用）。
 *
 * 各智能视图的命中判据不同，不能共用一份「全量双域」：
 *   - needsSync：先本地 ensure（0 网络），再后台远程检查；
 *   - uncommitted：只需 workingTree（文件状态）；
 *   - starred/archived：按项目集补双域（卡片摘要要同时显示变更与远程徽章）；
 *   - all：按当前分类懒加载。
 *
 * 收起卡片缺的另一个域由 ProjectCard.onMounted 的 ensureProjectStatus 懒补齐，
 * 用「非命中项目不付第二个域」换整体切换速度。
 */
async function ensureListViewData(): Promise<void> {
  const mode = viewMode.value
  if (mode === "needsSync") {
    await ensureNeedsSyncData()
    return
  }
  if (mode === "uncommitted") {
    await ensureSmartViewData(projects.value, { workingTreeOnly: true })
    return
  }
  const list = viewModeStatusProjects(mode)
  if (list) {
    await ensureSmartViewData(list)
    return
  }
  await loadCurrentCategoryList()
}

/**
 * 切换到智能视图（需同步 / 有变更 / 收藏 / 归档）时，补齐命中判定所需的状态数据。
 *
 * ⚠️ `needsSync` 必须在此列：它的命中判据是
 * `pushStatuses[id].remotes[*].ahead > 0 || behind > 0`，而 ahead/behind 只有跑过
 * loadStatus/checkPushStatus 才有值。历史实现漏了「需拉取」的补载，
 * 导致「刚进面板就直接点需拉取」时 pushStatuses 为空 → 列表空白。
 *
 * ⚠️ 性能（本轮修复的核心）：一律走 `ensureSmartViewData`，**不再用 `ensureStatusFor`**。
 * 后者经 `useBatchProgress.runChain` 全局串行，一批跑满 N 个项目期间，
 * 切到任何其他视图的补载都会排在它后面，表现为「切回收藏又在加载全部仓库」；
 * 而且它不感知切走，用户离开后仍会把整批跑完。现在：缓存优先（全命中 0 进程）、
 * 预算内先渲染、进入即令上一轮停手、远程检查照旧在后台。
 */
watch(viewMode, async (mode) => {
  // 切离「需同步」不中止当前轮：start() 已幂等，切回时直接复用仍在跑的轮次，
  // 进度不归零、已完成项目不重查（重复加载的主要来源就是这里原来的 cancel）。
  // 「全部」视图不需要补载（分类由 activeCategory 单独驱动），但要先作废上一轮补载池的剩余项目：
  // 切走即停手，不能让「有变更」那一批在用户已经离开后继续扫全量。
  if (mode === "all") {
    smartViewLoadToken++
    return
  }
  await ensureListViewData()
})

/**
 * 面板不可见（最小化 / Dock 被其它页签顶掉 / 窗口隐藏）时中止「需同步」检查，
 * 重新可见时再按剩余项目补一轮。
 *
 * 这是「没人看就不联网」的唯一兜底：面板内切视图不再中止，若连这里也不管，
 * 用户关掉面板后后台仍会继续 fetch 到 60s 预算用完。重新可见时必须主动补一轮——
 * 隐藏/显示不会触发 currentView / viewMode 的 watch，否则检查会停在半截。
 */
watch(panelVisible, (visible) => {
  if (!visible) {
    needsSyncCheck.cancel({ silent: true })
    return
  }
  if (currentView.value === "list" && viewMode.value === "needsSync") void ensureNeedsSyncData()
})

/** 解除暂停时按当前上下文补载数据（暂停期间跳过的加载在恢复后立即补齐） */
watch(gitOpsPaused, async (paused) => {
  if (paused) return
  // 提交分析物理视图（顶部提交分析 / 规则检查 / 行数排行共用）：暂停期间跳过的缓存加载/首次分析在恢复后补齐
  if (currentView.value === "analysis") {
    await ensureAnalysis()
    await ensureLineStats()
    return
  }
  // 代码统计报告视图：暂停期间跳过的首次生成在恢复后补齐
  if (currentView.value === "report") {
    await ensureReport()
    return
  }
  // 项目状态采用手动加载：恢复暂停不自动加载（需用户重新点击加载/刷新）
  if (currentView.value === "stats") return
  // 其余非列表视图没有需要补载的状态数据
  if (currentView.value !== "list") return
  // 列表视图按当前 viewMode 补载（需同步会顺带发起首次远程检查，其余走各自命中域）
  await ensureListViewData()
})

/** 本地目录新增：失败抛回弹窗展示并保留填写内容 */
function handleAddFromDialog(data: ProjectAddPayload): Promise<GitProject> {
  return addProject(data.name, data.path, data.catId, undefined, {
    localPaths: data.localPaths,
    pathDevices: data.pathDevices,
  })
}

/** 链接克隆新增：信号覆盖克隆阶段，成功后项目由 composable 追加到当前列表 */
function handleAddFromClone(
  draft: CloneProjectDraft,
  ctx: CloneRunContext & { onPhase: (phase: ProjectClonePhase) => void },
): Promise<GitProject> {
  return addClonedProject({ ...draft, signal: ctx.signal }, ctx.onOutput, ctx.onPhase)
}

/** 从统计视图跳转到指定项目 */
function onViewProject(projectId: string) {
  const project = findProject(projects, projectId)
  if (!project) return
  // 记为跨视图「当前项目」：随后进入单项目视图（仓库清理）默认落到它
  activeProjectId.value = projectId
  // 切换到列表视图
  currentView.value = "list"
  // 切换到项目所属分类
  if (project.categoryId) {
    activeCategory.value = project.categoryId
  }
  // 设置搜索词为项目名称，方便快速定位
  searchQuery.value = project.name
}

/**
 * 从关系图的失败详情回到已有处理入口。
 * 只导航，不自动重试：重新执行仍走各入口自己的确认、写锁与防重入检查。
 */
function handlePipelineFailure(failure: OpFailureInfo) {
  const destination = remediationForFailure(failure)
  if (!destination) return
  if (destination.view === "list") {
    onViewProject(destination.projectId)
    return
  }
  if (destination.view === "analysis") {
    currentView.value = "analysis"
    analysisSubTab.value = destination.analysisTab
    return
  }
  currentView.value = destination.view
}

/**
 * 批量推送当前列表内所有待推送项目（串行）。
 * 不走逐项目预检：预检是逐项目网络探测，批量并行会打满网络池，命中后也无法连续弹确认框；
 * 非快进等失败会落到该项目的输出面板，并在汇总提示里计为失败。
 */
async function handleBatchPush() {
  if (batchPushRunning.value) return
  const summary = await runBatchPush()
  if (!summary) {
    showMessage(tf("pushAllNoPending"), 3000, "info")
    return
  }
  const message = summary.canceled > 0
    ? tf("batchPushDoneCanceled", summary.ok, summary.failed)
    : summary.skipped > 0
      // 被跳过的项目（推送进行中/已同步）不能静静消失：否则「成功 N，失败 0」与用户看到的项目数对不上
      ? tf("batchPushDoneSkipped", summary.ok, summary.failed, summary.skipped)
      : tf("batchPushDone", summary.ok, summary.failed)
  showMessage(message, 5000, summary.failed > 0 ? "error" : "info")
}

/**
 * 批量刷新远程状态（「刷新远程」按钮）。
 *
 * 覆盖全部项目：「需同步」的判断依赖 `refs/remotes/*`，只有 fetch 才会更新，
 * 所以刷的是「所有项目的远端快照」，不是当前列表（详见 remoteRefreshTargets 注释）。
 * 单项目失败不打断整批，结束后按成功 / 失败数给一条汇总提示。
 */
async function handleRefreshRemotes() {
  const summary = await handleRefreshAllRemotes(remoteRefreshTargets.value)
  if (!summary) return
  const ok = summary.total - summary.failed
  const message = summary.failed > 0
    ? tf("refreshRemotesAllPartial", ok, summary.failed)
    : tf("refreshRemotesAllDone", ok)
  showMessage(message, 3000, summary.failed > 0 ? "error" : "info")
}

/**
 * 推送全部：直接让 git 推送，由它完成唯一的远程协商。
 *
 * 只有 porcelain 明确报告当前分支被拒时，才探测被拒远程并给出同步/合并处置；网络、认证等
 * 普通失败保留原错误。同步完成后只重推原先被拒的远程，已成功的远程不重复推送。
 */
async function handlePushToAll(id: string): Promise<Record<string, any>> {
  if (!findProject(projects, id)) return {}
  const result = await pushToAll(id)
  const rejectedKeys = PLATFORM_META
    .filter((pm) => result[pm.key]?.rejections?.some((ref: { retryable?: boolean }) => ref.retryable))
    .map((pm) => pm.key)
  if (rejectedKeys.length === 0) return result

  let pre
  try {
    pre = await classifyPushRejections(id, { keys: rejectedKeys })
  } catch {
    return result
  }
  // 本地领先（远端被回退）时推送即快进，没有决策必要；
  // localBehind 是「远程没推进但本地跟踪 ref 领先 HEAD」，同样必须先拉取/合并。
  const moved = pre.remotes.filter((r) => r.localBehind || (r.moved && r.relation !== "localAhead"))
  if (moved.length === 0) return result

  const retryKeys = moved.map((r) => r.key)
  const names = moved.map((r) => r.remoteName).join(" / ")
  const diverged = moved.filter((r) => r.relation === "diverged")
  const allEquivalent = diverged.length === moved.length && diverged.every((r) => r.equivalent)
  const unknown = moved.some((r) => r.relation === "unknown")
  if (allEquivalent) {
    showConfirm(
      tf("preflightEquivalentTitle"),
      tf("preflightEquivalentBody", names),
      () => { void smartPullThenPush(id, moved, retryKeys) },
      tf("preflightEquivalentAction"),
    )
  } else if (diverged.length > 0 || unknown) {
    showConfirm(
      tf("preflightDivergedTitle"),
      tf("preflightDivergedBody", names),
      () => { void smartPullThenPush(id, moved, retryKeys) },
      tf("preflightDivergedAction"),
    )
  } else {
    showConfirm(
      tf("preflightTitle"),
      tf("preflightBody", names),
      () => { void pullThenPush(id, retryKeys) },
      tf("preflightPullFirst"),
    )
  }
  return result
}

/** 落后处置：并行取回各目标分支，再串行快进工作区；全部成功后才重推原先被拒的远程 */
async function pullThenPush(id: string, retryKeys: PlatformKey[]) {
  const result = await pullBehindTargets(id, retryKeys)
  if (!result.success) return
  await retryRejectedRemotes(id, retryKeys)
}

/** 分叉处置收尾：逐个判断拉取（内容一致则合并、旧副本才对对齐、有独有提交即中止），全部通过后重推 */
async function smartPullThenPush(
  id: string,
  targets: { key: PlatformKey, remoteName: string }[],
  retryKeys: PlatformKey[],
) {
  for (const t of targets) {
    const result = await smartPullSingle(id, t.key)
    if (!result.ok) return
  }
  await retryRejectedRemotes(id, retryKeys)
}

/** 强制推送二次确认：--force-with-lease 覆盖远程历史，需明确同意 */
function handleForcePushToAll(id: string) {
  showConfirm(
    tf("forcePushConfirm"),
    tf("forcePushConfirmBody"),
    () => { void forcePushToAll(id) },
    tf("forcePush"),
  )
}

function handleRemove(project: GitProject) {
  showConfirm(tf("deleteProjectTitle"), tf("deleteProjectConfirm", project.name), () => {
    removeProject(project.id)
  })
}

async function handleSwitchBranch(id: string, branch: string) {
  await safeGitOp(tf("switchBranchFailed"), () => switchBranch(id, branch))
}

// ---- 项目聚合管理操作 ----

/** 打开项目编辑弹窗 */
function openEditDialog(project: GitProject) {
  editDialogProjectId.value = project.id
}

/** 编辑弹窗的收藏按钮读父层实时项目，不读打开弹窗时的整份快照 */
const editDialogProject = computed(() => findProject(projects, editDialogProjectId.value))

/** 编辑弹窗保存后同步状态（路径/远程可能已变，清空该项目调度缓存防 ensure 用旧状态短路；
 *  智能跳过缓存已由 manager 的 updateProjectMeta/refreshRemotes 统一失效） */
async function handleEditSaved() {
  const id = editDialogProjectId.value
  editDialogProjectId.value = ""
  await loadProjects()
  if (id) {
    // 新路径必须先进入 projects 再清缓存：若在 loadProjects 之前清，清后发起、仍读旧路径的
    // 查询会拿到新代际并写回旧仓库明细，等新路径落地后反而被 ensure 当成已加载而跳过。
    scheduler.clearProject(id)
    void ensureProjectStatus(id).catch(() => {})
  }
  // 远程配置可能已变：在「需同步」视图时重排检查（clearProject 已清该项目新鲜度与失败冷却；
  // restart 是必须的 —— id 集合没变，幂等 start 会直接复用旧轮）
  if (viewMode.value === "needsSync") void ensureNeedsSyncData({ restart: true })
}

/** 仓库链接更新：仅刷新列表，不关闭弹窗 */
async function handleUrlsUpdated() {
  await loadProjects()
}

/**
 * 历史重写（修正/删除提交）后强制重查受影响项目的推送状态。
 * ahead 计数已随 hash 变化，而 ensure 语义会因已有缓存跳过；纯本地比对不联网，代价一次 for-each-ref。
 */
function handleCommitsRewritten(projectIds: string[]) {
  for (const id of projectIds) {
    // 历史改写不只影响推送 ahead：日志/图/分支装饰等卡片缓存与所有历史快照都要失效。
    // 这里发布 workspace + history 版本，卡片沿用既有脏域重载路径。
    scheduler.markWrite(id)
    scheduler.invalidate(id, "log", "logStats", "branches", "conflicts", "graph", "reflog", "branchCompare")
    void scheduler.loadPushStatus(id, { force: true }).catch(() => {})
  }
}

/** 统一的异步操作错误处理包装器 */
async function safeGitOp(label: string, fn: () => Promise<void>) {
  try {
    await fn()
  } catch (e: unknown) {
    showMessage(`${label}: ${getErrorMessage(e)}`, 5000, "error")
  }
}

// ---- 分类管理 ----

async function handleAddCategory(name: string, color: string) {
  if (!name) return
  await addCategoryFn(name, color)
}

/** 分类行内编辑提交：改名/改色后由 useProjectCrud 就地更新 categories，TAB 与卡片下拉同步刷新 */
async function handleUpdateCategory(id: string, name: string, color: string) {
  if (!id || !name) return
  await updateCategoryFn(id, name, color)
}

async function handleDeleteCategory(id: string) {
  const cat = categories.value.find((c) => c.id === id)
  if (!cat) return
  showConfirm(tf("deleteCategoryTitle"), tf("deleteCategoryConfirm", cat.name), () => {
    doDeleteCategory(id)
  })
}

async function doDeleteCategory(id: string) {
  // 删除的正是当前选中分类时回退为「未选择」（不自动跳第一个）：与进入面板时的语义一致，
  // 由用户自行指定下一个分类
  if (activeCategory.value === id) {
    activeCategory.value = ""
  }
  await deleteCategoryFn(id)
}

/** 推送分支模式 */
const pushBranchMode = ref<"all" | "head">(props.manager.getPushBranchMode())

async function handleSaveBranchMode(mode: "all" | "head") {
  pushBranchMode.value = mode
  await props.manager.setPushBranchMode(mode)
}

/** 设置汇总弹窗的显示设置年份选项（数据年份 ∪ 今年 ∪ 已保存年份，与分析视图共用逻辑） */
const settingsYearOptions = computed(() =>
  buildYearOptions(analysisStats.value.entries, analysisViewSettings.value.range),
)

// 推送状态派生视图（远程同步视图/推送判定，供 ProjectCard 函数 props）
const { remoteView, needsPushFor, currentBranchNeedsPush } = usePushStatusView(pushStatuses)

/** 提交信息草稿（按项目 id；仅会话内存，卡片折叠 / 切分类卸载面板时不丢） */
const commitDrafts = ref<Record<string, string>>({})

// ── 卡片服务注入（五分组契约，消除中间人 props/emits：共享数据 / 响应式 Record / 派生函数 / 操作集群）──
provide(CARD_SERVICES_KEY, {
  manager: props.manager,
  updateProjectMeta,
  // 项目查询调度器（单飞/新鲜度/脏标记唯一权威，卡片经此重载自持数据）
  scheduler,
  recordCommitActivity,
  shared: {
    i18n: props.i18n,
    categories,
    starSaving,
    detectedTerminals,
    commitTemplates,
    commitDrafts,
    // 规则配置与生成侧（storage）同源：面板实时校验、一键提交闸门都按用户配置判定
    commitRuleConfig: ruleConfig,
    // 卡片高亮与列表过滤共用防抖后的生效词，避免「高亮已变、列表未变」两套时间基准
    searchQuery: activeQuery,
    compareBaseBranch,
    successAutoCloseSeconds,
  },
  records: {
    pushStatuses,
    workingTrees,
    committing,
    stashLoading,
    pushOutputs,
    pullOutputs,
    opPipelines,
    commitOutputs,
    commitSuccessTokens,
    generatingMsgs,
    gitOpLoading,
    genStashDescLoading,
    generatedStashMsg,
    tagPushLoading,
    remoteStatusLoading,
    remotePlatformLoading,
    refreshingWorkingTree,
  },
  derived: {
    getPushStatus,
    isPulling,
    isPushing,
    remoteView,
    needsPushFor,
    currentBranchNeedsPush,
  },
  ops: {
    toggleStar,
    switchBranch: handleSwitchBranch,
    deleteBranch,
    createBranch,
    renameBranch,
    setBranchUpstream,
    previewMerge,
    handleMergeBranch: mergeBranch,
    handleContinueMerge,
    listCompareRefs,
    compareRefs,
    compareFile,
    cherryPickCommit,
    revertCommit,
    searchCommits,
    handleRemove,
    openEditDialog,
    openMarkdownPreview,
    openProjectGitConfig: handleOpenProjectGitConfig,
    handleOpenTerminal,
    handleRefreshWorkingTree,
    handleRefreshRemoteStatus,
    refreshRemotePlatform: handleRefreshRemotePlatform,
    ensureProjectStatus,
    refreshProjectStatus,
    handleGitOp,
    stageItem,
    unstageItem,
    stageAllItems,
    unstageAllItems,
    handleCommit,
    handleAmend,
    handleGenerateMsg,
    handleDeepGenerateMsg,
    handleStageGenerateCommit,
    clearOutput: clearCommitOutput,
    handleDiscard,
    handleHunkAction,
    handleDiscardMany,
    handleStashConfirmMsg,
    handleGenStashDesc,
    handleStashPop,
    handleStashApply,
    handleStashDrop,
    handleCreateTag,
    handlePushTag,
    handleDeleteTag,
    handleResolveConflict,
    handleAbortMerge,
    confirmPullSingle,
    confirmSmartPull,
    pushSingle,
    pushToAll: handlePushToAll,
    retryRejectedRemotes,
    pullBehindTargets,
    handleForcePushToAll,
    cancelPush,
    clearRemoteOutput,
    openRepoWebUrl,
    openLocalPath,
  },
})
</script>

<style lang="scss">
@use "./styles/index.scss";
</style>
