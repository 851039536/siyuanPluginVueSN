<!-- AI 内容生成面板：编排内容展示区与底部输入区，衔接技能/生成/审核/编辑操作 -->
<template>
  <div class="ai-content-panel">
    <!-- Agent 模式与运行状态（顶部常驻：模式切换 / 运行状态） -->
    <AgentStatusBar
      :i18n="i18n"
      :status="agentStatus"
      :phase="agentPhase"
      :step="agentStep"
      :tool-count="agentSteps.length"
      :elapsed="generationElapsed"
      :reason="agentFallbackReason"
      :current-tool="currentAgentTool"
      :provider="provider"
      :model="effectiveModelInfo.model"
      :agent-mode="agentMode"
      :supports-agent="supportsAgent"
      :pending-approval="!!pendingApproval"
      :snapshot-status="agentSnapshot.status"
      :snapshot-error="agentSnapshot.error"
      @update:agentMode="handleAgentModeChange"
      @retry="handleAgentRetry"
      @openSessions="handleOpenSessions"
    />

    <!-- 内容显示区域 -->
    <div class="content-display-section">
      <MainContentArea
        :i18n="i18n"
        :is-generating="isGenerating"
        :is-applying="isApplying"
        :is-undoing="isUndoing"
        :is-inserting-sub-doc="isInsertingSubDoc"
        :error-message="errorMessage"
        :displayed-content="displayedContent"
        :generated-content="generatedContent"
        :rendered-markdown="renderedDisplayedMarkdown"
        :original-content="originalContent"
        :search-results="searchResults"
        :search-status="searchStatus"
        :reasoning-content="reasoningContent"
        :show-reasoning="showReasoning"
        :generation-elapsed="generationElapsed"
        :is-reviewing="isReviewing"
        :review-result="reviewResult"
        :is-auto-fixing="isAutoFixing"
        :can-apply="canApplyEdit"
        :can-insert-sub-doc="canInsertSubDoc"
        :can-undo="canUndoEdit"
        :can-undo-writes="agentWriteCount > 0"
        :is-undoing-writes="isUndoingWrites"
        :conversation-count="Math.floor(conversationHistory.length / 2)"
        :generation-tip="generationTip"
        :agent-steps="agentSteps"
        :agent-phase="agentPhase"
        :agent-draft="agentDraft"
        @stop="handleStop"
        @applyEdit="handleApplyEdit"
        @insertSubdoc="insertSubDocument"
        @undoEdit="handleUndoEdit"
        @undoAgentWrites="handleUndoAgentWrites"
        @copy="copyContent"
        @clear="handleClearAll"
        @toggleReasoning="showReasoning = !showReasoning"
        @autoFix="handleAutoFix"
        @reReview="handleReReview"
        @stopReview="handleStopReview"
        @directReview="handleDirectReview"
        @fixIssue="handleFixIssue"
        @clearConversation="handleClearConversation"
      />
    </div>

    <!-- 底部输入区域 -->
    <BottomInputArea
      :i18n="i18n"
      :is-generating="isGenerating"
      :edit-target-doc="editTargetDoc"
      :edit-custom-input="editCustomInput"
      :skills="skills"
      :current-skill="currentSkill"
      :current-skill-index="currentSkillIndex"
      :web-search="webSearch"
      :selected-model="selectedModel"
      :custom-model="customModel"
      :available-models="availableModels"
      :effective-model="effectiveModelInfo.model"
      :effective-model-source="effectiveModelInfo.source"
      :supports-thinking="supportsThinking"
      :enable-thinking="enableThinking"
      :reasoning-effort="reasoningEffort"
      :enable-review="enableReview"
      :agent-mode="agentMode"
      :supports-agent="supportsAgent"
      :agent-write-enabled="agentWriteEnabled"
      :agent-max-steps="agentMaxSteps"
      :agent-snapshot-mode="agentSnapshotMode"
      @aiEdit="aiEditAction"
      @stop="handleStop"
      @selectTargetDoc="selectTargetDocument"
      @selectTargetBlock="selectTargetBlock"
      @clearTargetDoc="handleClearTargetDoc"
      @reloadSkills="handleReloadSkills"
      @customEdit="handleCustomEdit"
      @update:editCustomInput="editCustomInput = $event"
      @update:currentSkillIndex="currentSkillIndex = $event"
      @update:webSearch="webSearch = $event"
      @update:selectedModel="selectedModel = $event"
      @update:customModel="customModel = $event"
      @update:enableThinking="enableThinking = $event"
      @update:reasoningEffort="reasoningEffort = $event"
      @update:enableReview="enableReview = $event"
      @update:agentWriteEnabled="agentWriteEnabled = $event"
      @update:agentMaxSteps="agentMaxSteps = $event"
      @update:agentSnapshotMode="agentSnapshotMode = $event"
    />

    <!-- 写操作确认弹窗：有挂起确认时显示（弹窗关闭/Esc 等价拒绝） -->
    <AgentApprovalDialog
      v-if="pendingApproval"
      :i18n="i18n"
      :request="pendingApproval"
      @decide="decideApproval"
    />

    <!-- 历史会话弹窗：恢复上下文 / 删除 / 新建 -->
    <AgentSessionDialog
      v-if="sessionDialogVisible"
      :i18n="i18n"
      :sessions="sessionList"
      :loading="sessionLoading"
      @close="sessionDialogVisible = false"
      @restore="handleRestoreSession"
      @remove="handleDeleteSession"
      @create="handleNewSession"
    />
  </div>
</template>

<script setup lang="ts">
// 核心导入
import { ref, computed, nextTick, watch, onMounted, onUnmounted } from "vue"
import type { Plugin } from "siyuan"
import { showMessage } from "siyuan"

// 类型
import type {
  AgentCapability,
  AgentRequestContext,
  DeepSeekReasoningEffort,
  GenerateOptions,
  ReviewResult,
  SkillItem,
  TargetDoc,
} from "@/types/ai"
import type { StoredAgentSession } from "./agent/session/persistence"
import { supportsToolCalling } from "@/utils/aiApi"
import { ACTION_META, DEFAULT_SYSTEM_PROMPTS, MD_OUTPUT_SUFFIX } from "./types"
import type { AgentRunStatus, EditActionKey } from "./types"
import { TimerRegistry, type TimerHandle } from "@/utils/timerRegistry"

// 模块内部导入
import {
  AIGeneratorStorage,
  DEFAULT_AI_SETTINGS,
} from "./types/storage"
import { initSkillSourcePrefs, skillsManagerVisible } from "./skills"
import { useSkillsLoader } from "./composables/useSkillsLoader"
import { useGeneration } from "./composables/useGeneration"
import { useReview } from "./composables/useReview"
import { useEditOperations } from "./composables/useEditOperations"
import { useDocumentTarget } from "./composables/useDocumentTarget"
import {
  buildSkillSystemPrompt,
  canExecuteEdit,
  localize,
  renderMarkdown,
} from "./utils"
import MainContentArea from "./components/MainContentArea.vue"
import BottomInputArea from "./components/BottomInputArea.vue"
import AgentStatusBar from "./components/AgentStatusBar.vue"
import AgentApprovalDialog from "./components/AgentApprovalDialog.vue"
import AgentSessionDialog from "./components/AgentSessionDialog.vue"

// ============ Props ============

interface Props {
  i18n: Record<string, string>
  plugin: Plugin
  onGenerate: (options: GenerateOptions) => Promise<string>
  /** 交叉审核回调（modules 侧 addDock 始终注入） */
  onReview: (
    userRequest: string,
    generatedContent: string,
    skill?: SkillItem,
    signal?: AbortSignal,
  ) => Promise<ReviewResult>
  /** 清空 Agent 会话（模块侧内存 session；缺省时仅清面板历史） */
  onResetAgentSession?: () => void
  /** 读取模块侧 Agent 能力快照（Dock 重开时恢复「已回退」状态）；参数为面板本地模型覆盖 */
  getAgentCapability?: (model?: string) => AgentCapability
  /** 清除模块侧「该 provider::model 不支持 tools」判定 */
  onResetAgentCapability?: () => void
  /** 撤回本次会话内的全部 Agent 写入 */
  onUndoAgentWrites?: () => Promise<{ ok: boolean, failed: number }>
  /** 列出已保存的智能体会话 */
  onListAgentSessions?: () => Promise<StoredAgentSession[]>
  /** 恢复指定会话 */
  onRestoreAgentSession?: (id: string) => Promise<boolean>
  /** 删除指定会话 */
  onDeleteAgentSession?: (id: string) => Promise<boolean>
}

const props = defineProps<Props>()
const storage = ref<AIGeneratorStorage | null>(null)

// ============ 顶层独立状态（供多个 composable 共享）============

const selectedModel = ref("")
const customModel = ref("")
const enableThinking = ref(false)
/** 思考强度（DeepSeek 思考模式：low/high/max，默认 high） */
const reasoningEffort = ref<DeepSeekReasoningEffort>("high")
const webSearch = ref(false)
const agentMode = ref(true)
/** Agent 执行能力：允许修改笔记（默认关闭） */
const agentWriteEnabled = ref(false)
/** 写前快照策略（auto / off） */
const agentSnapshotMode = ref<"auto" | "off">("auto")
/** Agent 单轮最大步数 */
const agentMaxSteps = ref(8)

const resolvedModel = computed(() =>
  selectedModel.value === "custom" ? customModel.value : selectedModel.value,
)

// 编辑模式共享状态
const editTargetDoc = ref<TargetDoc | null>(null)
const originalContent = ref("")
const editCustomInput = ref("")

// ============ 技能加载 ============

const {
  skills, currentSkillIndex, currentSkill, loadSkills, reloadSkills, restoreSkillById,
} = useSkillsLoader()

// ============ 生成管道 ============

// 审核后回调（需要在 useGeneration 创建后传递给 useReview，此处预声明）
let onAfterGenerateCallback: ((reviewUserRequest?: string) => void) | null = null

const gen = useGeneration({
  enableThinking, reasoningEffort, webSearch, selectedModel, customModel, resolvedModel,
  i18n: props.i18n,
  plugin: props.plugin,
  onGenerate: props.onGenerate,
  onAfterGenerate: (reviewUserRequest?: string) => onAfterGenerateCallback?.(reviewUserRequest),
  onAgentCapabilityReset: () => props.onResetAgentCapability?.(),
})

const {
  generatedContent, displayedContent, isGenerating, errorMessage,
  generationElapsed, generationTip, reasoningContent, showReasoning,
  searchStatus, searchResults, conversationHistory,
  agentSteps, agentPhase, agentStep, agentDraft,
  agentFallbackReason, agentRunCompleted, resetAgentFallback,
  pendingApproval, agentSnapshot, agentWriteCount, decideApproval, resetAgentWriteCount,
  availableModels, supportsThinking,
  effectiveModelInfo, provider,
  handleStop, buildGenerateOptions, executeGeneration, clearConversation, cleanupRaf,
  refreshProvider, clearDisplayState,
} = gen

// ============ 4. 编辑操作 ============

const editOps = useEditOperations({
  editTargetDoc, originalContent, generatedContent,
  displayedContent, errorMessage, generationElapsed,
  i18n: props.i18n,
})

const {
  isApplying, isUndoing, isInsertingSubDoc,
  canUndoEdit,
  clearContent, clearTargetDocument,
  copyContent, applyEdit, undoEdit, insertSubDocument,
} = editOps

// ============ 审核系统 ============

const reviewDeps = {
  generatedContent,
  displayedContent,
  currentSkill,
  editTargetDoc,
  editCustomInput,
  i18n: props.i18n,
  executeGeneration,
  buildGenerateOptions,
  onReview: props.onReview,
}

const { enableReview, isReviewing, reviewResult, isAutoFixing,
  performReview, handleAutoFix, handleReReview, handleFixIssue,
  handleStopReview, clearReviewState } = useReview(reviewDeps)

onAfterGenerateCallback = performReview

// ============ 5. 文档/块目标选择 ============

/** 生成/审核/应用等占用中：自动跟随暂停，避免结果写到错误文档 */
const isBusy = () =>
  isGenerating.value
  || isApplying.value
  || isUndoing.value
  || isInsertingSubDoc.value
  || isReviewing.value
  || isAutoFixing.value

/** 有未应用的生成结果：不自动切换目标，避免预览内容被替换 */
const hasGeneratedResult = () =>
  !!generatedContent.value.trim() && generatedContent.value !== originalContent.value

const docTarget = useDocumentTarget({
  editTargetDoc, originalContent, generatedContent, displayedContent,
  onClearCustomInput: () => { editCustomInput.value = "" },
  i18n: props.i18n,
  plugin: props.plugin,
  isBusy,
  hasGeneratedResult,
})

const {
  selectTargetDocument, selectTargetBlock,
  refreshTargetContent, cancelAutoFollow,
} = docTarget

/** 「直接审查」按钮：跳过 enableReview 开关强制对当前内容发起审核 */
const handleDirectReview = () => {
  performReview(undefined, true)
}

// 应用/撤回编辑后旧审核结果必然失效：清空审核态，避免拿旧 review 评价新内容
const handleApplyEdit = async () => {
  await applyEdit()
  clearReviewState()
}

const handleUndoEdit = async () => {
  await undoEdit()
  clearReviewState()
}

/** 撤回本次会话内 Agent 的全部写入（runtime 内写日志逆序恢复/删块） */
const isUndoingWrites = ref(false)
const handleUndoAgentWrites = async () => {
  if (isUndoingWrites.value) return
  const undo = props.onUndoAgentWrites
  if (!undo) return

  isUndoingWrites.value = true
  try {
    const result = await undo()
    if (result.ok) {
      resetAgentWriteCount()
      showMessage(props.i18n.agentUndoWritesSuccess, 2000, "info")
      // 回读目标正文：撤销后面板不应继续显示撤销前的内容
      if (editTargetDoc.value) await refreshTargetContent()
    } else {
      showMessage(localize(props.i18n, "agentUndoWritesPartial", { n: result.failed }), 3000, "error")
    }
  } catch (error) {
    console.error("撤回 Agent 写入失败:", error)
    showMessage(props.i18n.agentUndoWritesFailed, 3000, "error")
  } finally {
    isUndoingWrites.value = false
  }
}

// ============ 历史会话 ============

const sessionDialogVisible = ref(false)
const sessionList = ref<StoredAgentSession[]>([])
const sessionLoading = ref(false)

/** 打开历史会话列表（每次打开重新读取，避免展示过期条目） */
const handleOpenSessions = async () => {
  sessionDialogVisible.value = true
  sessionLoading.value = true
  try {
    sessionList.value = (await props.onListAgentSessions?.()) ?? []
  } catch (error) {
    console.error("读取智能体会话失败:", error)
    sessionList.value = []
  } finally {
    sessionLoading.value = false
  }
}

/** 恢复会话：替换运行时上下文，并清空面板侧展示与写入日志 */
const handleRestoreSession = async (id: string) => {
  const restored = await props.onRestoreAgentSession?.(id)
  if (!restored) {
    showMessage(props.i18n.agentSessionRestoreFailed, 3000, "error")
    return
  }
  sessionDialogVisible.value = false
  clearConversation()
  resetAgentWriteCount()
  showMessage(props.i18n.agentSessionRestoreSuccess, 2000, "info")
}

/** 删除单个会话 */
const handleDeleteSession = async (id: string) => {
  const removed = await props.onDeleteAgentSession?.(id)
  if (!removed) {
    showMessage(props.i18n.agentSessionDeleteFailed, 3000, "error")
    return
  }
  sessionList.value = sessionList.value.filter((session) => session.id !== id)
  showMessage(props.i18n.agentSessionDeleted, 2000, "info")
}

/** 新会话：丢弃当前运行时上下文（已保存的旧会话不受影响） */
const handleNewSession = () => {
  props.onResetAgentSession?.()
  clearConversation()
  resetAgentWriteCount()
  sessionDialogVisible.value = false
  showMessage(props.i18n.agentSessionNewSuccess, 2000, "info")
}

// 编辑可用性计算（依赖审核状态，须在 useReview 之后定义）
const canApplyEdit = computed(() =>
  !!editTargetDoc.value && !isApplying.value && !isGenerating.value && !isReviewing.value && !isAutoFixing.value,
)
const canInsertSubDoc = computed(() =>
  !!editTargetDoc.value && !isInsertingSubDoc.value && !isGenerating.value,
)

// ============ 视图层逻辑 ============

// Markdown 渲染（代码高亮由 renderMarkdown → parseMarkdown 的 codeHighlight 通道完成）
const renderedDisplayedMarkdown = computed(() => renderMarkdown(displayedContent.value))

// ============ AI 编辑动作（薄壳包装，调用 composable 核心）============

/**
 * 联网搜索词：文档标题优先（+ 可选的自定义指令）。
 * userInput 以固定指令模板开头，若靠 extractSearchQuery 截前 128 字，
 * query 会被模板文字占满导致「换文档后搜索词不变」；标题才是文档主题的最强检索信号。
 */
const buildDocSearchQuery = (instruction?: string): string | undefined => {
  const parts = [
    editTargetDoc.value?.title || "",
    instruction || "",
  ].map((s) => s.trim()).filter(Boolean)
  return parts.length ? parts.join(" ") : undefined
}

/** 当前供应商是否支持 Agent 工具调用（通义 DashScope 原生协议暂不适配） */
const supportsAgent = computed(() => supportsToolCalling(provider.value))

/**
 * 构造 Agent 上下文：instruction 刻意不含文档正文（正文由工具读取）。
 * 关闭 Agent 时返回 false，让 buildGenerateOptions 完全回到旧链路。
 */
const buildAgentContext = (
  instruction: string,
  baseSystemPrompt: string,
): AgentRequestContext | false => {
  if (!agentMode.value) return false

  const doc = editTargetDoc.value
  const searchQuery = buildDocSearchQuery()

  return {
    enabled: true,
    instruction,
    ...(doc
      ? {
          target: {
            id: doc.id,
            title: doc.title,
            isBlock: !!doc.isBlock,
            content: doc.content,
          },
        }
      : {}),
    baseSystemPrompt,
    webSearch: webSearch.value,
    write: {
      enabled: agentWriteEnabled.value,
      snapshot: agentSnapshotMode.value,
    },
    maxSteps: agentMaxSteps.value,
    ...(searchQuery ? { searchQuery } : {}),
  }
}

/** Agent 状态条：开关关 / 供应商不支持 / 已回退 / 运行中 / 完成 / 本次未调用工具 */
const agentStatus = computed<AgentRunStatus>(() => {
  if (!agentMode.value) return "off"
  if (!supportsAgent.value) return "unsupported"
  if (agentFallbackReason.value) return "fallback"
  if (isGenerating.value) return "running"
  if (agentRunCompleted.value) return agentSteps.value.length > 0 ? "done" : "no-tools"
  return "ready"
})

/** 正在执行（pending）的工具名，供状态条显示「正在调用」 */
const currentAgentTool = computed(() => {
  const pending = [...agentSteps.value].reverse().find((step) => step.status === "pending")
  return pending?.name ?? ""
})

/** 面板与模块两侧同时清除 Agent 回退判定 */
const resetAgentCapabilityState = () => {
  resetAgentFallback()
  props.onResetAgentCapability?.()
}

/** Agent 开关变更：重新打开视为一次显式重试 */
const handleAgentModeChange = (value: boolean) => {
  agentMode.value = value
  if (value) resetAgentCapabilityState()
}

/** 状态条「重试 Agent」：只重置判定，下次生成会重新尝试（不自动重跑） */
const handleAgentRetry = () => {
  resetAgentCapabilityState()
  showMessage(props.i18n.agentRetryReady, 2000, "info")
}

const aiEditAction = async (action: EditActionKey) => {
  if (!editTargetDoc.value) {
    showMessage(props.i18n.msgSelectDocFirst, 2000, "info")
    return
  }

  // 本轮生成绑定当前目标：先取消待执行的自动跟随，避免刷新期间目标被切走
  cancelAutoFollow()

  // 用当前正文而非选择时的快照：用户可能在选择后继续编辑文档
  if (!(await refreshTargetContent())) {
    showMessage(props.i18n.docRefreshFailed, 3000, "error")
    return
  }

  // 6 个快捷动作统一复用 polish 系统提示词是有意为之：具体编辑指令由 userInput 承载，此处仅提供"直接输出完整文档"的通用约束
  const systemPromptText = buildSkillSystemPrompt(
    currentSkill.value,
    DEFAULT_SYSTEM_PROMPTS.polish,
  )

  // Agent 指令不含正文：模型先调用 get_current_document 读取当前文档
  const agentInstruction = `${ACTION_META[action].reviewLabel}。请先读取当前文档，再按要求直接输出结果（Markdown 正文）。`
  const agent = buildAgentContext(agentInstruction, systemPromptText)

  // 新一轮生成会把内容整体替换：旧审核结果与在途审核立即作废
  clearReviewState()

  await executeGeneration(
    props.i18n.taskAiEdit,
    () => buildGenerateOptions(
      `${ACTION_META[action].prompt}\n\n${editTargetDoc.value!.content}`,
      systemPromptText,
      buildDocSearchQuery(),
      agent,
    ),
    undefined,
    { reviewUserRequest: ACTION_META[action].reviewLabel },
  )
}

const handleCustomEdit = async () => {
  // 与 BottomInputArea 按钮态共用同一判定，避免"按钮可点但提交被拦"或反之
  if (!canExecuteEdit(!!editTargetDoc.value, !!currentSkill.value, editCustomInput.value)) {
    const hasTargetOrSkill = !!editTargetDoc.value || !!currentSkill.value
    showMessage(
      hasTargetOrSkill ? props.i18n.msgInputQuestion : props.i18n.msgSelectDocOrSkill,
      2000,
      "info",
    )
    return
  }

  // 本轮生成绑定当前目标：先取消待执行的自动跟随，避免刷新期间目标被切走
  cancelAutoFollow()

  // 有目标文档时先刷新正文；无目标（仅技能提问）不需要刷新
  if (editTargetDoc.value && !(await refreshTargetContent())) {
    showMessage(props.i18n.docRefreshFailed, 3000, "error")
    return
  }

  // 执行前快照输入指令：onSuccess 会清空 editCustomInput，审核阶段需要真实指令
  const reviewRequest = editCustomInput.value.trim()

  // 新一轮生成会把内容整体替换：旧审核结果与在途审核立即作废
  clearReviewState()

  await executeGeneration(props.i18n.taskCustomEdit, () => {
    let finalSystemPrompt: string
    let userInput: string

    if (!editTargetDoc.value) {
      finalSystemPrompt = currentSkill.value!.content
      userInput = editCustomInput.value
    } else {
      let baseSystemPrompt: string
      if (currentSkill.value) {
        baseSystemPrompt = currentSkill.value.content
      } else {
        baseSystemPrompt = DEFAULT_SYSTEM_PROMPTS.editByInstruction
      }

      if (editCustomInput.value.trim()) {
        userInput = `请根据以下指令对文档进行编辑。${MD_OUTPUT_SUFFIX}编辑后的完整文档内容：

编辑指令：${editCustomInput.value}

原文档：
${editTargetDoc.value.content}`
      } else {
        userInput = `${editTargetDoc.value.content}`
      }
      finalSystemPrompt = baseSystemPrompt
    }

    // Agent 指令同样不含正文：有目标文档时由工具读取，无文档时直接把用户输入作为任务
    const customInstruction = editCustomInput.value.trim()
    const agentInstruction = editTargetDoc.value
      ? (customInstruction
          ? `请先读取当前文档，再根据以下指令处理：${customInstruction}。直接输出结果（Markdown 正文）。`
          : "请先读取当前文档，再直接输出优化后的结果（Markdown 正文）。")
      : editCustomInput.value
    const agent = buildAgentContext(agentInstruction, finalSystemPrompt)

    return buildGenerateOptions(
      userInput,
      finalSystemPrompt,
      buildDocSearchQuery(customInstruction || undefined),
      agent,
    )
  }, () => {
    editCustomInput.value = ""
  }, { reviewUserRequest: reviewRequest })
}

// ============ 设置持久化 ============

let isSettingsLoaded = false
/** 首次设置加载完成后才启用「模型变更重置」：避免恢复回退状态后被初始化 watcher 清掉 */
let agentModelWatchReady = false
const settingsSaveTimers = new TimerRegistry()
let settingsSaveTimer: TimerHandle | null = null
const SETTINGS_SAVE_DEBOUNCE_MS = 300
/** 持久化的技能 id（null = 设置未加载/首次无记录，"" = 明确选择"无技能"） */
let savedSkillId: string | null = null

const saveSettings = async () => {
  if (!storage.value || !isSettingsLoaded) return
  const settings = {
    model: selectedModel.value,
    customModel: customModel.value,
    enableThinking: enableThinking.value,
    reasoningEffort: reasoningEffort.value,
    webSearch: webSearch.value,
    enableReview: enableReview.value,
    agentMode: agentMode.value,
    agentWriteEnabled: agentWriteEnabled.value,
    agentSnapshotMode: agentSnapshotMode.value,
    agentMaxSteps: agentMaxSteps.value,
    skillId: skills.value[currentSkillIndex.value]?.id ?? "",
  }
  try {
    await storage.value.settings.save(settings)
  } catch (error) {
    console.error("保存设置失败:", error)
  }
}

const loadSettings = async () => {
  if (!storage.value) return
  // 读取失败 ≠ 键不存在：loadSafe 让两者可区分，避免把一次读失败当成"从未设置"并用默认值覆盖旧配置
  const result = await storage.value.settings.loadSafe()
  if (!result.ok) {
    // 保留当前内存状态且不标记已加载：后续 watcher 触发的保存会被跳过，旧配置不会被默认值覆盖
    console.error("从插件存储加载设置失败:", result.error)
    return
  }

  const saved = result.value
  // 无记录或损坏数据回退默认值（与 loadOrDefault 的容错口径一致）
  const isObject = saved !== null && typeof saved === "object" && !Array.isArray(saved)
  const settings = { ...DEFAULT_AI_SETTINGS }
  if (isObject) Object.assign(settings, saved)

  selectedModel.value = settings.model || ""
  customModel.value = settings.customModel || ""
  enableThinking.value = settings.enableThinking
  reasoningEffort.value = settings.reasoningEffort
  webSearch.value = settings.webSearch
  enableReview.value = settings.enableReview
  // 缺字段/旧记录按默认开启；显式 false 才关闭
  agentMode.value = settings.agentMode ?? true
  // 写入能力默认关闭：只有显式存的 true 才开启
  agentWriteEnabled.value = settings.agentWriteEnabled === true
  agentSnapshotMode.value = settings.agentSnapshotMode === "off" ? "off" : "auto"
  agentMaxSteps.value = [4, 8, 16].includes(settings.agentMaxSteps) ? settings.agentMaxSteps : 8
  // skillId 需区分"无记录"（保留 loadSkills 首技能默认选中）与 ""（明确无技能）
  savedSkillId = saved === null ? null : settings.skillId
  isSettingsLoaded = true
}

/** 防抖调度设置保存（多个 watcher 共用同一定时器） */
const scheduleSaveSettings = () => {
  settingsSaveTimers.clear(settingsSaveTimer)
  settingsSaveTimer = settingsSaveTimers.setTimeout(() => saveSettings(), SETTINGS_SAVE_DEBOUNCE_MS)
}

watch(
  [
    selectedModel, customModel, enableThinking, reasoningEffort, webSearch, enableReview,
    agentMode, agentWriteEnabled, agentSnapshotMode, agentMaxSteps,
  ],
  scheduleSaveSettings,
)

// 生效模型变更（Dock 本地或全局）：上一模型的支持判定不再成立，重置 Agent 回退状态
// 初始化与首次加载期间跳过，避免刚恢复的回退状态被 watcher 清掉
watch(() => effectiveModelInfo.value.model, (next, prev) => {
  if (!agentModelWatchReady || next === prev) return
  resetAgentCapabilityState()
})

// 技能选择变更持久化（按 id 保存，索引不稳定）
watch(currentSkillIndex, scheduleSaveSettings)

// Skills 管理弹窗关闭后刷新技能列表（弹窗内可能编辑/删除/复制了技能文件，或改了加载来源），并尽量保持原选择
watch(skillsManagerVisible, async (visible) => {
  if (visible) return
  await reloadSkills()
})

/** 面板技能区的刷新按钮：外部装/删技能后可即时同步，无需重开 Dock */
const handleReloadSkills = () => {
  void reloadSkills()
}

// ============ 清除所有展示态 ============

/** 「清除」按钮：组合清理内容、生成展示态与审核态，避免残留区块仍被渲染 */
const handleClearAll = () => {
  clearContent()
  clearDisplayState()
  clearReviewState()
}

/** 清除目标：同时取消待执行的自动跟随，避免刚清空就被重新加载 */
const handleClearTargetDoc = () => {
  cancelAutoFollow()
  clearTargetDocument()
}

/** 「清空对话」：同时重置模块侧 Agent 会话，避免下一轮带上旧工具日志 */
const handleClearConversation = () => {
  clearConversation()
  // 模块侧会话重置会同时清空写日志：面板计数必须同步归零，否则「撤回」会指向不存在的写入
  resetAgentWriteCount()
  props.onResetAgentSession?.()
}

// ============ 生命周期 ============

onMounted(async () => {
  if (props.plugin) {
    storage.value = new AIGeneratorStorage(props.plugin)
    await loadSettings()
    // 来源偏好须先于首次扫描就绪：否则会把已禁用的路径一并扫进列表
    await initSkillSourcePrefs(props.plugin)
  }
  await loadSkills()
  // 技能加载完成后恢复持久化的选择（须在 skills 就绪后执行）
  restoreSkillById(savedSkillId)
  // 读取当前 AI 供应商（模型列表依赖该响应式值），并在全局设置更新后同步刷新
  refreshProvider()
  // 恢复模块侧「该 provider::model 已回退」判定（Dock 重开/面板重建后状态条不丢）
  const capability = props.getAgentCapability?.(resolvedModel.value || undefined)
  if (capability?.fallbackReason) {
    agentFallbackReason.value = capability.fallbackReason
  }
  // Dock 重开时面板对话历史已清空：同步清空模块侧 Agent 会话，避免 UI 与会话不一致
  props.onResetAgentSession?.()
  window.addEventListener("settingsUpdated", refreshProvider)
  // 等首轮 watcher 冲刷完再启用模型变更监听
  await nextTick()
  agentModelWatchReady = true
})

onUnmounted(() => {
  cleanupRaf()
  handleStop() // 中止仍在进行中的生成请求，避免卸载后回调滞留
  window.removeEventListener("settingsUpdated", refreshProvider)
  settingsSaveTimers.clearAll()
  // 卸载前 flush 最后一次设置变更（防抖窗口内的修改不落盘）
  saveSettings()
})
</script>

<style scoped lang="scss">
@use "./styles/shell.scss" as *;
</style>
