<!-- gitPush 提交图：单行 SVG 片段（lane 由 utils/graphLanes 预先分配，本组件只做坐标映射） -->
<template>
  <svg
    class="gp-graph"
    :width="width"
    height="100%"
    aria-hidden="true"
  >
    <!-- 贯通线：上方与下方都有等待中的提交，整行画满 -->
    <line
      v-for="lane in row.through"
      :key="`through-${lane}`"
      class="gp-graph__line"
      :x1="cx(lane)"
      y1="0"
      :x2="cx(lane)"
      y2="100%"
    />
    <!-- 入线：本节点是这一列的终点 -->
    <line
      v-if="row.incoming"
      class="gp-graph__line"
      :x1="cx(row.lane)"
      y1="0"
      :x2="cx(row.lane)"
      y2="50%"
    />
    <!-- 出线：节点到各父提交所在列（首父通常是直下） -->
    <line
      v-for="(link, index) in row.links"
      :key="`link-${index}`"
      class="gp-graph__line"
      :x1="cx(row.lane)"
      y1="50%"
      :x2="cx(link.to)"
      y2="100%"
    />
    <!-- 节点最后画：用背景色遮住从下方穿过的线 -->
    <circle
      :class="['gp-graph__node', { 'is-head': head }]"
      :cx="cx(row.lane)"
      cy="50%"
      r="3"
    />
  </svg>
</template>

<script setup lang="ts">
import type { GraphRow } from "../../utils/graphLanes"
import { computed } from "vue"
import { GRAPH_LANE_WIDTH, GRAPH_MAX_LANES } from "../../utils/graphLanes"

const props = defineProps<{
  row: GraphRow
  /** 全局列数：同一列表每行必须同宽，否则 hash 列会逐行错位 */
  laneCount: number
  /** 是否 HEAD 指向的提交（节点实心高亮） */
  head?: boolean
}>()

const visibleLanes = computed(() => Math.max(1, Math.min(props.laneCount, GRAPH_MAX_LANES)))
const width = computed(() => visibleLanes.value * GRAPH_LANE_WIDTH)

/** 列号 → x 坐标；超出可见列的部分压到最后一列（见 GRAPH_MAX_LANES 的说明） */
function cx(lane: number): number {
  const clamped = Math.min(lane, visibleLanes.value - 1)
  return clamped * GRAPH_LANE_WIDTH + GRAPH_LANE_WIDTH / 2
}
</script>

<style lang="scss">
@use "../../styles/CommitGraph.scss";
</style>
