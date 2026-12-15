<!-- 单词阅读功能 - 卡片元信息（分类 + 练习次数） -->
<template>
  <div class="flashcard-meta">
    <Tag
      size="small"
      variant="info"
      fill
    >
      {{ card.category }}
    </Tag>
    <Tag
      size="small"
      variant="contrast"
      fill
    >
      {{ t.practiceCount }}: {{ card.practiceCount || 0 }}
    </Tag>
  </div>
</template>

<script setup lang="ts">
import type { Flashcard, I18n } from "../types"
import Tag from "@/components/Tag.vue"
import { useI18n } from "../composables/useI18n"

const props = defineProps<{
  card: Flashcard
  i18n: I18n
}>()

const t = useI18n(props.i18n)
</script>

<style scoped lang="scss">
@use '../styles/FlashcardMeta.scss';
</style>
