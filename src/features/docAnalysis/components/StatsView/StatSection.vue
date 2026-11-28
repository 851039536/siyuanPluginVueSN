<!-- 统计分区 - 可折叠卡片（头部：图标 + 标题 + 摘要 + 提示，内容：统计表格） -->
<template>
  <Panel
    class="stat-section"
    toggleable
    :collapsed="collapsed"
    @update:collapsed="(v) => emit('update:collapsed', v)"
  >
    <!-- 头部："大小分布" 0B 12 · <1KB 34（点击右侧箭头折叠） -->
    <template #header="{ collapsed: isCollapsed }">
      <div class="stat-section__header">
        <Icon
          :icon="icon"
          :size="13"
          class="stat-section__icon"
        />
        <span class="stat-section__title">{{ title }}</span>
        <span
          class="stat-section__summary"
          :title="summary"
        >{{ summary }}</span>
        <!-- 展开时才显示补充说明，收起态把空间留给摘要 -->
        <span
          v-if="hint && !isCollapsed"
          class="stat-section__hint"
          :title="hint"
        >{{ hint }}</span>
      </div>
    </template>

    <StatTable
      :rows="rows"
      :active-id="activeId"
      :i18n="i18n"
      @select="(id) => emit('select', id)"
    />
  </Panel>
</template>

<script setup lang="ts">
import type { DocI18n, StatTableRow } from "../../types/index"
import { computed } from "vue"
import { Icon } from "@iconify/vue"
import Panel from "@/components/Panel.vue"
import StatTable from "./StatTable.vue"

interface Props {
  /** 分区标题 */
  title: string
  /** 分区图标（Iconify 名） */
  icon: string
  /** 表格行（已按隐藏零值偏好过滤） */
  rows: StatTableRow[]
  /** 当前高亮的行 id */
  activeId?: string
  /** 是否收起 */
  collapsed: boolean
  /** 头部补充说明（如人均平台数、平均深度） */
  hint?: string
  /** docAnalysis 分片 i18n（摘要空态文案 + 表格表头） */
  i18n: DocI18n
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: "select", id: string): void
  (e: "update:collapsed", value: boolean): void
}>()

/** 收起态摘要：取前两个非零项，如 "0B 12 · <1KB 34" */
const summary = computed(() => {
  const nonZero = props.rows.filter((row) => row.count > 0).slice(0, 2)
  if (nonZero.length === 0) return props.i18n.noData
  return nonZero.map((row) => `${row.label} ${row.count}`).join(" · ")
})
</script>

<style lang="scss" scoped>
@use "../../styles/StatSection.scss";
</style>
