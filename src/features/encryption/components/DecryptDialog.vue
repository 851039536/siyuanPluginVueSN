<template>
  <Teleport to="body">
    <Dialog
      class="decrypt-dialog"
      :visible="visible"
      :close-label="i18n.close"
      :close-disabled="isDecrypting"
      :dismissable-mask="!isDecrypting"
      :close-on-escape="!isDecrypting"
      @update:visible="handleDialogVisible"
    >
      <!-- 标题行：当前步骤标题（图标 + 文案）由 DialogHeading 排布，关闭由共享动作区渲染 -->
      <template #header="{ headerId }">
        <DialogHeading
          :title="step === 'input' ? i18n.decryptText : i18n.decryptSuccess"
          :title-id="headerId"
        >
          <template #icon>
            <IconWrapper
              :name="step === 'input' ? 'pageLock' : 'success'"
              :size="16"
            />
          </template>
        </DialogHeading>
      </template>
      <!-- 解密中禁止关闭：在共享动作位内覆写关闭按钮并置为 disabled -->
      <!-- 步骤1：密码输入 -->
      <template v-if="step === 'input'">
        <div class="dialog-section">
          <p class="dialog-desc">
            {{ i18n.enterPasswordToDecrypt }}
          </p>
        </div>

        <div class="dialog-section">
          <label class="field-label">{{ i18n.decryptPassword }}</label>
          <input
            ref="passwordRef"
            v-model="password"
            type="password"
            :placeholder="i18n.enterPassword"
            class="password-input"
            autofocus
            @keydown.enter="handleDecrypt"
          />
          <div
            v-if="errorMsg"
            class="error-msg"
          >
            {{ errorMsg }}
          </div>
        </div>

        <div class="dialog-actions">
          <button
            class="btn btn-secondary"
            :disabled="isDecrypting"
            @click="handleClose"
          >
            {{ i18n.cancel }}
          </button>
          <button
            class="btn btn-primary"
            :disabled="isDecrypting"
            @click="handleDecrypt"
          >
            {{ isDecrypting ? i18n.decrypting : i18n.decrypt }}
          </button>
        </div>
      </template>

      <!-- 步骤2：解密结果 -->
      <template v-else-if="step === 'result'">
        <div class="dialog-section">
          <p class="dialog-desc">
            {{ i18n.decryptResultHint }}
          </p>
        </div>

        <div class="dialog-section">
          <label class="field-label">{{ i18n.decryptedContent }}</label>
          <textarea
            ref="textareaRef"
            v-model="decryptedText"
            readonly
            class="result-textarea"
          ></textarea>
        </div>

        <div class="dialog-actions">
          <button
            class="btn btn-secondary"
            @click="handleClose"
          >
            {{ i18n.close }}
          </button>
          <button
            class="btn btn-outline"
            @click="copyContent"
          >
            <IconWrapper
              name="list"
              :size="14"
            />
            {{ copied ? i18n.copied : i18n.copyContent }}
          </button>
          <button
            class="btn btn-primary"
            @click="replaceContent"
          >
            <IconWrapper
              name="refresh"
              :size="14"
            />
            {{ i18n.replaceEncrypted }}
          </button>
        </div>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import { showMessage } from "siyuan"
import {
  nextTick,
  ref,
  watch,
} from "vue"
import Dialog from "@/components/Dialog.vue"
import DialogHeading from "@/components/DialogHeading.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import { runLoggedOperation } from "@/utils/operationLog"
import {
  decryptText,
  deriveKey,
} from "../types"

interface Props {
  visible: boolean
  encryptedText: string
  i18n: Record<string, string>
}

interface Emits {
  (e: "update:visible", value: boolean): void
  (e: "close"): void
  (e: "replace", decryptedText: string): void
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()

type Step = "input" | "result"

const step = ref<Step>("input")
const password = ref("")
const decryptedText = ref("")
const errorMsg = ref("")
const isDecrypting = ref(false)
const copied = ref(false)
const passwordRef = ref<HTMLInputElement>()
const textareaRef = ref<HTMLTextAreaElement>()

// 重置状态
const resetState = () => {
  step.value = "input"
  password.value = ""
  decryptedText.value = ""
  errorMsg.value = ""
  isDecrypting.value = false
  copied.value = false
}

// 对话框显示时自动聚焦密码输入框
watch(
  () => props.visible,
  (newVal) => {
    if (newVal) {
      resetState()
      nextTick(() => {
        passwordRef.value?.focus()
      })
    }
  },
)

// 处理解密
const handleDecrypt = async () => {
  if (isDecrypting.value) return
  const pwd = password.value.trim()
  if (!pwd) {
    errorMsg.value = props.i18n.passwordEmpty
    return
  }

  try {
    isDecrypting.value = true
    errorMsg.value = ""

    const result = await runLoggedOperation({
      module: "encryption",
      action: "encryption.decrypt",
      title: props.i18n.encryptionLogDecryptTitle || "解密选中文本",
      facts: [
        {
          label: props.i18n.encryptionLogFactAlgorithm || "算法",
          value: "AES-256-GCM",
        },
        {
          label: props.i18n.encryptionLogFactChars || "字符数",
          value: String(props.encryptedText.length),
        },
      ],
    }, async () => {
      const key = await deriveKey(pwd)
      return await decryptText(props.encryptedText, key)
    }, {
      classifyError: () => ({
        error: props.i18n.encryptionLogDecryptFailed || "解密失败",
      }),
    })

    decryptedText.value = result
    step.value = "result"

    nextTick(() => {
      textareaRef.value?.select()
    })
  } catch (_error) {
    errorMsg.value = props.i18n.decryptFailed
  } finally {
    isDecrypting.value = false
  }
}

// 复制内容
const copyContent = async () => {
  try {
    await navigator.clipboard.writeText(decryptedText.value)
    copied.value = true
    showMessage(props.i18n.copySuccess, 2000, "info")
    setTimeout(() => {
      copied.value = false
    }, 2000)
  } catch (_error) {
    showMessage(props.i18n.copyFailed, 2000, "error")
  }
}

// 替换原文
const replaceContent = () => {
  emit("replace", decryptedText.value)
  handleClose()
}

// 关闭
const handleClose = () => {
  if (isDecrypting.value) return
  emit("update:visible", false)
  emit("close")
}

/** 共享 Dialog 的关闭请求（关闭按钮 / 遮罩 / Esc）统一回到原关闭流程 */
const handleDialogVisible = (next: boolean) => {
  if (!next) handleClose()
}
</script>

<style lang="scss" scoped>
@use "../styles/DecryptDialog.scss";
</style>
