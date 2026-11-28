<!-- 文档大小分布条 - 按区间占比展示，点击区间下钻对应文档 -->
<template>
  <div
    class="da-dist"
    role="group"
    aria-label="文档大小分布"
  >
    <template v-if="visibleSegments.length > 0">
      <Button
        v-for="seg in visibleSegments"
        :key="seg.id"
        class="da-dist__seg"
        :class="`da-dist__seg--${seg.colorClass}`"
        variant="ghost"
        size="xsmall"
        dense
        :title="`${seg.label} ${seg.count}`"
        :aria-label="`${seg.label} ${seg.count}`"
        :style="{ flexGrow: seg.count }"
        @click="emit('select', seg.id)"
      />
    </template>
    <span
      v-else
      class="da-dist__empty"
    >暂无数据</span>
  </div>
</template>

<script setup lang="ts">
import type { StatTableRow } from "../../types/index"
import { computed } from "vue"
import Button from "@/components/Button.vue"

interface Props {
  /** 分段数据（id/label/count/colorClass 与统计表行同构） */
  segments: StatTableRow[]
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: "select", id: string): void
}>()

/** 仅渲染非零分段：零宽按钮会成为不可见焦点目标 */
const visibleSegments = computed(() => props.segments.filter((seg) => seg.count > 0))
</script>

<style lang="scss" scoped>
@use "../../styles/DistributionBar.scss";
</style>
