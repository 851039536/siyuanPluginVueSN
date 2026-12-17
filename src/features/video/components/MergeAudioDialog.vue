<!-- 视频音频合并对话框组件 -->
<template>
  <Teleport to="body">
  <Dialog
    :visible="visible"
    :header="t('mergeVideoAudioTitle')"
    :closable="!progress"
    :dismissable-mask="!progress"
    :close-on-escape="!progress"
    @update:visible="handleDialogVisible"
  >
    <div class="form-group">
      <label>{{ t("selectVideo") }}</label>
      <Select
        :model-value="selectedVideo"
        :options="videoOptions"
        :disabled="progress"
        @update:model-value="emit('update:selectedVideo', $event)"
      />
    </div>

    <div class="form-group">
      <label>{{ t("selectAudio") }}</label>
      <Select
        :model-value="selectedAudio"
        :options="audioOptions"
        :disabled="progress"
        @update:model-value="emit('update:selectedAudio', $event)"
      />
    </div>

    <div class="form-group">
      <label>{{ t("outputFileName") }}</label>
      <Input
        :model-value="outputName"
        :placeholder="t('videoWithAudioPlaceholder')"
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
        :disabled="progress || !selectedVideo || !selectedAudio"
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
import Select from "@/components/Select.vue"
import { usePlugin } from "@/main"
import { videoT } from "../utils/videoI18n"

const props = defineProps<{
  visible: boolean
  videoOptions: Array<{ label: string, value: string }>
  audioOptions: Array<{ label: string, value: string }>
  selectedVideo: string
  selectedAudio: string
  outputName: string
  progress: boolean
  progressPercent: number
  result: { success: boolean; outputPath?: string; error?: string } | null
}>()

const emit = defineEmits<{
  close: []
  start: []
  "update:selectedVideo": [value: string | number | boolean | null]
  "update:selectedAudio": [value: string | number | boolean | null]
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
