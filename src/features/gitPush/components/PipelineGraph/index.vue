<!-- 流水线关系图：静态阶段网络 + 运行中操作实时高亮（只展示真实阶段，不伪造进度） -->
<template>
  <div class="gpg-panel">
    <header class="gpg-head">
      <div class="gpg-title">
        <Icon
          icon="mdi:graph-outline"
          height="14"
        />
        <span>{{ i18n.pipelineGraphView }}</span>
      </div>
      <p class="gpg-hint">
        {{ i18n.pipelineGraphHint }}
      </p>
    </header>

    <PipelineGraphCanvas
      :layout="layout"
      :live="live"
      :history="history"
      :failures="failures"
      :playback-key="replayKey"
      :i18n="i18n"
      :entry-labels="entryLabels"
      :highlight="effectiveHighlight"
      :selected-key="selectedNodeKey"
      @hover-node="onHoverEntries"
      @select-node="onSelectNode"
    />

    <section
      v-if="selectedNode"
      class="gpg-detail"
    >
      <div class="gpg-detail-head">
        <span class="gpg-detail-title">{{ stageLabel(selectedNode.key) }}</span>
        <span
          class="gpg-detail-status"
          :class="`is-${selectedStageStatus}`"
        >{{ nodeSummary(selectedNode.key) }}</span>
        <button
          type="button"
          class="gpg-detail-close"
          :aria-label="i18n.pipelineGraphClose"
          @click="selectedNodeKey = null"
        >
          ×
        </button>
      </div>
      <div
        v-if="selectedFailure"
        class="gpg-detail-fail"
      >
        <div class="gpg-detail-row">
          <span class="gpg-detail-label">{{ i18n.pipelineGraphDiagTitle }}</span>
          <span class="gpg-fail-title">{{ selectedDiagnosis?.title }}</span>
        </div>
        <p
          v-if="selectedDiagnosis?.hint"
          class="gpg-doc-hint"
        >
          {{ selectedDiagnosis.hint }}
        </p>
        <div class="gpg-doc-row">
          <span class="gpg-detail-label">{{ i18n.pipelineGraphDiagRaw }}</span>
          <code class="gpg-doc-code">{{ selectedFailure.detail || i18n.pipelineGraphNoErrorOutput }}</code>
        </div>
        <button
          v-if="selectedRemediation"
          type="button"
          class="gpg-clear gpg-fail-action"
          @click="handleFailureAction"
        >
          {{ i18n.pipelineGraphHandleFailure ?? "去处理" }}
        </button>
      </div>
      <div
        v-if="stageDoc"
        class="gpg-detail-doc"
      >
        <p class="gpg-doc-what">
          {{ stageDoc.what }}
        </p>
        <div
          v-if="stageDoc.cmd"
          class="gpg-doc-row"
        >
          <span class="gpg-detail-label">{{ i18n.pipelineGraphDocCmd }}</span>
          <code class="gpg-doc-code">{{ stageDoc.cmd }}</code>
        </div>
        <div
          v-if="stageDoc.pitfall"
          class="gpg-doc-row"
        >
          <span class="gpg-detail-label">{{ i18n.pipelineGraphDocPitfall }}</span>
          <span class="gpg-doc-text">{{ stageDoc.pitfall }}</span>
        </div>
      </div>
      <div class="gpg-detail-row">
        <span class="gpg-detail-label">{{ i18n.pipelineGraphDetailOps }} · {{ selectedNode.entries.length }}</span>
        <div class="gpg-detail-ops">
          <span
            v-for="entryId in selectedNode.entries"
            :key="entryId"
            class="gpg-detail-op"
            :class="`gpg-detail-op--${viewOf(entryId)?.status ?? 'pending'}`"
          >
            <span
              class="gpg-chip-dot"
              :class="`gpg-status-dot--${viewOf(entryId)?.status ?? 'pending'}`"
              aria-hidden="true"
            />
            {{ entryLabels[entryId] }}<template v-if="viewOf(entryId)?.stageText"> · {{ viewOf(entryId)?.stageText }}</template><template v-else-if="lastStageText(entryId)"> · {{ lastStageText(entryId) }}</template>
          </span>
        </div>
      </div>
      <div
        v-if="selectedStage && (selectedStage.detail || selectedStage.status === 'running')"
        class="gpg-detail-output"
      >
        <span class="gpg-detail-label">{{ i18n.pipelineGraphDetailOutput }}</span>
        <code :title="selectedStage.detail">{{ selectedStage.detail || i18n.pipelineGraphNoOutput }}</code>
      </div>
    </section>

    <div class="gpg-info-row">
      <p
        class="gpg-info"
        aria-live="polite"
      >
        {{ infoText }}
      </p>
      <button
        v-if="lockedEntries.length > 0"
        type="button"
        class="gpg-clear"
        @click="clearLocks"
      >
        {{ clearLockText }}
      </button>
    </div>

    <!-- 最近运行时间线：甘特对比 + 逐阶段回放（回放只在画布高亮，不改选中） -->
    <PipelineTimeline
      :i18n="i18n"
      :history="history"
      :highlight="effectiveHighlight"
      @replay="onReplay"
      @select-node="onSelectNode"
    />

    <section
      class="gpg-legend"
      :aria-label="i18n.pipelineGraphView"
    >
      <div
        v-for="group in legendGroups"
        :key="group.category"
        class="gpg-legend-group"
      >
        <h4 class="gpg-legend-title">
          {{ i18n[group.labelKey] }}
        </h4>
        <div class="gpg-legend-items">
          <button
            v-for="entry in group.entries"
            :key="entry.id"
            type="button"
            class="gpg-chip"
            :class="[
              `gpg-chip--${viewOf(entry.id)?.status ?? 'pending'}`,
              {
                'is-locked': lockedEntries.includes(entry.id),
                'is-hovered': hoveredEntries.includes(entry.id),
              },
            ]"
            @click="toggleLock(entry.id)"
            @mouseenter="onHoverEntries([entry.id])"
            @mouseleave="onHoverEntries([])"
            @focus="onHoverEntries([entry.id])"
            @blur="onHoverEntries([])"
          >
            <span
              class="gpg-chip-dot"
              aria-hidden="true"
            />
            <span class="gpg-chip-label">{{ entryLabels[entry.id] }}</span>
            <span
              v-if="viewOf(entry.id)?.stageText"
              class="gpg-chip-stage"
            >{{ viewOf(entry.id)?.stageText }}</span>
            <span
              v-if="viewOf(entry.id)?.failure"
              class="gpg-chip-fail"
              :title="viewOf(entry.id)?.failureTitle"
            >!</span>
            <span
              v-if="viewOf(entry.id)?.totalText"
              class="gpg-chip-total"
              :title="viewOf(entry.id)?.totalTitle"
            >{{ viewOf(entry.id)?.totalText }}</span>
            <span
              v-if="(viewOf(entry.id)?.laneCount ?? 0) > 1"
              class="gpg-chip-count"
            >×{{ viewOf(entry.id)?.laneCount }}</span>
          </button>
        </div>
      </div>
    </section>

    <div class="gpg-status-legend">
      <span
        v-for="status in STATUS_LEGEND"
        :key="status"
        class="gpg-status-item"
      >
        <span
          class="gpg-status-dot"
          :class="`gpg-status-dot--${status}`"
          aria-hidden="true"
        />
        {{ i18n[STATUS_LABEL_KEY[status]] }}
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import type {
  OpFailureInfo,
  OpFailureMap,
  OpPipelineLane,
  PipelineStageHistory,
  PipelineStageKey,
  PipelineStatus,
} from "../../types/pipeline"
import { Icon } from "@iconify/vue"
import { computed, ref } from "vue"
import { fmtTemplate } from "../../utils/i18nFormat"
import { elapsedSeconds, PIPELINE_STAGE_LABEL_KEY } from "../../utils/opPipeline"
import { diagnosePipelineFailure } from "../../utils/pipelineDiagnosis"
import { remediationForFailure } from "../../utils/pipelineRemediation"
import {
  buildPipelineGraphLive,
  type EntryLive,
  entryLastFailure,
  entryLastTotal,
  formatDuration,
  GRAPH_CATEGORY_LABEL_KEY,
  GRAPH_CATEGORY_ORDER,
  nodeLastDuration,
  nodeLastFailure,
  PIPELINE_GRAPH_ENTRIES,
  PIPELINE_GRAPH_LAYOUT,
} from "../../utils/pipelineGraph"
import { resolveStageDoc } from "../../utils/stageDocs"
import { usePipelineNow } from "../../composables/usePipelineClock"
import PipelineGraphCanvas from "./PipelineGraphCanvas.vue"
import PipelineTimeline from "./PipelineTimeline.vue"

const props = defineProps<{
  i18n: Record<string, any>
  /** 全量可见 lane（项目 lane + 全局 lane），由面板统一传入 */
  lanes: OpPipelineLane[]
  /** 计划签名 → 最近一次成功耗时（lane 清理后仍保留） */
  history: PipelineStageHistory
  /** 计划签名 → 最近一次失败（成功一次即清除） */
  failures: OpFailureMap
}>()

const emit = defineEmits<{
  locateFailure: [failure: OpFailureInfo]
}>()

const layout = PIPELINE_GRAPH_LAYOUT

const live = computed(() => buildPipelineGraphLive(props.lanes))

/** 只在本页确有运行中入口时订阅共享时钟；历史徽标不依赖 now */
const now = usePipelineNow(() =>
  [...live.value.entries.values()].some((entry) => entry.status === "running"),
)

/** 当前悬停的入口 id（节点悬停可同时高亮多个入口，离开即清空） */
const hoveredEntries = ref<string[]>([])
/** 常驻锁定的入口 id：点击图例切换，可多选叠加，锁定期间优先于悬停高亮 */
const lockedEntries = ref<string[]>([])
/** 展开详情的阶段节点 */
const selectedNodeKey = ref<PipelineStageKey | null>(null)
/** 时间线回放当前阶段：只高亮画布节点，不打开详情 */
const replayKey = ref<PipelineStageKey | null>(null)

/** 实际高亮集合：有锁定看锁定，否则跟随悬停 */
const effectiveHighlight = computed(() =>
  lockedEntries.value.length > 0 ? lockedEntries.value : hoveredEntries.value,
)

const selectedNode = computed(() =>
  selectedNodeKey.value ? layout.nodeByKey.get(selectedNodeKey.value) ?? null : null,
)

const selectedStage = computed(() =>
  selectedNodeKey.value ? live.value.stages.get(selectedNodeKey.value) : undefined,
)

/** 选中阶段的「是什么 / 对应命令 / 常见问题」教学卡 */
const stageDoc = computed(() =>
  selectedNodeKey.value ? resolveStageDoc(selectedNodeKey.value, props.i18n) : null,
)

/** 选中节点所属入口的最近一次失败；归属判定与耗时徽标一致 */
const selectedFailure = computed<OpFailureInfo | undefined>(() =>
  selectedNode.value
    ? nodeLastFailure(selectedNode.value, effectiveHighlight.value, props.failures)
    : undefined,
)

const selectedDiagnosis = computed(() =>
  selectedFailure.value
    ? diagnosePipelineFailure(selectedFailure.value.detail, props.i18n)
    : null,
)

/** 只有已有明确处理入口的失败才显示跳转按钮，未知入口不给假动作 */
const selectedRemediation = computed(() =>
  selectedFailure.value ? remediationForFailure(selectedFailure.value) : undefined,
)

const selectedStageStatus = computed<PipelineStatus>(() => selectedStage.value?.status ?? "pending")

/** 信息条优先跟随悬停，其次展示锁定集合，避免锁定后悬停无反馈 */
const infoEntries = computed(() =>
  hoveredEntries.value.length > 0 ? hoveredEntries.value : lockedEntries.value,
)

const clearLockText = computed(() =>
  fmtTemplate(props.i18n.pipelineGraphClearLock as string, lockedEntries.value.length),
)

const entryLabels = computed<Record<string, string>>(() => {
  const labels: Record<string, string> = {}
  for (const entry of PIPELINE_GRAPH_ENTRIES) {
    labels[entry.id] = props.i18n[entry.labelKey] ?? entry.id
  }
  return labels
})

const legendGroups = GRAPH_CATEGORY_ORDER.map((category) => ({
  category,
  labelKey: GRAPH_CATEGORY_LABEL_KEY[category],
  entries: PIPELINE_GRAPH_ENTRIES.filter((entry) => entry.category === category),
}))

const STATUS_LABEL_KEY: Record<PipelineStatus, string> = {
  pending: "pipelineGraphStatusPending",
  running: "pipelineGraphStatusRunning",
  done: "pipelineGraphStatusDone",
  skipped: "pipelineGraphStatusSkipped",
  fail: "pipelineGraphStatusFail",
  canceled: "pipelineGraphStatusCanceled",
}

const STATUS_LEGEND: readonly PipelineStatus[] = [
  "pending", "running", "done", "skipped", "fail", "canceled",
]

function onHoverEntries(entryIds: string[]): void {
  hoveredEntries.value = entryIds
}

function onSelectNode(key: PipelineStageKey | null): void {
  selectedNodeKey.value = key
}

function onReplay(key: PipelineStageKey | null): void {
  replayKey.value = key
}

function handleFailureAction(): void {
  if (selectedFailure.value && selectedRemediation.value) {
    emit("locateFailure", selectedFailure.value)
  }
}

/** 点击图例 chip：锁定 / 解锁该入口路径（可多选叠加） */
function toggleLock(entryId: string): void {
  lockedEntries.value = lockedEntries.value.includes(entryId)
    ? lockedEntries.value.filter((id) => id !== entryId)
    : [...lockedEntries.value, entryId]
}

function clearLocks(): void {
  lockedEntries.value = []
}

function stageLabel(key: PipelineStageKey): string {
  return props.i18n[PIPELINE_STAGE_LABEL_KEY[key]] ?? props.i18n.pipelineGraphUnknown ?? key
}

function statusLabel(status: PipelineStatus): string {
  return props.i18n[STATUS_LABEL_KEY[status]] ?? status
}

/** 运行中入口的阶段摘要：阶段名 + 真实百分比（未上报不显示）+ 阶段耗时 */
function entryStageText(item: EntryLive | undefined): string {
  if (!item || item.status !== "running" || !item.stageKey) return ""
  const percent = item.percent !== undefined ? ` ${item.percent}%` : ""
  const elapsed = item.stageStartedAt
    ? ` ${elapsedSeconds(item.stageStartedAt, undefined, now.value)}s`
    : ""
  return `${stageLabel(item.stageKey)}${percent}${elapsed}`
}

interface EntryView {
  readonly status: PipelineStatus
  readonly laneCount: number
  readonly stageText: string
  readonly failure?: OpFailureInfo
  readonly failureReason: string
  readonly failureTitle: string
  readonly totalText: string
  readonly totalTitle: string
}

/**
 * 图例每项的统一视图：状态、失败诊断和上次耗时只在依赖变化时算一次，
 * 避免模板中同一个 chip 的 class / 标签 / title 各自重扫失败表。
 */
const entryViews = computed(() => {
  const views = new Map<string, EntryView>()
  for (const entry of PIPELINE_GRAPH_ENTRIES) {
    const item = live.value.entries.get(entry.id)
    const status = item?.status ?? "pending"
    const failure = entryLastFailure(entry.id, props.failures)
    const failureReason = failure
      ? diagnosePipelineFailure(failure.detail, props.i18n)?.title ?? ""
      : ""
    const totalMs = status === "running" || failure
      ? undefined
      : entryLastTotal(entry.id, props.history)
    const totalText = totalMs === undefined ? "" : formatDuration(totalMs)
    views.set(entry.id, {
      status,
      laneCount: item?.laneCount ?? 0,
      stageText: entryStageText(item),
      failure,
      failureReason,
      failureTitle: failure
        ? fmtTemplate(props.i18n.pipelineGraphLastFailure as string, failureReason)
        : "",
      totalText,
      totalTitle: totalMs === undefined
        ? ""
        : fmtTemplate(props.i18n.pipelineGraphLastTotal as string, totalText),
    })
  }
  return views
})

function viewOf(entryId: string): EntryView | undefined {
  return entryViews.value.get(entryId)
}

/** 选中节点在某入口下的「上次此阶段耗时」 */
function lastStageText(entryId: string): string {
  const node = selectedNode.value
  if (!node) return ""
  const ms = nodeLastDuration(node, [entryId], props.history)
  return ms === undefined ? "" : formatDuration(ms)
}

/** 阶段摘要：状态 + 真实百分比（若有）+ 阶段耗时 + 停滞提示 */
function nodeSummary(key: PipelineStageKey): string {
  const stage = live.value.stages.get(key)
  if (!stage) return statusLabel("pending")
  const percent = stage.percent !== undefined ? ` ${stage.percent}%` : ""
  const elapsed = stage.status === "running" && stage.startedAt
    ? ` · ${elapsedSeconds(stage.startedAt, undefined, now.value)}s`
    : ""
  const stalled = stage.status === "running" && stage.stalled
    ? ` · ${props.i18n.opStageStillWorking ?? "仍在处理"}`
    : ""
  return `${statusLabel(stage.status)}${percent}${elapsed}${stalled}`
}

const infoText = computed(() => {
  const ids = infoEntries.value
  if (ids.length === 0) return ""
  const names = ids.map((id) => {
    const label = entryLabels.value[id] ?? id
    const item = live.value.entries.get(id)
    if (!item) {
      const view = viewOf(id)
      if (view?.failure) {
        const reason = view.failureReason || (props.i18n.pipelineGraphNodeFailed as string)
        const last = fmtTemplate(props.i18n.pipelineGraphLastFailure as string, reason)
        return `${label}（${last}）`
      }
      if (!view?.totalText) return label
      const last = fmtTemplate(props.i18n.pipelineGraphLastRun as string, view.totalText)
      return `${label}（${last}）`
    }
    const summary = item.status === "running" ? viewOf(id)?.stageText ?? "" : statusLabel(item.status)
    return summary ? `${label}（${summary}）` : label
  })
  return fmtTemplate(props.i18n.pipelineGraphNodeOps as string, names.join(" / "))
})
</script>

<style lang="scss">
@use "../../styles/PipelineGraph.scss";
</style>
