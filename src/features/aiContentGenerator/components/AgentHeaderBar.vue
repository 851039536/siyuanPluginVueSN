<!-- 面板 Header：左侧目标（文档/块）与技能选择，右侧运行状态、历史会话与设置入口 -->
<template>
  <Toolbar
    class="agent-header"
    size="xsmall"
    variant="borderless"
    :aria-label="i18n.aiContentGenerator"
  >
    <!-- 左：目标选择（一个按钮 + 弹出菜单：选择文档 / 选择块 / 清除）+ 技能选择 -->
    <template #start>
      <Button
        class="target-btn"
        variant="ghost"
        size="xsmall"
        dense
        :icon="targetIcon"
        :title="targetTitle"
        :disabled="isGenerating"
        @click="toggleTargetMenu"
      >
        <span class="target-label">{{ targetLabel }}</span>
      </Button>
      <!-- 标签："块"（目标为块时提示） -->
      <Tag
        v-if="editTargetDoc?.isBlock"
        size="xsmall"
        variant="primary"
      >
        {{ i18n.blockTag }}
      </Tag>
      <!-- 弹出菜单：目标选择动作（popup 模式，坐标由触发按钮事件给出） -->
      <TieredMenu
        ref="targetMenu"
        :model="targetMenuItems"
        popup
        size="xsmall"
        :aria-label="i18n.targetMenuLabel"
        @select="onTargetPick"
      />
      <SkillSection
        class="header-skill"
        :i18n="i18n"
        :current-skill="currentSkill"
        :skills="skills"
        @selectSkill="$emit('update:currentSkillIndex', $event)"
      />
    </template>

    <!-- 右：运行状态 + 历史会话 + 设置 -->
    <template #end>
      <span
        ref="statusRef"
        class="agent-header-status"
        :class="`is-${status}`"
      >
        <span
          class="agent-header-dot"
          aria-hidden="true"
        ></span>
        <span class="agent-header-text">{{ statusText }}</span>
      </span>
      <!-- 文字提示：完整状态与当前供应商/模型（状态文本在窄栏内会被省略号截断） -->
      <Tooltip
        :target="statusRef"
        :text="statusTooltip"
        placement="bottom"
        size="xsmall"
        :max-width="280"
      />
      <!-- 按钮：重试 Agent（仅回退态显示） -->
      <Button
        v-if="status === 'fallback'"
        variant="ghost"
        size="xsmall"
        dense
        @click="$emit('retry')"
      >
        {{ i18n.agentRetry }}
      </Button>
      <!-- 纯图标按钮：历史会话（ariaLabel："历史会话"） -->
      <Button
        variant="ghost"
        size="xsmall"
        dense
        icon="history"
        :aria-label="i18n.agentSessionsOpen"
        :title="i18n.agentSessionsOpen"
        @click="$emit('openSessions')"
      />
      <!-- 纯图标按钮：设置（ariaLabel："设置"） -->
      <Button
        variant="ghost"
        size="xsmall"
        dense
        icon="settings"
        :aria-label="i18n.settingsTitle"
        :title="i18n.settingsTitle"
        @click="$emit('openSettings')"
      />
    </template>
  </Toolbar>
</template>

<script setup lang="ts">
import type { IconKey } from "@/config/icons"
import type { TargetDoc, SkillItem } from "@/types/ai"
import type { TieredMenuItem } from "@/components/TieredMenu.vue"
import type { AgentPhase, AgentRunStatus } from "../types"
import { computed, ref } from "vue"
import Button from "@/components/Button.vue"
import Tag from "@/components/Tag.vue"
import TieredMenu from "@/components/TieredMenu.vue"
import Toolbar from "@/components/Toolbar.vue"
import Tooltip from "@/components/Tooltip.vue"
import SkillSection from "./SkillSection.vue"
import { AGENT_TOOL_LABELS } from "../types"
import { localize, truncateTitle } from "../utils"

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
  /** 是否有写操作等待用户确认 */
  pendingApproval?: boolean
  /** 写前快照状态 */
  snapshotStatus?: "idle" | "creating" | "created" | "failed"
  /** 快照失败原因 */
  snapshotError?: string
  /** 当前编辑目标（文档或块）；为空时目标按钮显示"选择文档" */
  editTargetDoc: TargetDoc | null
  skills: SkillItem[]
  currentSkill: SkillItem | null
  /** 生成中：目标选择与技能切换暂时禁用 */
  isGenerating: boolean
}>()

const emit = defineEmits<{
  (e: "selectTargetDoc"): void
  (e: "selectTargetBlock"): void
  (e: "clearTargetDoc"): void
  (e: "update:currentSkillIndex", value: number): void
  (e: "openSessions"): void
  (e: "openSettings"): void
  (e: "retry"): void
}>()

/** 目标菜单实例（popup 模式经 defineExpose 的 toggle 在事件坐标处浮出） */
const targetMenu = ref<InstanceType<typeof TieredMenu> | null>(null)

const targetIcon = computed<IconKey>(() => (props.editTargetDoc?.isBlock ? "edit" : "file"))

/** 目标按钮文案：文档/块标题（截断），无目标时提示选择 */
const targetLabel = computed(() => {
  const doc = props.editTargetDoc
  if (!doc) return props.i18n.docSelectTitle
  return truncateTitle(doc.title)
})

const targetTitle = computed(() => {
  const doc = props.editTargetDoc
  if (!doc) return props.i18n.docSelectTitle
  return doc.isBlock ? `${props.i18n.blockSelectTitle}：${doc.title}` : doc.title
})

/** 目标动作菜单：选择文档 / 选择块 /（有目标时）清除 */
const targetMenuItems = computed<TieredMenuItem[]>(() => [
  {
    key: "doc",
    label: props.i18n.docSelectTitle,
    icon: "file",
    disabled: props.isGenerating,
  },
  {
    key: "block",
    label: props.i18n.blockSelectTitle,
    icon: "edit",
    disabled: props.isGenerating,
  },
  ...(props.editTargetDoc
    ? [
        { key: "sep", separator: true },
        {
          key: "clear",
          label: props.i18n.clearTitle,
          icon: "close" as IconKey,
          danger: true,
          disabled: props.isGenerating,
        },
      ]
    : []),
])

const toggleTargetMenu = (event: MouseEvent) => {
  targetMenu.value?.toggle(event)
}

/** 菜单选择：按 key 分派到对应 emit（清除=危险项） */
const onTargetPick = (item: TieredMenuItem) => {
  if (item.key === "doc") emit("selectTargetDoc")
  else if (item.key === "block") emit("selectTargetBlock")
  else if (item.key === "clear") emit("clearTargetDoc")
}

/** 状态锚点（Tooltip 定位用） */
const statusRef = ref<HTMLElement | null>(null)

const toolLabel = computed(() => {
  const name = props.currentTool || ""
  if (!name) return ""
  const key = AGENT_TOOL_LABELS[name]
  return key ? (props.i18n[key] ?? name) : name
})

const statusText = computed(() => {
  switch (props.status) {
    case "ready":
      return props.i18n.agentStatusReadyShort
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

/** 提示气泡：完整状态 + 当前供应商与模型（状态文本被省略号截断时仍可读全） */
const statusTooltip = computed(() => {
  const base = `${props.provider} · ${props.model}`
  return statusText.value ? `${statusText.value} · ${base}` : base
})
</script>

<style scoped lang="scss">
@use "../styles/AgentHeaderBar.scss" as *;
</style>
