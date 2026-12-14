<!-- 速记 — 条目行内操作（编辑 / 删除） -->
<template>
  <div class="qn-item-actions">
    <Button
      variant="ghost"
      size="xsmall"
      icon="edit"
      :title="i18n.edit"
      :aria-label="i18n.edit"
      @click="emit('edit')"
    />
    <Button
      class="qn-item-actions__danger"
      variant="ghost"
      size="xsmall"
      icon="delete"
      :title="i18n.delete"
      :aria-label="i18n.delete"
      @click="emit('remove')"
    />
  </div>
</template>

<script setup lang="ts">
import type { QuickNoteI18n } from "../../types"
import Button from "@/components/Button.vue"

defineProps<{
  i18n: QuickNoteI18n
}>()

const emit = defineEmits<{
  edit: []
  remove: []
}>()
</script>

<style scoped lang="scss">
@use "../../styles/ItemActions.scss";
</style>
