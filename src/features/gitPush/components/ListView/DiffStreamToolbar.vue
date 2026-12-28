<!-- gitPush 审阅流整窗工具条：筛选 + 文件计数 / 暂存分布 + 树展开收起 -->
<template>
  <div class="wt-stream-toolbar">
    <Input
      v-model="query"
      class="wt-stream-toolbar-search"
      size="xsmall"
      :placeholder="i18n.fileTreeSearchPlaceholder"
      prefix-icon="search"
      clearable
      autocomplete="off"
    />
    <span
      class="wt-stream-total"
      :title="i18n.commitFilesCount.replace('{0}', String(counts.total))"
    >{{ counts.total }}</span>
    <span
      v-if="counts.staged"
      class="wt-stream-count wt-stream-count--staged"
      :title="i18n.staged"
    >{{ i18n.staged }} {{ counts.staged }}</span>
    <span
      v-if="counts.unstaged"
      class="wt-stream-count wt-stream-count--unstaged"
      :title="i18n.unstaged"
    >{{ i18n.unstaged }} {{ counts.unstaged }}</span>
    <div class="wt-stream-toolbar-actions">
      <Button
        variant="ghost"
        size="xsmall"
        dense
        icon="chevronDown"
        :title="i18n.fileTreeExpandAll"
        @click="$emit('expandAll')"
      />
      <Button
        variant="ghost"
        size="xsmall"
        dense
        icon="chevronRight"
        :title="i18n.fileTreeCollapseAll"
        @click="$emit('collapseAll')"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from "@/components/Button.vue"
import Input from "@/components/Input.vue"

defineProps<{
  i18n: Record<string, any>
  counts: { total: number, staged?: number, unstaged?: number }
}>()

const query = defineModel<string>("query", { default: "" })

defineEmits<{
  expandAll: []
  collapseAll: []
}>()
</script>
