<!-- gitPush 审阅流嵌入模式标题行：图标 / 标题 / 副标题 / 文件导航；独立窗体标题栏改用 DialogHeading -->
<template>
  <div class="wt-stream-header">
    <div class="wt-diff-title-row">
      <Icon
        icon="mdi:file-compare"
        height="12"
      />
      <span class="wt-diff-title">{{ i18n.diffStreamTitle }}</span>
      <!-- 副标题：提交历史是提交短 hash（可点击复制完整值） -->
      <span
        v-if="copySubtitle"
        class="wt-stream-project wt-stream-subtitle-copy"
        role="button"
        tabindex="0"
        :title="subtitleTitle || subtitle"
        :aria-label="i18n.copyHash"
        @click="copySubtitleText"
        @keydown.enter.prevent="copySubtitleText"
        @keydown.space.prevent="copySubtitleText"
      >{{ copied ? "✓" : subtitle }}</span>
      <span
        v-else
        class="wt-stream-project"
        :title="subtitleTitle || subtitle"
      >{{ subtitle }}</span>
    </div>
    <div class="wt-diff-header-actions">
      <!-- 上一个 / 下一个文件（与 ← → 同义） -->
      <Button
        variant="ghost"
        size="xsmall"
        dense
        icon="chevronLeft"
        :disabled="activeIndex <= 0"
        :title="i18n.prevFile"
        @click="$emit('prev')"
      />
      <span class="wt-diff-pos">{{ activeIndex < 0 ? 0 : activeIndex + 1 }} / {{ total }}</span>
      <Button
        variant="ghost"
        size="xsmall"
        dense
        icon="chevronRight"
        :disabled="activeIndex >= total - 1"
        :title="i18n.nextFile"
        @click="$emit('next')"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { Icon } from "@iconify/vue"
import { copyToClipboard } from "@/utils/domUtils"
import Button from "@/components/Button.vue"
import { useCopyFeedback } from "../../composables/useCopyFeedback"

const props = defineProps<{
  i18n: Record<string, any>
  subtitle: string
  subtitleTitle?: string
  copySubtitle?: boolean
  activeIndex: number
  total: number
}>()

defineEmits<{
  prev: []
  next: []
}>()

/** 副标题复制反馈（提交 hash） */
const {
  copied,
  notifyCopied,
} = useCopyFeedback()
async function copySubtitleText() {
  if (!props.copySubtitle) return
  if (await copyToClipboard(props.subtitleTitle || props.subtitle)) notifyCopied()
}
</script>
