<!-- 组件预览 — 代码块：等宽字体展示 + 复制按钮（已复制反馈） -->
<template>
  <div class="cp-codeblock">
    <pre class="cp-codeblock__pre"><code>{{ code }}</code></pre>
    <!-- 复制 / 已复制：纯图标走共享 Button（icon-only 必须给 ariaLabel，成功态由 severity 表达） -->
    <Button
      class="cp-codeblock__copy"
      size="xsmall"
      variant="ghost"
      text
      :severity="copied ? 'success' : undefined"
      :icon="copied ? 'check' : 'copy'"
      :ariaLabel="copied ? i18n.copied : i18n.copyCode"
      :title="copied ? i18n.copied : i18n.copyCode"
      @click="handleCopy"
    />
    <!-- 复制结果播报：视觉隐藏，仅供屏幕阅读器感知状态变化 -->
    <span
      class="cp-sr-only"
      aria-live="polite"
    >{{ copied ? i18n.copied : "" }}</span>
  </div>
</template>

<script setup lang="ts">
import {
  ref,
} from "vue"
import Button from "@/components/Button.vue"
import { copyToClipboard } from "@/utils/domUtils"
import { reportOperation } from "@/utils/operationLog"
import type { I18n } from "../types"

interface Props {
  code: string
  i18n: I18n
}

const props = defineProps<Props>()

const copied = ref(false)

const handleCopy = async () => {
  if (copied.value) return
  const startedAt = Date.now()
  const ok = await copyToClipboard(props.code)
  if (ok) {
    copied.value = true
    window.setTimeout(() => {
      copied.value = false
    }, 1600)
  }
  reportOperation({
    module: "componentPreview",
    action: "componentPreview.copyCode",
    title: props.i18n.copyCode || "复制代码",
    facts: [
      {
        label: props.i18n.logFactChars || "字符数",
        value: String(props.code.length),
      },
    ],
  }, {
    outcome: ok ? "success" : "failed",
    error: ok ? undefined : (props.i18n.logCopyFailed || "复制失败"),
    durationMs: Date.now() - startedAt,
  })
}
</script>

<style lang="scss">
// 面板级样式（styles/index.scss）由根组件 index.vue 统一引入，代码块不再重复引入
@use '../styles/CodeBlock.scss';
</style>
