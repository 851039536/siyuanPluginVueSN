<!-- 全部项目占用排行（快筛按 .git 占用排序；点行/「分析该项目」下钻到单项目详细大文件分析） -->
<template>
  <section class="grcp-batch">
    <div class="grcp-batch-head">
      <span class="grcp-batch-title">{{ i18n.repoCleanBatchTitle }}</span>
      <span class="grcp-section-count">{{ rows.length }}</span>
      <!-- 运行中显示进度；结束后改为「共 X 个项目，Y 个存在超阈值大文件」 -->
      <span
        v-if="running"
        class="grcp-batch-progress"
      >{{ fmt(i18n.repoCleanBatchProgress, progress.done, progress.total) }}</span>
      <span
        v-else-if="summary.total > 0"
        class="grcp-batch-summary"
      >{{ fmt(i18n.repoCleanBatchSummary, summary.total, formatBytes(summary.gitBytes, 1)) }}</span>
      <div class="gp-grow" />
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

    <ul class="grcp-batch-list">
      <li
        v-for="(row, index) in rows"
        :key="row.projectId"
        class="grcp-batch-item"
        :class="`is-${row.status}`"
        @click="onRowClick(row)"
      >
        <div class="grcp-batch-main">
          <span class="grcp-batch-rank">{{ index + 1 }}</span>
          <span
            class="grcp-batch-name"
            :title="row.path"
          >{{ row.name }}</span>
          <span
            class="grcp-batch-status"
            :class="`is-${row.status}`"
            :title="statusTitle(row)"
          >{{ statusText(row) }}</span>
        </div>

        <div
          v-if="row.footprint || row.summary"
          class="grcp-batch-metrics"
        >
          <!-- 仓库占用：快筛口径（打包 + 松散），回答「谁最占空间」 -->
          <span
            v-if="row.footprint"
            class="grcp-batch-metric"
          >
            <span class="grcp-batch-metric-label">{{ i18n.repoCleanBatchGitSize }}</span>
            <span
              class="grcp-batch-metric-value"
              :title="footprintTitle(row)"
            >{{ formatBytes(row.footprint.gitBytes, 1) }}</span>
          </span>
          <span class="grcp-batch-metric">
            <span class="grcp-batch-metric-label">{{ i18n.repoCleanPackSize }}</span>
            <span class="grcp-batch-metric-value">{{ formatBytes(packSizeOf(row), 1) }}</span>
          </span>
          <span class="grcp-batch-metric">
            <span class="grcp-batch-metric-label">{{ i18n.repoCleanObjectCount }}</span>
            <span class="grcp-batch-metric-value">{{ objectCountOf(row) }}</span>
          </span>
          <!-- 详细体检信息（快筛行没有）：超阈值数 / 累计体积 / 最大文件 -->
          <template v-if="row.summary">
            <span class="grcp-batch-metric">
              <span class="grcp-batch-metric-label">{{ i18n.repoCleanOversized }}</span>
              <span
                class="grcp-batch-metric-value"
                :class="{ 'is-danger': row.summary.oversizedCount > 0 }"
              >{{ row.summary.oversizedCount }}</span>
            </span>
            <span class="grcp-batch-metric">
              <span class="grcp-batch-metric-label">{{ i18n.repoCleanOversizedBytes }}</span>
              <span class="grcp-batch-metric-value">{{ formatBytes(row.summary.oversizedBytes, 1) }}</span>
            </span>
            <!-- 最大文件：直接给出路径与体积（超长省略，title 保留全文） -->
            <span
              class="grcp-batch-top"
              :title="row.summary.topBlobPath"
            >
              {{ i18n.repoCleanBatchColTop }}:
              <template v-if="row.summary.topBlobPath">{{ row.summary.topBlobPath }}</template>
              <template v-else>{{ i18n.repoCleanBatchTopNone }}</template>
              <span
                v-if="row.summary.topBlobSize > 0"
                class="grcp-batch-top-size"
              >({{ formatBytes(row.summary.topBlobSize, 1) }})</span>
            </span>
          </template>
        </div>
        <div
          v-else
          class="grcp-batch-metrics"
        >
          <span
            v-if="row.error"
            class="grcp-batch-error"
            :title="row.error"
          >{{ row.error }}</span>
        </div>

        <div class="grcp-batch-actions">
          <Button
            v-if="row.status === 'ok' || row.status === 'empty'"
            variant="ghost"
            size="xsmall"
            dense
            @click.stop="emit('openProject', row.projectId)"
          >{{ row.summary ? i18n.repoCleanBatchViewProject : i18n.repoCleanBatchAnalyze }}</Button>
        </div>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
// 全部项目占用排行（纯展示：快筛/深度数据由 useRepoCleanBatch 产出，本组件只管渲染与下钻事件）
import type { RepoBatchScanRow, RepoBatchScanStatus } from "../../types"
import Button from "@/components/Button.vue"
import { formatBytes } from "@/utils/format"
import { fmtTemplate } from "../../utils/i18nFormat"

const props = defineProps<{
  i18n: Record<string, any>
  /** 已过滤 + 排序的展示行 */
  rows: RepoBatchScanRow[]
  running: boolean
  progress: { done: number, total: number }
  stale: boolean
  /** 排行汇总：total = 有数据的项目数，gitBytes = 各行占用之和 */
  summary: { total: number, gitBytes: number }
  /** 当前阈值（stale 提示文案用：结果是逐行记录的，任何一行不等于它都算过期） */
  thresholdMb: number
}>()

const emit = defineEmits<{
  /** 下钻到单项目（有本轮明细则直接展示，否则父面板重扫） */
  openProject: [projectId: string]
  cancel: []
}>()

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
  return fmt(
    String(props.i18n.repoCleanBatchFootprintTip ?? ""),
    formatBytes(row.footprint.packSize, 1),
    formatBytes(row.footprint.looseSize, 1),
  )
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
