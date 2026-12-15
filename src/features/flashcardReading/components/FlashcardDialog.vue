<!-- 单词阅读功能 - 弹窗式快速浏览 -->
<template>
  <div class="flashcard-dialog">
    <Button
      variant="ghost"
      size="xsmall"
      icon="close"
      class="close-btn"
      :title="t.close"
      @click="emit('close')"
    />

    <FlashcardEmpty
      v-if="filteredCards.length === 0"
      icon="file"
      :icon-size="64"
      :message="t.noCards"
    />

    <template v-else>
      <SingleCardView
        :currentCard="currentCard"
        :currentIndex="currentIndex"
        :totalCards="filteredCards.length"
        :i18n="i18n"
        hideNavigation
        hideActions
        @play="playWord"
        @copyTitle="(card) => handleCopy(card?.title)"
        @copyContent="(card) => handleCopy(card?.content)"
      />

      <!-- 类别筛选（标签文案："类别"） -->
      <div class="category-filter">
        <label>{{ t.category }}:</label>
        <Select
          v-model="selectedCategory"
          :options="categoryOptions"
          size="small"
          @change="currentIndex = 0"
        />
      </div>

      <CardNavigation
        :current-index="currentIndex"
        :total-cards="filteredCards.length"
        :i18n="i18n"
        @previous="previousCard"
        @next="nextCard"
        @random="randomCard"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import type { Plugin } from "siyuan"
import type { I18n } from "../types"
import {
  computed,
  ref,
} from "vue"
import Button from "@/components/Button.vue"
import Select from "@/components/Select.vue"
import {
  buildCategoryOptions,
  copyAndNotify,
  filterCards,
  pickRandomIndex,
} from "../utils"
import { useFlashcardStorage } from "../composables/useFlashcardStorage"
import { useI18n } from "../composables/useI18n"
import { usePlayWord } from "../composables/usePlayWord"
import CardNavigation from "./CardNavigation.vue"
import FlashcardEmpty from "./FlashcardEmpty.vue"
import SingleCardView from "./SingleCardView.vue"

interface Props {
  i18n: I18n
  plugin: Plugin
}

const props = defineProps<Props>()
const emit = defineEmits<{ (e: 'close'): void }>()

const t = useI18n(props.i18n)
const selectedCategory = ref<string>("all")

const {
  storage,
  cards,
  categories,
} = useFlashcardStorage(props.plugin)
const { playWord } = usePlayWord(storage, cards, t)

const filteredCards = computed(() =>
  filterCards(cards.value, selectedCategory.value, ""),
)

const currentIndex = ref(0)
const currentCard = computed(() =>
  filteredCards.value[currentIndex.value] ?? null,
)

const categoryOptions = computed(() =>
  buildCategoryOptions(categories.value, t.value.allCategories),
)

const previousCard = () => {
  if (currentIndex.value > 0) {
    currentIndex.value--
    playWord(currentCard.value)
  }
}

const nextCard = () => {
  if (currentIndex.value < filteredCards.value.length - 1) {
    currentIndex.value++
    playWord(currentCard.value)
  }
}

const randomCard = () => {
  if (filteredCards.value.length <= 1) return
  currentIndex.value = pickRandomIndex(
    filteredCards.value.length,
    currentIndex.value,
  )
  playWord(currentCard.value)
}

const handleCopy = async (text?: string) => {
  await copyAndNotify(text || "", t.value.copied, t.value.copyFailed)
}
</script>

<style scoped lang="scss">
@use '../styles/FlashcardDialog.scss';
</style>
