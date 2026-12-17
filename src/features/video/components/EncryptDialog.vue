<!-- 批量加密对话框组件 -->
<template>
  <Teleport to="body">
  <Dialog
    :visible="visible"
    :header="t('batchEncryptTitle')"
    :closable="!progress"
    :dismissable-mask="!progress"
    :close-on-escape="!progress"
    @update:visible="handleDialogVisible"
  >
    <div class="form-group">
      <label>{{ t("encryptVideoCount") }}</label>
      <div class="file-info">
        {{ t("unencryptedCount", { count: unencryptedCount }) }}
      </div>
    </div>

    <div class="form-group">
      <label>{{ t("encryptPassword") }}</label>
      <Input
        :model-value="password"
        type="password"
        :placeholder="t('passwordPlaceholder')"
        :disabled="progress"
        show-password
        @update:model-value="onPasswordInput"
      />
      <div class="form-hint">
        {{ t("encryptPasswordHint") }}
      </div>
    </div>

    <div class="form-group">
      <label>{{ t("confirmPassword") }}</label>
      <Input
        v-model="confirmPassword"
        type="password"
        :placeholder="t('passwordPlaceholder')"
        :disabled="progress"
        show-password
      />
      <div
        v-if="mismatch"
        class="form-hint video-error-text"
      >
        {{ t("passwordMismatch") }}
      </div>
    </div>

    <div
      v-if="progress"
      class="form-group"
    >
      <label>{{ t("encryptProgress") }}</label>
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
        :disabled="!canStart"
        @click="handleStart"
      >
        {{ progress ? t("encrypting") : t("startEncrypt") }}
      </Button>
    </template>
  </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import Input from "@/components/Input.vue"
import { usePlugin } from "@/main"
import type { BatchOperationResult } from "../utils/videoApi"
import { videoT } from "../utils/videoI18n"

const props = defineProps<{
  visible: boolean
  unencryptedCount: number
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

const confirmPassword = ref("")
const mismatch = computed(() => confirmPassword.value.length > 0 && confirmPassword.value !== props.password)
const canStart = computed(() =>
  !props.progress
  && props.password.length > 0
  && confirmPassword.value === props.password,
)

watch(
  () => props.visible,
  (visible) => {
    if (visible) confirmPassword.value = ""
  },
)

function onPasswordInput(value: string | number | null) {
  emit("update:password", String(value ?? ""))
}

function handleDialogVisible(visible: boolean) {
  if (visible || props.progress) return
  emit("close")
}

function handleStart() {
  if (!canStart.value) return
  emit("start")
}
</script>

<style scoped lang="scss">
@use "../styles/index.scss";

.video-error-text {
  color: var(--b3-theme-error);
}
</style>
