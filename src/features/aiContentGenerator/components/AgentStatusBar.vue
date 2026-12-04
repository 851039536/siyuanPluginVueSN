<!-- Agent 运行状态条：就绪 / 运行中 / 完成 / 未调用工具 / 已回退 / 供应商不支持 -->
<template>
  <div
    v-if="status !== 'off'"
    class="agent-status-bar"
    :class="`is-${status}`"
    :title="title"
  >
    <span
      class="agent-status-dot"
      aria-hidden="true"
    ></span>
    <span class="agent-status-text">{{ text }}</span>
    <!-- 按钮：重试 Agent（仅回退态显示，用于清除本 provider::model 的回退判定） -->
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
</template>

<script setup lang="ts">
import type { AgentPhase, AgentRunStatus } from "../types"
import { computed } from "vue"
import Button from "@/components/Button.vue"
import { AGENT_TOOL_LABELS } from "../types"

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
}>()

defineEmits<{
  (e: "retry"): void
}>()

/** 模板占位符替换（与 localize 同语法 {name}） */
const fill = (template: string, params: Record<string, string | number>): string => {
  let text = template || ""
  for (const [key, value] of Object.entries(params)) {
    text = text.split(`{${key}}`).join(String(value))
  }
  return text
}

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
      if (props.phase === "tool" && toolLabel.value) {
        return fill(props.i18n.agentStatusTool, {
          n: props.step,
          tool: toolLabel.value,
        })
      }
      if (props.phase === "writing") {
        return fill(props.i18n.agentStatusWriting, { n: props.step })
      }
      return fill(props.i18n.agentStatusPlanning, { n: props.step })
    }
    case "done": {
      if (props.elapsed) {
        return fill(props.i18n.agentStatusDone, {
          steps: props.step,
          tools: props.toolCount,
          elapsed: props.elapsed,
        })
      }
      return fill(props.i18n.agentStatusDoneNoTime, {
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
