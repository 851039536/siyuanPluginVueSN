<!-- gitPush 项目卡片编排层（仅 project prop，数据与操作全部经 useCardServices/useCardData 注入） -->
<template>
  <div
    ref="rootEl"
    class="gp-card"
    :class="{ 'gp-card--collapsed': collapsed }"
    @click.capture="handleCardClick"
  >
    <!-- 手风琴收起态：单行摘要（名称/分支/最近提交/变更/同步状态/主推送），点击展开详情 -->
    <CardSummary
      v-if="collapsed"
      :project="project"
      :latest-commit-date="latestCommitDate"
      :stash-count="stashList.length"
      :missing-docs="missingRootDocs"
      @expand="expand"
      @open-scripts="openWorkspaceScriptsEnsured"
    />

    <!-- 卡片顶栏：信息区 + 操作按钮区（手风琴模式下额外提供"收起"按钮） -->
    <CardHeader
      v-if="!collapsed"
      :project="project"
      :branches="branches"
      :current-branch="pushStatus?.branch || ''"
      :md-files="mdFiles"
      :missing-docs="missingRootDocs"
      :open-workspace-files="openWorkspaceFilesEnsured"
      :collapsible="isAccordion"
      @toggle-collapse="toggle"
      @open-reflog="showReflog = true"
      @open-scripts="openWorkspaceScriptsEnsured"
    />

    <!-- 远程仓库状态（当前分支名统一由顶栏分支行展示，此处不再重复） -->
    <CardRemotes
      v-if="!collapsed"
      :project="project"
      @open-commits="openRemoteCommits"
    />

    <!-- 冲突区（合并冲突的列表 + 解决操作）：阻断性信息，放在页签之前 -->
    <ConflictSection
      v-if="!collapsed"
      :conflicts="conflicts"
      :i18n="i18n"
      :conflict-type="conflictType"
      @resolve-conflict="(file: string, strategy: 'theirs' | 'ours') => ops.handleResolveConflict(project.id, file, strategy)"
      @abort-merge="ops.handleAbortMerge(project.id)"
      @continue-merge="ops.handleContinueMerge(project.id)"
      @manage-conflicts="showConflictDialog = true"
    />

    <!-- 操作栏：拉取 / 推送（主操作上移到页签之前，避免长页签内容把它推到首屏之外） -->
    <CardActionBar
      v-if="!collapsed"
      :project="project"
    />

    <!-- 本地写操作流水线：仅运行中显示，完成后自动收起，不长期占用卡片高度 -->
    <div
      v-if="!collapsed && localLanes.length"
      class="gp-output"
    >
      <div class="gp-output-scroll gp-output-scroll--pipeline">
        <OpPipeline
          :lanes="localLanes"
          :i18n="i18n"
          :scope="project.id"
        />
      </div>
    </div>

    <!-- 拉取/推送输出（运行中显示真实阶段流水线；失败时内置 AI 分析入口；右上角可关闭结果） -->
    <OutputPanel
      v-if="!collapsed"
      :entries="pullOutputs"
      :running-states="pullRunningStates"
      :lanes="pullLanes"
      :i18n="i18n"
      :project-name="project.name"
      :project-id="project.id"
      action="pull"
      @clear="ops.clearRemoteOutput(project.id, 'pull')"
    />
    <OutputPanel
      v-if="!collapsed"
      :entries="pushOutputs"
      :running-states="pushRunningStates"
      :lanes="pushLanes"
      :i18n="i18n"
      :project-name="project.name"
      :project-id="project.id"
      action="push"
      :auto-close-seconds="successAutoCloseSeconds"
      @clear="ops.clearRemoteOutput(project.id, 'push')"
    />

    <!-- 详情读取失败（仓库被删 / 改名 / 无权限）：不得把「读不到」呈现成「暂无提交记录」 -->
    <div
      v-if="!collapsed && detailsError"
      class="gp-card-error"
      role="alert"
    >
      <Icon
        icon="mdi:alert-circle-outline"
        height="12"
        class="gp-card-error-icon"
      />
      <div class="gp-card-error-body">
        <div class="gp-card-error-title">
          {{ detailsErrorTitle }}
        </div>
        <div class="gp-card-error-hint">
          {{ i18n.cardDataErrorHint }}
        </div>
      </div>
    </div>

    <!-- 多面板 Tab 切换（工作区 / 提交日志 / Stash / Tag）；面板经具名插槽下发，未激活面板不挂载 -->
    <CardTabs
      v-if="!collapsed"
      v-model="stashTagTab"
      :i18n="i18n"
      :changes-count="changesCount"
      :log-count="logEntries.length"
      :log-count-more="logCountMore"
      :stash-count="stashList.length"
      :tag-count="tags.length"
    >
      <!-- 工作区变更 -->
      <template #worktree>
        <WorkingTreePanel
          v-model:draft="commitDraft"
          :i18n="i18n"
          :tree="workingTreeDetails"
      :details-loading="detailsLoading"
      :committing="committing || false"
      :auto-close-seconds="successAutoCloseSeconds"
      :commit-auto-close-token="commitSuccessToken"
      :generating="generatingMsg?.generating || false"
          :deep-generating="generatingMsg?.deepGenerating || false"
          :commit-output="commitOutput || ''"
          :rule-config="commitRuleConfig"
          :generated-msg="generatingMsg?.text || ''"
          :generated-msg-seq="generatingMsg?.seq || 0"
          :file-diffs="fileDiffs"
          :diff-loading="diffLoading"
          :diff-status="diffStatus"
          :diff-measures="diffMeasures"
          :is-diff-fresh="isDiffFresh"
          :tree-version="treeVersion"
          :git-op-loading="gitOpLoading || false"
          :refreshing-working-tree="refreshingWorkingTree || false"
          :has-conflicts="conflicts.length > 0"
          :commit-templates="commitTemplates"
          :focus-request="explorerFocus"
          :get-changeset="loadChangeset"
          :project-path="projectPath"
          @stage-file="(file: string) => ops.stageItem(project.id, file)"
          @unstage-file="(file: string) => ops.unstageItem(project.id, file)"
          @stage-all="ops.stageAllItems(project.id)"
          @unstage-all="ops.unstageAllItems(project.id)"
          @stage-generate-commit="ops.handleStageGenerateCommit(project.id)"
          @commit="(msg: string) => ops.handleCommit(project.id, msg)"
          @amend="(msg: string) => ops.handleAmend(project.id, msg)"
          @generate-msg="ops.handleGenerateMsg(project.id)"
          @deep-generate-msg="ops.handleDeepGenerateMsg(project.id)"
          @load-diff="loadDiff"
          @clear-output="ops.clearOutput(project.id)"
          @discard-file="(file: string, staged: boolean, status: string) => ops.handleDiscard(project.id, file, staged, status)"
          @hunk-action="(file: FileChange, action: DiffHunkAction, patch: string, partial: boolean) => ops.handleHunkAction(project.id, file.path, action, patch, partial)"
          @discard-many="(files: DiscardTarget[]) => ops.handleDiscardMany(project.id, files)"
          @refresh-working-tree="ops.handleRefreshWorkingTree(project.id)"
          @auto-refresh-working-tree="ops.handleRefreshWorkingTree(project.id, { force: false })"
          @save-commit-templates="handleSaveCommitTemplates"
        />
      </template>

      <!-- 提交日志（数据卡内自持，刷新/换条数直调卡内重载） -->
      <template #log>
        <BranchCommitList
          :i18n="i18n"
          :entries="logEntries"
          :loading="logLoading"
          :tag-commit-map="tagCommitMap"
          :remote-tags="remoteTags"
          :stat-of="commitStatOf"
          :stat-status-of="commitStatStatusOf"
          :request-stat="ensureCommitStat"
          @refresh-commit-log="() => reloadLog()"
          @fix-commit="openCommitFix"
          @add-tag="openTagCreate"
          @reset-to="openReset"
          @cherry-pick="openCommitApply('cherry-pick', $event)"
          @revert-commit="openCommitApply('revert', $event)"
          @rebase-from="openCommitRebase"
          @open-commit-help="showCommitHelp = true"
          @open-search="showCommitSearch = true"
          @drop-commit="openCommitDrop"
        />
      </template>

      <!-- Stash -->
      <template #stash>
        <StashSection
          :entries="stashList"
          :loading="stashLoading || false"
          :tree="workingTreeDetails"
          :gen-desc-loading="genStashDescLoading || false"
          :generated-msg="generatedStashMsg"
          :i18n="i18n"
          @stash-confirm="(msg: string) => ops.handleStashConfirmMsg(project.id, msg)"
          @gen-stash-desc="ops.handleGenStashDesc(project.id)"
          @stash-pop="(idx: number) => ops.handleStashPop(project.id, idx)"
          @stash-apply="(idx: number) => ops.handleStashApply(project.id, idx)"
          @stash-drop="(idx: number) => ops.handleStashDrop(project.id, idx)"
        />
      </template>

      <!-- Tag（列表数据卡内自持，刷新直调卡内重载） -->
      <template #tag>
        <TagPanel
          :tags="tags"
          :loading="tagsLoading"
          :push-loaded="tagPushLoading"
          :remotes="remoteNames"
          :i18n="i18n"
          @create="(name: string, message?: string) => ops.handleCreateTag(project.id, name, message)"
          @push="(tag: string, remote?: string) => ops.handlePushTag(project.id, tag, remote)"
          @delete="(tag: string) => ops.handleDeleteTag(project.id, tag)"
          @refresh="refreshTags"
        />
      </template>
    </CardTabs>

    <!-- 提交信息修正弹窗（LOG Tab 与规则检查共用） -->
    <CommitFixDialog
      v-if="fixingEntry"
      :i18n="i18n"
      :target="fixingEntry"
      @close="fixingEntry = null"
      @saved="handleFixSaved"
    />

    <!-- 删除历史提交弹窗（LOG Tab 行内入口；记录级删除、内容不变语义） -->
    <DropCommitDialog
      v-if="droppingEntry"
      :i18n="i18n"
      :target="droppingEntry"
      @close="droppingEntry = null"
      @saved="handleDropSaved"
    />

    <!-- 交互式变基弹窗（LOG Tab 行内入口；区间取该提交 → HEAD 的线性链） -->
    <RebaseDialog
      v-if="rebaseTarget"
      :i18n="i18n"
      :project="project"
      :entries="logEntries"
      :target="rebaseTarget"
      @close="rebaseTarget = null"
      @saved="handleRebaseSaved"
    />

    <!-- 重置分支弹窗（LOG Tab 行内入口 / Reflog 浏览器恢复入口） -->
    <ResetDialog
      v-if="resetTarget"
      :i18n="i18n"
      :project-path="projectPath"
      :target="resetTarget"
      @close="resetTarget = null"
      @saved="handleResetSaved"
    />

    <!-- Reflog 浏览器（顶栏入口；找回 reset / 变基后丢失的提交） -->
    <ReflogDialog
      v-if="showReflog"
      :i18n="i18n"
      :project-path="projectPath"
      @close="showReflog = false"
      @restore="onReflogRestore"
    />

    <!-- 冲突处理弹窗（冲突区「处理冲突」入口）：逐文件冲突块 + 按块选边 + 标记已解决 -->
    <ConflictResolveDialog
      v-if="showConflictDialog"
      :i18n="i18n"
      :project="project"
      @close="showConflictDialog = false"
      @changed="handleConflictsChanged"
    />

    <!-- 远程差异提交（「远程」行徽章入口）：查看双方独有提交，分叉时直接合并远程提交 -->
    <RemoteCommitsDialog
      v-if="remoteCommitsTarget"
      :i18n="i18n"
      :project="project"
      :remote-key="remoteCommitsTarget"
      @close="remoteCommitsTarget = null"
      @merged="handleRemoteMerged"
    />

    <!-- 在指定提交上打 Tag 弹窗（LOG Tab 行内入口） -->
    <TagCommitDialog
      v-if="taggingEntry"
      :i18n="i18n"
      :target="tagDialogTarget"
      @create="handleTagCreate"
      @close="taggingEntry = null"
    />

    <!-- 工作区文件浏览器（顶栏「浏览工作区文件」入口；只读整库文件树 + 类型预览 + 底部脚本面板） -->
    <WorkspaceExplorerDialog
      v-if="showWorkspaceFiles"
      :project="project"
      :i18n="i18n"
      :changes="workingTreeDetails?.files ?? []"
      @close="showWorkspaceFiles = false"
      @open-changes="handleOpenChanges"
    />

    <!-- 全局提交搜索（LOG 面板搜索入口） -->
    <CommitSearchDialog
      v-if="showCommitSearch"
      v-model:visible="showCommitSearch"
      :project="project"
    />

    <!-- 提交操作说明（LOG 工具栏「?」入口）：集中解释行内图标按钮的作用 -->
    <CommitActionsHelpDialog
      v-if="showCommitHelp"
      :i18n="i18n"
      @close="showCommitHelp = false"
    />

    <!-- 拣选 / 还原的二次确认：Teleport 到 body，与卡片内其他弹窗同级且不被 body 浮层盖住 -->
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
  </div>
</template>

<script setup lang="ts">
// gitPush 项目卡片编排层（仅 project prop，区块组件与 Tab 子组件的数据/操作全部下沉注入）
import type {
  CommitFixTarget,
  CommitLogEntry,
  CommitTemplate,
  ConflictOpType,
  DiscardTarget,
  DiffHunkAction,
  FileChange,
  GitProject,
  PlatformKey,
  RefLogEntry,
} from "../../types"
import type { CardTabId } from "../../types/cardTab"
import { ensureDiffViewPrefs } from "../../composables/useDiffViewPrefs"
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  watch,
} from "vue"
import { Icon } from "@iconify/vue"
import { showMessage } from "siyuan"
import { showUndoMessage } from "../../notify"
import { getErrorMessage } from "@/utils/stringUtils"
import { checkCommitRule } from "../../commitRuleChecker"
import { useCardAccordion } from "../../composables/useCardAccordion"
import { getCardTab, rememberCardTab, useCardData } from "../../composables/useCardData"
import { provideCardMenu } from "../../composables/useCardMenu"
import { useCardServices } from "../../composables/useCardServices"
import { useWorkspaceExplorer } from "../../composables/useWorkspaceExplorer"
import { useWorkspaceWatchLease } from "../../composables/useWorkspaceWatchLease"
import {
  getProjectRemoteNames,
  platformLabel,
  resolveValidPath,
} from "../../utils"
import { COMMIT_LOG_ALL_LIMIT } from "../../types/meta"
import { fmtTemplate } from "../../utils/i18nFormat"
import { useGenericConfirm } from "../../composables/useGenericConfirm"
import ConfirmDialog from "@/components/ConfirmDialog.vue"
import CommitFixDialog from "../common/CommitFixDialog.vue"
import DropCommitDialog from "../common/DropCommitDialog.vue"
import RebaseDialog from "../common/RebaseDialog.vue"
import ReflogDialog from "../common/ReflogDialog.vue"
import ConflictResolveDialog from "../common/ConflictResolveDialog.vue"
import RemoteCommitsDialog from "../common/RemoteCommitsDialog.vue"
import ResetDialog from "../common/ResetDialog.vue"
import TagCommitDialog from "../common/TagCommitDialog.vue"
import BranchCommitList from "./BranchCommitList.vue"
import CardActionBar from "./CardActionBar.vue"
import CardHeader from "./CardHeader.vue"
import CardRemotes from "./CardRemotes.vue"
import CardSummary from "./CardSummary.vue"
import CardTabs from "./CardTabs.vue"
import ConflictSection from "./ConflictSection.vue"
import OpPipeline from "./OpPipeline.vue"
import OutputPanel from "./OutputPanel.vue"
import StashSection from "./StashSection.vue"
import TagPanel from "./TagPanel.vue"
import WorkingTreePanel from "./WorkingTreePanel.vue"
import WorkspaceExplorerDialog from "./WorkspaceExplorerDialog.vue"
import CommitSearchDialog from "./CommitSearchDialog.vue"
import CommitActionsHelpDialog from "./CommitActionsHelpDialog.vue"

const props = defineProps<{
  project: GitProject
}>()

// 卡片服务（共享数据 / 响应式 Record 派生 / 派生函数 / 操作集群）
const {
  services,
  pushStatus,
  workingTreeDetails,
  changesCount,
  committing,
  stashLoading,
  commitOutput,
  commitSuccessToken,
  successAutoCloseSeconds,
  generatingMsg,
  gitOpLoading,
  tagPushLoading,
  genStashDescLoading,
  generatedStashMsg,
  refreshingWorkingTree,
  pullOutputs,
  pushOutputs,
  pullLanes,
  pushLanes,
  localLanes,
} = useCardServices(() => props.project)
const {
  shared,
  ops,
} = services
const i18n = shared.i18n

// diff 查看偏好（布局/行号/仅改动/换行）全局共享，卡片挂载时懒加载一次
onMounted(() => ensureDiffViewPrefs(services.manager.storage.diffPrefs))
/** 提交模板（顶层 ref 绑定，模板中自动解包后下发给工作区面板） */
const commitTemplates = shared.commitTemplates
/** 提交规则配置（与生成侧同源：面板实时校验不再用默认值） */
const commitRuleConfig = shared.commitRuleConfig

// 卡片内联下拉菜单（顶栏与操作栏共享互斥状态，行为与拆分前一致）
provideCardMenu()

// 手风琴 / 详细布局（上下文由 ListView 提供；未提供时退化为始终展开）
const { isAccordion, isExpanded, expand, toggle } = useCardAccordion(() => props.project.id)
/** 收起态：仅手风琴模式且未展开时为 true（详细模式恒为 false） */
const collapsed = computed(() => !isExpanded.value)

// ── 卡片自持 Tab 数据（log/branches/stash/tags/冲突/diff/md，经 manager 直取 + 父层信号重载）──
const {
  branches,
  logEntries,
  logLoading,
  commitStatOf,
  commitStatStatusOf,
  ensureCommitStat,
  stashList,
  tags,
  tagsLoading,
  tagCommitMap,
  remoteTags,
  conflicts,
  fileDiffs,
  diffLoading,
  diffStatus,
  diffMeasures,
  isDiffFresh,
  treeVersion,
  mdFiles,
  missingRootDocs,
  detailsError,
  ensureDetailsLoaded,
  ensureRemoteTags,
  reloadLog,
  refreshTags,
  loadDiff,
  loadChangeset,
} = useCardData(() => props.project)

/**
 * 详情读取失败标题（`{0}` = 原始 git 错误串）。
 * 模板里不做字符串拼接：错误信息可能含换行与长路径，交给 scss 的 pre-wrap/break-all 处理。
 */
const detailsErrorTitle = computed(() => detailsError.value
  ? fmtTemplate(i18n.cardDataError, detailsError.value)
  : "")

/** Stash / Tag 面板 Tab 切换（恢复该项目上次激活的 Tab，切分类 / 切视图后不丢） */
const stashTagTab = ref<CardTabId>(getCardTab(props.project.id))

/** 提交信息草稿（shared 会话态；面板卸载 / 手风琴折叠不丢，提交成功后由面板清空） */
const commitDraft = computed({
  get: () => shared.commitDrafts.value[props.project.id] ?? "",
  set: (v: string) => {
    shared.commitDrafts.value[props.project.id] = v
  },
})

/** 最近一条提交时间（仅日志已缓存时可用；摘要只展示相对时间，不展示消息，不额外起 git） */
const latestCommitDate = computed(() => logEntries.value[0]?.date ?? "")

/** LOG 徽标是否带 "+"：日志固定抓全量，只有撞到 COMMIT_LOG_ALL_LIMIT 上限时已加载数才小于真实总数 */
const logCountMore = computed(() => logEntries.value.length >= COMMIT_LOG_ALL_LIMIT)

/**
 * 卡片「用户主动展开」时的刷新节流（ms）。
 *
 * 挂载**不再**刷新：详细模式下所有卡片都会挂载，切一次视图 = N 张卡各跑 2~3 个 git 进程
 * （v2 status + pushStatus），60 个项目≈150+ 进程，正是「切回收藏 / 有变更还在加载全部仓库」的主因。
 * 新鲜度由探测层兜底（ProjectFsWatcher 监听 .git / 可选工作区源 + 2s 预筛轮询），卡片重挂载不该承担「重查仓库」的职责；
 * 用户真的进入某张卡（展开 / 点卡片 / 切回工作区 Tab）时仍会刷新，只是把最小间隔从 10s 提到 30s。
 */
const CARD_ENTER_REFRESH_MIN_INTERVAL_MS = 30_000

/**
 * 卡片进入「可见详情」时刷新一次工作区，并在确有变更时落到「变更」页签。
 * 触发点：手风琴**展开**（用户主动进入），不再包含挂载。
 * 刷新期间用户已手动切页签则不抢；刷新失败保持原页签。
 * 自动跳页签只在手风琴展开时做——详细模式卡片常开，跳页签会覆盖用户记住的 LOG / TAG 选择。
 */
function refreshWorkingTreeOnEnter() {
  if (!isExpanded.value) return
  const tabBeforeRefresh = stashTagTab.value
  void ops.refreshProjectStatus(props.project.id, { minIntervalMs: CARD_ENTER_REFRESH_MIN_INTERVAL_MS })
    .then(() => {
      if (!isAccordion.value || stashTagTab.value !== tabBeforeRefresh) return
      if (changesCount.value > 0) stashTagTab.value = "worktree"
    })
    .catch(() => {})
}

/** 卡片根节点（展开后把焦点交给「收起」按钮，避免键盘用户丢失焦点位置） */
const rootEl = ref<HTMLElement | null>(null)
/** 视口相交 -> 根监听租约。observer 只做观察，不查询 Git、不改变业务状态。 */
const workspaceWatchLease = useWorkspaceWatchLease()

// 只有手风琴模式下的展开卡片才算「常驻展开项」；详细布局所有卡片恒展开，
// 若按 isExpanded 上报会把整页都当成展开项，绕过视口限额。
watch([isAccordion, isExpanded], ([accordion, expanded]) => {
  workspaceWatchLease?.reportPinned(props.project.id, accordion && expanded)
}, { immediate: true })

/** 摘要已到但完整文件明细仍在取数（冷快照未命中时显示加载态，避免空白被当成无文件） */
const detailsLoading = ref(false)

/**
 * 摘要/详情分离的保留生命周期：折叠态只留轻量摘要（计数/分支/冲突），
 * 展开（或详细模式恒展开）才登记详情兴趣并补齐完整文件清单；收起/卸载后释放明细。
 * 与在飞的摘要查询共享单飞结果，详情补齐不会重复 spawn git status。
 */
watch(isExpanded, (expanded) => {
  if (expanded) {
    if (workingTreeDetails.value) {
      detailsLoading.value = false
      return
    }
    detailsLoading.value = true
    void services.scheduler.ensureWorkingTreeDetails(props.project.id)
      .catch(() => {})
      .finally(() => {
        if (isExpanded.value) detailsLoading.value = false
      })
  } else {
    detailsLoading.value = false
    services.scheduler.releaseWorkingTreeDetails(props.project.id)
  }
}, { immediate: true })

watch(isExpanded, (expanded) => {
  if (expanded) refreshWorkingTreeOnEnter()
})

/**
 * 键盘展开后的焦点接力 + 滚动定位：
 * 摘要按钮会随收起态一起卸载，若不转移焦点，键盘用户会直接掉回页面顶部；
 * 同时把卡片滚入视口，避免展开后的详情落在可视区外。
 */
watch(isExpanded, (expanded) => {
  if (!expanded) return
  const active = document.activeElement
  const fromSummary = active instanceof HTMLElement && active.classList.contains("gp-summary-main")
  void nextTick(() => {
    rootEl.value?.scrollIntoView({ block: "nearest" })
    if (fromSummary) rootEl.value?.querySelector<HTMLElement>(".gp-collapse-btn")?.focus()
  })
})

/**
 * 挂载只做「有数据可渲染」：命中调度器缓存时 0 个 git 进程，缺数据才查一次（ensure 语义）。
 *
 * 折叠卡片同样依赖摘要里的变更数/远程徽章：手风琴收起时不会触发 isExpanded watch，
 * 而智能视图（如「需同步」只载 pushStatus、「有变更」只载 workingTree）与全局搜索命中
 * 以外的项目往往缺一个域，故挂载即按 ensure 补齐；**绝不**升级为 refresh。
 */
onMounted(() => {
  if (workspaceWatchLease) {
    const el = rootEl.value
    if (!el || !workspaceWatchLease.observeViewport(props.project.id, el)) {
      // 没有 observer 时由探测层按候选顺序和上限裁剪，语义退化为「前几个卡片」
      workspaceWatchLease.reportViewport(props.project.id, true)
    }
  }
  void ops.ensureProjectStatus(props.project.id)
})

onUnmounted(() => {
  workspaceWatchLease?.releaseViewport(props.project.id)
  workspaceWatchLease?.reportPinned(props.project.id, false)
  // 卡片卸载（切分类/切视图/项目删除）后不能继续保留完整文件清单
  detailsLoading.value = false
  services.scheduler.releaseWorkingTreeDetails(props.project.id)
})

/** 项目已配置的远程名列表（Tag 推送远程选择用） */
const remoteNames = computed(() => getProjectRemoteNames(props.project).map((r) => r.name))

// 运行中的推送/拉取平台（useRemoteProgress 启动时显式置 "pushing"，空闲默认 "pending" 不会误入；
// 供输出面板过程视图逐平台显示实时状态）
const pushRunningStates = computed(() =>
  buildRunningStates((key) => services.derived.getPushStatus(props.project.id, key) === "pushing"),
)
const pullRunningStates = computed(() =>
  buildRunningStates((key) => services.derived.isPulling(props.project.id, key)),
)

/** 按运行判据过滤已配置远程，产出输出面板过程视图条目 */
function buildRunningStates(isRunning: (key: string) => boolean) {
  return getProjectRemoteNames(props.project)
    .filter(({ key }) => isRunning(key))
    .map(({ key }) => ({
      key,
      label: platformLabel(key),
    }))
}

/** 当前正在修正的提交条目（null = 未打开修正弹窗） */
const fixingEntry = ref<CommitFixTarget | null>(null)

/** LOG Tab 点击修正按钮：把 CommitLogEntry 转为通用修正目标 */
function openCommitFix(entry: CommitLogEntry) {
  fixingEntry.value = {
    projectId: props.project.id,
    projectName: props.project.name,
    hash: entry.hash,
    message: entry.message,
    reason: checkCommitRule(entry.message, commitRuleConfig.value) ?? undefined,
    isMerge: entry.isMerge,
  }
}

/** 历史重写后强制重查推送状态（ahead 计数已变；纯本地比对，不联网） */
function reloadPushStatusAfterRewrite() {
  void services.scheduler.loadPushStatus(props.project.id, { force: true }).catch(() => {})
}

/** 修正成功后关闭弹窗并刷新 LOG 数据 */
function handleFixSaved() {
  fixingEntry.value = null
  void reloadLog()
  reloadPushStatusAfterRewrite()
}

/** 保存提交模板：写盘后同步共享列表（所有卡片的下拉即时更新） */
async function handleSaveCommitTemplates(list: CommitTemplate[]) {
  try {
    await services.manager.saveCommitTemplates(list)
    shared.commitTemplates.value = list
  } catch (e: unknown) {
    showMessage(`${i18n.saveTemplatesFailed}: ${getErrorMessage(e)}`, 4000, "error")
  }
}

/** 当前项目有效路径（多设备路径实时解析；重置/Reflog 弹窗打开时取一次） */
const projectPath = computed(() => resolveValidPath(props.project))

/** 当前正在重置到的目标提交（null = 未打开重置弹窗） */
const resetTarget = ref<{ hash: string, message: string } | null>(null)

/** Reflog 浏览器开关 */
const showReflog = ref(false)

/** 全局提交搜索弹窗开关 */
const showCommitSearch = ref(false)

/** 提交操作说明弹窗开关（LOG 工具栏「?」入口） */
const showCommitHelp = ref(false)

/** 拣选 / 还原的二次确认（复用通用确认状态机） */
const { genericConfirm, showConfirm, doGenericConfirm, cancelGenericConfirm } = useGenericConfirm()

/** 冲突处理弹窗开关 */
const showConflictDialog = ref(false)

/**
 * 进行中的冲突操作类型（merge / rebase / cherry-pick / revert）。
 * 决定「保留本地 / 保留远程」的实际含义：rebase 的 `--ours` 是上游，与 merge 相反，
 * 所以冲突区与弹窗都必须按类型换文案，否则用户会按反导致覆盖错一侧。
 */
const conflictType = ref<ConflictOpType>("none")

watch(conflicts, (list) => {
  if (!list || list.length === 0) {
    conflictType.value = "none"
    return
  }
  void services.manager.getConflictDetails(resolveValidPath(props.project))
    .then((details) => {
      conflictType.value = details.type
    })
    .catch(() => {
      // 类型取不到时按 merge 文案兜底：操作本身仍可用，只是称呼不精确
    })
}, { immediate: true })

/**
 * 冲突处理（按块选边 / 整文件选边 / 标记已解决 / 终止操作）后的收尾。
 *
 * 冲突文件列表与工作区内容必然变了，必须 force 重查 —— 否则单飞会复用「写之前发起」的
 * 旧查询，卡片继续显示已解决的冲突（或仍把已中止的合并当成进行中）。
 * 这里不改 ahead/behind：冲突解决只动工作区与 index，HEAD 不变（终止合并也回到同一 HEAD）。
 */
function handleConflictsChanged() {
  const id = props.project.id
  const sched = services.scheduler
  sched.markWrite(id)
  sched.invalidate(id, "conflicts", "log", "branches")
  void sched.loadWorkingTree(id, { force: true }).catch(() => {})
}

/** 「远程差异提交」弹窗的目标平台（null = 关闭；平台决定读哪个远程的跟踪分支） */
const remoteCommitsTarget = ref<PlatformKey | null>(null)

/** 「远程」行徽章点击：打开差异提交明细（只读；分叉时弹窗内可直接合并） */
function openRemoteCommits(key: PlatformKey) {
  remoteCommitsTarget.value = key
}

/**
 * 合并远程提交后的收尾。
 *
 * 合并改写了 HEAD（可能还有工作区冲突文件），所以：
 *   ① `markWrite` 把写前发起的查询隔开，避免旧快照回写覆盖合并结果；
 *   ② 强制重查 pushStatus + workingTree（ahead/behind 与冲突文件都在这里）；
 *   ③ 标脏卡内自持的 log/branches/conflicts 等域，卡片下次消费 epoch 时重载
 *      —— 冲突时冲突区块能否出现，就取决于 "conflicts" 这一项。
 */
function handleRemoteMerged(payload: { conflicted: boolean }) {
  remoteCommitsTarget.value = null
  const id = props.project.id
  const sched = services.scheduler
  sched.markWrite(id)
  sched.invalidate(id, "conflicts", "log", "branches", "stash", "graph", "branchCompare", "reflog")
  void Promise.all([
    sched.loadPushStatus(id, { force: true }),
    sched.loadWorkingTree(id, { force: true }),
  ]).catch(() => {})
  showMessage(
    payload.conflicted ? i18n.mergeRemoteConflicted : i18n.mergeRemoteDone,
    payload.conflicted ? 8000 : 4000,
    // 宿主适配：思源侧 showMessage 没有 "warning" 档（只有 info / error），冲突需要用醒目提示
    payload.conflicted ? "error" : "info",
  )
}

/** LOG Tab 点击重置：打开模式选择弹窗（不直接执行 git） */
function openReset(entry: CommitLogEntry) {
  resetTarget.value = { hash: entry.hash, message: entry.message }
}

/** LOG 行内「拣选 / 还原」：先二次确认，再执行；冲突交给冲突区继续处理 */
function openCommitApply(type: "cherry-pick" | "revert", entry: CommitLogEntry) {
  const short = entry.hash.slice(0, 7)
  if (type === "cherry-pick") {
    showConfirm(
      i18n.cherryPickTitle,
      fmtTemplate(i18n.cherryPickConfirm, short),
      () => { void runCommitApply(type, entry) },
      i18n.cherryPickOpen,
    )
    return
  }
  showConfirm(
    i18n.revertTitle,
    fmtTemplate(i18n.revertConfirm, short),
    () => { void runCommitApply(type, entry) },
    i18n.revertOpen,
  )
}

async function runCommitApply(type: "cherry-pick" | "revert", entry: CommitLogEntry) {
  try {
    const result = type === "cherry-pick"
      ? await ops.cherryPickCommit(props.project.id, entry.hash)
      : await ops.revertCommit(props.project.id, entry.hash)
    if (!result.applied) {
      showMessage(fmtTemplate(i18n.commitApplyConflicted, result.conflicts.length), 8000, "info")
      return
    }
    showMessage(type === "cherry-pick" ? i18n.cherryPickDone : i18n.revertDone, 4000, "info")
  } catch (e) {
    showMessage(getErrorMessage(e) || String(e), 6000, "error")
  }
}

/** Reflog 选择恢复：关闭浏览器，转由重置弹窗决定模式 */
function onReflogRestore(entry: RefLogEntry) {
  showReflog.value = false
  resetTarget.value = { hash: entry.hash, message: entry.subject }
}

/**
 * 历史被改写后的统一刷新：日志/分支/Stash 走脏标记（卡片按需重载），
 * 工作区与推送状态立即重查（重置会直接改变文件内容与 ahead 计数）。
 */
function reloadAfterHistoryChange() {
  void reloadLog()
  reloadPushStatusAfterRewrite()
  void services.scheduler.loadWorkingTree(props.project.id, { force: true }).catch(() => {})
  services.scheduler.invalidate(props.project.id, "branches", "stash", "reflog", "graph", "branchCompare")
}

/**
 * 重置成功：刷新卡片并挂 10 秒撤销入口（撤销走写日志，失败只提示）。
 * key 与提交撤销共用 `undo-<项目>`：新操作覆盖旧入口，点击永远撤销最新一次记账操作。
 */
function handleResetSaved() {
  reloadAfterHistoryChange()
  showUndoMessage(i18n.resetUndoAvailable, () => {
    void (async () => {
      try {
        await services.manager.undoLastOp(resolveValidPath(props.project))
        reloadAfterHistoryChange()
      } catch (e: unknown) {
        showMessage(fmtTemplate(i18n.resetUndoFailed, getErrorMessage(e)), 5000, "error")
      }
    })()
  }, `undo-${props.project.id}`, i18n.undoAction)
}

/** 当前正在删除的提交条目（null = 未打开删除弹窗） */
const droppingEntry = ref<CommitFixTarget | null>(null)

/** LOG Tab 点击删除按钮：把 CommitLogEntry 转为通用删除目标（复用 CommitFixTarget 形状） */
function openCommitDrop(entry: CommitLogEntry) {
  droppingEntry.value = {
    projectId: props.project.id,
    projectName: props.project.name,
    hash: entry.hash,
    message: entry.message,
    isMerge: entry.isMerge,
  }
}

/** 删除成功后刷新 LOG 数据（hash 已变，列表必须重抓）；弹窗停留展示备份路径，关闭交由 close 事件 */
function handleDropSaved() {
  void reloadLog()
  reloadPushStatusAfterRewrite()
}

/** 当前交互式变基的目标提交（null = 未打开弹窗；作为区间最老一条，基准为其父提交） */
const rebaseTarget = ref<CommitLogEntry | null>(null)

/** LOG Tab 点击交互式变基：打开弹窗（区间与计划由弹窗按当前日志解析，执行时 manager 再按实时数据校验） */
function openCommitRebase(entry: CommitLogEntry) {
  rebaseTarget.value = entry
}

/**
 * 变基成功：刷新卡片但**不关闭弹窗**（与删除提交一致：停留展示备份路径与完成态，
 * 由用户点「关闭」结束）。
 *
 * 变基可能真正删掉改动（drop）并同步工作区，因此不能只重抓日志：
 * reloadAfterHistoryChange 会强制重查工作区/推送状态，并让分支/Stash/Reflog 等域失效。
 */
function handleRebaseSaved() {
  reloadAfterHistoryChange()
}

/** 当前正在打 Tag 的提交条目（null = 未打开打 Tag 弹窗） */
const taggingEntry = ref<CommitLogEntry | null>(null)

/**
 * 打 Tag 弹窗目标（含该提交已命中的 Tag）。
 *  tagCommitMap 键（`%(objectname)` 完整 hash）与日志条目 hash（`%H` 完整 hash）同口径，直接精确匹配
 */
const tagDialogTarget = computed(() => {
  const entry = taggingEntry.value
  if (!entry) {
    return {
      projectName: props.project.name,
      hash: "",
      message: "",
      existingTags: [],
    }
  }
  return {
    projectName: props.project.name,
    hash: entry.hash,
    message: entry.message,
    existingTags: tagCommitMap.value.get(entry.hash) ?? [],
  }
})

/** LOG Tab 点击打 Tag 按钮：打开打 Tag 弹窗 */
function openTagCreate(entry: CommitLogEntry) {
  taggingEntry.value = entry
}

/** 弹窗确认打 Tag：在指定 commit 上创建（失败由统一 toast 提示），成功后关闭并重载 Tag 数据 */
function handleTagCreate(name: string, message?: string) {
  const entry = taggingEntry.value
  if (!entry) return
  ops.handleCreateTag(props.project.id, name, message, entry.hash)
  taggingEntry.value = null
}

// 切回 worktree 时刷新工作区（refresh 语义 + 最小间隔节流由调度器裁决，避免与面板内操作重复发 git）；
// 切到 log 只需日志本身（提交行数已改为行悬停按需取）；切到 tag 时懒加载网络 ls-remote 状态
watch(stashTagTab, (val) => {
  // 记忆本次选择：卡片卸载（切分类 / 切智能视图）后重挂载时恢复
  rememberCardTab(props.project.id, val)
  if (val === "worktree") {
    void ops.refreshProjectStatus(props.project.id)
    return
  }
  void ensureDetailsLoaded()
  if (val === "tag") ensureRemoteTags()
})

// 恢复的非工作区 Tab 需要在挂载时补齐其懒加载域（重挂载不会有点击事件）
onMounted(() => {
  if (stashTagTab.value === "worktree") return
  void ensureDetailsLoaded()
  if (stashTagTab.value === "tag") ensureRemoteTags()
})

/** 交互控件判定：点这些元素只补项目状态，不触发详情懒加载（避免点「编辑 / 删除」也跑 4 条 git） */
const INTERACTIVE_CLICK_SELECTOR = "button, a, input, textarea, select, [role='button'], [role='menuitem'], [role='tab'], [contenteditable='true']"

/**
 * 点击卡片空白处时补齐当前项目数据（幂等：状态按 ensure + 详情在途共享，重复点击不产生额外查询）。
 * 交互控件自身的点击不算「进入卡片」——详情由页签切换 / 展开时按需加载。
 */
function handleCardClick(e: MouseEvent) {
  void ops.ensureProjectStatus(props.project.id)
  const target = e.target as HTMLElement | null
  if (target?.closest(INTERACTIVE_CLICK_SELECTOR)) return
  void ensureDetailsLoaded()
  // 当前激活面板若是 TAG，点空白处也补齐其远程 Tag 懒加载域（LOG 的行数已是悬停按需取）
  if (stashTagTab.value === "tag") ensureRemoteTags()
}

// ── 工作区文件浏览器（顶栏按钮打开；角标点击回到工作区 Tab 并打开该文件差异）──
// 弹窗开关与一次性定位请求由 composable 持有（含请求清空时序），本层只负责 Tab 切换副作用
const {
  visible: showWorkspaceFiles,
  focus: explorerFocus,
  open: openWorkspaceFiles,
  openScripts: openWorkspaceScripts,
  locate: handleOpenChanges,
} = useWorkspaceExplorer({
  changes: () => workingTreeDetails.value?.files,
  openWorktreeTab: () => {
    stashTagTab.value = "worktree"
    rememberCardTab(props.project.id, "worktree")
  },
})

/** 打开工作区浏览器前登记详情兴趣：折叠态脚本角标入口也能补齐变更文件角标 */
function openWorkspaceFilesEnsured() {
  void services.scheduler.ensureWorkingTreeDetails(props.project.id).catch(() => {})
  openWorkspaceFiles()
}

function openWorkspaceScriptsEnsured() {
  void services.scheduler.ensureWorkingTreeDetails(props.project.id).catch(() => {})
  openWorkspaceScripts()
}

/** 折叠态经脚本角标临时打开文件浏览器：关闭弹窗后立即释放明细，不长期占用内存 */
watch(showWorkspaceFiles, (visible) => {
  if (!visible && collapsed.value) services.scheduler.releaseWorkingTreeDetails(props.project.id)
})
</script>

<style lang="scss">
@use "../../styles/CardDataError.scss";
</style>
