<!-- 文档统计概览 - KPI 汇总 + 大小分布条 + 单列折叠分区表格 -->
<template>
  <div class="stats-overview">
    <template v-if="hasAnalyzed">
      <!-- KPI 汇总：总文档 / 健康度 / 待发布 -->
      <HeroCard
        :total-docs="stats.totalDocs"
        :health-pct="healthPct"
        :health-tooltip="healthTooltip"
        :pending-publish="stats.noPublishDocs"
        :i18n="i18n"
      />

      <Message
        v-for="notice in notices"
        :key="notice.key"
        class="stats-stale"
        :severity="notice.severity"
      >
        {{ notice.text }}
      </Message>

      <!-- 大小分布条：点击区间下钻（与「大小分布」分区行点击等价） -->
      <DistributionBar
        :segments="sizeSegments"
        :i18n="i18n"
        @select="(id) => $emit('selectCategory', id)"
      />

      <!-- 统计分区：单列可折叠，默认展开「大小分布」「更新时间」 -->
      <div class="stats-sections">
        <StatSection
          v-for="section in sections"
          :key="section.key"
          :title="section.title"
          :icon="section.icon"
          :rows="filterZeroRows(section.rows)"
          :active-id="activeFilter"
          :collapsed="isCollapsed(section.key)"
          :hint="section.hint"
          :i18n="i18n"
          @select="(id) => handleRowSelect(section.key, id)"
          @update:collapsed="(v) => setCollapsed(section.key, v)"
        />
      </div>
    </template>

    <div
      v-else
      class="stats-placeholder"
    >
      <Icon
        icon="mdi:chart-box-outline"
        :height="40"
        class="placeholder-icon"
      />
      <p>{{ i18n.clickAnalyze }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import type {
  DepthStats,
  DocI18n,
  DocStats,
  DuplicateNameGroup,
  ExtraRowKind,
  HealthSettings,
  StatSectionDef,
  StatTableRow,
} from "../../types/index"
import { QUALITY_CARDS, STAT_SECTIONS, WORD_COUNT_BIN_LABEL_KEYS } from "../../types/index"
import { Icon } from "@iconify/vue"
import {
  computed,
  ref,
} from "vue"
import Message from "@/components/Message.vue"
import { useStatsOverview } from "../../composables/useStatsOverview"
import { formatI18n, resolveI18n } from "../../utils/docI18n"
import DistributionBar from "./DistributionBar.vue"
import HeroCard from "./HeroCard.vue"
import StatSection from "./StatSection.vue"

interface Props {
  stats: DocStats
  hasAnalyzed: boolean
  /** 笔记本范围已变化，当前统计来自上次分析 */
  stale: boolean
  /** 统计存在因单次上限截断的维度 */
  partial: boolean
  /** 列表搜索筛选处于启用状态（统计不应用这些列表条件） */
  listFiltersActive: boolean
  activeFilter: string
  depthStats: DepthStats
  effectiveDuplicateGroups: DuplicateNameGroup[]
  healthSettings: HealthSettings
  /** 是否隐藏零值行（设置弹窗持久化，父级传入） */
  hideZero: boolean
  /** docAnalysis 分片 i18n（分区标题/分布标签解析） */
  i18n: DocI18n
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: "selectCategory", category: string): void
  (e: "selectBookmark", bookmark: string): void
  (e: "selectPlatform", platformId: string): void
  (e: "selectDepth", depth: number): void
}>()

const statSections = STAT_SECTIONS as readonly StatSectionDef[]

/** 文案解析（缺失时返回空串并告警，不向界面暴露键名） */
function t(key: string): string {
  return resolveI18n(props.i18n, key)
}

/** 文案解析 + 占位符替换（"{name}" 形式） */
function fill(key: string, values: Record<string, string | number>): string {
  return formatI18n(props.i18n, key, values)
}

interface StatsNotice {
  key: string
  text: string
  severity: "warn" | "info"
}

/** 统计页提示（范围过期 / 数据不完整 / 列表筛选口径说明） */
const notices = computed<StatsNotice[]>(() => {
  const list: StatsNotice[] = []
  if (props.stale) list.push({ key: "stale", text: t("reAnalyzeRequired"), severity: "warn" })
  if (props.partial) list.push({ key: "partial", text: t("statsIncomplete"), severity: "warn" })
  if (props.listFiltersActive) list.push({ key: "scope", text: t("statsScopeHint"), severity: "info" })
  return list
})

/** 分区汇总卡片 id 集（下钻分流用，模块级预计算避免每次点击重建） */
const SUMMARY_IDS_BY_SECTION = new Map(
  statSections.map((section) => [section.key, new Set(section.cards.map((card) => card.id))]),
)

/** 统计视图计算逻辑（健康度/卡片值/占比/平台分布） */
const {
  healthPct,
  healthTooltip,
  pctStr,
  toCardRows,
  platformEntries,
  avgPlatformsPerDoc,
  coveragePct,
} = useStatsOverview(props)

/** 书签分布表格行（动态统计，点击下钻该书签文档） */
const bookmarkRows = computed<StatTableRow[]>(() =>
  props.stats.bookmarkDistribution.map((item) => ({
    id: item.value,
    label: item.value || t("emptyValue"),
    count: item.count,
    pct: pctStr(item.count),
    clickable: true,
  })),
)

/** 平台分布表格行（点击下钻查看该平台已发布文档） */
const platformRows = computed<StatTableRow[]>(() =>
  platformEntries.value.map((e) => ({
    id: e.id,
    label: e.name,
    count: e.count,
    pct: pctStr(e.count),
    clickable: true,
  })),
)

/** 分区动态追加行来源注册表（extraRows 元数据 → 行生成器） */
const EXTRA_ROW_SOURCES: Record<ExtraRowKind, () => StatTableRow[]> = {
  bookmarkDistribution: () => bookmarkRows.value,
  platformDistribution: () => platformRows.value,
}

/** 分区追加行点击下钻事件注册表（extraRows 元数据 → emit 分发） */
const EXTRA_SELECT_DISPATCH: Record<ExtraRowKind, (id: string) => void> = {
  bookmarkDistribution: (id) => emit("selectBookmark", id),
  platformDistribution: (id) => emit("selectPlatform", id),
}

/** 字数分布表格行（标签按 id 映射到 i18n 键，不可下钻） */
const wordCountRows = computed<StatTableRow[]>(() =>
  props.stats.wordCountDistribution.map((item) => {
    const labelKey = WORD_COUNT_BIN_LABEL_KEYS[item.id]
    return {
      id: item.id,
      label: labelKey ? t(labelKey) : "",
      count: item.count,
      pct: pctStr(item.count),
    }
  }),
)

/** 深度分布表格行（可下钻） */
const depthRows = computed<StatTableRow[]>(() =>
  props.depthStats.depthDistribution.map((item) => ({
    id: String(item.depth),
    label: String(item.depth),
    count: item.count,
    pct: pctStr(item.count),
    clickable: true,
  })),
)

/** 分区视图模型 */
interface SectionView {
  key: string
  title: string
  icon: string
  rows: StatTableRow[]
  hint?: string
}

/** 全部统计分区（元数据分区 + 质量/字数/深度三个独立分区，单列渲染） */
const sections = computed<SectionView[]>(() => {
  const list: SectionView[] = statSections.map((section) => ({
    key: section.key,
    title: t(section.titleKey),
    icon: section.icon,
    rows: section.extraRows
      ? [...toCardRows(section.cards), ...EXTRA_ROW_SOURCES[section.extraRows]()]
      : toCardRows(section.cards),
    hint: section.key === "publish"
      ? fill("publishHint", { avg: avgPlatformsPerDoc.value, pct: coveragePct.value })
      : undefined,
  }))

  list.push({
    key: "quality",
    title: t("qualitySection"),
    icon: "mdi:clipboard-check-outline",
    rows: toCardRows(QUALITY_CARDS),
  })

  if (props.stats.wordCountDistribution.length > 0) {
    list.push({
      key: "wordCount",
      title: t("wordCountSection"),
      icon: "mdi:text-short",
      rows: wordCountRows.value,
    })
  }

  if (props.depthStats.depthDistribution.length > 0) {
    list.push({
      key: "depth",
      title: t("depthSection"),
      icon: "mdi:chart-bar",
      rows: depthRows.value,
      hint: fill("depthHint", { avg: props.depthStats.avgDepth, max: props.depthStats.maxDepth }),
    })
  }

  return list
})

/** 大小分布条分段（取自「大小分布」分区行） */
const sizeSegments = computed(() => {
  const sizeSection = sections.value.find((section) => section.key === "size")
  return sizeSection?.rows ?? []
})

/** 默认展开的分区（其余收起，仅会话内记忆） */
const expandedKeys = ref<Set<string>>(new Set(["size", "time"]))

/** 分区是否收起 */
function isCollapsed(key: string): boolean {
  return !expandedKeys.value.has(key)
}

/** 记录分区展开/收起 */
function setCollapsed(key: string, collapsed: boolean) {
  const next = new Set(expandedKeys.value)
  if (collapsed) next.delete(key)
  else next.add(key)
  expandedKeys.value = next
}

/** 表格行点击分流：分区汇总卡片行走 selectCategory，声明 extraRows 的追加行走对应专属下钻事件（id 全部由 STAT_SECTIONS 元数据推导，无硬编码） */
function handleRowSelect(sectionKey: string, id: string) {
  // 深度分布行点击 → 按具体深度下钻（id 为深度数值字符串）
  if (sectionKey === "depth") {
    emit("selectDepth", Number(id))
    return
  }
  const section = statSections.find((s) => s.key === sectionKey)
  const summaryIds = SUMMARY_IDS_BY_SECTION.get(sectionKey) ?? new Set<string>()
  if (summaryIds.has(id)) {
    emit("selectCategory", id)
    return
  }
  if (section?.extraRows) {
    EXTRA_SELECT_DISPATCH[section.extraRows](id)
    return
  }
  emit("selectCategory", id)
}

/** 隐藏零值行过滤（开关来自设置弹窗持久化） */
function filterZeroRows(rows: StatTableRow[]): StatTableRow[] {
  return props.hideZero ? rows.filter((r) => r.count > 0) : rows
}
</script>

<style lang="scss" scoped>
@use "../../styles/StatsOverview.scss";
</style>
