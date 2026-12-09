<!-- 块类型分布：由核心统计返回的 blockTypeStats 渲染（无需额外查询） -->
<template>
  <div
    v-if="items.length"
    class="block-type-section"
  >
    <h3 class="section-title">
      {{ i18n.blockTypeStats }}
    </h3>
    <div class="block-type-list">
      <div
        v-for="item in items"
        :key="item.name"
        class="block-type-row"
      >
        <span class="block-type-label">{{ item.label }}</span>
        <div class="block-type-bar">
          <span
            class="fill"
            :style="{ width: item.pct }"
          />
        </div>
        <span class="block-type-count">{{ item.countText }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
// 块类型分布：纯展示组件，数据来自统计数据中的 blockTypeStats（label 为 i18n 键）
import type { BlockTypeStat } from "../../types"
import { computed } from "vue"
import {
  barPct,
  formatNumber,
  resolveI18nText,
} from "../../utils"

interface Props {
  stats?: BlockTypeStat[]
  i18n?: Record<string, any>
}

const props = withDefaults(defineProps<Props>(), {
  stats: () => [],
  i18n: () => ({}),
})

const items = computed(() => {
  const list = [...props.stats].sort((a, b) => b.count - a.count)
  const max = list[0]?.count || 0
  return list.map((item) => ({
    name: item.name,
    label: resolveI18nText(props.i18n, item.label),
    countText: formatNumber(item.count),
    pct: barPct(item.count, max),
  }))
})
</script>

<style scoped lang="scss">
@use "../../styles/BlockTypeDistribution.scss";
</style>
