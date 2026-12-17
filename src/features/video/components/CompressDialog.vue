<!-- 视频压缩对话框组件 -->
<template>
  <Teleport to="body">
  <Dialog
    :visible="visible"
    :header="t('compressTitle')"
    :closable="!progress"
    :dismissable-mask="!progress"
    :close-on-escape="!progress"
    @update:visible="handleDialogVisible"
  >
    <div class="form-group">
      <label>{{ t("selectVideoToCompress") }}</label>
      <Select
        :model-value="selectedVideo"
        :options="videoOptions"
        :disabled="progress"
        @update:model-value="emit('update:selectedVideo', toStr($event))"
      />
    </div>

    <div class="form-group">
      <label>{{ t("compressMode") }}</label>
      <div class="compress-mode-selector">
        <RadioButton
          class="compress-mode-radio"
          name="video-compress-mode"
          :model-value="mode"
          value="crf"
          size="xsmall"
          :label="t('crfMode')"
          :disabled="progress"
          @update:model-value="emit('update:mode', 'crf')"
        />
        <RadioButton
          class="compress-mode-radio"
          name="video-compress-mode"
          :model-value="mode"
          value="bitrate"
          size="xsmall"
          :label="t('bitrateMode')"
          :disabled="progress"
          @update:model-value="emit('update:mode', 'bitrate')"
        />
      </div>
    </div>

    <div
      v-if="mode === 'crf'"
      class="form-group"
    >
      <label>{{ t("crfValue") }}</label>
      <Input
        :model-value="crf"
        type="number"
        :disabled="progress"
        @update:model-value="emit('update:crf', $event)"
      />
      <div class="form-hint">
        {{ t("crfHint") }}
      </div>
    </div>

    <div
      v-if="mode === 'bitrate'"
      class="form-group"
    >
      <label>{{ t("bitrateValue") }}</label>
      <Input
        :model-value="bitrate"
        :placeholder="t('bitratePlaceholder')"
        :disabled="progress"
        @update:model-value="emit('update:bitrate', $event)"
      />
      <div class="form-hint">
        {{ t("bitrateHint") }}
      </div>
    </div>

    <div class="form-group">
      <label>{{ t("outputFileName") }}</label>
      <Input
        :model-value="outputName"
        :placeholder="t('compressedVideoPlaceholder')"
        :disabled="progress"
        @update:model-value="emit('update:outputName', $event)"
      />
    </div>

    <div
      v-if="selectedVideo"
      class="form-group"
    >
      <div class="encrypt-info">
        <div class="info-item">
          <span class="info-label">{{ t("originalSizeLabel") }}：</span>
          <span class="info-value">{{ originalSize }}</span>
        </div>
      </div>
    </div>

    <div
      v-if="progress"
      class="form-group"
    >
      <label>{{ t("compressProgress") }}</label>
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
            {{ result.success ? t("compressSuccessStatus") : t("compressFailedStatus") }}
          </span>
        </div>
        <div
          v-if="result.success && originalSizeResult"
          class="info-item"
        >
          <span class="info-label">{{ t("originalSizeLabel") }}：</span>
          <span class="info-value">{{ originalSizeResult }}</span>
        </div>
        <div
          v-if="result.success && newSize"
          class="info-item"
        >
          <span class="info-label">{{ t("compressedSizeLabel") }}：</span>
          <span class="info-value">{{ newSize }}</span>
        </div>
        <div
          v-if="result.success && compressionRate"
          class="info-item"
        >
          <span class="info-label">{{ t("compressionRateLabel") }}：</span>
          <span class="info-value">{{ compressionRate }}</span>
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
        :disabled="progress || !selectedVideo"
        @click="emit('start')"
      >
        {{ progress ? t("compressing") : t("startCompress") }}
      </Button>
    </template>
  </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import Input from "@/components/Input.vue"
import RadioButton from "@/components/RadioButton.vue"
import Select from "@/components/Select.vue"
import { usePlugin } from "@/main"
import { videoT } from "../utils/videoI18n"

const props = defineProps<{
  visible: boolean
  videoOptions: Array<{ label: string, value: string }>
  selectedVideo: string
  mode: "crf" | "bitrate"
  crf: number
  bitrate: string
  outputName: string
  originalSize: string
  progress: boolean
  progressPercent: number
  result: { success: boolean, outputPath?: string, error?: string } | null
  originalSizeResult: string
  newSize: string
  compressionRate: string
}>()

const emit = defineEmits<{
  close: []
  start: []
  "update:selectedVideo": [value: string]
  "update:mode": [value: "crf" | "bitrate"]
  "update:crf": [value: string | number | null]
  "update:bitrate": [value: string | number | null]
  "update:outputName": [value: string | number | null]
}>()

const plugin = usePlugin()
function t(key: string, vars?: Record<string, string | number>): string {
  return videoT(plugin, key, vars)
}

function toStr(value: string | number | boolean | null): string {
  return value === null ? "" : String(value)
}

function handleDialogVisible(visible: boolean) {
  if (visible || props.progress) return
  emit("close")
}
</script>

<style scoped lang="scss">
@use "../styles/index.scss";
</style>
