<!-- 文档统计概览 - Hero KPI 三列（总文档 / 健康度 / 待发布） -->
<template>
  <div class="hero-card">
    <!-- KPI：总文档 -->
    <div class="hero-kpi">
      <span class="hero-kpi__value">{{ totalDocs.toLocaleString() }}</span>
      <span class="hero-kpi__label">总文档</span>
    </div>
    <!-- KPI：健康度（悬停查看各扣分项明细） -->
    <div
      class="hero-kpi hero-kpi--health"
      :title="healthTooltip"
    >
      <span class="hero-kpi__value">{{ healthPct.toFixed(2) }}%</span>
      <span class="hero-kpi__label">健康度</span>
      <div class="hero-kpi__bar">
        <div
          class="hero-kpi__bar-fill"
          :style="{ width: `${healthPct}%` }"
        />
      </div>
    </div>
    <!-- KPI：待发布（未在任何平台发布） -->
    <div class="hero-kpi">
      <span class="hero-kpi__value">{{ pendingPublish.toLocaleString() }}</span>
      <span class="hero-kpi__label">待发布</span>
    </div>
  </div>
</template>

<script setup lang="ts">
interface Props {
  /** 总文档数 */
  totalDocs: number
  /** 健康度百分比（0~100） */
  healthPct: number
  /** 健康度明细（悬停提示） */
  healthTooltip: string
  /** 待发布文档数（未在任何平台发布） */
  pendingPublish: number
}

defineProps<Props>()
</script>

<style lang="scss" scoped>
@use "../../styles/HeroCard.scss";
</style>
