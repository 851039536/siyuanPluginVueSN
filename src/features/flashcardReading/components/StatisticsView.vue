<!-- 单词阅读功能 - 练习统计视图 -->
<template>
  <div class="statistics-view">
    <div class="stats-overview">
      <Card
        v-for="item in overviewItems"
        :key="item.label"
        variant="bordered"
        size="xsmall"
        class="stat-item"
      >
        <div class="stat-item-inner">
          <div
            class="stat-icon"
            :class="`stat-icon--${item.tone}`"
          >
            <IconWrapper
              :name="item.icon"
              :size="item.iconSize"
            />
          </div>
          <div class="stat-body">
            <div class="stat-value">
              {{ item.value }}
            </div>
            <div class="stat-label">
              {{ item.label }}
            </div>
          </div>
        </div>
      </Card>
    </div>

    <Card
      v-if="statistics.totalCards > 0"
      variant="bordered"
      size="xsmall"
      class="progress-section"
    >
      <div class="progress-header">
        <span class="progress-title">{{ t.masteryProgress }}</span>
        <span class="progress-percent">{{ statistics.practicedCards }}/{{ statistics.totalCards }} ({{ masteryPercent }}%)</span>
      </div>
      <ProgressBar
        :value="masteryPercent"
        size="xsmall"
        :show-value="false"
      />
    </Card>

    <Card
      v-if="statistics.categoryStats.length > 0"
      variant="bordered"
      size="xsmall"
      class="chart-card"
    >
      <template #header>
        <span class="chart-card-title">
          <IconWrapper
            name="statistics"
            :size="14"
          />
          {{ t.categoryStats }}
        </span>
      </template>
      <div class="bar-chart">
        <div
          v-for="(item, index) in statistics.categoryStats"
          :key="item.category"
          class="bar-item"
        >
          <div class="bar-label">
            {{ item.category }}
          </div>
          <div class="bar-container">
            <div
              class="bar-fill"
              :class="`bar-fill--${index % 4}`"
              :style="{ width: `${categoryPercent(item.count)}%` }"
            >
              <span class="bar-value">{{ item.count }}</span>
            </div>
          </div>
        </div>
      </div>
    </Card>

    <Card
      v-if="statistics.cardStats.length > 0"
      variant="bordered"
      size="xsmall"
      class="rank-card"
    >
      <template #header>
        <span class="chart-card-title">
          <IconWrapper
            name="starCircle"
            :size="14"
          />
          {{ t.topCards }}
        </span>
      </template>
      <div class="rank-list">
        <div
          v-for="(item, index) in statistics.cardStats"
          :key="item.title"
          class="rank-item"
          :class="{ 'rank-item--top': index < 3 }"
        >
          <span
            class="rank-number"
            :class="{ 'rank-number--top': index < 3 }"
          >{{ index + 1 }}</span>
          <div class="rank-info">
            <span class="rank-title">{{ item.title }}</span>
            <Tag
              size="xsmall"
              variant="secondary"
            >
              {{ item.category }}
            </Tag>
          </div>
          <span class="rank-count">{{ item.count }}</span>
        </div>
      </div>
    </Card>

    <FlashcardEmpty
      v-if="statistics.totalCards === 0"
      icon="statistics"
      :icon-size="40"
      :message="t.noPracticeData"
      :hint="t.startPracticeHint"
    />
  </div>
</template>

<script setup lang="ts">
import type {
  I18n,
  StatisticsData,
} from "../types"
import type { IconKey } from "@/components/kit/icons"
import { computed } from "vue"
import Card from "@/components/Card.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import ProgressBar from "@/components/ProgressBar.vue"
import Tag from "@/components/Tag.vue"
import { useI18n } from "../composables/useI18n"
import { calculatePercent } from "../utils"
import FlashcardEmpty from "./FlashcardEmpty.vue"

interface OverviewItem {
  label: string
  value: number
  icon: IconKey
  iconSize: number
  tone: "primary" | "success" | "info"
}

const props = defineProps<{
  statistics: StatisticsData
  i18n: I18n
}>()

const t = useI18n(props.i18n)

const overviewItems = computed<OverviewItem[]>(() => [
  {
    label: t.value.totalPractice,
    value: props.statistics.totalPractice,
    icon: "refresh",
    iconSize: 18,
    tone: "primary",
  },
  {
    label: t.value.practicedCards,
    value: props.statistics.practicedCards,
    icon: "success",
    iconSize: 22,
    tone: "success",
  },
  {
    label: t.value.totalCards,
    value: props.statistics.totalCards,
    icon: "listBulleted",
    iconSize: 18,
    tone: "info",
  },
])

const masteryPercent = computed(() =>
  calculatePercent(
    props.statistics.practicedCards,
    props.statistics.totalCards,
  ),
)

const categoryPercent = (count: number) =>
  calculatePercent(count, props.statistics.totalPractice)
</script>

<style scoped lang="scss">
@use '../styles/StatisticsView.scss';
</style>
