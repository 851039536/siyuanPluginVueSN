<!-- 单词阅读功能 - 通用空态 -->
<template>
  <div class="empty-state">
    <IconWrapper
      :name="icon"
      :size="iconSize"
    />
    <p class="empty-state__message">
      {{ message }}
    </p>
    <p
      v-if="hint"
      class="empty-state__hint"
    >
      {{ hint }}
    </p>
    <Button
      v-if="actionLabel"
      variant="primary"
      icon="add"
      @click="emit('action')"
    >
      {{ actionLabel }}
    </Button>
  </div>
</template>

<script setup lang="ts">
import type { IconKey } from "@/components/kit/icons"
import Button from "@/components/Button.vue"
import IconWrapper from "@/components/IconWrapper.vue"

withDefaults(
  defineProps<{
    icon: IconKey
    message: string
    hint?: string
    actionLabel?: string
    iconSize?: number
  }>(),
  {
    hint: "",
    actionLabel: "",
    iconSize: 48,
  },
)

const emit = defineEmits<{
  action: []
}>()
</script>

<style scoped lang="scss">
@use '../styles/FlashcardEmpty.scss';
</style>
