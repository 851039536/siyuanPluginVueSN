<!-- Agent 模式与状态条：普通/Agent 切换 + 运行状态 -->
<template>
  <div
    class="agent-status-bar"
    :class="`is-${status}`"
    :title="title"
  >
    <!-- 模式切换：分段按钮（选中态用 primary text 外观） -->
    <div class="agent-mode-row">
      <span class="agent-mode-label">{{ i18n.agentModeGroupLabel }}</span>
      <div
        class="agent-mode-toggle"
        role="group"
        :aria-label="i18n.agentModeGroupLabel"
      >
        <!-- 按钮：普通模式 -->
        <Button
          :variant="agentMode ? 'ghost' : 'primary'"
          text
          size="xsmall"
          :aria-pressed="!agentMode"
          @click="$emit('update:agentMode', false)"
        >
          {{ i18n.agentModeNormal }}
        </Button>
        <!-- 按钮：Agent 模式（供应商不支持时禁用） -->
        <Button
          :variant="agentMode ? 'primary' : 'ghost'"
          text
          size="xsmall"
          :aria-pressed="agentMode"
          :disabled="!supportsAgent"
          :title="supportsAgent ? i18n.agentModeTitle : i18n.agentUnsupportedProvider"
          @click="$emit('update:agentMode', true)"
        >
          {{ i18n.agentMode }}
        </Button>
      </div>
      <!-- 纯图标按钮：历史会话（ariaLabel："历史会话"） -->
      <Button
        v-if="agentMode"
        class="agent-sessions-btn"
        variant="ghost"
        size="xsmall"
        dense
        icon="history"
        :title="i18n.agentSessionsOpen"
        :aria-label="i18n.agentSessionsOpen"
        @click="$emit('openSessions')"
      />
    </div>

    <!-- 运行状态：仅 Agent 模式显示 -->
    <div
      v-if="agentMode"
      class="agent-status-row"
    >
      <span
        class="agent-status-dot"
        aria-hidden="true"
      ></span>
      <span class="agent-status-text">{{ text }}</span>
      <!-- 按钮：重试 Agent（仅回退态显示） -->
      <Button
        v-if="status === 'fallback'"
        class="agent-status-retry"
        variant="ghost"
        size="xsmall"
        dense
        @click="$emit('retry')"
      >
        {{ i18n.agentRetry }}
      </Button>
    </div>

  </div>
</template>

<script setup lang="ts">
import type { AgentPhase, AgentRunStatus } from "../types"
import { computed } from "vue"
import Button from "@/components/Button.vue"
import { AGENT_TOOL_LABELS } from "../types"
import { localize } from "../utils"

const props = defineProps<{
  /** 国际化文案 */
  i18n: Record<string, string>
  status: AgentRunStatus
  phase: AgentPhase
  /** 当前步号（1 基） */
  step: number
  /** 本次已发生的工具调用数 */
  toolCount: number
  /** 生成耗时（"1.2s" / "800ms"，未完成时为空） */
  elapsed?: string
  /** 回退原因 */
  reason?: string
  /** 正在执行的工具名 */
  currentTool?: string
  provider: string
  model: string
  /** Agent 开关值 */
  agentMode: boolean
  /** 当前供应商是否支持工具调用 */
  supportsAgent: boolean
  /** 是否有写操作等待用户确认 */
  pendingApproval?: boolean
  /** 写前快照状态 */
  snapshotStatus?: "idle" | "creating" | "created" | "failed"
  /** 快照失败原因 */
  snapshotError?: string
}>()

defineEmits<{
  (e: "update:agentMode", value: boolean): void
  (e: "retry"): void
  (e: "openSessions"): void
}>()

const toolLabel = computed(() => {
  const name = props.currentTool || ""
  if (!name) return ""
  const key = AGENT_TOOL_LABELS[name]
  return key ? (props.i18n[key] ?? name) : name
})

const text = computed(() => {
  switch (props.status) {
    case "ready":
      return props.i18n.agentStatusReady
    case "running": {
      if (props.snapshotStatus === "creating") {
        return props.i18n.agentStatusSnapshotCreating
      }
      if (props.pendingApproval) {
        return localize(props.i18n, "agentStatusAwaitingConfirm", {
          tool: toolLabel.value,
        })
      }
      if (props.snapshotStatus === "failed") {
        return localize(props.i18n, "agentSnapshotFailed", {
          error: props.snapshotError || "",
        })
      }
      if (props.phase === "tool" && toolLabel.value) {
        return localize(props.i18n, "agentStatusTool", {
          n: props.step,
          tool: toolLabel.value,
        })
      }
      if (props.phase === "writing") {
        return localize(props.i18n, "agentStatusWriting", { n: props.step })
      }
      return localize(props.i18n, "agentStatusPlanning", { n: props.step })
    }
    case "done": {
      if (props.elapsed) {
        return localize(props.i18n, "agentStatusDone", {
          steps: props.step,
          tools: props.toolCount,
          elapsed: props.elapsed,
        })
      }
      return localize(props.i18n, "agentStatusDoneNoTime", {
        steps: props.step,
        tools: props.toolCount,
      })
    }
    case "no-tools":
      return props.i18n.agentStatusNoTools
    case "fallback":
      return props.reason || props.i18n.agentFallbackUnsupported
    case "unsupported":
      return props.i18n.agentStatusUnsupported
    default:
      return ""
  }
})

const title = computed(() => {
  const base = `${props.provider} · ${props.model}`
  return props.status === "fallback" && props.reason ? `${base}\n${props.reason}` : base
})

</script>

<style scoped lang="scss">
@use "../styles/AgentStatusBar.scss" as *;
</style>
