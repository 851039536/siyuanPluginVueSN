<!-- 单词阅读功能 - 卡片操作按钮组 -->
<template>
  <div class="card-actions">
    <Button
      v-if="showMark"
      variant="ghost"
      size="xsmall"
      :icon="card.typingHidden ? 'eye' : 'eyeOff'"
      :iconSize="iconSize"
      :title="card.typingHidden ? t.unmarkForTypingHide : t.markForTypingHide"
      @click="emit('toggleTypingHidden', card)"
    />
    <Button
      v-if="showPlay"
      variant="ghost"
      size="xsmall"
      icon="play"
      :iconSize="iconSize"
      :title="t.play"
      @click="emit('play', card)"
    />
    <Button
      v-if="showCopy"
      variant="ghost"
      size="xsmall"
      icon="contentCopy"
      :iconSize="iconSize"
      :title="t.copyTitle"
      @click="emit('copyTitle', card)"
    />
    <Button
      v-if="showCopy"
      variant="ghost"
      size="xsmall"
      icon="contentCopy"
      :iconSize="iconSize"
      :title="t.copyContent"
      @click="emit('copyContent', card)"
    />
    <Button
      v-if="showEdit"
      variant="ghost"
      size="xsmall"
      icon="edit"
      :iconSize="iconSize"
      :title="t.editCard"
      @click="emit('edit', card)"
    />
    <Button
      v-if="showDelete"
      variant="danger"
      size="xsmall"
      icon="delete"
      :iconSize="iconSize"
      :title="t.deleteCard"
      @click="emit('delete', card)"
    />
  </div>
</template>

<script setup lang="ts">
import type { Flashcard, I18n } from "../types"
import Button from "@/components/Button.vue"
import { useI18n } from "../composables/useI18n"

const props = withDefaults(
  defineProps<{
    card: Flashcard
    i18n: I18n
    showMark?: boolean
    showPlay?: boolean
    showCopy?: boolean
    showEdit?: boolean
    showDelete?: boolean
    iconSize?: number
  }>(),
  {
    showMark: false,
    showPlay: true,
    showCopy: true,
    showEdit: true,
    showDelete: true,
    iconSize: 14,
  },
)

const emit = defineEmits<{
  toggleTypingHidden: [card: Flashcard]
  play: [card: Flashcard]
  copyTitle: [card: Flashcard]
  copyContent: [card: Flashcard]
  edit: [card: Flashcard]
  delete: [card: Flashcard]
}>()

const t = useI18n(props.i18n)
</script>

<style scoped lang="scss">
@use '../styles/FlashcardActions.scss';
</style>
