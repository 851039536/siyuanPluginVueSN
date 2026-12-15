<!-- 单词阅读功能 - 分类筛选与搜索 -->
<template>
  <div class="category-filter">
    <div class="filter-left">
      <label>{{ t.category }}:</label>
      <Select
        :modelValue="selectedCategory"
        :options="categoryOptions"
        size="xsmall"
        @update:modelValue="(val) => $emit('update:selectedCategory', val as string)"
      />
    </div>
    <div class="filter-right">
      <Input
        :modelValue="searchQuery"
        :placeholder="t.searchPlaceholder"
        prefixIcon="search"
        size="xsmall"
        @update:modelValue="(val) => $emit('update:searchQuery', val as string)"
      />
      <div class="statistics">
        <Tag variant="secondary">{{ t.total }}: {{ totalCards }}</Tag>
        <Tag
          v-if="selectedCategory !== 'all' || searchQuery"
          variant="info"
          fill
        >
          {{ selectedCategory !== 'all' ? selectedCategory : t.filtered }}: {{ filteredCount }}
        </Tag>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { I18n } from "../types"
import type { SelectOption } from "@/components/Select.vue"
import Input from "@/components/Input.vue"
import Select from "@/components/Select.vue"
import Tag from "@/components/Tag.vue"
import { useI18n } from "../composables/useI18n"

const props = defineProps<{
  i18n: I18n
  selectedCategory: string
  searchQuery: string
  categoryOptions: SelectOption[]
  totalCards: number
  filteredCount: number
}>()

defineEmits<{
  "update:selectedCategory": [value: string]
  "update:searchQuery": [value: string]
}>()

const t = useI18n(props.i18n)
</script>

<style scoped lang="scss">
@use '../styles/CategoryFilter.scss';
</style>
