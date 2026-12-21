<!-- gitPush 仓库清理视图入口容器（体检扫描编排 + 全部项目排行 + 大文件列表 + 旧历史回收 + 清理向导弹窗） -->
<template>
  <div
    ref="panelRootEl"
    class="grcp-panel"
  >
    <!-- 空状态：无项目 -->
    <EmptyState
      v-if="projects.length === 0"
      icon="mdi:source-repository"
      :text="i18n.noProjectsStats"
    />

    <template v-else>
      <!-- 吸附区：项目上下文与 Tab 常驻；扫描阈值/动作下移到 Tab 内容，避免吸顶区堆满控件。
           流水线仍留在吸附区，运行中不把结果区往下推。 -->
      <div class="grcp-sticky">
        <RepoCleanHeader
          :i18n="i18n"
          :tab="activeTab"
          :projects="projects"
          :project-id="projectId"
          :busy="panelBusy"
          :scanning="scanning"
          :scanned="hasRun"
          :result="result"
          :batch-running="batchRunning"
          :batch-progress="batchProgress"
          :pruning="pruning"
          :auto-prune-remote="autoPruneRemote"
          :secret-scanning="secretScanning"
          :secret-batch-running="secretBatchRunning"
          :secret-batch-progress="secretBatchProgress"
          :secret-progress="secretProgress"
          :secret-scanned-at="secretResult?.scannedAt ?? ''"
          @update-project="updateProject"
          @update-auto-prune="updateAutoPrune"
          @refresh-remotes="refreshRemotes"
          @open-folder="openProjectFolder"
          @open-wizard="openWizard"
        />

        <!-- 体检类型切换：两个面板都保持挂载（勾选/筛选不因切 Tab 丢失） -->
        <SectionTabs
          v-model="activeTab"
          class="grcp-tabs"
          :items="tabItems"
          :aria-label="i18n.repoCleanTabSwitchLabel"
        />

        <!-- 单项目体检真实流水线：体积→对象→路径→锚定→时间线依次推进；空仓库时后两段标跳过。
             放在吸附区里紧凑展示，运行中不挤占结果区。 -->
        <OpPipeline
          v-if="activeTab === 'blobs' && pipelineLanes.length"
          :lanes="pipelineLanes"
          :i18n="i18n"
          compact
          show-detail
        />
      </div>

      <!-- 其他页面 fetch/prune、提交或清理改写历史后：保留旧结果供对照，但明确标过期 -->
      <div
        v-if="resultStale"
        class="grcp-stale-banner"
        role="status"
      >
        <span>{{ i18n.repoCleanResultStale }}</span>
        <Button
          variant="ghost"
          size="xsmall"
          icon="refresh"
          :disabled="panelBusy"
          @click="rescanStaleResult"
        >
          {{ i18n.repoCleanRescan }}
        </Button>
      </div>

      <div
        v-show="activeTab === 'blobs'"
        class="grcp-tabpanel"
      >
        <!-- 本 Tab 的扫描设置与主操作：阈值只影响大文件体检，故不占全局吸顶区 -->
        <RepoCleanScanBar
          :i18n="i18n"
          :threshold-mb="thresholdMb"
          :busy="panelBusy"
          :scanning="scanning"
          :scanned="hasRun"
          :batch-running="batchRunning"
          :batch-mode="batchMode"
          @update-threshold="updateThreshold"
          @run-scan="runScan"
          @run-all="runAllProjects"
        />

        <!-- 全部项目占用排行：快筛回答「哪些项目最占空间」，点行下钻到单项目详细大文件分析 -->
        <RepoCleanBatchSection
          v-if="batchHasResult || batchRunning"
          :i18n="i18n"
          :rows="batchRows"
          :running="batchRunning"
          :progress="batchProgress"
          :stale="batchStale"
          :summary="batchSummary"
          :cached-at="batchCachedAt"
          :threshold-mb="thresholdMb"
          :busy="panelBusy"
          @open-project="openProjectFromBatch"
          @run-deep="runDeepProjects"
          @cancel="cancelBatch"
        />

        <!-- 当前项目概览 + 大文件明细：下钻后滚到这里，避免详情落在视口外 -->
        <div
          ref="detailAnchor"
          class="grcp-detail"
        >
          <RepoCleanSummary
            :i18n="i18n"
            :result="result"
            :scanning="scanning"
            :has-run="hasRun"
            :scan-error="scanError"
          />

          <!-- 口径补丁 + 旧历史回收入口（不可达对象 > 0 才出现，正常仓库不改变布局） -->
          <RepoCleanOrphanNote
            v-if="unreachableStats.count > 0"
            :i18n="i18n"
            :count="unreachableStats.count"
            :share-pct="unreachableStats.sharePct"
            :reclaiming="reclaiming"
            :reclaim-error="reclaimError"
            :busy="panelBusy"
            @reclaim="reclaimOrphanObjects"
          />

          <!-- 大文件列表（全部超阈值 blob；窄窗时排在概览卡之后） -->
          <LargeBlobSection
            v-if="result && result.objectCount > 0"
            :i18n="i18n"
            :blobs="result.topBlobs"
            :pack-size="result.packSize"
            :remote-stale="result.remoteStale ?? []"
            :remote-stale-count="result.remoteStaleCount ?? 0"
            :busy="panelBusy"
            :pruning="pruning"
            :prune-error="pruneError"
            @delete-blob="onDeleteBlob"
            @delete-blobs="onDeleteBlobs"
            @prune="runPruneRemotes"
          />
        </div>
      </div>
    </template>

    <div
      v-show="activeTab === 'secrets'"
      class="grcp-tabpanel"
    >
      <!-- 全部项目敏感信息扫描：一次性串行扫描全部仓库，摘要落盘（只存计数） -->
      <SecretScanBatchSection
        v-if="projects.length > 0"
        :i18n="i18n"
        :rows="secretBatchRows"
        :running="secretBatchRunning"
        :progress="secretBatchProgress"
        :summary="secretBatchSummary"
        :stale="secretBatchStale"
        :scope="secretBatchScope"
        :mode="secretBatchMode"
        :marks-error="secretMarksError"
        :busy="panelBusy"
        @run="runSecretBatch"
        @cancel="cancelSecretBatch"
        @open-project="openProjectFromSecretBatch"
        @update:scope="updateSecretBatchScope"
      />

      <!-- 敏感信息扫描：独立于大文件体检，手动触发；结果只在本视图内存中 -->
      <SensitiveScanSection
        v-if="projects.length > 0"
        :i18n="i18n"
        :project-id="currentProject?.id ?? ''"
        :result="secretResult"
        :preferred-mode="secretBatchMode"
        :marks="secretMarks"
        :marks-usable="secretMarksUsable"
        :marks-error="secretMarksError"
        :scanning="secretScanning"
        :progress="secretProgress"
        :error="secretError"
        :busy="panelBusy || secretMarking"
        :stale-after-clean="secretStaleAfterClean"
        :auto-prune="autoPruneRemote"
        :pruning="pruning"
        :prune-error="pruneError"
        :plan-items="secretPlan.items.value"
        :plan-replace-count="secretPlan.replaceCount.value"
        :plan-delete-count="secretPlan.deleteCount.value"
        :plan-invalid-count="secretPlan.invalidCount.value"
        @run="onSecretViewRun"
        @cancel="cancelSecretScan"
        @prune="runSecretPrune"
        @mark="onSecretMarkOne"
        @mark-many="onSecretMarkMany"
        @unmark="onSecretUnmark"
        @set-plan="onSecretSetPlan"
        @add-plan="onSecretAddPlan"
        @clear-plan="onSecretClearPlan"
        @run-plan="onSecretRunPlan"
        @open-commit-diff="openSecretCommitDiff"
      />
    </div>

    <!-- BFG 清理向导弹窗（自包含：前置检查 + 执行 + 结果 + 强推入口） -->
    <CleanWizardDialog
      v-if="showWizard && currentProject"
      :key="currentProject.id"
      :i18n="i18n"
      :manager="manager"
      :scheduler="scheduler"
      :project="currentProject"
      :threshold-mb="thresholdMb"
      :preset="wizardPreset"
      :scan-result="result"
      @close="onWizardClose"
    />

    <!-- 敏感信息「查看该提交 diff」：复用只读提交审阅流（多文件连续浏览，定位到命中文件） -->
    <CommitDiffReviewDialog
      v-if="diffFile && currentProject"
      :key="`${currentProject.id}\0${diffHash}`"
      :i18n="i18n"
      :project="currentProject"
      :hash="diffHash"
      :files="diffFiles"
      :focus-file="diffFile"
      @close="diffFile = null"
    />
  </div>
</template>

<script setup lang="ts">
// gitPush 仓库清理视图入口容器（单项目体检 + 全部项目排行 + 大文件列表 + 清理向导入口）
//
// 注意：本视图由根组件以 `v-if` 挂载，切换视图即卸载、组件状态必然丢失（原注释称"保留结果"是错的）。
// 因此：① 卸载时取消在飞扫描，避免离开后还在后台跑；② 全部项目排行把摘要写缓存，重进可恢复。
import type { SecretCleanDraft } from "../../utils/secretCleanPlan"
import type { GitProject, RepoBlobItem, RepoCleanWizardPreset, RepoScanResult, SecretFinding, SecretResolutionKind, SecretScanScope, FileChange } from "../../types"
import type { GitPushManager } from "../../GitPushManager"
import type { ProjectQueryScheduler } from "../../types/queryScheduler"
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue"
import CleanWizardDialog from "./CleanWizardDialog.vue"
import CommitDiffReviewDialog from "../ListView/CommitDiffReviewDialog.vue"
import EmptyState from "../common/EmptyState.vue"
import OpPipeline from "../ListView/OpPipeline.vue"
import SectionTabs from "../common/SectionTabs.vue"
import type { SectionTabItem } from "../common/sectionTabs"
import SecretScanBatchSection from "./SecretScanBatchSection.vue"
import SensitiveScanSection from "./SensitiveScanSection.vue"
import { usePipelineScope } from "../../composables/usePipelineScope"
import { useRepoCleanBatch } from "../../composables/useRepoCleanBatch"
import { useRepoCleanPrune } from "../../composables/useRepoCleanPrune"
import { useRepoCleanReclaim } from "../../composables/useRepoCleanReclaim"
import { useSecretCleanPlan } from "../../composables/useSecretCleanPlan"
import { useSecretResolutions } from "../../composables/useSecretResolutions"
import { useRepoSecretScan } from "../../composables/useRepoSecretScan"
import { useRepoSecretScanBatch } from "../../composables/useRepoSecretScanBatch"
import { REPO_SCAN_STAGE_PLAN } from "../../utils/opPipeline"
import { resolveRepoCleanProjectId } from "../../utils/repoCleanContext"
import { blobDeleteGlob, blobDeleteGlobs, unreachableObjectStats } from "../../utils/repoClean"
import type { BlobRuleSelection } from "../../utils/artifactRules"
import { openLocalPath, resolveValidPath } from "../../utils/project"
import { secretRuleLabel } from "../../utils/secretRules"
import LargeBlobSection from "./LargeBlobSection.vue"
import RepoCleanBatchSection from "./RepoCleanBatchSection.vue"
import RepoCleanHeader from "./RepoCleanHeader.vue"
import RepoCleanOrphanNote from "./RepoCleanOrphanNote.vue"
import RepoCleanScanBar from "./RepoCleanScanBar.vue"
import RepoCleanSummary from "./RepoCleanSummary.vue"
import { getErrorMessage } from "@/utils/stringUtils"
import { saveStrict } from "../../utils/strictSave"
import { showMessage } from "siyuan"
import Button from "@/components/Button.vue"

const props = defineProps<{
  i18n: Record<string, any>
  manager: GitPushManager
  /** 项目列表（供工具栏项目选择与全部项目体检） */
  projects: GitProject[]
  /** 项目查询调度器：远程刷新必须走它，才能与列表/统计共享单飞与失效 */
  scheduler: ProjectQueryScheduler
  /** 跨视图「当前项目」：列表里展开的项目 / 从统计跳转的项目（空串 = 无上下文） */
  contextProjectId?: string
}>()

const emit = defineEmits<{
  /** 视图内切换项目时回写给根组件的跨视图「当前项目」 */
  "update:projectId": [projectId: string]
}>()

/** 根组件提供的全局流水线作用域（未提供时 run 退化为直接执行） */
const pipelineScope = usePipelineScope()
/** 只展示体检 lane，避免统计/分析等其他全局任务串到本视图 */
const pipelineLanes = computed(() =>
  pipelineScope.lanes.value.filter((lane) => lane.op === "repoScan"),
)

/** 单项目扫描结果（视图本地持有；切视图卸载即丢弃） */
const result = ref<RepoScanResult | null>(null)
/** 当前结果来自哪条本机路径（空串 = 无结果）：路径变了旧结果口径就不成立 */
const resultPath = ref("")
/** 产出当前结果时捕获的仓库输入版本；之后任何相关版本前进都会让结果标过期 */
const resultInputKey = ref("")
/** 敏感扫描独立记录输入版本（与大文件结果不同源，不能共用一份） */
const secretInputKey = ref("")
const scanning = ref(false)
/** 扫描失败原因（非空时展示错误条，替代原 alert —— Electron 下原生 alert 会阻塞渲染进程） */
const scanError = ref("")
/** 是否已跑过体检（成功或失败都算）。派生而非独立 ref：避免与 result/scanError 三态重复。
 *  刻意不把 scanning 算进来：重扫期间保留上一轮结果，避免整块闪成 loading。 */
const hasRun = computed(() => !!result.value || !!scanError.value)

/** 仓库清理快照依赖的对象、引用、历史与项目配置版本（工作区未提交编辑不改变 git 对象） */
function repoCleanInputSignature(id: string): string {
  return [
    props.scheduler.revisionOf(id, "config"),
    props.scheduler.revisionOf(id, "history"),
    props.scheduler.revisionOf(id, "remoteRefs"),
    props.scheduler.revisionOf(id, "objects"),
  ].join(":")
}
const blobResultStale = computed(() => {
  if (!result.value) return false
  const project = currentProject.value
  if (!project) return false
  return resultInputKey.value !== repoCleanInputSignature(project.id)
})
const secretResultStale = computed(() => {
  if (!secretResult.value || secretStaleAfterClean.value) return false
  const project = currentProject.value
  if (!project) return false
  return secretInputKey.value !== repoCleanInputSignature(project.id)
})
/** 当前 Tab 展示的结果是否已被共享仓库版本推进甩在后面 */
const resultStale = computed(() =>
  activeTab.value === "blobs" ? blobResultStale.value : secretResultStale.value,
)

function rescanStaleResult(): void {
  if (activeTab.value === "secrets") runSecretScan(secretBatchScope.value)
  else runScan({ skipAutoPrune: true })
}
/** 不可达对象构成：决定说明行是否出现，并给卡片/说明提供数字 */
const unreachableStats = computed(() => unreachableObjectStats(result.value))
/** 清理向导弹窗开关 */
const showWizard = ref(false)
/** 面板根滚动容器：切换体检类型时回到顶部，避免停在另一个 Tab 的旧滚动位置 */
const panelRootEl = ref<HTMLElement | null>(null)
/** 单项目详情区锚点：从排行下钻后滚到这里，避免详情渲染在排行下方却看不见 */
const detailAnchor = ref<HTMLElement | null>(null)
/** 视图是否已卸载：等待批量收敛后再发扫描时用，避免离开视图后还 spawn git */
let disposed = false
/** 下钻令牌：连续点两行时只让最后一次生效，防止两轮扫描互相覆盖 */
let drillToken = 0
/** 打开向导时的预填参数（行内删除 / 推荐计划；null = 默认按当前阈值清理） */
const wizardPreset = ref<RepoCleanWizardPreset | null>(null)

/** 当前选中的项目 ID（上下文 > 持久化偏好 > 首个项目，见 utils/repoCleanContext） */
const projectId = ref("")
/** 大文件阈值（MB） */
const thresholdMb = ref(10)
/** 体检前自动 fetch --prune 全部远程（默认关，持久化；仅单项目扫描生效） */
const autoPruneRemote = ref(false)

/** 当前体检类型（仅会话内，默认大文件；两个面板都保持挂载） */
const activeTab = ref<RepoCleanTab>("blobs")

/** 切换体检类型回到顶部：两个面板共用面板根滚动，停在旧位置会像“没切换” */
watch(activeTab, () => {
  panelRootEl.value?.scrollTo({ top: 0 })
})

/** 体检类型切换条 */
const tabItems = computed<SectionTabItem<RepoCleanTab>[]>(() => [
  {
    id: "blobs",
    label: props.i18n.repoCleanTabBlobs,
    icon: "magnify",
    hint: props.i18n.repoCleanTabBlobsHint,
  },
  {
    id: "secrets",
    label: props.i18n.repoCleanTabSecrets,
    icon: "passwordVault",
    hint: props.i18n.repoCleanTabSecretsHint,
  },
])

/**
 * 全部项目占用排行：快筛（每仓一条 count-objects）+ 可选深度体检（完整对象扫描），摘要跨会话缓存。
 * 与单项目扫描共用 manager.scanRepoObjects，区别只在范围/并发/结果承载；快筛只回答「谁最占空间」。
 */
const {
  rows: batchRows,
  running: batchRunning,
  mode: batchMode,
  progress: batchProgress,
  stale: batchStale,
  summary: batchSummary,
  cachedAt: batchCachedAt,
  hasResult: batchHasResult,
  runAll: runBatchAll,
  cancel: cancelBatch,
  whenIdle: waitForBatchIdle,
  recordResult: recordBatchResult,
} = useRepoCleanBatch(props.manager, computed(() => props.projects), thresholdMb, props.scheduler)

/**
 * 敏感信息扫描（独立状态）：结果只驻留本视图内存，切项目/卸载即丢弃。
 * 与大文件体检互斥（busy 时按钮禁用），避免两轮长扫描同时压满本地 git 池。
 */
const secretResolutions = useSecretResolutions(props.manager, props.i18n)
const {
  result: secretResult,
  scanning: secretScanning,
  error: secretError,
  progress: secretProgress,
  run: runSecretScanTask,
  cancel: cancelSecretScan,
  reset: resetSecretScan,
} = useRepoSecretScan(props.manager)
const secretPlan = useSecretCleanPlan(secretResult)
/** 标记写入中：避免连点产生重复保存，也阻止同轮同时清空计划/重扫 */
const secretMarking = ref(false)
/** 刚跑完 BFG 清理：提示重新扫描敏感信息（不自动重扫全历史） */
const secretStaleAfterClean = ref(false)

/**
 * 全部项目敏感信息扫描：串行扫描 + 摘要持久化（只存计数，不存 finding/密钥原文）。
 * 与单项目扫描独立，避免「切项目」把整轮排行清空。
 */
const {
  rows: secretBatchRows,
  running: secretBatchRunning,
  progress: secretBatchProgress,
  scope: secretBatchScope,
  mode: secretBatchMode,
  stale: secretBatchStale,
  summary: secretBatchSummary,
  runAll: runSecretBatchAll,
  cancel: cancelSecretBatch,
  whenIdle: waitForSecretBatchIdle,
} = useRepoSecretScanBatch(props.manager, computed(() => props.projects), secretResolutions)

/** 全部项目扫描的范围（子组件是受控 v-model，需要显式写回 ref） */
function updateSecretBatchScope(scope: SecretScanScope) {
  secretBatchScope.value = scope
}

/** 打开某次敏感命中的提交 diff（先拉该提交的文件清单，选中命中文件） */
const diffFile = ref<FileChange | null>(null)
const diffFiles = ref<FileChange[]>([])
const diffHash = ref("")

async function openSecretCommitDiff(finding: SecretFinding) {
  const project = currentProject.value
  if (!project) return
  // 先清掉上一次的 diff 状态：拉取失败时不能把旧提交的内容留在弹窗里（项目可能已经换了）
  closeDiff()
  try {
    const files = await props.manager.getCommitFiles(resolveValidPath(project), finding.commit)
    if (files.length === 0) {
      showMessage(props.i18n.repoCleanSecretDiffEmpty, 4000, "info")
      return
    }
    diffFiles.value = files
    diffHash.value = finding.commit
    diffFile.value = files.find((file) => file.path === finding.path || file.oldPath === finding.path) ?? files[0]
  } catch (e: unknown) {
    // 这是「查看 diff」的取数失败，不是扫描失败：不能写进扫描错误槽（扫描结果仍然有效）
    showMessage(getErrorMessage(e) || String(e), 6000, "error")
  }
}

/** 仓库清理的两个体检类型：大文件 / 敏感信息 */
type RepoCleanTab = "blobs" | "secrets"

/** 当前项目对象 */
const currentProject = computed(() =>
  props.projects.find((p) => p.id === projectId.value) || null,
)

/** 当前项目在本机的实际路径（主路径不可用时回退 localPaths；空串 = 无项目） */
const currentRepoPath = computed(() => {
  const project = currentProject.value
  return project ? resolveValidPath(project) : ""
})

/** 当前仓库的持久标记（按规范化后的本机路径归属；换克隆不沿用） */
const secretMarks = computed(() => secretResolutions.marksFor(currentRepoPath.value))
const secretMarksUsable = computed(() =>
  !secretResolutions.loading.value
  && !secretResolutions.loadError.value
  && !secretStaleAfterClean.value,
)
const secretMarksError = computed(() => secretResolutions.loadError.value || secretResolutions.writeError.value)

/** 初始化：恢复持久化偏好（进视图一次；项目按「上下文 > 偏好 > 首个」解析） */
let prefsLoaded = false
async function ensurePrefs() {
  if (prefsLoaded) return
  prefsLoaded = true
  const prefs = await props.manager.storage.repoCleanPrefs.loadOrDefault()
  projectId.value = resolveRepoCleanProjectId(props.projects, prefs.projectId, props.contextProjectId ?? "")
  thresholdMb.value = prefs.thresholdMb
  autoPruneRemote.value = prefs.autoPruneRemote
}
ensurePrefs()

// 项目列表变化（新增/删除/导入）时守住选中项：当前项目被删则按同一规则重新解析，避免把悬空 id 传给 git
watch(
  () => props.projects.map((p) => p.id).join("\n"),
  () => {
    if (props.projects.some((p) => p.id === projectId.value)) return
    resetViewState()
    cancelBatch()
    cancelSecretBatch()
    projectId.value = resolveRepoCleanProjectId(props.projects, "", props.contextProjectId ?? "")
  },
)

// 同一项目被改了路径（编辑弹窗改主路径 / 本机换了可用备选路径）：已有结果来自另一条路径，
// 打包体积、大文件清单、向导预填都不可复用，直接作废并重选。用 sync 保证「先失效、后写入」：
// 切换项目的调用方（下钻）在赋值后立刻写入新结果，不能等微任务再把它清掉。
watch(currentRepoPath, (next, prev) => {
  if (!prev || !next || prev === next) return
  const hasBlobState = !!result.value || !!resultPath.value || scanning.value || !!scanError.value
  const hasSecretState = !!secretResult.value || secretScanning.value || !!secretError.value
  if (!hasBlobState && !hasSecretState) return
  resetViewState()
}, { flush: "sync" })

/** 持久化偏好（切换项目/阈值/自动复核勾选时；保存失败时回退选择并抛错，不谎报已保存） */
async function persistPrefs() {
  await saveStrict(props.manager.storage.repoCleanPrefs, {
    projectId: projectId.value,
    thresholdMb: thresholdMb.value,
    autoPruneRemote: autoPruneRemote.value,
  }, "git-push-repoclean-prefs")
}

/** 当前扫描的取消句柄与代号：切换项目/阈值、卸载视图时用它作废在飞结果 */
let scanToken = 0
let scanController: AbortController | null = null

/** 取消在飞扫描（不改结果，调用方自行决定是否清空） */
function cancelScan() {
  scanToken++
  scanController?.abort()
  scanController = null
  scanning.value = false
}

/** 关闭「查看提交 diff」弹窗并清掉其取数状态（切项目后旧提交/diff 不再有效） */
function closeDiff() {
  diffFile.value = null
  diffFiles.value = []
  diffHash.value = ""
}

/**
 * 单项目范围的统一复位：作废在飞任务、关闭依赖「当前项目」的弹窗、清掉结果与错误。
 *
 * 切换项目 / 当前项目路径变化 / 删除项目 / 视图卸载都走这里，避免同一段清理逻辑抄四份
 * （漏一处就会出现「换了项目但向导还开着、错误条还挂着」）。
 * 刻意不取消「全部项目」两类批量：它们是跨项目排行，切项目时继续跑是有意义的，
 * 由调用方按需再 `cancelBatch` / `cancelSecretBatch`。
 */
function resetViewState() {
  cancelScan()
  cancelPrune()
  cancelReclaim()
  resetSecretScan()
  secretStaleAfterClean.value = false
  drillToken++
  showWizard.value = false
  wizardPreset.value = null
  closeDiff()
  result.value = null
  resultPath.value = ""
  resultInputKey.value = ""
  secretInputKey.value = ""
  scanError.value = ""
}

/** 远端引用复核（fetch --prune）：大文件体检与单项目敏感扫描共用 */
const { pruning, pruneError, run: runPrune, cancel: cancelPrune } = useRepoCleanPrune(
  props.manager,
  props.i18n,
  {
    refreshRemote: (projectId, signal) => props.scheduler.refreshRemoteDetailed(projectId, {
      force: true,
      skipRemoteDetection: true,
      signal,
    }),
  },
)

/**
 * 回收旧历史对象（reflog 过期 + gc）：体检的「打包体积」包含仅被 reflog/悬空持有的旧历史，
 * 而大文件列表只统计 refs 可达 blob —— 这是让那部分空间真正回来的入口。
 * 不可逆（确认弹窗在 RepoCleanOrphanNote 里），执行期间与扫描/复核互斥。
 */
const {
  reclaiming,
  reclaimError,
  run: runReclaim,
  cancel: cancelReclaim,
} = useRepoCleanReclaim(props.manager, props.i18n)

/**
 * 单项目体检系的互斥集合：任意一项在跑都不允许再起扫描/复核/回收。
 *
 * 为什么收敛成 computed：这套布尔串原先在 11 个守卫与 4 个 `:busy` 里各抄一遍，
 * 2026-12 加 reclaiming 时漏了 4 处（按钮可点但 handler 静默挡下，看起来像「点了没反应」）。
 * 新增并发状态只改这里。
 */
const blobBusy = computed(() => scanning.value || batchRunning.value || pruning.value || reclaiming.value)
/** 敏感信息的两路扫描（单项目 / 全部项目） */
const secretBusy = computed(() => secretScanning.value || secretBatchRunning.value)
/**
 * 面板级互斥：两类扫描共用同一把本地 git 池，**双向**都要挡。
 * 原先只有敏感扫描挡大文件（anyBusy），反方向漏了——大文件体检/复核/回收/向导可以在
 * 敏感扫描进行中启动，甚至在历史扫描读 refs 时打开 BFG 重写。新增并发状态只改这里。
 */
const panelBusy = computed(() => blobBusy.value || secretBusy.value)

/**
 * 执行回收：成功即重扫（打包体积与对象构成都变了，不重扫会继续显示回收前的数字）。
 * 自动复核跳过：gc 与远端引用无关，不必联网。
 */
function reclaimOrphanObjects() {
  const project = currentProject.value
  if (!project || panelBusy.value) return
  void runReclaim(resolveValidPath(project), () => {
    props.scheduler.recordRepoChange(project.id, ["objects"])
    runScan({ skipAutoPrune: true })
  })
}

function updateProject(id: string) {
  if (id === projectId.value) return
  // 用户手动换项目：作废还在等待批量收敛的下钻，避免它稍后把项目改回去
  resetViewState()
  projectId.value = id
  // 回写给根组件：本视图选中的项目即跨视图「当前项目」
  emit("update:projectId", id)
  void persistPrefs()
}

/** 切换「体检前自动校验远程」：只持久化偏好，不立即重扫（下次体检生效） */
function updateAutoPrune(value: boolean) {
  if (value === autoPruneRemote.value) return
  autoPruneRemote.value = value
  void persistPrefs()
}

function updateThreshold(mb: number) {
  if (mb === thresholdMb.value) return
  cancelScan()
  thresholdMb.value = mb
  // 阈值变了：旧结果的「超阈值数量/累计体积」口径已不成立，回到未扫描，避免用户按旧口径判断
  result.value = null
  resultPath.value = ""
  scanError.value = ""
  void persistPrefs()
}

/** 在系统文件管理器中打开当前项目目录（多设备路径按本机可用路径解析） */
function openProjectFolder() {
  const project = currentProject.value
  if (!project) return
  void openLocalPath(resolveValidPath(project))
}

/**
 * 打开清理向导（工具栏入口）：不传预设，向导默认「推荐计划」= 按当前阈值清理历史大文件。
 */
function openWizard() {
  // 扫描/批量/复核/回收期间禁止开清理向导：计划会基于上一轮数据，且 BFG 会与正在读 refs 的任务抢仓库
  if (panelBusy.value) return
  wizardPreset.value = null
  showWizard.value = true
}

/**
 * 行内删除：把该大文件的**文件名**预填成 BFG 的 `--delete-files` 规则。
 *
 * BFG 按文件名（不是完整路径）匹配，历史中所有同名文件都会被删除——向导里会显式提示，
 * 且同时关闭阈值清理，避免「只想删这一个」却顺带清掉其它大文件。
 */
function onDeleteBlob(blob: RepoBlobItem) {
  if (panelBusy.value) return
  const fileName = blobDeleteGlob(blob.path)
  if (!fileName) return
  wizardPreset.value = {
    stripBiggerThanMb: 0,
    deleteFileGlobs: [fileName],
    fromPath: blob.path,
    fromInHead: !!blob.inHead,
  }
  showWizard.value = true
}

/**
 * 批量删除：把所选文件与产物目录规则合并成一个 BFG 计划（去重保序）。
 *
 * 与行内删除同一语义：只处理本次选中的文件/目录、关闭阈值清理；
 * 目录规则会按名称删除任意层级的同名目录（含列表外的小文件），向导里负责讲清风险。
 */
function onDeleteBlobs(blobs: RepoBlobItem[], rules?: BlobRuleSelection) {
  if (panelBusy.value) return
  // 与行内删除共用同一份 glob 判定（元字符/全角逗号/去重/上限都在 utils 里）
  const { globs } = blobDeleteGlobs(blobs.map((blob) => blob.path))
  const folderGlobs = rules?.folderGlobs ?? []
  if (globs.length === 0 && folderGlobs.length === 0) return
  wizardPreset.value = {
    stripBiggerThanMb: 0,
    deleteFileGlobs: globs,
    deleteFolderGlobs: folderGlobs,
    fromPaths: blobs.length > 0 ? blobs.map((blob) => blob.path) : undefined,
  }
  showWizard.value = true
}

/**
 * 关闭清理向导。
 * 只有真正跑完过本地重写（cleaned=true）才重扫：此时体积/对象数/锚定状态都已变化，
 * 不重扫会让用户继续看到清理前的旧数字；中途取消则保持原结果不动。
 */
function onWizardClose(cleaned: boolean) {
  const fromSecretScan = !!wizardPreset.value?.fromSecretScan
  showWizard.value = false
  wizardPreset.value = null
  if (cleaned) {
    // BFG 已重写历史并执行收尾 fetch/prune：把这次变化发布给所有页面。
    // 顺序在重扫之前；版本只增不减，正在等待的旧结果会因基线不同而失配。
    const rewritten = currentProject.value
    if (rewritten) {
      props.scheduler.recordRepoChange(
        rewritten.id,
        ["history", "workspace", "remoteRefs", "objects"],
      )
      props.scheduler.invalidate(
        rewritten.id,
        "log",
        "logStats",
        "branches",
        "conflicts",
        "graph",
        "reflog",
        "branchCompare",
      )
    }
    // 历史已重写：大文件体检立即重扫；敏感信息扫描代价高，只提示用户手动复查。
    // 收尾阶段已执行过 fetch --prune，跳过自动复核避免重复联网
    secretStaleAfterClean.value = true
    // 旧结果/草稿都建立在重写前的历史证据上，立即作废；用户重新扫描后才能再标记。
    resetSecretScan()
    if (fromSecretScan) {
      activeTab.value = "secrets"
      return
    }
    activeTab.value = "blobs"
    runScan({ skipAutoPrune: true })
  } else if (fromSecretScan) {
    activeTab.value = "secrets"
  }
}

/** 下钻后滚到详情区：排行在详情上方，项目多时详情可能落在视口外，看起来像「点了没反应」 */
function scrollToDetail() {
  void nextTick(() => detailAnchor.value?.scrollIntoView({ behavior: "smooth", block: "center" }))
}

/**
 * 从全部项目排行下钻：优先复用本轮明细（阈值一致时），否则对该项目重扫。
 *
 * 若批量体检还在跑，必须先 cancel 并等它真正停下：`runScan` 有 `batchRunning` 闸门，
 * 直接调用会被静默挡下，用户看到的就是「点了查看却没有详情」。
 */
async function openProjectFromBatch(id: string) {
  const row = batchRows.value.find((item) => item.projectId === id)
  const project = props.projects.find((p) => p.id === id)
  if (!row || !project) return
  const wasBatchRunning = batchRunning.value
  resetViewState()
  const token = ++drillToken
  if (wasBatchRunning) {
    cancelBatch()
    await waitForBatchIdle()
  }
  // 等待期间可能已卸载 / 又点了别的行：旧下钻作废，不再启动扫描
  if (disposed || token !== drillToken) return
  projectId.value = id
  emit("update:projectId", id)
  void persistPrefs()
  // 复用明细的前提：同一路径（项目可能被改过路径）+ 同一阈值 + 本轮未整体过期。
  // 只比 projectId 会把旧路径下的体检结果展示到新路径上，且不会自动重扫。
  const samePath = row.path === resolveValidPath(project)
  const sameThreshold = row.summary?.thresholdMb === thresholdMb.value
  if (row.result && !batchStale.value && samePath && sameThreshold) {
    result.value = row.result
    resultPath.value = row.path
    resultInputKey.value = repoCleanInputSignature(id)
    scanError.value = ""
    scrollToDetail()
    return
  }
  result.value = null
  scanError.value = ""
  runScan()
  scrollToDetail()
}

/** 执行单项目体检（纯 git 只读，无需写锁；不含联网前奏） */
function startScan(project: GitProject, repoPath: string) {
  // 前奏（fetch/prune）在调用前已复位 pruning，故 panelBusy 带上它也不影响正常链路
  if (panelBusy.value) return
  const token = ++scanToken
  const inputSignature = repoCleanInputSignature(project.id)
  const controller = new AbortController()
  scanController = controller
  scanning.value = true
  scanError.value = ""
  void pipelineScope.run(
    "repoScan",
    props.i18n.pipelineRepoScan,
    REPO_SCAN_STAGE_PLAN,
    async (stepper) => {
      stepper.step("prepare")
      try {
        const scanned = await props.manager.scanRepoObjects(
          repoPath,
          thresholdMb.value,
          (stage) => stepper.step(stage),
          controller.signal,
        )
        // 切换项目/阈值/取消后，token 已变：结果作废，不写到新项目的界面上
        if (token !== scanToken) {
          stepper.skip()
          return
        }
        result.value = scanned
        resultPath.value = repoPath
        resultInputKey.value = inputSignature
        // 排行已存在时同步这一行，避免「单项目刚扫完、排行还是旧数」
        if (batchHasResult.value) recordBatchResult(project, scanned, inputSignature)
      } catch (e: unknown) {
        if (token !== scanToken || controller.signal.aborted) {
          stepper.skip()
          return
        }
        throw e
      }
    },
  ).catch((e: unknown) => {
    // 与全站一致：错误经 getErrorMessage 归一后以错误条呈现（原为原生 alert，会阻塞渲染进程）
    if (token === scanToken) scanError.value = getErrorMessage(e) || String(e)
  }).finally(() => {
    if (token !== scanToken) return
    scanning.value = false
    scanController = null
  })
}

/**
 * 体检入口：勾选「体检前自动校验远程」时先 fetch --prune，再执行离线扫描。
 * 注意作用域是单项目体检；全部项目体检保持纯离线，避免对 N 个仓库逐个发起网络请求。
 */
function runScan(opts: { skipAutoPrune?: boolean } = {}) {
  const project = currentProject.value
  if (!project || panelBusy.value) return
  // 多设备兼容：优先用本机实际存在的路径（主路径 → localPaths），否则公司电脑路径在本机会 spawn ENOENT
  const repoPath = resolveValidPath(project)
  // 路径不可用（项目被移动/删除）时直接进扫描：联网前奏在空路径上会直接 return，
  // 静默吞掉这次点击，用户看不到「路径不可用」的错误。
  if (!repoPath || opts.skipAutoPrune || !autoPruneRemote.value) {
    startScan(project, repoPath)
    return
  }
  // 自动复核失败不阻断体检：结果仍按本地缓存口径展示，失败原因已提示
  withAutoPrune(project.id, repoPath, () => {
    const current = currentProject.value
    if (current) startScan(current, resolveValidPath(current))
  }, { silentSuccess: true })
}

/**
 * 先 fetch --prune 再执行动作（体检/复核/敏感扫描共用）。
 *
 * 三条共同约定，缺一就会回归：
 * 1. 路径不可用时直接执行动作（让动作自己把「路径不可用」报出来，不被联网前奏静默吞掉）；
 * 2. 复核失败/取消不阻断动作（远端状态未知时离线结果仍然有效；取消由 runPrune 内部丢弃 onDone）；
 * 3. 动作执行前重新取当前项目（前奏期间可能切项目，闭包里的旧 project 不能再用）。
 *
 * @param action 复核结束后要执行的动作
 * @param options.silentSuccess 自动前奏不弹成功提示，避免每次体检都冒一条 toast
 */
function withAutoPrune(projectId: string, repoPath: string, action: () => void, options: { silentSuccess?: boolean } = {}) {
  if (!repoPath) {
    action()
    return
  }
  void runPrune(projectId, repoPath, action, options)
}

/**
 * 手动复核「远程引用」：fetch --prune 全部远程后重扫。
 *
 * 体检判定基于本地 refs/remotes/*（离线、零网络成本），远端删除分支不会回写本地；
 * 用户点这个按钮才联网同步一次，避免把过期缓存一直展示成「远端仍有旧历史」。
 * 单个远程失败不阻断其余远程：成功的远程已 prune，失败原因留在提示行并弹一次错误。
 */
function runPruneRemotes() {
  const project = currentProject.value
  if (!project || panelBusy.value) return
  const repoPath = resolveValidPath(project)
  // 空路径先走扫描让错误可见（withAutoPrune 负责这条分支）
  withAutoPrune(project.id, repoPath, () => {
    const current = currentProject.value
    if (current) startScan(current, resolveValidPath(current))
  })
}

/**
 * 单项目「刷新远程」：只同步当前项目的远程跟踪引用，不重写任何本地历史。
 *
 * 与「fetch --prune 重新校验」的区别是入口常驻：不依赖体检先跑出「远端残留」行才可见。
 * 已体检过会顺带重扫（`remote` 锚定分类依赖 refs/remotes）；未体检只弹提示，不触发全量体检。
 */
function refreshRemotes() {
  const project = currentProject.value
  if (!project || panelBusy.value) return
  const repoPath = resolveValidPath(project)
  // 这里不复用 withAutoPrune：空路径要「无论是否体检过都扫一次」以让错误可见，
  // 有效路径则在未体检时只弹提示、不触发全量体检（两条分支语义不同）
  if (!repoPath) {
    startScan(project, repoPath)
    return
  }
  void runPrune(project.id, repoPath, () => {
    const current = currentProject.value
    if (current && hasRun.value) startScan(current, resolveValidPath(current))
  })
}

/**
 * 全部项目快筛：每仓一条 count-objects，按 .git 占用排行（与单项目扫描互斥）。
 * 大文件明细由点行后的单项目详细体检产出，不在这里枚举对象。
 */
function runAllProjects() {
  if (panelBusy.value) return
  void runBatchAll("quick")
}

/** 全部项目深度体检：保留原有完整对象扫描，用于一次列出所有项目的超阈值大文件 */
function runDeepProjects() {
  if (panelBusy.value) return
  void runBatchAll("deep")
}

/** 直接执行单项目敏感扫描（不含联网前奏；先准备本地标记密钥，扫描仍会在拿不到密钥时继续） */
async function startSecretScan(scope: SecretScanScope) {
  if (panelBusy.value) return
  const project = currentProject.value
  if (!project) return
  const repoPath = resolveValidPath(project)
  // 路径不可用时给出可见错误：composable 对空路径会静默 return，表现就是「点了扫描没反应」
  if (!repoPath) {
    secretError.value = String(props.i18n.errNoValidPath ?? "")
    return
  }
  secretStaleAfterClean.value = false
  const markerKey = await secretResolutions.ensureMarkerKey()
  // 等密钥的间隙可能切了项目、开了别的扫描或已卸载：旧请求不能落到新状态上。
  if (disposed || panelBusy.value || resolveValidPath(currentProject.value ?? project) !== repoPath) return
  const requestProjectId = project.id
  // 与大文件体检同口径：记录发起时的仓库版本，不把扫描期间发生的变化算成新结果
  const inputSignature = repoCleanInputSignature(requestProjectId)
  void runSecretScanTask(repoPath, scope, markerKey).then((scanned) => {
    if (scanned && currentProject.value?.id === requestProjectId) {
      secretInputKey.value = inputSignature
    }
  })
}

/**
 * 启动敏感信息扫描（与大文件体检/全部项目扫描互斥，避免多轮长扫描抢本地 git 池）。
 * 与单项目大文件体检一致：勾选自动校验时先 fetch --prune，失败不阻断离线扫描。
 */
function runSecretScan(scope: SecretScanScope) {
  const project = currentProject.value
  if (!project || panelBusy.value) return
  const repoPath = resolveValidPath(project)
  // 空路径直接扫：让「路径不可用」由扫描器报出来，而不是被 fetch 前奏静默吞掉
  if (!autoPruneRemote.value) {
    startSecretScan(scope)
    return
  }
  withAutoPrune(project.id, repoPath, () => startSecretScan(scope), { silentSuccess: true })
}

/** 手动「校验远程并重扫」：仅在自动校验关闭时由敏感区块触发 */
function runSecretPrune(scope: SecretScanScope) {
  const project = currentProject.value
  if (!project || panelBusy.value) return
  const repoPath = resolveValidPath(project)
  // 空路径直接扫（startSecretScan 会把「路径不可用」报出来）
  withAutoPrune(project.id, repoPath, () => startSecretScan(scope))
}

/** 启动全部项目扫描（与单项目扫描/大文件体检互斥）；模式只决定展示口径，扫描始终返回全部命中 */
function runSecretBatch(scope: SecretScanScope, mode: "pending" | "all") {
  if (panelBusy.value) return
  secretBatchMode.value = mode
  void runSecretBatchAll(scope)
}

/** 当前结果下的草稿操作：结果过期/切换中时一律拒绝，避免把旧规则带进 BFG */
function planEditable(): boolean {
  return !panelBusy.value && !secretMarking.value && !secretStaleAfterClean.value && !!secretResult.value
}

function onSecretAddPlan(findings: SecretFinding[]) {
  if (!planEditable()) return
  secretPlan.add(findings)
}

function onSecretSetPlan(finding: SecretFinding, draft: SecretCleanDraft | null) {
  if (!planEditable()) return
  secretPlan.set(finding, draft)
}

function onSecretClearPlan(): void {
  if (panelBusy.value) return
  secretPlan.clear()
}

/** 从内存草稿生成向导：规则含原文，只交给 preset；摘要只带脱敏信息与用户输入的替换值 */
function onSecretRunPlan(): void {
  if (!planEditable()) return
  const build = secretPlan.build.value
  if (build.invalidCount > 0 || build.items.length === 0) return
  if (build.replaceRules.length === 0 && build.deleteFileGlobs.length === 0) return
  const items = build.items
  wizardPreset.value = {
    // 只处理本计划里的敏感项，不顺手清大文件（与行内删除同口径）
    stripBiggerThanMb: 0,
    deleteFileGlobs: build.deleteFileGlobs,
    secretReplaceRules: build.replaceRules,
    secretSummary: {
      total: items.length,
      // 向导这句话说的是“规则数”，同一替换规则被多条命中生成时已去重。
      replaceCount: build.replaceRules.length,
      deleteCount: build.deleteFileGlobs.length,
      inHeadCount: items.filter((item) => item.finding.inHead).length,
      samples: items.slice(0, 5).map((item) => ({
        label: secretRuleLabel(props.i18n, item.finding.ruleId),
        masked: item.finding.masked,
      })),
      items: items.map((item) => ({
        label: secretRuleLabel(props.i18n, item.finding.ruleId),
        masked: item.finding.masked,
        action: item.mode,
        ...(item.mode === "replace" ? { replacement: item.replacement } : {}),
        occurrences: item.finding.occurrences,
        inHead: !!item.finding.inHead,
      })),
    },
    fromSecretScan: true,
  }
  showWizard.value = true
}

/** 标记只写本地库；成功才移出清理草稿，失败时由 composable 保留原列表并给出原因 */
async function markSecretFindings(findings: SecretFinding[], kind: SecretResolutionKind): Promise<void> {
  if (!planEditable() || secretMarking.value || !secretMarksUsable.value) return
  const result = secretResult.value
  const repoPath = currentRepoPath.value
  if (!result || !repoPath || findings.length === 0) return
  secretMarking.value = true
  try {
    for (const finding of findings) {
      const ok = await secretResolutions.mark(repoPath, finding, kind, result.scope)
      if (!ok) break
      secretPlan.remove(finding.id)
    }
  } finally {
    secretMarking.value = false
  }
}

async function onSecretMarkMany(findings: SecretFinding[], kind: SecretResolutionKind): Promise<void> {
  await markSecretFindings(findings, kind)
}

async function onSecretMarkOne(finding: SecretFinding, kind: SecretResolutionKind): Promise<void> {
  await markSecretFindings([finding], kind)
}

/** 子组件的模式只影响本轮结果的展示；是否重扫/扫哪个范围仍由父级统一调度 */
function onSecretViewRun(scope: SecretScanScope, _mode: "pending" | "all"): void {
  runSecretScan(scope)
}

async function onSecretUnmark(finding: SecretFinding): Promise<void> {
  if (!planEditable() || secretMarking.value) return
  const repoPath = currentRepoPath.value
  if (!repoPath) return
  secretMarking.value = true
  try {
    await secretResolutions.unmark(repoPath, finding)
  } finally {
    secretMarking.value = false
  }
}

/**
 * 从全部项目敏感排行下钻：切到该项目并按同一范围跑一次单项目扫描。
 *
 * 批量扫描在跑时必须先取消并等它真正停下：否则 `runSecretScan` 会被 `panelBusy` 挡下，
 * 表现就是「点了查看却没有反应」。与大文件排行下钻保持同一套流程。
 */
async function openProjectFromSecretBatch(id: string) {
  const project = props.projects.find((item) => item.id === id)
  if (!project) return
  const wasBatchRunning = secretBatchRunning.value
  // 单项目敏感扫描在跑时不能并发下钻（它会占用同一把扫描状态）
  if (!wasBatchRunning && secretScanning.value) return
  resetViewState()
  const token = ++drillToken
  if (wasBatchRunning) {
    cancelSecretBatch()
    await waitForSecretBatchIdle()
  }
  // 等待期间可能已卸载 / 又点了别的行
  if (disposed || token !== drillToken) return
  projectId.value = project.id
  emit("update:projectId", project.id)
  void persistPrefs()
  runSecretScan(secretBatchScope.value)
}

// 面板用 v-show 保活，切去看板其他页面不会触发这里；只有主面板真正卸载（应用关闭）才取消在飞扫描，
// 避免 4 条 120s 超时的 git 命令在结果已无处安放后继续跑。
onBeforeUnmount(() => {
  disposed = true
  resetViewState()
  cancelBatch()
  cancelSecretBatch()
})
</script>
