<!-- 速记 — 统一空态（图标 + 文案 + 可选操作按钮） -->
<template>
  <div class="qn-empty">
    <IconWrapper
      :name="icon"
      :size="16"
    />
    <span class="qn-empty__text">{{ text }}</span>
    <Button
      v-if="actionLabel"
      variant="primary"
      size="xsmall"
      @click="emit('action')"
    >
      {{ actionLabel }}
    </Button>
  </div>
</template>

<script setup lang="ts">
import type { IconKey } from "@/config/icons"
import Button from "@/components/Button.vue"
import IconWrapper from "@/components/IconWrapper.vue"

defineProps<{
  icon: IconKey
  text: string
  /** 可选操作按钮文案（不传则不渲染按钮） */
  actionLabel?: string
}>()

const emit = defineEmits<{
  action: []
}>()
</script>

<style scoped lang="scss">
@use "../../styles/EmptyState.scss";
</style>
