<!-- OpenCode Go 第三方客户端配置说明：参数（可复制）+ Cherry Studio 步骤，纯展示、不参与请求 -->
<template>
  <Teleport to="body">
    <Dialog
      :visible="visible"
      :header="i18n.openCodeGoGuideTitle || 'OpenCode Go 第三方配置'"
      size="medium"
      header-size="small"
      :style="dialogStyle"
      dismissable-mask
      @update:visible="emit('update:visible', $event)"
    >
      <div class="ocg-guide">
        <!-- 结论：支持自定义请求头的客户端直接填，不需要中转 -->
        <div class="ocg-guide__lead">
          {{ i18n.openCodeGoGuideLead || "适用于支持「自定义请求头」的客户端 —— 直接填，最省事。" }}
        </div>
        <div class="ocg-guide__intro">
          {{ i18n.openCodeGoGuideIntro || "插件内置的端点已固定，以下参数用于把 OpenCode Go 配置到其他客户端（以 Cherry Studio 较新版本为例）。" }}
        </div>

        <!-- 三个关键参数：API 地址 / 自定义请求头 / 模型 ID，逐行可复制 -->
        <div class="ocg-guide__params">
          <div
            v-for="param in params"
            :key="param.label"
            class="ocg-guide__param"
          >
            <span class="ocg-guide__param-label">{{ param.label }}</span>
            <code class="ocg-guide__param-value">{{ param.value }}</code>
            <Button
              variant="ghost"
              size="xsmall"
              dense
              icon="copy"
              :title="i18n.openCodeGoGuideCopy || '复制'"
              @click="handleCopy(param.value)"
            />
          </div>
        </div>

        <!-- Cherry Studio 操作步骤（其他客户端同理：能填请求头就照这个填） -->
        <div class="ocg-guide__steps-title">
          {{ i18n.openCodeGoGuideStepsTitle || "Cherry Studio 配置步骤" }}
        </div>
        <ol class="ocg-guide__steps">
          <li
            v-for="(step, index) in steps"
            :key="index"
          >
            {{ step }}
          </li>
        </ol>

        <div class="ocg-guide__note">
          {{ i18n.openCodeGoGuideNote || "缺少 x-opencode-session 请求头时网关返回 400；未订阅 Go 或使用免费档模型时返回 403。" }}
        </div>
      </div>

      <template #footer>
        <Button
          variant="primary"
          size="small"
          @click="emit('update:visible', false)"
        >
          {{ i18n.openCodeGoGuideClose || "知道了" }}
        </Button>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import { showMessage } from "siyuan"
import { computed } from "vue"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import { copyToClipboard } from "@/utils/domUtils"

interface Props {
  /** 是否显示（受控，配合 v-model:visible） */
  visible: boolean
  /** superPanel 命名空间下的 i18n 切片 */
  i18n: Record<string, any>
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: "update:visible", value: boolean): void
}>()

/**
 * 与 @/utils/aiApi 的 API_PROVIDERS.opencode.url 同源。
 * 这里只用于展示/复制，不参与请求；端点变更时两处需同步。
 */
const API_HOST = "https://opencode.ai/inference/go/openai/v1"
/** OpenCode Go 强制要求会话头，缺失会在鉴权前被 400 拒绝 */
const SESSION_HEADER = '{ "x-opencode-session": "ses_cherry_studio" }'
/** 与 @/config/aiModels 的 opencode.common 首项一致（推荐模型） */
const MODEL_ID = "deepseek-v4.1-flash"

/** medium 档 520px 偏窄：地址与请求头需要更宽的行宽，窄屏按 92vw 收敛 */
const dialogStyle = {
  "--si-dialog-width": "min(560px, 92vw)",
} as Record<string, string>

const params = computed(() => [
  {
    label: props.i18n.openCodeGoGuideApiHost || "API 地址",
    value: API_HOST,
  },
  {
    label: props.i18n.openCodeGoGuideHeaders || "自定义请求头",
    value: SESSION_HEADER,
  },
  {
    label: props.i18n.openCodeGoGuideModelId || "模型 ID",
    value: MODEL_ID,
  },
])

const steps = computed(() => [
  props.i18n.openCodeGoGuideStep1 || "打开 设置 → 模型服务 → 添加，类型选 OpenAI。",
  props.i18n.openCodeGoGuideStep2 || "API 地址填上表的值（以 /v1 结尾，不要带 /chat/completions）。",
  props.i18n.openCodeGoGuideStep3 || "API 密钥填 Console 生成的 oc_sk_...（个人 API 密钥）。",
  props.i18n.openCodeGoGuideStep4 || "自定义请求头填上表的 JSON。",
  props.i18n.openCodeGoGuideStep5 || "手动添加模型 ID，比「获取模型列表」更可靠。",
])

const handleCopy = async (value: string) => {
  const copied = await copyToClipboard(value)
  if (copied) {
    showMessage(props.i18n.openCodeGoGuideCopied || "已复制", 1500, "info")
  }
}
</script>

<style lang="scss" scoped>
@use "../styles/OpenCodeGoGuideDialog.scss";
</style>
