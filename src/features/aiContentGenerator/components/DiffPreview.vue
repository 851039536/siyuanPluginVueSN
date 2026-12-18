<!-- AI 生成内容对比：保留原业务接口，只读查看器由共享 DiffViewer 提供 -->
<template>
  <DiffViewer
    :before-text="originalContent"
    :after-text="newContent"
    :title="i18n.diffTitle"
    :unified-label="i18n.diffModeUnified"
    :split-label="i18n.diffModeSplit"
    :unified-title="i18n.diffModeUnifiedTitle"
    :split-title="i18n.diffModeSplitTitle"
    :compact="compact"
  />
</template>

<script setup lang="ts">
import DiffViewer from "@/components/DiffViewer.vue"

interface Props {
  i18n: Record<string, string>
  originalContent: string
  newContent: string
  compact?: boolean
}

withDefaults(defineProps<Props>(), {
  compact: false,
})
</script>
