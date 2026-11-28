<!-- 统计表格 - 三列（名称/数量/占比），行点击下钻 -->
<template>
  <table class="stat-table">
    <thead>
      <tr>
        <th class="st-th st-th-name">{{ i18n.thName }}</th>
        <th class="st-th st-th-count">{{ i18n.thCount }}</th>
        <th class="st-th st-th-pct">{{ i18n.thPct }}</th>
      </tr>
    </thead>
    <tbody>
      <tr
        v-for="row in rows"
        :key="row.id"
        class="st-row"
        :class="{
          'st-row-clickable': row.clickable,
          'st-row-active': row.id === activeId,
        }"
        @click="handleRowClick(row)"
      >
        <td class="st-td st-td-name">{{ row.label }}</td>
        <td
          class="st-td st-td-count"
          :class="row.colorClass"
        >{{ row.count.toLocaleString() }}</td>
        <td class="st-td st-td-pct">{{ row.pct }}</td>
      </tr>
    </tbody>
  </table>
</template>

<script setup lang="ts">
import type { DocI18n, StatTableRow } from "../../types/index"

interface Props {
  rows: StatTableRow[]
  /** 高亮行 id（对应 activeFilter） */
  activeId?: string
  /** docAnalysis 分片 i18n（表头文案） */
  i18n: DocI18n
}

defineProps<Props>()

const emit = defineEmits<{
  (e: "select", id: string): void
}>()

/** 仅可点击行触发下钻 */
function handleRowClick(row: StatTableRow) {
  if (row.clickable) emit("select", row.id)
}
</script>

<style lang="scss" scoped>
@use "../../styles/StatTable.scss";
</style>
