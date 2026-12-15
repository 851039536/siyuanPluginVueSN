<!-- 单词阅读功能 - 卡片列表视图 -->
<template>
  <div class="card-list">
    <Card
      v-for="card in cards"
      :key="card.id"
      variant="bordered"
      size="xsmall"
      class="flashcard-item"
    >
      <template #header>
        <div class="card-header">
          <!-- 卡片标题：已标记（边学边写隐藏）时弱化显示 -->
          <span
            class="card-title"
            :class="{ 'card-title--typing-hidden': card.typingHidden }"
          >{{ card.title }}</span>
          <FlashcardActions
            :card="card"
            :i18n="i18n"
            show-mark
            @toggleTypingHidden="emit('toggleTypingHidden', $event)"
            @play="emit('play', $event)"
            @copyTitle="emit('copyTitle', $event)"
            @copyContent="emit('copyContent', $event)"
            @edit="emit('edit', $event)"
            @delete="emit('delete', $event)"
          />
        </div>
      </template>
      <div class="card-content">
        {{ card.content }}
      </div>
      <template #footer>
        <div class="card-footer">
          <FlashcardMeta
            :card="card"
            :i18n="i18n"
          />
        </div>
      </template>
    </Card>
  </div>
</template>

<script setup lang="ts">
import type {
  Flashcard,
  I18n,
} from "../types"
import Card from "@/components/Card.vue"
import FlashcardActions from "./FlashcardActions.vue"
import FlashcardMeta from "./FlashcardMeta.vue"

defineProps<{
  cards: Flashcard[]
  i18n: I18n
}>()

const emit = defineEmits<{
  toggleTypingHidden: [card: Flashcard]
  play: [card: Flashcard]
  copyTitle: [card: Flashcard]
  copyContent: [card: Flashcard]
  edit: [card: Flashcard]
  delete: [card: Flashcard]
}>()
</script>

<style scoped lang="scss">
@use '../styles/CardList.scss';
</style>
