<!-- Agent 工具调用过程可折叠区块：中间说明 + 工具名/参数/状态/结果 -->
<template>
  <CollapsibleSection
    v-if="steps.length > 0 || draft"
    :title="i18n.agentToolsTitle"
    icon="sparkles"
    v-model:open="showPanel"
  >
    <template #headerRight>
      <span class="agent-phase-text">{{ phaseText }}</span>
    </template>

    <!-- 工具调用前的中间说明（不属于最终正文） -->
    <div
      v-if="draft"
      class="agent-draft"
    >{{ draft }}</div>

    <ul
      v-if="steps.length > 0"
      class="agent-tool-list"
      aria-live="polite"
    >
      <li
        v-for="(step, index) in steps"
        :key="step.id"
        class="agent-tool-item"
        :class="{
          'is-error': step.isError && step.status !== 'skipped',
          'is-skipped': step.status === 'skipped',
          'is-unknown': step.status === 'unknown',
        }"
      >
        <div class="agent-tool-head">
          <span class="agent-tool-index">{{ index + 1 }}.</span>
          <IconWrapper
            :name="iconOf(step.name)"
            :size="12"
            class="agent-tool-icon"
          />
          <span class="agent-tool-name">{{ labelOf(step.name) }}</span>
          <span class="agent-tool-status">
            <span
              v-if="step.status === 'pending'"
              class="agent-tool-spinner"
              aria-hidden="true"
            ></span>
            <IconWrapper
              v-else
              :name="statusIcon(step.status)"
              :size="12"
            />
          </span>
        </div>
        <div
          v-if="normalizeArgs(step.args)"
          class="agent-tool-args"
        >
          {{ normalizeArgs(step.args) }}
        </div>
        <div
          v-if="step.content"
          class="agent-tool-result"
        >
          {{ preview(step.content) }}
        </div>
        <!-- 引用：工具返回的块/文档 id（点击打开，便于核对来源） -->
        <div
          v-if="step.blockIds && step.blockIds.length > 0"
          class="agent-tool-refs"
        >
          <button
            v-for="id in step.blockIds.slice(0, 8)"
            :key="id"
            type="button"
            class="agent-tool-ref"
            :title="refTitle(id)"
            :aria-label="refTitle(id)"
            @click="openRef(id)"
          >
            {{ shortId(id) }}
          </button>
        </div>
        <!-- 状态说明：拒绝/超时/结果未知不是普通错误，单独给出可读文案 -->
        <div
          v-if="step.status === 'skipped' || step.status === 'unknown'"
          class="agent-tool-note"
        >
          {{ step.status === "skipped" ? i18n.agentWriteSkipped : i18n.agentWriteUnknown }}
        </div>
      </li>
    </ul>
  </CollapsibleSection>
</template>

<script setup lang="ts">
import type { IconKey } from "@/config/icons"
import type { AgentPhase, AgentToolStep } from "../types"
import { computed, ref } from "vue"
import IconWrapper from "@/components/IconWrapper.vue"
import { openBlock } from "@/utils/domUtils"
import CollapsibleSection from "./CollapsibleSection.vue"
import { AGENT_TOOL_LABELS } from "../types"

const props = defineProps<{
  /** 国际化文案 */
  i18n: Record<string, string>
  steps: AgentToolStep[]
  phase: AgentPhase
  /** 工具调用前的中间说明 */
  draft?: string
}>()

const showPanel = ref(true)

/** 工具名 → 已注册图标（未知工具回退 sparkles） */
const TOOL_ICONS: Record<string, IconKey> = {
  get_current_document: "file",
  read_document: "fileOutline",
  search_documents: "search",
  read_block: "fileOutline",
  list_blocks: "list",
  web_search: "search",
  get_time: "calendar",
  update_block: "edit",
  append_block: "plus",
  siyuan_context: "info",
  get_document_outline: "list",
  search_blocks: "search",
  get_backlinks: "linkVariant",
  get_block_attrs: "settings",
  web_fetch: "browser",
}

const iconOf = (name: string): IconKey => TOOL_ICONS[name] ?? "sparkles"

const labelOf = (name: string): string => {
  const key = AGENT_TOOL_LABELS[name]
  return key ? (props.i18n[key] ?? name) : name
}

const phaseText = computed(() => {
  if (props.phase === "thinking") return props.i18n.agentPhaseThinking
  if (props.phase === "tool") return props.i18n.agentPhaseTool
  if (props.phase === "writing") return props.i18n.agentPhaseWriting
  if (props.phase === "confirm") return props.i18n.agentPhaseConfirm
  if (props.phase === "snapshot") return props.i18n.agentPhaseSnapshot
  return ""
})

/** 工具结果状态 → 图标（skipped 用盾牌，unknown 用警告，失败用警告） */
const statusIcon = (status: AgentToolStep["status"]): IconKey => {
  if (status === "done") return "check"
  if (status === "skipped") return "shieldCheck"
  return "warning"
}

/** 引用 id 只展示尾部 7 位（与思源块 id 的时间前缀区分） */
const shortId = (id: string): string => (id.length > 10 ? id.slice(-7) : id)

const refTitle = (id: string): string => {
  const template = props.i18n.agentOpenBlock || "{id}"
  return template.replace("{id}", id)
}

const openRef = (id: string): void => {
  try {
    openBlock(id)
  } catch (error) {
    console.warn("[AI Agent] 打开引用失败:", id, error)
  }
}

/** 参数展示：空对象/空串不占一行，超长截断 */
const normalizeArgs = (args: string): string => {
  const trimmed = (args ?? "").trim()
  if (!trimmed || trimmed === "{}" || trimmed === "null") return ""
  return trimmed.length > 200 ? `${trimmed.slice(0, 200)}…` : trimmed
}

/** 结果预览：压平空白，避免工具返回的多行正文撑开面板 */
const preview = (content: string): string => {
  const text = content.replace(/\s+/g, " ").trim()
  return text.length > 300 ? `${text.slice(0, 300)}…` : text
}
</script>

<style scoped lang="scss">
@use "../styles/ToolActivitySection.scss" as *;
</style>
