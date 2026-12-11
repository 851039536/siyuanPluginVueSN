<!-- 全部项目敏感信息扫描排行（回答「哪些仓库有敏感信息」；一次性扫描，点行下钻） -->
<template>
  <section class="grcp-batch grcp-secret-batch">
    <div class="grcp-batch-head">
      <span class="grcp-batch-title">{{ i18n.repoCleanSecretBatchTitle }}</span>
      <span class="grcp-section-count">{{ rows.length }}</span>
      <span
        v-if="running"
        class="grcp-batch-progress"
      >{{ fmt(i18n.repoCleanSecretBatchProgress, progress.done, progress.total) }}</span>
      <span
        v-else-if="summary.total > 0"
        class="grcp-batch-summary"
      >{{ fmt(i18n.repoCleanSecretBatchSummary, summary.total, summary.affected, summary.findings) }}</span>
      <div class="gp-grow" />
      <Select
        :model-value="scope"
        class="grcp-secret-batch-scope"
        size="xsmall"
        :options="scopeOptions"
        :disabled="running"
        @change="onScopeChange"
      />
      <Button
        v-if="running"
        variant="ghost"
        size="xsmall"
        dense
        icon="close"
        @click="emit('cancel')"
      >{{ i18n.repoCleanSecretCancel }}</Button>
      <Button
        v-else
        variant="ghost"
        size="xsmall"
        dense
        icon="magnify"
        :disabled="busy"
        @click="emit('run', scope)"
      >{{ hasResult ? i18n.repoCleanSecretBatchRerun : i18n.repoCleanSecretBatchRun }}</Button>
    </div>

    <!-- 列释义：有结果时才出现（「HEAD 内」列本身只在已扫描行上渲染），空态不多一行噪音 -->
    <p
      v-if="rows.length > 0"
      class="grcp-batch-legend"
    >{{ i18n.repoCleanSecretBatchInHeadLegend }}</p>

    <p
      v-if="stale"
      class="grcp-batch-stale"
    >{{ i18n.repoCleanSecretBatchStale }}</p>

    <p
      v-if="!hasResult && !running"
      class="grcp-secret-batch-hint"
    >{{ i18n.repoCleanSecretBatchEmpty }}</p>

    <ul
      v-if="rows.length > 0"
      class="grcp-batch-list grcp-batch-list--scroll"
    >
      <li
        v-for="row in rows"
        :key="row.projectId"
        class="grcp-batch-item"
        :class="`is-${row.status}`"
        @click="onRowClick(row)"
      >
        <div class="grcp-batch-main">
          <span
            class="grcp-batch-name"
            :title="row.path"
          >{{ row.name }}</span>
          <span
            class="grcp-batch-status"
            :class="`is-${row.status}`"
          >{{ statusText(row) }}</span>
        </div>

        <div
          v-if="row.status === 'ok'"
          class="grcp-batch-metrics"
        >
          <span class="grcp-batch-metric">
            <span class="grcp-batch-metric-label">{{ i18n.repoCleanSecretBatchTotal }}</span>
            <span
              class="grcp-batch-metric-value"
              :class="{ 'is-danger': row.total > 0 }"
            >{{ row.total }}</span>
          </span>
          <span class="grcp-batch-metric">
            <span
              class="grcp-batch-metric-label"
              :title="i18n.repoCleanSecretSeverityCritical"
            >{{ i18n.repoCleanSecretBatchCritical }}</span>
            <span
              class="grcp-batch-metric-value"
              :class="{ 'is-danger': row.critical > 0 }"
            >{{ row.critical }}</span>
          </span>
          <span class="grcp-batch-metric">
            <span
              class="grcp-batch-metric-label"
              :title="i18n.repoCleanSecretSeverityHigh"
            >{{ i18n.repoCleanSecretBatchHigh }}</span>
            <span class="grcp-batch-metric-value">{{ row.high }}</span>
          </span>
          <span class="grcp-batch-metric">
            <span
              class="grcp-batch-metric-label"
              :title="i18n.repoCleanSecretSeverityMedium"
            >{{ i18n.repoCleanSecretBatchMedium }}</span>
            <span class="grcp-batch-metric-value">{{ row.medium }}</span>
          </span>
          <span class="grcp-batch-metric">
            <span class="grcp-batch-metric-label">{{ i18n.repoCleanSecretBatchInHead }}</span>
            <span
              class="grcp-batch-metric-value"
              :class="{ 'is-danger': row.inHead > 0 }"
            >{{ row.inHead }}</span>
          </span>
          <span
            v-if="row.truncated || row.limitReached || row.skippedLongLines > 0"
            class="grcp-batch-metric grcp-secret-batch-warn"
          >{{ incompleteText(row) }}</span>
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
          <span
            v-if="row.scannedAt"
            class="grcp-secret-batch-time"
          >{{ formatDate(row.scannedAt) }}</span>
          <Button
            v-if="row.status === 'ok'"
            variant="ghost"
            size="xsmall"
            dense
            @click.stop="emit('openProject', row.projectId)"
          >{{ i18n.repoCleanSecretBatchViewProject }}</Button>
        </div>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
// 全部项目敏感信息扫描排行（纯展示：状态/摘要由 useRepoSecretScanBatch 产出）
import type { SecretScanBatchStatus, SecretScanProjectSummary, SecretScanScope } from "../../types"
import { computed } from "vue"
import Button from "@/components/Button.vue"
import Select from "@/components/Select.vue"
import { formatDate } from "../../utils/format"
import { fmtTemplate } from "../../utils/i18nFormat"
import { SECRET_SCAN_RECENT_COMMITS } from "../../utils/secretScan"

const props = defineProps<{
  i18n: Record<string, any>
  rows: SecretScanProjectSummary[]
  running: boolean
  progress: { done: number, total: number }
  summary: { total: number, affected: number, findings: number }
  stale: boolean
  scope: SecretScanScope
  /** 单项目扫描/大文件体检进行中：避免同时压满本地 git 池 */
  busy: boolean
}>()

const emit = defineEmits<{
  run: [scope: SecretScanScope]
  cancel: []
  openProject: [projectId: string]
  "update:scope": [scope: SecretScanScope]
}>()

/** 状态 → 文案键（字面量表，避免动态拼接键） */
const STATUS_KEY: Record<SecretScanBatchStatus, string> = {
  pending: "repoCleanSecretBatchStatusPending",
  scanning: "repoCleanSecretBatchStatusScanning",
  ok: "repoCleanSecretBatchStatusOk",
  error: "repoCleanSecretBatchStatusError",
  canceled: "repoCleanSecretBatchStatusCanceled",
}

const hasResult = computed(() => props.rows.length > 0)

const scopeOptions = computed(() => [
  { value: "all", label: props.i18n.repoCleanSecretScopeAll },
  { value: "recent", label: fmtTemplate(props.i18n.repoCleanSecretScopeRecent, SECRET_SCAN_RECENT_COMMITS) },
])

function fmt(template: string, ...args: (string | number)[]): string {
  return fmtTemplate(template, ...args)
}

function statusText(row: SecretScanProjectSummary): string {
  return String(props.i18n[STATUS_KEY[row.status]] ?? "")
}

/** 结果不完整的原因（截断/命中上限/超长行）拼成一行 */
function incompleteText(row: SecretScanProjectSummary): string {
  const parts: string[] = []
  if (row.truncated) parts.push(props.i18n.repoCleanSecretBatchTruncated)
  if (row.limitReached) parts.push(props.i18n.repoCleanSecretBatchLimit)
  if (row.skippedLongLines > 0) parts.push(fmt(props.i18n.repoCleanSecretBatchSkippedLong, row.skippedLongLines))
  return parts.filter(Boolean).join(" · ")
}

function onScopeChange(value: string | number | boolean | null): void {
  if (value === "all" || value === "recent") emit("update:scope", value)
}

/** 只有出过结果的行可下钻 */
function onRowClick(row: SecretScanProjectSummary): void {
  if (row.status === "ok") emit("openProject", row.projectId)
}
</script>

<style lang="scss">
@use "../../styles/RepoCleanSecrets.scss";
</style>
