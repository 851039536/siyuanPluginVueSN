<!-- 每日排行 Tab：日期范围、按日完整累计榜与估算口径提示 -->
<template>
  <div class="daily-ranking-page">
    <section class="ranking-controls">
      <div class="controls-row">
        <div class="control-field range-field">
          <span class="field-label">{{ i18n.dailyRankingDateRange }}</span>
          <div class="range-actions">
            <DatePicker
              v-model="draftRange"
              selection-mode="range"
              :max-date="todayDate"
              :show-clear="true"
              :today-text="i18n.today"
              :clear-text="i18n.dailyRankingClear"
              :placeholder="i18n.dailyRankingRangePlaceholder"
              :aria-label="i18n.dailyRankingDateRange"
            />
            <Button
              variant="primary"
              size="small"
              :loading="loading"
              :disabled="!canQuery || loading"
              @click="applyRange"
            >
              {{ i18n.dailyRankingQuery }}
            </Button>
          </div>
        </div>

        <div class="control-field metric-field">
          <span class="field-label">{{ i18n.dailyRankingMetricLabel }}</span>
          <div
            class="metric-switch"
            role="group"
            :aria-label="i18n.dailyRankingMetricLabel"
          >
            <Button
              size="xsmall"
              :variant="rankingMetric === 'words' ? 'primary' : 'ghost'"
              :aria-pressed="rankingMetric === 'words'"
              @click="rankingMetric = 'words'"
            >
              {{ i18n.dailyRankingByWords }}
            </Button>
            <Button
              size="xsmall"
              :variant="rankingMetric === 'docs' ? 'primary' : 'ghost'"
              :aria-pressed="rankingMetric === 'docs'"
              @click="rankingMetric = 'docs'"
            >
              {{ i18n.dailyRankingByDocs }}
            </Button>
          </div>
        </div>
      </div>

      <p
        class="range-feedback"
        :class="{ invalid: validationError !== '' }"
      >
        {{ validationError || i18n.dailyRankingRangeHint }}
      </p>

      <div
        class="estimate-note"
        role="note"
      >
        <Tag
          size="xsmall"
          variant="info"
        >
          {{ i18n.dailyRankingEstimateBadge }}
        </Tag>
        <span>{{ i18n.dailyRankingEstimateNote }}</span>
      </div>
    </section>

    <Message
      v-if="loadFailed"
      severity="error"
    >
      <div class="load-error-content">
        <span>{{ i18n.dailyRankingLoadError }}</span>
        <Button
          size="xsmall"
          variant="ghost"
          icon="refresh"
          @click="loadApplied"
        >
          {{ i18n.retry }}
        </Button>
      </div>
    </Message>

    <div
      v-if="loading"
      class="daily-ranking-state"
    >
      <Loader />
      <span>{{ i18n.loading }}</span>
    </div>
    <div
      v-else-if="results.length > 0"
      class="daily-ranking-results"
    >
      <Tabs
        v-model:value="selectedDate"
        lazy
        size="small"
        :aria-label="i18n.dailyRankingDateTabsLabel"
      >
        <TabList>
          <Tab
            v-for="ranking in results"
            :key="ranking.date"
            :value="ranking.date"
          >
            {{ ranking.date }}
          </Tab>
        </TabList>
        <TabPanels>
          <TabPanel
            v-for="ranking in results"
            :key="ranking.date"
            :value="ranking.date"
          >
            <DailyRankingTable
              :ranking="ranking"
              :metric="rankingMetric"
              :i18n="i18n"
            />
          </TabPanel>
        </TabPanels>
      </Tabs>
    </div>
    <div
      v-else-if="started && !loadFailed"
      class="daily-ranking-state"
    >
      {{ i18n.noData }}
    </div>
  </div>
</template>

<script setup lang="ts">
// 每日排行入口：范围草稿与已应用范围分离，按需懒加载并丢弃过期响应
import type {
  DailyNotebookRanking,
  DailyRankingMetric,
} from "../../types"
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from "vue"
import Button from "@/components/Button.vue"
import DatePicker from "@/components/DatePicker.vue"
import Loader from "@/components/Loader.vue"
import Message from "@/components/Message.vue"
import Tag from "@/components/Tag.vue"
import Tab from "@/components/Tab.vue"
import TabList from "@/components/TabList.vue"
import TabPanel from "@/components/TabPanel.vue"
import TabPanels from "@/components/TabPanels.vue"
import Tabs from "@/components/Tabs.vue"
import { onStatisticsRefresh } from "../../composables/useStatisticsRefresh"
import {
  type DailyRankingRangeError,
  resolveDailyRankingDates,
} from "../../utils/dailyRanking"
import { formatDate } from "../../utils"
import DailyRankingTable from "./DailyRankingTable.vue"

interface Props {
  active?: boolean
  getDailyRankings?: (startDate: string, endDate: string) => Promise<DailyNotebookRanking[]>
  i18n?: Record<string, any>
}

type DatePickerModel = Date | Date[] | string | string[] | null

const props = withDefaults(defineProps<Props>(), {
  active: false,
  i18n: () => ({}),
})

const i18n = computed(() => props.i18n)

const now = new Date()
const todayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate())
const todayStr = formatDate(todayDate)
const defaultStartDate = new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate() - 6)

const draftRange = ref<DatePickerModel>([defaultStartDate, todayDate])
const appliedRange = ref({
  start: formatDate(defaultStartDate),
  end: todayStr,
})
const selectedDate = ref(todayStr)
const rankingMetric = ref<DailyRankingMetric>("words")
const results = ref<DailyNotebookRanking[]>([])
const loading = ref(false)
const loadFailed = ref(false)
const started = ref(false)

let requestId = 0
let disposed = false
let stopRefresh: (() => void) | null = null

function draftBounds(): { start: string, end: string } | null {
  const value = draftRange.value
  if (!Array.isArray(value) || value.length !== 2) return null
  const startValue = value[0]
  const endValue = value[1]
  if (!(startValue instanceof Date) || !(endValue instanceof Date)) return null
  const first = formatDate(startValue)
  const second = formatDate(endValue)
  return first <= second
    ? { start: first, end: second }
    : { start: second, end: first }
}

const validationResult = computed(() => {
  const bounds = draftBounds()
  if (!bounds) return null
  return resolveDailyRankingDates(bounds.start, bounds.end, { today: todayStr })
})

const canQuery = computed(() => validationResult.value?.ok === true)

const reasonKeys: Record<DailyRankingRangeError, string> = {
  "date-invalid": "dailyRankingRangeInvalid",
  "range-reversed": "dailyRankingRangeReversed",
  "date-future": "dailyRankingRangeFuture",
  "range-too-long": "dailyRankingRangeTooLong",
}

const validationError = computed(() => {
  if (!draftBounds()) return i18n.value.dailyRankingRangeInvalid
  const result = validationResult.value
  if (!result || result.ok) return ""
  return i18n.value[reasonKeys[result.reason]]
})

async function loadApplied(): Promise<void> {
  const getDailyRankings = props.getDailyRankings
  if (!getDailyRankings) {
    loadFailed.value = true
    return
  }

  const currentRequest = ++requestId
  const { start, end } = appliedRange.value
  loading.value = true
  loadFailed.value = false
  results.value = []
  try {
    const data = await getDailyRankings(start, end)
    if (disposed || currentRequest !== requestId) return
    results.value = data
    if (!data.some((item) => item.date === selectedDate.value)) {
      selectedDate.value = end
    }
  } catch (error) {
    if (disposed || currentRequest !== requestId) return
    console.error("加载每日排行失败:", error)
    loadFailed.value = true
  } finally {
    if (!disposed && currentRequest === requestId) {
      loading.value = false
    }
  }
}

function applyRange(): void {
  const bounds = draftBounds()
  const result = validationResult.value
  if (!bounds || !result || !result.ok) return
  appliedRange.value = {
    start: bounds.start,
    end: bounds.end,
  }
  selectedDate.value = bounds.end
  void loadApplied()
}

watch(() => props.active, (active) => {
  if (!active || started.value) return
  started.value = true
  void loadApplied()
})

onMounted(() => {
  stopRefresh = onStatisticsRefresh(() => {
    if (props.active) void loadApplied()
  })
  if (props.active && !started.value) {
    started.value = true
    void loadApplied()
  }
})

onBeforeUnmount(() => {
  disposed = true
  requestId++
  stopRefresh?.()
  stopRefresh = null
})
</script>

<style scoped lang="scss">
@use '../../styles/DailyRanking.scss';
@use '../../styles/index.scss' as stats;
</style>
