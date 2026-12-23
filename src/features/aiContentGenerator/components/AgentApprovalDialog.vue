<!-- Agent 写操作确认弹窗：展示目标/副作用/差异预览，用户决定是否执行（外壳复用共享 Dialog） -->
<template>
  <Teleport to="body">
    <Dialog
      :visible="true"
      size="medium"
      :header="request.title || i18n.agentConfirmTitle"
      :close-label="i18n.dialogClose"
      :closable="false"
      :dismissable-mask="false"
      @update:visible="onDialogVisible"
    >
      <div class="agent-approval">
        <!-- 目标与工具：标题 + 目标块/文档 -->
        <div class="agent-approval-summary">
          <IconWrapper
            class="agent-approval-icon"
            name="shieldAlert"
            :size="16"
          />
          <div class="agent-approval-text">
            <div class="agent-approval-name">{{ request.title || request.tool }}</div>
            <div
              v-if="targetText"
              class="agent-approval-target"
            >
              {{ targetText }}
            </div>
          </div>
        </div>

        <!-- 副作用徽章：本地写入 / 数据外发 / 外部计费 -->
        <div
          v-if="activeEffects.length > 0"
          class="agent-approval-effects"
        >
          <Tag
            v-for="effect in activeEffects"
            :key="effect"
            size="xsmall"
            variant="warning"
          >
            {{ i18n[AGENT_TOOL_EFFECT_LABELS[effect]] }}
          </Tag>
        </div>

        <!-- 预览：覆盖用 diff，追加用原文块 -->
        <DiffPreview
          v-if="replacePreview"
          class="agent-approval-diff"
          :i18n="i18n"
          :original-content="replacePreview.original || ''"
          :new-content="replacePreview.next || ''"
          compact
        />
        <pre
          v-else-if="appendPreview"
          class="agent-approval-append"
        >{{ appendPreview.next }}</pre>

        <!-- 超时说明：由 ApprovalService 强制执行，弹窗只负责提示 -->
        <p class="agent-approval-hint">
          {{ timeoutHint }}
        </p>
      </div>

      <template #footer>
        <!-- 按钮："拒绝"（Esc / 点关闭同义） -->
        <Button
          variant="ghost"
          size="xsmall"
          @click="decide(false)"
        >
          {{ i18n.agentConfirmReject }}
        </Button>
        <!-- 按钮："本次允许" -->
        <Button
          variant="primary"
          size="xsmall"
          @click="decide(true, false)"
        >
          {{ i18n.agentConfirmAllowOnce }}
        </Button>
        <!-- 按钮："本会话总是允许" -->
        <Button
          variant="primary"
          outlined
          size="xsmall"
          @click="decide(true, 'session')"
        >
          {{ i18n.agentConfirmAllowSession }}
        </Button>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import type { AgentApprovalDecision, AgentApprovalRequest } from "@/types/ai"
import { computed } from "vue"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import Tag from "@/components/Tag.vue"
import DiffPreview from "./DiffPreview.vue"
import { APPROVAL_EFFECT_KEYS } from "../agent/approval/policy"
import { AGENT_APPROVAL_TIMEOUT_MS } from "../agent/approval"
import { AGENT_TOOL_EFFECT_LABELS } from "../types"

const props = defineProps<{
  i18n: Record<string, string>
  request: AgentApprovalRequest
}>()

const emit = defineEmits<{
  decide: [decision: AgentApprovalDecision]
}>()

/** 本次请求实际声明的副作用（按固定顺序展示） */
const activeEffects = computed(() =>
  APPROVAL_EFFECT_KEYS.filter((key) => props.request.effects[key] === true),
)

const replacePreview = computed(() =>
  props.request.preview?.kind === "replace" ? props.request.preview : undefined,
)

const appendPreview = computed(() =>
  props.request.preview?.kind === "append" ? props.request.preview : undefined,
)

/** 目标展示：优先预览给出的标题，其次块/文档 id */
const targetText = computed(() => {
  const preview = props.request.preview
  if (preview?.targetTitle) return preview.targetTitle
  if (preview?.blockId) return preview.blockId
  const args = props.request.args || {}
  const candidate = args.parentId ?? args.id ?? args.blockId
  return typeof candidate === "string" ? candidate : ""
})

const timeoutHint = computed(() => {
  const minutes = Math.max(1, Math.round(AGENT_APPROVAL_TIMEOUT_MS / 60_000))
  const template = props.i18n.agentConfirmTimeoutHint || "{min}"
  return template.replace("{min}", String(minutes))
})

const decide = (approved: boolean, remember: "session" | false = false): void => {
  emit("decide", {
    approved,
    remember,
  })
}

/** 关闭（Esc）等价于拒绝，避免弹窗消失却把 Promise 挂着 */
const onDialogVisible = (visible: boolean): void => {
  if (!visible) decide(false)
}
</script>

<style scoped lang="scss">
@use "../styles/AgentApprovalDialog.scss" as *;
</style>
