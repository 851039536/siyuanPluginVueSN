<!-- 单个加密视频的密码输入对话框（播放/解密共用） -->
<template>
  <Teleport to="body">
  <Dialog
    :visible="visible"
    :header="title"
    :closable="!progress"
    :dismissable-mask="!progress"
    :close-on-escape="!progress"
    @update:visible="handleDialogVisible"
  >
    <div class="form-group">
      <p class="password-message">
        {{ message }}
      </p>
      <label>{{ t("decryptPassword") }}</label>
      <Input
        :model-value="password"
        type="password"
        :placeholder="t('passwordPlaceholder')"
        :disabled="progress"
        show-password
        @update:model-value="emit('update:password', String($event ?? ''))"
        @keydown.enter="handleConfirm"
      />
    </div>
    <template #footer>
      <Button
        variant="secondary"
        :disabled="progress"
        @click="handleDialogVisible(false)"
      >
        {{ t("cancel") }}
      </Button>
      <Button
        variant="primary"
        :disabled="progress || !password"
        @click="handleConfirm"
      >
        {{ progress ? t("processing") : confirmLabel }}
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
import { videoT } from "../utils/videoI18n"

const props = defineProps<{
  visible: boolean
  title: string
  message: string
  confirmLabel: string
  password: string
  progress: boolean
}>()

const emit = defineEmits<{
  close: []
  confirm: []
  "update:password": [value: string]
}>()

const plugin = usePlugin()
function t(key: string, vars?: Record<string, string | number>): string {
  return videoT(plugin, key, vars)
}

function handleDialogVisible(visible: boolean) {
  if (visible || props.progress) return
  emit("close")
}

function handleConfirm() {
  if (props.progress || !props.password) return
  emit("confirm")
}
</script>

<style scoped lang="scss">
@use "../styles/index.scss";

.password-message {
  margin: 0 0 12px;
  color: var(--b3-theme-on-surface);
  font-size: 14px;
}
</style>
