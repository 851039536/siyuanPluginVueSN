<!-- gitPush 设置弹窗「操作反馈」分组：推送/提交成功结果的自动关闭秒数（失焦/回车提交） -->
<template>
  <section class="gp-set-section">
    <div class="gp-set-section-title">{{ i18n.feedbackSettingsTitle }}</div>
    <div class="gp-set-row">
      <label
        class="gp-set-label"
        :title="i18n.successAutoCloseHint"
      >{{ i18n.successAutoCloseLabel }}</label>
      <div class="gp-set-input-row">
        <Input
          :model-value="draft"
          type="number"
          size="xsmall"
          class="gp-set-number-input"
          :aria-label="i18n.successAutoCloseLabel"
          :title="i18n.successAutoCloseHint"
          @update:model-value="onInput"
          @blur="commitDraft"
          @keydown.enter="commitDraft"
        />
      </div>
    </div>
    <div class="gp-set-hint">{{ i18n.successAutoCloseHint }}</div>
  </section>
</template>

<script setup lang="ts">
// 操作反馈设置：与持久化层共用 clampSuccessAutoCloseSeconds，输入过程保留草稿，失焦/回车才提交
import Input from "@/components/Input.vue"
import { useNumberDraft } from "../../../composables/useNumberDraft"
import { clampSuccessAutoCloseSeconds } from "../../../types/feedbackPrefs"

const props = defineProps<{
  i18n: Record<string, any>
  autoCloseSeconds: number
}>()

const emit = defineEmits<{
  save: [seconds: number]
}>()

const {
  draft,
  onInput,
  commitDraft,
} = useNumberDraft({
  value: () => props.autoCloseSeconds,
  clamp: (n) => clampSuccessAutoCloseSeconds(n),
  commit: (n) => emit("save", n),
})
</script>
