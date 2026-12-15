<!-- 文档过滤栏 - 常驻搜索行 + 可折叠高级筛选（字数/笔记本/书签） -->
<template>
  <div class="filter-bar">
    <!-- 常驻搜索行：标题搜索 / 全文搜索 / 查询 -->
    <div class="filter-bar__row">
      <Input
        class="filter-bar__keyword"
        :model-value="options.titleKeyword"
        size="xsmall"
        :placeholder="i18n.searchTitlePlaceholder"
        prefix-icon="search"
        clearable
        @update:model-value="(v) => setKeyword('titleKeyword', v)"
        @keydown.enter="triggerQuery"
      />
      <Input
        class="filter-bar__keyword"
        :model-value="options.contentKeyword"
        size="xsmall"
        :placeholder="i18n.searchContentPlaceholder"
        prefix-icon="search"
        clearable
        @update:model-value="(v) => setKeyword('contentKeyword', v)"
        @keydown.enter="triggerQuery"
      />
      <Button
        class="filter-bar__query"
        variant="primary"
        size="xsmall"
        icon="search"
        :loading="isQuerying"
        @click="triggerQuery"
      >
        {{ isQuerying ? i18n.querying : i18n.query }}
      </Button>
    </div>

    <!-- 高级筛选折叠头：生效项数徽标 + 一键清空 -->
    <div class="filter-bar__toggle">
      <Button
        variant="ghost"
        size="xsmall"
        dense
        :icon="expanded ? 'chevronUp' : 'chevronDown'"
        @click="expanded = !expanded"
      >
        {{ i18n.advancedFilter }}
        <span
          v-if="advancedCount > 0"
          class="filter-bar__count"
        >{{ advancedCount }}</span>
      </Button>
      <Button
        v-if="hasAnyFilter"
        variant="ghost"
        size="xsmall"
        dense
        icon="x"
        :title="i18n.clearAllFilters"
        @click="emit('reset')"
      />
    </div>

    <!-- 高级筛选区：字数范围 / 笔记本 / 书签 -->
    <div
      v-show="expanded"
      class="filter-bar__advanced"
    >
      <div class="filter-bar__wordcount">
        <Input
          class="filter-bar__wordcount-input"
          :model-value="options.wordCountMin || ''"
          type="number"
          size="xsmall"
          :placeholder="i18n.wordCountPlaceholder"
          @update:model-value="(v) => setWordCount('wordCountMin', v)"
          @keydown.enter="triggerQuery"
        />
        <span class="filter-bar__separator">~</span>
        <Input
          class="filter-bar__wordcount-input"
          :model-value="options.wordCountMax || ''"
          type="number"
          size="xsmall"
          :placeholder="i18n.wordCountMaxPlaceholder"
          @update:model-value="(v) => setWordCount('wordCountMax', v)"
          @keydown.enter="triggerQuery"
        />
      </div>
      <!-- 笔记本过滤：共享 Select（纯受控 ⇒ 显式回写 options.notebookId） -->
      <Select
        class="filter-bar__notebook"
        :model-value="options.notebookId"
        :options="notebookOptions"
        size="xsmall"
        :aria-label="i18n.notebookFilter"
        @update:model-value="setNotebook"
      />
      <Input
        class="filter-bar__bookmark"
        :model-value="options.bookmarkName"
        size="xsmall"
        :placeholder="i18n.bookmarkPlaceholder"
        clearable
        @update:model-value="(v) => setKeyword('bookmarkName', v)"
        @keydown.enter="triggerQuery"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import type {
  DocI18n,
  FilterOptions,
  NotebookInfo,
} from "../../types/index"
import {
  computed,
  onBeforeUnmount,
  ref,
} from "vue"
import Button from "@/components/Button.vue"
import Input from "@/components/Input.vue"
import Select from "@/components/Select.vue"
import { DEFAULT_FILTER_OPTIONS } from "../../types/index"
import { normalizeSelectValue, notebookSelectOptions } from "../../utils/selectOptions"

interface Props {
  options: FilterOptions
  notebooks: NotebookInfo[]
  isQuerying: boolean
  /** docAnalysis 分片 i18n（搜索/筛选文案） */
  i18n: DocI18n
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: "query"): void
  (e: "reset"): void
}>()

/** 高级筛选区展开状态（仅会话内，不持久化） */
const expanded = ref(false)

let debounceTimer: ReturnType<typeof setTimeout> | null = null

onBeforeUnmount(() => {
  if (debounceTimer) {
    clearTimeout(debounceTimer)
    debounceTimer = null
  }
})

/** 笔记本选项：空串代表"全部笔记本"（与 FilterOptions.notebookId 的空值语义一致） */
const notebookOptions = computed(() => notebookSelectOptions(props.notebooks))

/** 高级筛选生效项数（字数范围整体算 1 项） */
const advancedCount = computed(() => {
  const o = props.options
  const wordCountActive =
    o.wordCountMin > 0
    || (o.wordCountMax > 0 && o.wordCountMax !== DEFAULT_FILTER_OPTIONS.wordCountMax)
  return [wordCountActive, !!o.notebookId, !!o.bookmarkName].filter(Boolean).length
})

/** 是否有任何非空过滤条件（含常驻搜索行） */
const hasAnyFilter = computed(
  () => advancedCount.value > 0 || !!props.options.titleKeyword || !!props.options.contentKeyword,
)

/** 统一触发查询：清除待执行的防抖查询，避免回车/按钮与防抖重复触发 */
function triggerQuery() {
  if (debounceTimer) {
    clearTimeout(debounceTimer)
    debounceTimer = null
  }
  emit("query")
}

/** 所有筛选字段共用的防抖查询（变更停顿 500ms 后自动触发，和“查询”按钮走同一入口） */
function handleDebouncedInput() {
  if (debounceTimer) clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => {
    debounceTimer = null
    emit("query")
  }, 500)
}

/** 文本过滤字段回写（Input 载荷为 string | number | null） */
function setKeyword(field: "titleKeyword" | "contentKeyword" | "bookmarkName", value: string | number | null) {
  const text = value === null ? "" : String(value)
  if (field === "titleKeyword") props.options.titleKeyword = text
  else if (field === "contentKeyword") props.options.contentKeyword = text
  else props.options.bookmarkName = text
  handleDebouncedInput()
}

/** 字数过滤字段回写（空值与非法值归 0，表示不过滤） */
function setWordCount(field: "wordCountMin" | "wordCountMax", value: string | number | null) {
  const count = Math.max(0, Number(value) || 0)
  if (field === "wordCountMin") props.options.wordCountMin = count
  else props.options.wordCountMax = count
  handleDebouncedInput()
}

/** 笔记本过滤回写（Select 载荷归一为空串表示全部） */
function setNotebook(value: string | number | boolean | null) {
  props.options.notebookId = normalizeSelectValue(value)
  handleDebouncedInput()
}
</script>

<style lang="scss" scoped>
@use "../../styles/FilterBar.scss";
</style>
