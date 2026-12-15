<!-- 单词阅读功能 - 卡片导航（上一个 / 随机 / 计数 / 跳过 / 下一个） -->
<template>
  <div class="card-navigation">
    <Button
      variant="ghost"
      icon="chevronLeft"
      :disabled="currentIndex === 0"
      :title="t.previous"
      @click="emit('previous')"
    />
    <Button
      variant="ghost"
      icon="shuffle"
      :title="t.randomCard"
      @click="emit('random')"
    />
    <Tag
      size="small"
      shape="rounded"
    >
      {{ currentIndex + 1 }} / {{ totalCards }}
    </Tag>
    <Button
      v-if="showSkip"
      variant="ghost"
      icon="skipNext"
      :title="t.skipCard"
      @click="emit('skip')"
    />
    <Button
      variant="ghost"
      icon="chevronRight"
      :disabled="currentIndex === totalCards - 1"
      :title="t.next"
      @click="emit('next')"
    />
  </div>
</template>

<script setup lang="ts">
import type { I18n } from "../types"
import Button from "@/components/Button.vue"
import Tag from "@/components/Tag.vue"
import { useI18n } from "../composables/useI18n"

const props = withDefaults(
  defineProps<{
    currentIndex: number
    totalCards: number
    i18n: I18n
    showSkip?: boolean
  }>(),
  {
    showSkip: false,
  },
)

const emit = defineEmits<{
  previous: []
  next: []
  random: []
  skip: []
}>()

const t = useI18n(props.i18n)
</script>

<style scoped lang="scss">
@use '../styles/CardNavigation.scss';
</style>
