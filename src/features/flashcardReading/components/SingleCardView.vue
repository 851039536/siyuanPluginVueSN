<!-- 单词阅读功能 - 单卡视图 -->
<template>
  <div class="single-card-view">
    <Card
      variant="bordered"
      size="medium"
      class="flashcard-item flashcard-item--single"
    >
      <template #header>
        <div class="card-header">
          <span class="card-title card-title--single">{{ currentCard?.title }}</span>
          <FlashcardActions
            v-if="currentCard"
            :card="currentCard"
            :i18n="i18n"
            :show-play="false"
            :show-edit="!hideActions"
            :show-delete="!hideActions"
            :icon-size="16"
            @play="emit('play', currentCard)"
            @copyTitle="emit('copyTitle', currentCard)"
            @copyContent="emit('copyContent', currentCard)"
            @edit="emit('edit', currentCard)"
            @delete="emit('delete', currentCard)"
          />
        </div>
      </template>
      <div class="card-content">
        {{ currentCard?.content }}
      </div>
      <template #footer>
        <div class="card-footer card-footer--single">
          <FlashcardMeta
            v-if="currentCard"
            :card="currentCard"
            :i18n="i18n"
          />
          <Button
            variant="primary"
            size="xsmall"
            icon="play"
            :iconSize="14"
            :title="t.play"
            @click="emit('play', currentCard)"
          >
            {{ t.play }}
          </Button>
        </div>
      </template>
    </Card>

    <CardNavigation
      v-if="!hideNavigation"
      :current-index="currentIndex"
      :total-cards="totalCards"
      :i18n="i18n"
      @previous="emit('previous')"
      @next="emit('next')"
      @random="emit('random')"
    />
  </div>
</template>

<script setup lang="ts">
import type {
  Flashcard,
  I18n,
} from "../types"
import Button from "@/components/Button.vue"
import Card from "@/components/Card.vue"
import { useI18n } from "../composables/useI18n"
import CardNavigation from "./CardNavigation.vue"
import FlashcardActions from "./FlashcardActions.vue"
import FlashcardMeta from "./FlashcardMeta.vue"

const props = withDefaults(
  defineProps<{
    currentCard: Flashcard | null
    currentIndex: number
    totalCards: number
    i18n: I18n
    hideNavigation?: boolean
    hideActions?: boolean
  }>(),
  {
    hideNavigation: false,
    hideActions: false,
  },
)

const emit = defineEmits<{
  play: [card: Flashcard | null]
  previous: []
  next: []
  random: []
  copyTitle: [card: Flashcard | null]
  copyContent: [card: Flashcard | null]
  edit: [card: Flashcard | null]
  delete: [card: Flashcard | null]
}>()

const t = useI18n(props.i18n)
</script>

<style scoped lang="scss">
@use '../styles/SingleCardView.scss';
</style>
