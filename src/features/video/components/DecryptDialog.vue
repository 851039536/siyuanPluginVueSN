<!-- 批量解密/解包对话框组件 -->
<template>
  <Teleport to="body">
  <Dialog
    :visible="visible"
    :header="t('batchDecryptTitle')"
    :closable="!progress"
    :dismissable-mask="!progress"
    :close-on-escape="!progress"
    @update:visible="handleDialogVisible"
  >
    <div class="form-group">
      <label>{{ t("decryptVideoCount") }}</label>
      <div class="file-info">
        {{ t("encryptedCount", { count: encryptedCount }) }}
      </div>
    </div>

    <div class="form-group">
      <label>{{ t("decryptPassword") }}</label>
      <Input
        :model-value="password"
        type="password"
        :placeholder="t('passwordPlaceholder')"
        :disabled="progress"
        show-password
        @update:model-value="onPasswordInput"
      />
      <div class="form-hint">
        {{ t("decryptPasswordHint") }}
      </div>
    </div>

    <div
      v-if="progress"
      class="form-group"
    >
      <label>{{ t("decryptProgress") }}</label>
      <div class="progress-info">
        <div class="progress-bar">
          <div
            class="progress-fill"
            :style="{ width: `${progressPercent}%` }"
          ></div>
        </div>
        <div class="progress-text">
          {{ currentFile }} ({{ currentIndex }}/{{ totalCount }})
        </div>
      </div>
    </div>

    <div
      v-if="result"
      class="form-group"
    >
      <div class="encrypt-info">
        <div class="info-item">
          <span class="info-label">{{ t("operationResult") }}</span>
          <span class="info-value">
            {{ t("operationSummary", { success: result.success, failed: result.failed }) }}
          </span>
        </div>
        <div
          v-for="(message, index) in result.errors"
          :key="`error-${index}`"
          class="info-item video-error-text"
        >
          {{ message }}
        </div>
        <div
          v-for="(message, index) in result.warnings"
          :key="`warning-${index}`"
          class="info-item"
        >
          {{ message }}
        </div>
      </div>
    </div>

    <div
      v-if="!progress && !result"
      class="form-hint"
    >
      {{ t("legacyDecryptHint") }}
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
        :disabled="progress"
        @click="emit('start')"
      >
        {{ progress ? t("decrypting") : t("startDecrypt") }}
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
import type { BatchOperationResult } from "../utils/videoApi"
import { videoT } from "../utils/videoI18n"

const props = defineProps<{
  visible: boolean
  encryptedCount: number
  password: string
  progress: boolean
  progressPercent: number
  currentFile: string
  currentIndex: number
  totalCount: number
  result: BatchOperationResult | null
}>()

const emit = defineEmits<{
  close: []
  start: []
  "update:password": [value: string]
}>()

const plugin = usePlugin()
function t(key: string, vars?: Record<string, string | number>): string {
  return videoT(plugin, key, vars)
}

function onPasswordInput(value: string | number | null) {
  emit("update:password", String(value ?? ""))
}

function handleDialogVisible(visible: boolean) {
  if (visible || props.progress) return
  emit("close")
}
</script>

<style scoped lang="scss">
@use "../styles/index.scss";

.video-error-text {
  color: var(--b3-theme-error);
}
</style>
