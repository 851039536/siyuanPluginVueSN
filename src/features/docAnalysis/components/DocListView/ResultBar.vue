<!-- 文档列表结果栏 - 结果计数 + 统计筛选标签 + 排序（位于滚动区外，等价吸顶） -->
<template>
  <div
    v-if="hasQueried"
    class="result-bar"
  >
    <!-- 结果计数 / 空态 / 错误 -->
    <span class="result-bar__count">
      <template v-if="status === 'success'">共 <strong>{{ count }}</strong> 条</template>
      <span
        v-else-if="status === 'empty'"
        class="result-bar__muted"
      >未找到符合条件的文档</span>
      <span
        v-else-if="status === 'error'"
        class="result-bar__error"
      >{{ errorMessage }}</span>
    </span>

    <!-- 统计下钻筛选标签（点击 × 清除） -->
    <Tag
      v-if="statsFilter"
      class="result-bar__tag"
      size="xsmall"
      variant="primary"
      closable
      close-label="清除统计筛选"
      @close="emit('clearStatsFilter')"
    >
      {{ getCategoryLabel(statsFilter) }}
    </Tag>

    <!-- 排序字段 + 方向 -->
    <div
      v-if="count > 0"
      class="result-bar__sort"
    >
      <Select
        class="result-bar__sort-select"
        :model-value="sortField"
        :options="SORT_FIELD_OPTIONS"
        size="xsmall"
        aria-label="排序字段"
        @update:model-value="handleSortChange"
      />
      <Button
        variant="ghost"
        size="xsmall"
        dense
        :icon="sortOrder === 'asc' ? 'chevronUp' : 'chevronDown'"
        :title="sortOrder === 'asc' ? '升序' : '降序'"
        @click="emit('toggleSortOrder')"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import type {
  QueryStatus,
  SortField,
  SortOrder,
} from "../../types/index"
import Button from "@/components/Button.vue"
import Select from "@/components/Select.vue"
import Tag from "@/components/Tag.vue"
import { getCategoryLabel, SORT_FIELD_OPTIONS } from "../../types/index"
import { normalizeSelectValue } from "../../utils/selectOptions"

interface Props {
  /** 是否已发起过查询（结果栏仅在有查询后显示） */
  hasQueried: boolean
  status: QueryStatus
  count: number
  errorMessage: string
  /** 统计下钻筛选 key（空串表示无） */
  statsFilter: string
  sortField: SortField
  sortOrder: SortOrder
}

defineProps<Props>()

const emit = defineEmits<{
  (e: "sortChange", field: string): void
  (e: "toggleSortOrder"): void
  (e: "clearStatsFilter"): void
}>()

/** 排序字段载荷归一为字符串后上报 */
function handleSortChange(value: string | number | boolean | null) {
  emit("sortChange", normalizeSelectValue(value))
}
</script>

<style lang="scss" scoped>
@use "../../styles/ResultBar.scss";
</style>
