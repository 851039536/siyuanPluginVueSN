<!-- 单日累计排行：摘要 + 完整语义表格，所有上榜笔记本均展示 -->
<template>
  <section class="daily-ranking-card">
    <h3 class="daily-ranking-caption">
      {{ caption }}
    </h3>

    <div class="daily-ranking-summary">
      <div class="summary-item">
        <span class="summary-label">{{ totalLabel }}</span>
        <strong class="summary-value">
          {{ formatNumber(totalValue) }}
          <span
            v-if="metric === 'words'"
            class="summary-unit"
          >{{ i18n.wordsUnit }}</span>
        </strong>
      </div>
      <div class="summary-item">
        <span class="summary-label">{{ i18n.dailyRankingRankedNotebooks }}</span>
        <strong class="summary-value">{{ rankedRows.length }}</strong>
      </div>
    </div>

    <p
      v-if="rankedRows.length === 0"
      class="daily-ranking-empty"
    >
      {{ i18n.dailyRankingEmpty }}
    </p>
    <div
      v-else
      class="daily-ranking-table-wrap"
    >
      <table class="daily-ranking-table">
        <thead>
          <tr>
            <th
              scope="col"
              class="col-rank"
            >
              {{ i18n.dailyRankingRank }}
            </th>
            <th scope="col">{{ i18n.notebookName }}</th>
            <th
              scope="col"
              class="col-words"
              :class="{ active: metric === 'words' }"
              :aria-sort="metric === 'words' ? 'descending' : 'none'"
            >
              {{ i18n.dailyRankingCumulativeWords }}
            </th>
            <th
              scope="col"
              class="col-docs"
              :class="{ active: metric === 'docs' }"
              :aria-sort="metric === 'docs' ? 'descending' : 'none'"
            >
              {{ i18n.dailyRankingCumulativeDocs }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in rankedRows"
            :key="row.notebookId"
          >
            <td class="col-rank">
              <span
                class="rank-badge"
                :class="rankClass(row.rank)"
              >{{ row.rank }}</span>
            </td>
            <td>
              <span class="notebook-cell">
                <span
                  class="notebook-dot"
                  :style="{ background: row.color }"
                  aria-hidden="true"
                ></span>
                <span class="notebook-name">{{ row.notebookName }}</span>
              </span>
            </td>
            <td
              class="col-words"
              :class="{ active: metric === 'words' }"
            >
              {{ formatNumber(row.cumulativeWords) }}
              <span class="words-unit">{{ i18n.wordsUnit }}</span>
            </td>
            <td
              class="col-docs"
              :class="{ active: metric === 'docs' }"
            >
              {{ formatNumber(row.cumulativeDocs) }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<script setup lang="ts">
// 单日完整排行表：纯展示，数据与计算均由入口/查询层提供
import type {
  DailyNotebookRanking,
  DailyRankingMetric,
} from "../../types"
import { computed } from "vue"
import { formatNumber } from "../../utils"
import { rankDailyNotebooks } from "../../utils/dailyRanking"

interface Props {
  ranking: DailyNotebookRanking
  metric: DailyRankingMetric
  i18n?: Record<string, any>
}

const props = withDefaults(defineProps<Props>(), {
  i18n: () => ({}),
})

const rankedRows = computed(() => rankDailyNotebooks(props.ranking.rows, props.metric))

const metricLabel = computed(() => (
  props.metric === "words"
    ? String(props.i18n.dailyRankingByWords ?? "")
    : String(props.i18n.dailyRankingByDocs ?? "")
))

const totalLabel = computed(() => (
  props.metric === "words"
    ? props.i18n.dailyRankingTotalLabel
    : props.i18n.dailyRankingTotalDocsLabel
))

const totalValue = computed(() => (
  props.metric === "words"
    ? props.ranking.totalWords
    : props.ranking.totalDocs
))

const caption = computed(() => {
  const template = String(props.i18n.dailyRankingTableCaption ?? "")
  return template
    .replace("{date}", props.ranking.date)
    .replace("{metric}", metricLabel.value)
})

function rankClass(rank: number): string {
  if (rank === 1) return "rank-gold"
  if (rank === 2) return "rank-silver"
  if (rank === 3) return "rank-bronze"
  return ""
}
</script>

<style scoped lang="scss">
@use '../../styles/DailyRankingTable.scss';
@use '../../styles/index.scss' as stats;
</style>
