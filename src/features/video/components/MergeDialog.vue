<!-- 视频合并对话框组件 -->
<template>
  <Teleport to="body">
  <Dialog
    :visible="visible"
    :header="t('mergeTitle')"
    :closable="!progress"
    :dismissable-mask="!progress"
    :close-on-escape="!progress"
    @update:visible="handleDialogVisible"
  >
    <div class="form-group">
      <label>{{ t("selectVideosToMerge") }}</label>
      <div class="video-selector">
        <div
          v-for="(video, index) in selectedVideos"
          :key="video.path"
          class="selected-video-item"
        >
          <span class="video-index">{{ index + 1 }}</span>
          <span
            class="video-name"
            :title="video.name"
          >{{ video.name }}</span>
          <Button
            icon="x"
            variant="ghost"
            size="xsmall"
            :title="t('remove')"
            :disabled="progress"
            @click="emit('remove', index)"
          />
        </div>
        <div
          v-if="selectedVideos.length === 0"
          class="empty-selection"
        >
          {{ t("selectVideoFile") }}
        </div>
      </div>
    </div>

    <div class="form-group">
      <label>{{ t("optionalVideos") }}</label>
      <div class="video-list-select">
        <button
          v-for="video in videos"
          :key="video.path"
          type="button"
          class="video-option"
          :class="{ selected: props.isSelected(video) }"
          :disabled="progress"
          :aria-pressed="props.isSelected(video)"
          @click="emit('toggle', video)"
        >
          <span class="video-name">{{ video.name }}</span>
          <span class="video-size">{{ formatFileSize(video.size) }}</span>
        </button>
      </div>
    </div>

    <div class="form-group">
      <label>{{ t("outputFileName") }}</label>
      <Input
        :model-value="outputName"
        :placeholder="t('outputFileNamePlaceholder')"
        :disabled="progress"
        @update:model-value="emit('update:outputName', $event)"
      />
    </div>

    <div
      v-if="progress"
      class="form-group"
    >
      <label>{{ t("mergeProgress") }}</label>
      <div class="progress-info">
        <div class="progress-bar">
          <div
            class="progress-fill"
            :style="{ width: `${progressPercent}%` }"
          ></div>
        </div>
        <div class="progress-text">
          {{ progressPercent }}%
        </div>
      </div>
    </div>

    <div
      v-if="result"
      class="form-group"
    >
      <div class="encrypt-info">
        <div class="info-item">
          <span class="info-label">{{ t("status") }}：</span>
          <span
            class="info-value"
            :style="{ color: result.success ? '#788c5d' : '#d97757' }"
          >
            {{ result.success ? t("mergeSuccessStatus") : t("mergeFailedStatus") }}
          </span>
        </div>
        <div
          v-if="result.outputPath"
          class="info-item"
        >
          <span class="info-label">{{ t("outputPath") }}：</span>
          <span class="info-value">{{ result.outputPath }}</span>
        </div>
        <div
          v-if="result.error"
          class="info-item"
        >
          <span class="info-label">{{ t("errorMessage") }}：</span>
          <span class="info-value">{{ result.error }}</span>
        </div>
      </div>
    </div>

    <template #footer>
      <Button
        variant="secondary"
        :disabled="progress"
        @click="handleDialogVisible(false)"
      >
        {{ result ? t("close") : t("cancel") }}
      </Button>
      <Button
        variant="primary"
        :disabled="progress || selectedVideos.length < 2"
        @click="emit('start')"
      >
        {{ progress ? t("merging") : t("startMerge") }}
      </Button>
    </template>
  </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import Input from "@/components/Input.vue"
import { usePlugin } from "@/main"
import type { VideoData } from "../types"
import { formatFileSize } from "../utils/utils"
import { videoT } from "../utils/videoI18n"

const props = defineProps<{
  visible: boolean
  selectedVideos: VideoData[]
  videos: VideoData[]
  outputName: string
  progress: boolean
  progressPercent: number
  result: { success: boolean; outputPath?: string; error?: string } | null
  isSelected: (video: VideoData) => boolean
}>()

const emit = defineEmits<{
  close: []
  remove: [index: number]
  toggle: [video: VideoData]
  start: []
  "update:outputName": [value: string | number | null]
}>()

const plugin = usePlugin()
function t(key: string, vars?: Record<string, string | number>): string {
  return videoT(plugin, key, vars)
}

function handleDialogVisible(visible: boolean) {
  if (visible || props.progress) return
  emit("close")
}
</script>

<style scoped lang="scss">
@use "../styles/index.scss";
</style>
