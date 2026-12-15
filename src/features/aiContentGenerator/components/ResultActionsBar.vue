<!-- 生成结果操作栏：按上下文分组（运行中：停止；Agent 已写入：撤回写入；普通结果：应用/撤回编辑；通用：复制/清除） -->
<template>
  <div class="result-actions">
    <!-- 运行中：只给「停止」，避免与结果操作混排 -->
    <Button
      v-if="isGenerating"
      variant="danger"
      size="xsmall"
      icon="close"
      :title="i18n.stopGenerating"
      @click="$emit('stop')"
    >
      {{ i18n.stopLabel }}
    </Button>

    <template v-else>
      <!-- 本轮 Agent 已写入：不再给「应用」（避免对已落库内容二次覆盖），只给撤回 -->
      <template v-if="canUndoWrites">
        <span class="written-count">
          {{ localize(i18n, "agentWrittenCount", { n: agentWriteCount ?? 0 }) }}
        </span>
        <!-- 纯图标按钮：撤回本次 Agent 写入 -->
        <Button
          variant="ghost"
          size="xsmall"
          icon="history"
          :disabled="isUndoingWrites"
          :loading="isUndoingWrites"
          :title="i18n.agentUndoWritesTitle"
          :aria-label="i18n.agentUndoWritesTitle"
          @click="$emit('undoAgentWrites')"
        />
      </template>
      <!-- 普通结果：应用 -->
      <Button
        v-else
        variant="primary"
        size="xsmall"
        icon="check"
        :disabled="!canApply"
        :loading="isApplying"
        :title="i18n.applyEditTitle"
        @click="$emit('applyEdit')"
      >
        {{ i18n.applyLabel }}
      </Button>

      <!-- 纯图标按钮：撤回编辑（存在可撤回历史时显示） -->
      <Button
        v-if="canUndo"
        variant="ghost"
        size="xsmall"
        icon="refreshLeft"
        :disabled="isUndoing"
        :loading="isUndoing"
        :aria-label="i18n.undoEditTitle"
        @click="$emit('undoEdit')"
      />
      <!-- 纯图标按钮：复制（ariaLabel："复制"） -->
      <Button
        variant="ghost"
        size="xsmall"
        icon="copy"
        :aria-label="i18n.copyContentTitle"
        @click="$emit('copy')"
      />
    </template>

    <!-- 纯图标按钮：清除（ariaLabel："清除"） -->
    <Button
      variant="ghost"
      size="xsmall"
      icon="delete"
      :aria-label="i18n.clearTitle"
      @click="$emit('clear')"
    />
  </div>
</template>

<script setup lang="ts">
import Button from "@/components/Button.vue"
import { localize } from "../utils"

withDefaults(defineProps<{
  /** 国际化文案 */
  i18n: Record<string, string>
  isGenerating: boolean
  isApplying: boolean
  isUndoing: boolean
  /** 是否可应用编辑 */
  canApply: boolean
  /** 是否可撤回编辑 */
  canUndo: boolean
  /** 是否存在可撤回的 Agent 写入 */
  canUndoWrites?: boolean
  /** 撤回 Agent 写入进行中 */
  isUndoingWrites?: boolean
  /** 本次会话已落库的 Agent 写入条数 */
  agentWriteCount?: number
}>(), {
  canUndoWrites: false,
  isUndoingWrites: false,
  agentWriteCount: 0,
})

defineEmits<{
  (e: "stop"): void
  (e: "applyEdit"): void
  (e: "undoEdit"): void
  (e: "undoAgentWrites"): void
  (e: "copy"): void
  (e: "clear"): void
}>()
</script>

<style scoped lang="scss">
@use "../styles/ResultActionsBar.scss" as *;
</style>
