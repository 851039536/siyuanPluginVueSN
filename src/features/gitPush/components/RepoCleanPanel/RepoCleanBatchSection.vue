<!-- 全部项目占用排行（快筛按 .git 占用排序；点行/「分析该项目」下钻到单项目详细大文件分析） -->
<template>
  <section class="grcp-batch">
    <div class="grcp-batch-head">
      <span class="grcp-batch-title">{{ i18n.repoCleanBatchTitle }}</span>
      <span class="grcp-section-count">{{ rows.length }}</span>
      <!-- 运行中显示进度；结束后显示「共 X 个项目，合计占用 Y」 -->
      <span
        v-if="running"
        class="grcp-batch-progress"
      >{{ fmt(i18n.repoCleanBatchProgress, progress.done, progress.total) }}</span>
      <span
        v-else-if="summary.total > 0"
        class="grcp-batch-summary"
      >{{ fmt(i18n.repoCleanBatchSummary, summary.total, formatBytes(summary.gitBytes, 1)) }}</span>
      <!-- 缓存/上一轮的完成时间：快筛数据可能跨会话复用，用户需要知道它有多旧 -->
      <span
        v-if="!running && cachedAt"
        class="grcp-batch-summary"
        :title="cachedAt"
      >· {{ fmt(i18n.repoCleanLastScan, relativeTime(cachedAt, i18n)) }}</span>
      <div class="gp-grow" />
      <!-- 深度体检是低频的重操作：收进排行卡头，避免工具栏同时排两个 magnify 按钮 -->
      <Button
        v-if="!running"
        variant="ghost"
        size="xsmall"
        dense
        :disabled="busy"
        :title="i18n.repoCleanBatchDeepTip"
        @click="emit('runDeep')"
      >{{ i18n.repoCleanBatchDeepRun }}</Button>
      <Button
        v-if="running"
        variant="ghost"
        size="xsmall"
        dense
        icon="close"
        @click="emit('cancel')"
      >{{ i18n.repoCleanBatchCancel }}</Button>
    </div>

    <!-- 阈值改过：排序与「超阈值」数量都是上一轮口径，必须显式提示，不能让用户误读 -->
    <p
      v-if="stale"
      class="grcp-batch-stale"
    >{{ fmt(i18n.repoCleanBatchStale, thresholdMb) }}</p>

    <ul class="grcp-batch-list grcp-batch-list--scroll">
      <li
        v-for="(row, index) in rows"
        :key="row.projectId"
        class="grcp-batch-item grcp-batch-item--rank"
        :class="`is-${row.status}`"
        @click="onRowClick(row)"
      >
        <span class="grcp-batch-rank">{{ index + 1 }}</span>

        <div class="grcp-batch-main">
          <!-- 第一行：项目名 + 状态 + 主数值（仓库占用）。数值靠右，扫读时先看项目再看体量 -->
          <div class="grcp-batch-headline">
            <span
              class="grcp-batch-name"
              :title="row.path"
            >{{ row.name }}</span>
            <span
              class="grcp-batch-status"
              :class="`is-${row.status}`"
              :title="statusTitle(row)"
            >{{ statusText(row) }}</span>
            <span
              v-if="row.footprint"
              class="grcp-batch-size"
              :title="footprintTitle(row)"
              :aria-label="i18n.repoCleanBatchGitSize"
            >{{ formatBytes(row.footprint.gitBytes, 1) }}</span>
            <span
              v-else-if="row.summary"
              class="grcp-batch-size"
              :aria-label="i18n.repoCleanPackSize"
            >{{ formatBytes(row.summary.packSize, 1) }}</span>
          </div>

          <!-- 第二行：次要指标收成一句，避免 6 个 inline 指标在窄面板里乱换行 -->
          <p
            v-if="row.footprint || row.summary"
            class="grcp-batch-meta"
          >
            <span>{{ i18n.repoCleanPackSize }} {{ formatBytes(packSizeOf(row), 1) }}</span>
            <span>{{ i18n.repoCleanObjectCount }} {{ objectCountOf(row) }}</span>
            <span v-if="row.summary">
              {{ i18n.repoCleanOversized }} {{ row.summary.oversizedCount }}
              <span class="grcp-batch-meta-sub">· {{ i18n.repoCleanOversizedBytes }} {{ formatBytes(row.summary.oversizedBytes, 1) }}</span>
            </span>
          </p>

          <!-- 第三行：最大文件独占一行，超长省略；快筛行给一句「还没分析」的下一步提示 -->
          <p
            v-if="row.summary?.topBlobPath"
            class="grcp-batch-top"
            :title="row.summary.topBlobPath"
          >
            {{ i18n.repoCleanBatchColTop }}：{{ row.summary.topBlobPath }}
            <span
              v-if="row.summary.topBlobSize > 0"
              class="grcp-batch-top-size"
            >({{ formatBytes(row.summary.topBlobSize, 1) }})</span>
          </p>
          <p
            v-else-if="row.error"
            class="grcp-batch-error"
            :title="row.error"
          >{{ row.error }}</p>
          <p
            v-else-if="row.footprint && !row.summary"
            class="grcp-batch-hint"
          >{{ i18n.repoCleanBatchDetailHint }}</p>
        </div>

        <div class="grcp-batch-actions">
          <Button
            v-if="row.status === 'ok' || row.status === 'empty'"
            variant="ghost"
            size="xsmall"
            dense
            @click.stop="emit('openProject', row.projectId)"
          >{{ row.result ? i18n.repoCleanBatchViewProject : i18n.repoCleanBatchAnalyze }}</Button>
        </div>

        <!-- 量级条：相对榜首项目归一化，让「排行」不只靠数字表达 -->
        <div
          v-if="row.footprint || row.summary"
          class="grcp-batch-bar-wrap"
          aria-hidden="true"
        >
          <div
            class="grcp-batch-bar"
            :style="{ width: `${barPct(row)}%` }"
          />
        </div>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
// 全部项目占用排行（纯展示：快筛/深度数据由 useRepoCleanBatch 产出，本组件只管渲染与下钻事件）
import type { RepoBatchScanRow, RepoBatchScanStatus } from "../../types"
import { computed } from "vue"
import Button from "@/components/Button.vue"
import { formatBytes } from "@/utils/format"
import { relativeTime } from "../../utils"
import { batchRowSpace } from "../../utils/repoClean"
import { fmtTemplate } from "../../utils/i18nFormat"

const props = defineProps<{
  i18n: Record<string, any>
  /** 已过滤 + 排序的展示行 */
  rows: RepoBatchScanRow[]
  running: boolean
  progress: { done: number, total: number }
  stale: boolean
  /** 排行汇总：total = 有数据的项目数，gitBytes = 去重后的占用合计（共享对象库只计一次） */
  summary: { total: number, gitBytes: number }
  /** 本轮/缓存的完成时间（ISO；空串 = 无结果），用于展示快筛数据时效 */
  cachedAt: string
  /** 当前阈值（stale 提示文案用：结果是逐行记录的，任何一行不等于它都算过期） */
  thresholdMb: number
  /** 其他扫描/复核进行中：深度体检入口禁用，避免并发压满本地 git 池 */
  busy: boolean
}>()

const emit = defineEmits<{
  /** 下钻到单项目（有本轮明细则直接展示，否则父面板重扫） */
  openProject: [projectId: string]
  /** 全部项目深度体检（完整对象扫描，较慢） */
  runDeep: []
  cancel: []
}>()

/** 榜首占用（量级条分母） */
const maxSpace = computed(() => props.rows.reduce((max, row) => Math.max(max, batchRowSpace(row)), 0))

/** 量级条宽度：相对榜首归一化，非零保底 2% 可见 */
function barPct(row: RepoBatchScanRow): number {
  const size = batchRowSpace(row)
  return maxSpace.value > 0 && size > 0 ? Math.max(2, (size / maxSpace.value) * 100) : 0
}

/** 同一公共对象库被多少项目共享（>1 时合计只计一次，悬停提示里说明） */
const sharedCountByDir = computed(() => {
  const counts = new Map<string, number>()
  for (const row of props.rows) {
    if (!row.commonDir) continue
    counts.set(row.commonDir, (counts.get(row.commonDir) ?? 0) + 1)
  }
  return counts
})

/**
 * 状态 → i18n 键（写成字面量表而不是 `repoCleanBatchStatus${cap}` 拼接：
 * 拼接键在 i18nCoverage 里必须进白名单，字面量写法更不容易腐烂）。
 */
const STATUS_KEY: Record<RepoBatchScanStatus, string> = {
  pending: "repoCleanBatchStatusPending",
  scanning: "repoCleanBatchStatusScanning",
  ok: "repoCleanBatchStatusOk",
  empty: "repoCleanBatchStatusEmpty",
  error: "repoCleanBatchStatusError",
  canceled: "repoCleanBatchStatusCanceled",
}

/** i18n 模板填充（{0}/{1} 占位） */
function fmt(template: string, ...args: (string | number)[]): string {
  return fmtTemplate(template, ...args)
}

function statusText(row: RepoBatchScanRow): string {
  // 同为 ok：只有 footprint（快筛）与带 summary（详细体检）是两种完成度，不能都叫「已体检」
  if (row.status === "ok" && !row.summary) {
    return String(props.i18n.repoCleanBatchStatusQuick ?? "")
  }
  return String(props.i18n[STATUS_KEY[row.status]] ?? "")
}

/** 打包体积：优先快筛字段（同口径），旧缓存/深度行回退 summary */
function packSizeOf(row: RepoBatchScanRow): number {
  return row.footprint?.packSize ?? row.summary?.packSize ?? 0
}

/** 对象总数：同上 */
function objectCountOf(row: RepoBatchScanRow): number {
  return row.footprint?.objectCount ?? row.summary?.objectCount ?? 0
}

/** 「仓库占用」悬停：把总占用拆成打包 + 松散，避免与只含 pack 的「打包体积」混淆 */
function footprintTitle(row: RepoBatchScanRow): string {
  if (!row.footprint) return ""
  const base = fmt(
    String(props.i18n.repoCleanBatchFootprintTip ?? ""),
    formatBytes(row.footprint.packSize, 1),
    formatBytes(row.footprint.looseSize, 1),
  )
  const shared = row.commonDir ? sharedCountByDir.value.get(row.commonDir) ?? 0 : 0
  if (shared <= 1) return base
  return `${base}\n${fmt(String(props.i18n.repoCleanBatchSharedStoreTip ?? ""), shared - 1)}`
}

/** 状态悬停说明：只给「无可达对象」这个术语补一句，其余状态文案自明 */
function statusTitle(row: RepoBatchScanRow): string {
  return row.status === "empty" ? String(props.i18n.repoCleanBatchStatusEmptyTip ?? "") : ""
}

/** 只有出过结果的行可下钻（失败/取消行点开没有意义） */
function onRowClick(row: RepoBatchScanRow): void {
  if (row.status === "ok" || row.status === "empty") emit("openProject", row.projectId)
}
</script>
