<!-- AI内容生成器主内容展示区：加载态 / 空状态 / 错误提示 / 预览·对比 / 过程折叠区 / 流式输出 -->
<template>
  <div class="main-content-area">
    <!-- 加载状态（仅在没有内容时显示，思考过程中不遮挡） -->
    <div
      v-if="isGenerating && !hasContent"
      class="loading-wrapper"
    >
      <Loader />
    </div>

    <!-- 生成结果（流式输出时也显示；思考过程到达时也渲染以展示推理内容） -->
    <div
      v-else-if="hasContent"
      class="result-container"
    >
      <!-- 错误提示与内容并存展示：生成中途失败时保留已有内容，错误不再被内容遮挡 -->
      <div
        v-if="errorMessage"
        class="inline-error"
      >
        <IconWrapper
          name="cancel"
          :size="14"
          class="inline-error-icon"
        />
        <span class="inline-error-text">{{ errorMessage }}</span>
      </div>

      <div class="result-header">
        <span class="result-title">
          <span
            v-if="isGenerating"
            class="generating-indicator"
          >
            <span class="dot-flashing"></span>
            <!-- 流式输出提示："生成中..." -->
            {{ i18n.generatingLabel }}
            <span
              v-if="generationTip"
              class="generation-tip"
            >{{ generationTip }}</span>
          </span>
          <template v-else>
            <span
              v-if="generationElapsed"
              class="elapsed-badge"
            >
              <IconWrapper
                name="timerOutline"
                :size="11"
              />
              {{ generationElapsed }}
            </span>
            <!-- 分段切换：预览 / 对比（选中态走主色 text 外观） -->
            <div class="view-mode-toggle">
              <!-- 按钮："预览" -->
              <Button
                :variant="viewMode === 'preview' ? 'primary' : 'ghost'"
                text
                size="xsmall"
                icon="eye"
                :title="i18n.viewModePreview"
                @click="viewMode = 'preview'"
              >
                {{ i18n.viewModePreview }}
              </Button>
              <!-- 按钮："对比"（无差异时禁用） -->
              <Button
                :variant="viewMode === 'diff' ? 'primary' : 'ghost'"
                text
                size="xsmall"
                icon="columns"
                :disabled="!hasDiff"
                :title="i18n.viewModeDiff"
                @click="viewMode = 'diff'"
              >
                {{ i18n.viewModeDiff }}
              </Button>
            </div>
          </template>
        </span>
        <ResultActionsBar
          :i18n="i18n"
          :is-generating="isGenerating"
          :is-applying="isApplying"
          :is-undoing="isUndoing"
          :can-apply="canApply"
          :can-undo="canUndo"
          :can-undo-writes="canUndoWrites"
          :is-undoing-writes="isUndoingWrites"
          :agent-write-count="agentWriteCount"
          @stop="$emit('stop')"
          @applyEdit="$emit('applyEdit')"
          @undoEdit="$emit('undoEdit')"
          @undoAgentWrites="$emit('undoAgentWrites')"
          @copy="$emit('copy')"
          @clear="$emit('clear')"
        />
      </div>

      <!-- 过程（推理 · 工具 · 搜索收进同一个可折叠面板，默认收起） -->
      <Panel
        v-if="hasProcess"
        v-model:collapsed="processCollapsed"
        class="process-panel"
        :header="i18n.processTitle"
        toggleable
      >
        <!-- 思考过程（可折叠） -->
        <ReasoningSection
          :i18n="i18n"
          :reasoning-content="reasoningContent"
          :show-reasoning="showReasoning"
          :is-generating="isGenerating"
          @toggle="$emit('toggleReasoning')"
        />

        <!-- Agent 工具调用过程（可折叠；无工具调用时不渲染） -->
        <ToolActivitySection
          :i18n="i18n"
          :steps="agentSteps"
          :phase="agentPhase"
          :draft="agentDraft"
        />

        <!-- RAG 联网搜索结果（可折叠） -->
        <SearchResultsSection
          :i18n="i18n"
          :search-results="searchResults"
          :search-status="searchStatus"
        />
      </Panel>

      <div class="result-content">
        <!-- 预览模式 -->
        <div
          v-if="viewMode === 'preview'"
          class="markdown-preview selectable-content"
          v-html="renderedMarkdown"
        ></div>
        <!-- Diff 对比模式 -->
        <DiffPreview
          v-else-if="viewMode === 'diff' && hasDiff"
          :i18n="i18n"
          :original-content="originalContent"
          :new-content="generatedContent"
        />
      </div>
    </div>

    <!-- 无内容时的错误空态 -->
    <div
      v-else-if="errorMessage"
      class="error-state"
    >
      <IconWrapper
        name="cancel"
        :size="48"
        class="error-icon"
      />
      <p>{{ errorMessage }}</p>
    </div>

    <!-- 空状态 -->
    <ContentAreaEmpty
      v-else
      :i18n="i18n"
    />
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  ref,
  watch,
} from "vue"
import type { SearchResult } from "@/types/ai"
import type { AgentPhase, AgentToolStep } from "../types"
import Button from "@/components/Button.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import Loader from "@/components/Loader.vue"
import Panel from "@/components/Panel.vue"
import DiffPreview from "./DiffPreview.vue"
import ResultActionsBar from "./ResultActionsBar.vue"
import ContentAreaEmpty from "./ContentAreaEmpty.vue"
import ReasoningSection from "./ReasoningSection.vue"
import SearchResultsSection from "./SearchResultsSection.vue"
import ToolActivitySection from "./ToolActivitySection.vue"

interface Props {
  // 国际化文案（转传给子组件）
  i18n: Record<string, string>

  // 状态
  isGenerating: boolean
  isApplying: boolean
  isUndoing: boolean
  errorMessage: string

  // 内容
  displayedContent: string
  generatedContent: string
  renderedMarkdown: string
  originalContent: string

  // 思考过程
  reasoningContent?: string
  showReasoning?: boolean

  // 搜索来源
  searchResults?: SearchResult[]
  searchStatus?: string

  // 耗时
  generationElapsed?: string

  // 操作可用性
  canApply: boolean
  canUndo: boolean
  /** 是否存在可撤回的 Agent 写入 */
  canUndoWrites?: boolean
  /** 撤回 Agent 写入进行中 */
  isUndoingWrites?: boolean
  /** 本次会话已落库的 Agent 写入条数（>0 时操作条改为「已写入 N 处 / 撤回」） */
  agentWriteCount?: number

  // 流式输出增强
  generationTip?: string

  // Agent 过程
  agentSteps?: AgentToolStep[]
  agentPhase?: AgentPhase
  agentDraft?: string
}

const props = withDefaults(defineProps<Props>(), {
  searchResults: () => [],
  showReasoning: false,
  searchStatus: "",
  generationElapsed: "",
  agentSteps: () => [],
  agentPhase: "idle",
  agentDraft: "",
  agentWriteCount: 0,
})

defineEmits<{
  (e: "stop"): void
  (e: "applyEdit"): void
  (e: "undoEdit"): void
  (e: "undoAgentWrites"): void
  (e: "copy"): void
  (e: "clear"): void
  (e: "toggleReasoning"): void
}>()

const viewMode = ref<"preview" | "diff">("preview")

/** 过程面板默认收起：推理/工具/搜索属于按需查看的辅助信息 */
const processCollapsed = ref(true)

// 是否存在可展示内容（正文/思考/Agent 过程）：有内容时错误提示改为行内横幅，与内容并存
const hasContent = computed(() =>
  !!props.displayedContent
  || !!props.generatedContent
  || !!props.reasoningContent
  || props.agentSteps.length > 0
  || !!props.agentDraft,
)

// 是否存在差异（有原文且有生成内容且不同）
const hasDiff = computed(() => {
  return !!props.originalContent && !!props.generatedContent
    && props.originalContent !== props.generatedContent
})

// 是否渲染「过程」面板：推理 / 工具调用 / 搜索来源任一存在时才占位
const hasProcess = computed(() =>
  !!props.reasoningContent
  || props.agentSteps.length > 0
  || !!props.agentDraft
  || props.searchResults.length > 0
  || !!props.searchStatus,
)

// 生成开始时重置为预览模式：流式输出需要预览展示，且生成完成后默认停留在预览界面，由用户手动切换对比
watch(() => props.isGenerating, (newVal) => {
  if (newVal) {
    viewMode.value = "preview"
  }
})
</script>

<style scoped lang="scss">
@use "../styles/MainContentArea.scss" as *;
</style>
