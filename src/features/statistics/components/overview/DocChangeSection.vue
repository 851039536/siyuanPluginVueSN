<!-- 文档变化统计区块：展示新增/修改文档列表、柱状图、最近更新 -->
<template>
  <div class="collapsible-section">
    <button
      class="collapse-header"
      @click="toggleExpanded"
    >
      <span class="collapse-icon">
        <IconWrapper
          :name="expanded ? 'chevronDown' : 'chevronRight'"
          :size="10"
        />
      </span>
      <!-- 折叠区标题："文档变化 — {范围}" -->
      <span class="collapse-title">{{ `${i18n.docChanges} — ${rangeLabel}` }}</span>
      <span
        v-if="badgeText"
        class="collapse-badge"
      >{{ badgeText }}</span>
    </button>
    <div
      v-if="expanded"
      class="collapse-body"
    >
      <!-- 范围选择按钮 -->
      <div class="changed-range-picker">
      <button
        v-for="r in dateRangeOptions"
        :key="r.value"
        class="changed-range-btn"
        :class="{ active: docRange === r.value }"
        @click="switchDocRange(r.value)"
      >
        {{ r.label }}
      </button>
    </div>

    <!-- 删除记录加载失败提示（失败不再伪装成空列表） -->
    <div
      v-if="deletedLoadFailed"
      class="changed-docs-error"
      role="alert"
    >
      {{ i18n.deletedDocsLoadError }}
    </div>

    <!-- ========== 最近更新模式 ========== -->
    <template v-if="docRange === 'recent'">
      <RecentUpdatedList
        :docs="recentDocs"
        :loading="recentDocsLoading"
        :i18n="i18n"
      />
    </template>

    <!-- ========== 范围模式：柱状图 ========== -->
    <template v-else>
      <div
        v-if="docRange !== 'today' && visibleRangeStats.length > 0"
        class="range-chart-section"
      >
        <div class="range-chart-bar-group">
          <!-- 图例："新增" / "修改" / "删除" -->
          <div class="range-chart-legend">
            <span class="legend-dot new"></span>{{ i18n.todayCreated }}
            <span class="legend-dot modified"></span>{{ i18n.todayModified }}
            <span class="legend-dot deleted"></span>{{ i18n.deletedTitle }}
          </div>
          <div
            v-for="item in visibleRangeStats"
            :key="item.date"
            class="range-chart-row"
            :class="{ active: selectedChartDate === item.date }"
            @click="drillIntoDate(item.date)"
          >
            <span class="range-chart-label">{{ formatChartDate(item.date) }}</span>
            <div class="range-chart-bars">
              <div
                v-if="item.newCount > 0"
                class="range-chart-bar new"
                :style="{ width: barWidth(item.newCount) }"
              >
                {{ item.newCount }}
              </div>
              <div
                v-if="item.modifiedCount > 0"
                class="range-chart-bar modified"
                :style="{ width: barWidth(item.modifiedCount) }"
              >
                {{ item.modifiedCount }}
              </div>
              <div
                v-if="deletedCountForDate(item.date) > 0"
                class="range-chart-bar deleted"
                :style="{ width: barWidth(deletedCountForDate(item.date)) }"
              >
                {{ deletedCountForDate(item.date) }}
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 单日详情（date 模式钻取 或 today 模式） -->
      <div v-if="selectedChartDate || docRange === 'today'">
        <div
          v-if="docRange === 'today'"
          class="changed-date-picker"
        >
          <input
            type="date"
            :value="formattedDocDate"
            :max="todayDashed"
            class="changed-date-input"
            @change="onDocDateChange"
          >
          <button
            class="changed-date-today"
            :class="{ active: docChangeDate === todayDateStr }"
            @click="setDocDateToday"
          >
            <!-- 快捷按钮："今天" -->
            {{ i18n.today }}
          </button>
        </div>

        <!-- 单日变更列表（新增/修改/删除三分组） -->
        <DocChangeList
          :changed-docs="changedDocs"
          :deleted-docs="deletedDocs"
          :loading="changedDocsLoading"
          :i18n="i18n"
        />
      </div>

      <!-- 范围模式下无数据 -->
      <div
        v-if="docRange !== 'today' && !selectedChartDate && visibleRangeStats.length === 0"
        class="changed-docs-empty"
      >
        <!-- 加载中："加载中..." / 空状态："该范围无变更" -->
        {{ rangeStatsLoading ? i18n.loading : i18n.noRangeChanges }}
      </div>
    </template>

    <!-- 最近更新模式：删除记录（无柱状图可合并，以列表展示） -->
    <div
      v-if="docRange === 'recent' && rangeDeletedDocs.length > 0"
      class="changed-docs-group range-deleted-group"
    >
      <div class="changed-docs-group-title">
        <IconWrapper
          name="delete"
          :size="12"
        />
        <!-- 分组标题："删除（N）" -->
        {{ i18n.deletedTitle }}（{{ rangeDeletedDocs.length }}）
      </div>
      <div class="range-deleted-list">
        <div
          v-for="(doc, idx) in rangeDeletedDocs"
          :key="`${doc.date ?? ''}-${doc.title}-${doc.time ?? ''}-${idx}`"
          class="changed-doc-item deleted"
        >
          <span class="changed-doc-icon">
            <IconWrapper
              name="delete"
              :size="11"
            />
          </span>
          <span
            v-if="doc.date"
            class="range-deleted-date"
          >{{ doc.date }}</span>
          <!-- 文档标题（空标题显示"无标题"） -->
          <span class="changed-doc-title">{{ doc.title || i18n.untitled }}</span>
          <span
            v-if="doc.time"
            class="changed-doc-time"
          >{{ doc.time }}</span>
        </div>
      </div>
    </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type {
  getDateChangedDocs,
  getDateRangeChangeStats,
  getDeletedDocs,
  getDeletedDocsInRange,
  getRecentUpdatedDocs,
} from "../../queries/docChangeStats"
import type {
  DateChangedResult,
  DeletedDoc,
  RangeStatItem,
  RecentUpdatedDoc,
} from "../../types"
import {
  computed,
  onMounted,
  ref,
} from "vue"
import IconWrapper from "@/components/IconWrapper.vue"
import { barPct, formatYmd, getTodayStr, toDashedYmd } from "../../utils"
import DocChangeList from "./DocChangeList.vue"
import RecentUpdatedList from "./RecentUpdatedList.vue"
interface Props {
  // 查询函数签名直接从 queries 模块投影，避免手写镜像
  onGetDateChangedDocs?: typeof getDateChangedDocs
  onGetDateRangeChangeStats?: typeof getDateRangeChangeStats
  onGetRecentUpdatedDocs?: typeof getRecentUpdatedDocs
  onGetDeletedDocs?: typeof getDeletedDocs
  onGetDeletedDocsInRange?: typeof getDeletedDocsInRange
  i18n?: Record<string, any>
}

const props = withDefaults(defineProps<Props>(), {
  i18n: () => ({}),
})

const expanded = ref(true)

function toggleExpanded() {
  expanded.value = !expanded.value
}

// 单日变更分组空态（避免多处重复内联对象）
const EMPTY_CHANGED_DOCS: DateChangedResult = {
  newDocs: [],
  modifiedDocs: [],
}

const docChangeDate = ref(getTodayStr())
const changedDocs = ref<DateChangedResult>(EMPTY_CHANGED_DOCS)
const changedDocsLoading = ref(false)
const deletedDocs = ref<DeletedDoc[]>([])
const rangeDeletedDocs = ref<DeletedDoc[]>([])
/** 删除记录加载失败：用于在区块内给出可见提示，避免与「无删除」混淆 */
const deletedLoadFailed = ref(false)

type DocRangeType = 'today' | '3d' | '7d' | '1m' | '6m' | 'recent'
const docRange = ref<DocRangeType>('3d')
// 范围选项（今天/近3天/近7天/近1月/近半年/最近更新）
const dateRangeOptions = computed<Array<{ value: DocRangeType, label: string }>>(() => [
  {
    value: 'today',
    label: props.i18n.today,
  },
  {
    value: '3d',
    label: props.i18n.days3,
  },
  {
    value: '7d',
    label: props.i18n.last7Days,
  },
  {
    value: '1m',
    label: props.i18n.oneMonth,
  },
  {
    value: '6m',
    label: props.i18n.halfYear,
  },
  {
    value: 'recent',
    label: props.i18n.recentUpdatedDocs,
  },
])

const rangeStats = ref<RangeStatItem[]>([])
const rangeStatsLoading = ref(false)
const selectedChartDate = ref<string | null>(null)

// ---- 最近更新模式（分组/相对时间逻辑见 RecentUpdatedList.vue） ----
const recentDocs = ref<RecentUpdatedDoc[]>([])
const recentDocsLoading = ref(false)

// 请求时序计数：每次用户发起的加载自增，回填前比对以丢弃过期响应
let reqSeq = 0

// ---- 现有逻辑 ----

const todayDateStr = computed(() => getTodayStr())
// 日期选择器 max 需 YYYY-MM-DD 格式（date input 不接受紧凑格式）
const todayDashed = computed(() => toDashedYmd(todayDateStr.value))

const rangeLabel = computed(() => {
  if (docRange.value === 'recent') return dateRangeOptions.value.find((r) => r.value === 'recent')?.label || ''
  if (docRange.value === 'today') return formattedDocDate.value
  return dateRangeOptions.value.find((r) => r.value === docRange.value)?.label || ''
})

const rangeTotalChanges = computed(() =>
  rangeStats.value.reduce((s, i) => s + i.newCount + i.modifiedCount, 0),
)

const badgeText = computed(() => {
  if (docRange.value === 'recent') return recentDocs.value.length > 0 ? `${recentDocs.value.length}` : ''
  if (docRange.value !== 'today' && rangeStats.value.length > 0) return `${rangeTotalChanges.value}`
  if (docRange.value === 'today' && changedDocsCount.value > 0) return `${changedDocsCount.value}`
  return ''
})

const formattedDocDate = computed(() => toDashedYmd(docChangeDate.value))

const changedDocsCount = computed(() =>
  changedDocs.value.newDocs.length + changedDocs.value.modifiedDocs.length,
)

const maxBarCount = computed(() => {
  let max = 1
  for (const item of rangeStats.value) {
    max = Math.max(max, item.newCount, item.modifiedCount, deletedCountForDate(item.date))
  }
  return max
})

/** 按日期(MM/DD)聚合的删除数量，用于合并到范围柱状图 */
const deletedCountByDate = computed(() => {
  const map = new Map<string, number>()
  for (const doc of rangeDeletedDocs.value) {
    if (!doc.date) continue
    map.set(doc.date, (map.get(doc.date) || 0) + 1)
  }
  return map
})

function deletedCountForDate(dateStr: string): number {
  return deletedCountByDate.value.get(formatChartDate(dateStr)) || 0
}

/** 仅保留有新增/修改/删除的日期行（空数据日期不显示） */
const visibleRangeStats = computed(() =>
  sortByDate(rangeStats.value).filter(
    (item) => item.newCount > 0 || item.modifiedCount > 0 || deletedCountForDate(item.date) > 0,
  ),
)

function formatChartDate(dateStr: string): string {
  return `${dateStr.substring(4, 6)}/${dateStr.substring(6, 8)}`
}

function barWidth(count: number): string {
  return barPct(count, maxBarCount.value, 4)
}

function sortByDate(items: RangeStatItem[]) {
  return [...items].sort((a, b) => a.date.localeCompare(b.date))
}

async function switchDocRange(range: DocRangeType) {
  const seq = ++reqSeq
  docRange.value = range
  selectedChartDate.value = null
  changedDocs.value = EMPTY_CHANGED_DOCS
  deletedDocs.value = []
  rangeDeletedDocs.value = []
  rangeStats.value = []
  deletedLoadFailed.value = false

  if (range === 'recent') {
    await loadRecentDocs(seq)
    // 最近更新：展示最近 30 天的删除记录
    const recentStart = new Date()
    recentStart.setDate(recentStart.getDate() - 29)
    await loadRangeDeletedDocs(formatYmd(recentStart), getTodayStr(), seq)
    return
  }

  if (range === 'today') {
    loadDateChangedDocs(docChangeDate.value, seq)
    return
  }

  const today = new Date()
  const start = new Date(today)
  const endStr = getTodayStr()

  switch (range) {
    case '3d': start.setDate(today.getDate() - 2); break
    case '7d': start.setDate(today.getDate() - 6); break
    // 先置 1 再减月，避免 31 日等溢出进位（3/31 → 3/3）
    case '1m': start.setDate(1); start.setMonth(today.getMonth() - 1); break
    case '6m': start.setDate(1); start.setMonth(today.getMonth() - 6); break
  }
  const startStr = formatYmd(start)

  rangeStatsLoading.value = true
  try {
    const result = props.onGetDateRangeChangeStats
      ? await props.onGetDateRangeChangeStats(startStr, endStr)
      : []
    // 时序控制：过期响应丢弃，避免覆盖更新的范围数据
    if (seq !== reqSeq) return
    rangeStats.value = result
  } catch (e) {
    console.error("加载范围统计失败:", e)
  } finally {
    if (seq === reqSeq) rangeStatsLoading.value = false
  }

  // 若期间已有更新请求发出，跳过后续删除记录加载
  if (seq !== reqSeq) return
  await loadRangeDeletedDocs(startStr, endStr, seq)
}

async function loadRecentDocs(seq: number) {
  if (!props.onGetRecentUpdatedDocs) return
  recentDocsLoading.value = true
  try {
    const result = await props.onGetRecentUpdatedDocs(20)
    if (seq !== reqSeq) return
    recentDocs.value = result
  } catch (e) {
    console.error("加载最近更新文档失败:", e)
    if (seq === reqSeq) recentDocs.value = []
  } finally {
    if (seq === reqSeq) recentDocsLoading.value = false
  }
}

async function loadRangeDeletedDocs(startStr: string, endStr: string, seq: number) {
  if (!props.onGetDeletedDocsInRange) {
    rangeDeletedDocs.value = []
    return
  }
  try {
    const result = await props.onGetDeletedDocsInRange(startStr, endStr)
    if (seq !== reqSeq) return
    rangeDeletedDocs.value = result
    if (seq === reqSeq) deletedLoadFailed.value = false
  } catch (e) {
    console.error("加载范围删除文档失败:", e)
    if (seq === reqSeq) {
      rangeDeletedDocs.value = []
      deletedLoadFailed.value = true
    }
  }
}

async function drillIntoDate(dateStr: string) {
  const seq = ++reqSeq
  selectedChartDate.value = dateStr
  await loadDateChangedDocs(dateStr, seq)
}

async function loadDateChangedDocs(dateStr: string, seq: number) {
  if (!props.onGetDateChangedDocs) return
  changedDocsLoading.value = true
  deletedLoadFailed.value = false
  try {
    const changed = await props.onGetDateChangedDocs(dateStr)
    let deleted: DeletedDoc[] = []
    try {
      deleted = (await props.onGetDeletedDocs?.(dateStr)) ?? []
    } catch (e) {
      // 删除记录依赖内核数据历史，失败时保留新增/修改列表并单独给出提示
      console.error("加载删除文档失败:", e)
      if (seq === reqSeq) deletedLoadFailed.value = true
    }
    if (seq !== reqSeq) return
    changedDocs.value = changed
    deletedDocs.value = deleted
  } catch (error) {
    console.error("加载文档变化失败:", error)
    if (seq === reqSeq) {
      changedDocs.value = EMPTY_CHANGED_DOCS
      deletedDocs.value = []
    }
  } finally {
    if (seq === reqSeq) changedDocsLoading.value = false
  }
}

function onDocDateChange(e: Event) {
  const input = e.target as HTMLInputElement
  if (!input.value) return
  docChangeDate.value = input.value.replace(/-/g, "")
  loadDateChangedDocs(docChangeDate.value, ++reqSeq)
}

function setDocDateToday() {
  docChangeDate.value = getTodayStr()
  loadDateChangedDocs(docChangeDate.value, ++reqSeq)
}

// 首次加载：默认选中“近3天”并加载其数据
onMounted(() => {
  switchDocRange('3d')
})
</script>

<style lang="scss" scoped>
@use '../../styles/DocChangeSection.scss';
@use '../../styles/index.scss' as stats;
@use '../../styles/utilities.scss';
</style>
