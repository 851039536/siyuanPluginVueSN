<!-- 单日累计排行：摘要 + 完整语义表格，所有上榜笔记本均展示 -->
<template>
  <section class="daily-ranking-card">
    <h3 class="daily-ranking-caption">
      {{ caption }}
    </h3>

    <div class="daily-ranking-summary">
      <div class="summary-item">
        <span class="summary-label">{{ i18n.dailyRankingTotalLabel }}</span>
        <strong class="summary-value">
          {{ formatNumber(ranking.totalWords) }}
          <span class="summary-unit">{{ i18n.wordsUnit }}</span>
        </strong>
      </div>
      <div class="summary-item">
        <span class="summary-label">{{ i18n.dailyRankingRankedNotebooks }}</span>
        <strong class="summary-value">{{ ranking.rows.length }}</strong>
      </div>
    </div>

    <p
      v-if="ranking.rows.length === 0"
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
            >
              {{ i18n.dailyRankingCumulativeWords }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in ranking.rows"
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
            <td class="col-words">
              {{ formatNumber(row.cumulativeWords) }}
              <span class="words-unit">{{ i18n.wordsUnit }}</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<script setup lang="ts">
// 单日完整排行表：纯展示，数据与计算均由入口/查询层提供
import type { DailyNotebookRanking } from "../../types"
import { computed } from "vue"
import { formatNumber } from "../../utils"

interface Props {
  ranking: DailyNotebookRanking
  i18n?: Record<string, any>
}

const props = withDefaults(defineProps<Props>(), {
  i18n: () => ({}),
})

const caption = computed(() => {
  const template = String(props.i18n.dailyRankingTableCaption ?? "")
  return template.replace("{date}", props.ranking.date)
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
