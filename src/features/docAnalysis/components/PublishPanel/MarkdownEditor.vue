<!-- Markdown 编辑器组件 - 共享 Textarea 承载的纯文本编辑区 -->
<template>
  <div class="md-editor">
    <div class="md-editor-header">
      <span class="md-editor-label">Markdown</span>
      <span class="md-editor-hint">{{ i18n.markdownHint }}</span>
    </div>
    <Textarea
      class="md-editor-input"
      :model-value="modelValue"
      :placeholder="placeholder"
      :disabled="disabled"
      resize="none"
      :spellcheck="false"
      @update:model-value="(v) => emit('update:modelValue', v)"
    />
  </div>
</template>

<script setup lang="ts">
import type { DocI18n } from "../../types/index"
import Textarea from "@/components/Textarea.vue"

interface Props {
  modelValue: string
  placeholder?: string
  disabled?: boolean
  /** docAnalysis 分片 i18n（编辑区提示文案） */
  i18n: DocI18n
}

withDefaults(defineProps<Props>(), {
  placeholder: "",
  disabled: false,
})

interface Emits {
  (e: "update:modelValue", value: string): void
}

const emit = defineEmits<Emits>()
</script>

<style lang="scss" scoped>
@use "../../styles/MarkdownEditor.scss";
</style>
