<!-- 速记 — 数据加载中的骨架屏占位 -->
<template>
  <div
    class="qn-skeleton"
    role="status"
    :aria-label="label"
  >
    <span
      class="qn-skeleton__bar"
      aria-hidden="true"
    />
    <span
      class="qn-skeleton__bar"
      aria-hidden="true"
    />
    <span
      class="qn-skeleton__bar"
      aria-hidden="true"
    />
  </div>
</template>

<script setup lang="ts">
defineProps<{
  /** 读屏播报的加载文案 */
  label: string
}>()
</script>

<style scoped lang="scss">
@use "../../styles/PanelSkeleton.scss";
</style>
