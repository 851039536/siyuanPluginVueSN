<!-- 文档列表结果栏 - 结果计数 + 统计筛选标签 + 排序（位于滚动区外，等价吸顶） -->
<template>
  <div
    v-if="hasQueried"
    class="result-bar"
  >
    <!-- 结果计数 / 空态 / 错误 -->
    <span class="result-bar__count">
      <template v-if="status === 'success'">{{ resultCountText }}</template>
      <span
        v-else-if="status === 'empty'"
        class="result-bar__muted"
      >{{ i18n.noResults }}</span>
      <span
        v-else-if="status === 'error'"
        class="result-bar__error"
      >{{ errorMessage }}</span>
    </span>

    <Tag
      v-for="warning in warnings"
      :key="warning.key"
      class="result-bar__tag"
      size="xsmall"
      variant="warning"
    >
      {{ warning.text }}
    </Tag>

    <!-- 统计下钻筛选标签（点击 × 清除） -->
    <Tag
      v-if="statsFilter"
      class="result-bar__tag"
      size="xsmall"
      variant="primary"
      closable
      :close-label="i18n.clearStatsFilter"
      @close="emit('clearStatsFilter')"
    >
      {{ statsLabel }}
    </Tag>

    <!-- 排序字段 + 方向 -->
    <div
      v-if="count > 0"
      class="result-bar__sort"
    >
      <Select
        class="result-bar__sort-select"
        :model-value="sortField"
        :options="sortOptions"
        size="xsmall"
        :aria-label="i18n.sortFieldLabel"
        @update:model-value="handleSortChange"
      />
      <Button
        variant="ghost"
        size="xsmall"
        dense
        :icon="sortOrder === 'asc' ? 'chevronUp' : 'chevronDown'"
        :title="sortOrder === 'asc' ? i18n.ascending : i18n.descending"
        @click="emit('toggleSortOrder')"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import type {
  DocI18n,
  QueryStatus,
  SortField,
  SortOrder,
} from "../../types/index"
import { computed } from "vue"
import Button from "@/components/Button.vue"
import Select from "@/components/Select.vue"
import Tag from "@/components/Tag.vue"
import { getCategoryLabelKey, SORT_FIELD_OPTIONS } from "../../types/index"
import { resolveI18n } from "../../utils/docI18n"
import { normalizeSelectValue } from "../../utils/selectOptions"

interface Props {
  /** 是否已发起过查询（结果栏仅在有查询后显示） */
  hasQueried: boolean
  status: QueryStatus
  count: number
  /** 结果达到单次查询上限，计数仅为已返回部分 */
  truncated: boolean
  /** 发布属性补全不完整 */
  attributesIncomplete: boolean
  errorMessage: string
  /** 统计下钻筛选 key（空串表示无） */
  statsFilter: string
  sortField: SortField
  sortOrder: SortOrder
  /** docAnalysis 分片 i18n（计数/标签/排序文案） */
  i18n: DocI18n
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: "sortChange", field: string): void
  (e: "toggleSortOrder"): void
  (e: "clearStatsFilter"): void
}>()

interface ResultWarning {
  key: string
  text: string
}

/** 结果完整性警告（列表截断 / 发布属性补全不完整） */
const warnings = computed<ResultWarning[]>(() => {
  const list: ResultWarning[] = []
  if (props.truncated) list.push({ key: "truncated", text: props.i18n.resultTruncated })
  if (props.attributesIncomplete) list.push({ key: "attributes", text: props.i18n.attrsIncomplete })
  return list
})

/** 结果计数文案（{count} 占位替换） */
const resultCountText = computed(() =>
  (props.i18n.resultCountShort || "").replace("{count}", String(props.count)),
)

/** 统计筛选标签文案（类别 → i18n 键 → 当前语言；未映射类别不显示键名） */
const statsLabel = computed(() => {
  const key = getCategoryLabelKey(props.statsFilter)
  return key ? resolveI18n(props.i18n, key) : ""
})

/** 排序字段选项（元数据持 i18n 键，此处解析为显示文案） */
const sortOptions = computed(() =>
  SORT_FIELD_OPTIONS.map((opt) => ({ value: opt.value, label: resolveI18n(props.i18n, opt.labelKey) })),
)

/** 排序字段载荷归一为字符串后上报 */
function handleSortChange(value: string | number | boolean | null) {
  emit("sortChange", normalizeSelectValue(value))
}
</script>

<style lang="scss" scoped>
@use "../../styles/ResultBar.scss";
</style>
