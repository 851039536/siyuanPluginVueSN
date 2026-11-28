<!-- 文档分析功能 - 设置弹窗名称排除分区（重名文档名称排除） -->
<template>
  <section class="settings-section">
    <p class="settings-hint">{{ i18n.excludeHint }}</p>
    <Textarea
      class="settings-textarea"
      :model-value="text"
      size="small"
      :rows="3"
      resize="vertical"
      :placeholder="i18n.excludePlaceholder"
      @update:model-value="handleInput"
    />
  </section>
</template>

<script setup lang="ts">
import { ref, watch } from "vue"
import Textarea from "@/components/Textarea.vue"
import type { DocI18n } from "../../types/index"

interface Props {
  visible: boolean
  /** docAnalysis 分片 i18n（说明与占位文案） */
  i18n: DocI18n
}

const props = defineProps<Props>()

/** 排除名称（v-model:names，编辑即时转换回写副本） */
const names = defineModel<string[]>("names", { required: true })

/** 文本形式（每行一个名称），打开/首次挂载时初始化，编辑时即时转换回写副本 */
const text = ref("")

watch(() => props.visible, (v) => {
  if (v) text.value = names.value.join("\n")
}, { immediate: true })

/** 文本域回写：按行拆分去空并去重后同步 v-model */
function handleInput(value: string) {
  text.value = value
  names.value = [...new Set(
    value.split("\n").map((s) => s.trim()).filter(Boolean),
  )]
}
</script>

<style lang="scss" scoped>
@use "../../styles/ExcludeSection.scss";
</style>
