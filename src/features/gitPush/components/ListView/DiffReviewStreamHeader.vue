<!-- gitPush 审阅流标题栏：标题 / 副标题 / 计数 / 文件导航；独立弹窗与嵌入页共用 -->
<template>
  <div class="wt-stream-header">
    <div class="wt-diff-title-row">
      <Icon
        icon="mdi:file-compare"
        height="12"
      />
      <span
        :id="headerId || undefined"
        class="wt-diff-title"
      >{{ i18n.diffStreamTitle }}</span>
      <!-- 副标题：工作区是项目名，提交历史是提交短 hash（可点击复制完整值） -->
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
      <!-- 变更文件总数（工作区额外给出已暂存 / 未暂存分布） -->
      <span
        class="wt-stream-total"
        :title="i18n.commitFilesCount.replace('{0}', String(counts.total))"
      >{{ counts.total }}</span>
      <span
        v-if="counts.staged"
        class="wt-stream-count wt-stream-count--staged"
        :title="i18n.staged"
      >{{ i18n.staged }} {{ counts.staged }}</span>
      <span
        v-if="counts.unstaged"
        class="wt-stream-count wt-stream-count--unstaged"
        :title="i18n.unstaged"
      >{{ i18n.unstaged }} {{ counts.unstaged }}</span>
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
      <!-- 嵌入在宿主动窗体里时由宿主标题栏负责关闭，这里不再重复放关闭按钮 -->
      <template v-if="!embedded">
        <Divider
          class="wt-diff-header-sep"
          layout="vertical"
        />
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="close"
          :title="i18n.close"
          @click="$emit('close')"
        />
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Icon } from "@iconify/vue"
import { copyToClipboard } from "@/utils/domUtils"
import Button from "@/components/Button.vue"
import Divider from "@/components/Divider.vue"
import { useCopyFeedback } from "../../composables/useCopyFeedback"

const props = defineProps<{
  i18n: Record<string, any>
  /** Dialog 标题栏的 aria-labelledby 目标 id；嵌入宿主时可省略 */
  headerId?: string
  subtitle: string
  subtitleTitle?: string
  copySubtitle?: boolean
  counts: { total: number, staged?: number, unstaged?: number }
  activeIndex: number
  total: number
  /** 嵌入在宿主动窗体里：不渲染关闭按钮，由宿主标题栏承担关闭 */
  embedded?: boolean
}>()

defineEmits<{
  prev: []
  next: []
  close: []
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
