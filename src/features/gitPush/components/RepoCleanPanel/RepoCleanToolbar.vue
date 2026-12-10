<!-- gitPush 仓库清理顶部操作条（项目上下文 + 阈值 + 体检/历史清理两个主操作 + 状态与概要） -->
<template>
  <div class="grcp-toolbar">
    <!-- 第一行：项目 / 阈值 / 主操作。项目是整屏数据的上下文，故固定在最左；主操作靠右固定。 -->
    <div class="grcp-toolbar-row">
      <!-- 项目选择下拉（单选；项目多时可输入搜索） -->
      <Select
        :model-value="projectId"
        class="grcp-project-select"
        size="xsmall"
        :options="projectOptions"
        :placeholder="i18n.ruleCheckSelectProject"
        :max-height="200"
        :filterable="projects.length >= 10"
        :filter-placeholder="i18n.searchPlaceholder"
        :disabled="scanning || batchRunning || pruning"
        @change="onProjectChange"
      />
      <!-- 打开项目目录：紧贴项目选择（对当前项目生效），系统文件管理器打开，不影响扫描读写 -->
      <Button
        variant="ghost"
        size="xsmall"
        dense
        icon="folderOpen"
        :title="i18n.repoCleanOpenProjectFolder"
        :aria-label="i18n.repoCleanOpenProjectFolder"
        @click="emit('openFolder')"
      />
      <!-- 大文件阈值选择（tooltip："扫描大于该体积的文件"；仅大文件体检使用） -->
      <Select
        v-if="tab === 'blobs'"
        :model-value="thresholdMb"
        class="grcp-threshold-select"
        size="xsmall"
        :options="thresholdOptions"
        :title="i18n.repoCleanThresholdTitle"
        :disabled="scanning || batchRunning || pruning"
        @change="onThresholdChange"
      />
      <!-- 扫描前自动校验远程（默认关）：开启后单项目大文件体检与敏感扫描都先 fetch --prune。
           title 挂在容器上：Checkbox 没有 title prop，禁用时悬停仍要能解释开关含义。 -->
      <span
        class="grcp-auto-prune"
        :title="i18n.repoCleanAutoPruneTip"
      >
        <Checkbox
          binary
          size="xsmall"
          :model-value="autoPruneRemote"
          :label="i18n.repoCleanAutoPrune"
          :disabled="scanning || batchRunning || pruning"
          @update:model-value="emit('updateAutoPrune', !!$event)"
        />
      </span>
      <!-- 主操作：单项目体检 + 全部项目快筛/深度体检（仅大文件 Tab）+ 历史清理（主色）。
           原实现把清理入口放在页面最底部，滚动列表时就看不见；这里是全视图唯一 CTA。 -->
      <div class="grcp-toolbar-actions">
        <!-- 刷新远程（单个项目）：fetch --prune 当前项目的全部远程，让体检的「远程引用」与
             清理前的新鲜度判断都基于最新跟踪引用；全部项目体检/批量敏感扫描仍保持纯离线。 -->
        <Button
          variant="ghost"
          size="xsmall"
          dense
          :icon="pruning ? 'loading' : 'refresh'"
          :loading="pruning"
          :disabled="scanning || batchRunning || pruning"
          :title="i18n.repoCleanRefreshRemoteTip"
          @click="emit('refreshRemotes')"
        >{{ i18n.repoCleanRefreshRemote }}</Button>
        <!-- 按钮文案："开始体检"/"重新体检"（扫描中走共享 Button 的 loading 态保宽；
             图标用已注册的 magnify（体检=扫描分析），原 mdi:broom 未登记在 IconKey 中） -->
        <Button
          v-if="tab === 'blobs'"
          variant="ghost"
          size="xsmall"
          dense
          :icon="scanning ? 'loading' : 'magnify'"
          :loading="scanning"
          :disabled="scanning || batchRunning || pruning"
          @click="emit('runScan')"
        >{{ scanned ? i18n.auditRerun : i18n.repoCleanRun }}</Button>
        <!-- 全部项目快筛：每个仓库只读一条 count-objects，按 .git 占用排序（与单项目扫描互斥） -->
        <Button
          v-if="tab === 'blobs'"
          variant="ghost"
          size="xsmall"
          dense
          icon="magnify"
          :loading="batchRunning && batchMode === 'quick'"
          :disabled="scanning || batchRunning || pruning"
          :title="i18n.repoCleanBatchQuickTip"
          @click="emit('runAll')"
        >{{ batchRunning && batchMode === 'quick' ? i18n.repoCleanBatchRunning : i18n.repoCleanBatchRun }}</Button>
        <!-- 深度体检全部：保留原有完整对象扫描，一次列出所有项目的超阈值大文件（较慢） -->
        <Button
          v-if="tab === 'blobs'"
          variant="ghost"
          size="xsmall"
          dense
          icon="magnify"
          :loading="batchRunning && batchMode === 'deep'"
          :disabled="scanning || batchRunning || pruning"
          :title="i18n.repoCleanBatchDeepTip"
          @click="emit('runDeep')"
        >{{ batchRunning && batchMode === 'deep' ? i18n.repoCleanBatchRunning : i18n.repoCleanBatchDeepRun }}</Button>
        <Button
          variant="primary"
          size="xsmall"
          dense
          icon="databaseRemoveOutline"
          :disabled="scanning || batchRunning || pruning"
          @click="emit('openWizard')"
        >{{ i18n.bfgOpenWizard }}</Button>
        <!-- 历史清理的风险说明：原来占右栏一整列，改为按钮弹出，把宽度还给结果列表 -->
        <HelpPopover
          :i18n="i18n"
          :title="i18n.bfgTitle"
          :items="bfgHelpItems"
          :trigger-title="i18n.repoCleanBfgHelpTitle"
          placement="down"
          align="right"
        />
      </div>
    </div>

    <!-- 第二行：状态文案 + 已体检时的关键数字（不必再滚到指标卡才能确认扫的是哪个仓库） -->
    <div class="grcp-toolbar-row">
      <span class="grcp-status">{{ statusText }}</span>
      <span
        v-if="tab === 'blobs' && result"
        class="grcp-metrics"
      >
        <span class="grcp-metric">
          <span class="grcp-metric-label">{{ i18n.repoCleanPackSize }}</span>
          <span class="grcp-metric-value">{{ formatBytes(result.packSize, 1) }}</span>
        </span>
        <span class="grcp-metric">
          <span class="grcp-metric-label">{{ i18n.repoCleanOversized }}</span>
          <span
            class="grcp-metric-value"
            :class="{ 'is-danger': result.oversizedCount > 0 }"
          >{{ result.oversizedCount }}</span>
        </span>
        <span class="grcp-metric">
          <span class="grcp-metric-label">{{ i18n.repoCleanOversizedBytes }}</span>
          <span class="grcp-metric-value">{{ formatBytes(result.oversizedBytes, 1) }}</span>
        </span>
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
// gitPush 仓库清理顶部操作条（项目选择 + 阈值 + 体检/清理主操作 + 状态与概要）
import type { GitProject, RepoScanResult, SecretScanProgress } from "../../types"
import { computed } from "vue"
import Button from "@/components/Button.vue"
import Checkbox from "@/components/Checkbox.vue"
import Select from "@/components/Select.vue"
import HelpPopover from "../common/HelpPopover.vue"
import { formatBytes } from "@/utils/format"
import { relativeTime } from "../../utils"
import { fmtTemplate } from "../../utils/i18nFormat"
import { thresholdOptionsOf } from "../../utils/repoClean"

const props = defineProps<{
  i18n: Record<string, any>
  /** 当前体检类型：大文件控件只在 blobs 下渲染 */
  tab: "blobs" | "secrets"
  /** 项目列表（供下拉选择） */
  projects: GitProject[]
  /** 当前选中的项目 ID */
  projectId: string
  /** 大文件阈值（MB） */
  thresholdMb: number
  scanning: boolean
  /** 是否已跑过一次体检（成功或失败都算） */
  scanned: boolean
  /** 体检结果（null = 未扫描或扫描失败；用于第二行概要数字） */
  result: RepoScanResult | null
  /** 全部项目体检是否在跑（与单项目扫描互斥） */
  batchRunning: boolean
  /** 全部项目体检的模式：按钮 loading 只落在实际运行的那个入口上 */
  batchMode: "quick" | "deep"
  /** 全部项目体检进度（已处理 / 总数） */
  batchProgress: { done: number, total: number }
  /** 远端引用复核（fetch --prune）进行中：期间禁用项目/阈值切换与扫描入口 */
  pruning: boolean
  /** 扫描前是否自动 fetch --prune 全部远程（持久化偏好，仅单项目扫描生效） */
  autoPruneRemote: boolean
  /** 敏感信息扫描进行中（面板可能切走，状态行仍需可见） */
  secretScanning: boolean
  /** 敏感信息扫描进度 */
  secretProgress: SecretScanProgress
  /** 敏感信息上次扫描时间（ISO；空串 = 未扫描） */
  secretScannedAt: string
}>()

const emit = defineEmits<{
  runScan: []
  /** 全部项目快筛（每条 count-objects） */
  runAll: []
  /** 全部项目深度体检（完整对象扫描，较慢） */
  runDeep: []
  /** 对当前项目（单个）的全部远程执行 fetch --prune */
  refreshRemotes: []
  /** 在系统文件管理器中打开当前项目目录 */
  openFolder: []
  updateProject: [projectId: string]
  updateThreshold: [mb: number]
  updateAutoPrune: [value: boolean]
  openWizard: []
}>()

/** 项目下拉选项 */
const projectOptions = computed(() =>
  props.projects.map((p) => ({ value: p.id, label: p.name })),
)

/** 阈值下拉选项（"≥ 10 MB"；持久化值不在档位内时由 thresholdOptionsOf 补一项） */
const thresholdOptions = computed(() =>
  thresholdOptionsOf(props.thresholdMb).map((mb) => ({ value: mb, label: `≥ ${mb} MB` })),
)

/** 历史清理风险说明（与清理向导共用同一组文案，避免两套说法） */
const bfgHelpItems = computed(() => [
  { icon: "mdi:alert-circle-outline", text: String(props.i18n.bfgWarnDestructive ?? "") },
  { icon: "mdi:shield-lock-outline", text: String(props.i18n.bfgWarnHeadProtected ?? "") },
  { icon: "mdi:cloud-upload-outline", text: String(props.i18n.bfgWarnForcePushAfter ?? "") },
])

/**
 * 状态文案（按当前 Tab 与任务优先级）：
 * 大文件扫描中 / 远程复核中 / 敏感扫描中 / 上次扫描相对时间 / 扫描失败 / 未扫描。
 * 敏感扫描在隐藏 Tab 里跑时也必须可见，否则用户会把禁用按钮当成故障。
 */
const statusText = computed(() => {
  if (props.batchRunning) {
    return fmtTemplate(props.i18n.repoCleanBatchProgress, props.batchProgress.done, props.batchProgress.total)
  }
  if (props.scanning) return props.i18n.repoCleanScanning
  if (props.pruning) return props.i18n.repoCleanPruning
  if (props.secretScanning) {
    if (props.secretProgress.phase === "count") return props.i18n.repoCleanSecretPreparing
    if (props.secretProgress.phase === "head") return props.i18n.repoCleanSecretHeadCheck
    return fmtTemplate(
      props.i18n.repoCleanSecretProgress,
      props.secretProgress.scannedCommits,
      props.secretProgress.totalCommits,
      props.secretProgress.findings,
    )
  }
  if (props.tab === "secrets") {
    if (props.secretScannedAt) {
      return fmtTemplate(props.i18n.repoCleanSecretLastScan, relativeTime(props.secretScannedAt, props.i18n))
    }
    return props.i18n.repoCleanSecretNotRun
  }
  const scannedAt = props.result?.scannedAt ?? ""
  if (scannedAt) return fmtTemplate(props.i18n.repoCleanLastScan, relativeTime(scannedAt, props.i18n))
  if (props.scanned) return props.i18n.repoCleanFailed
  return props.i18n.repoCleanNotRun
})

function onProjectChange(v: string | number | boolean | null) {
  if (typeof v === "string") emit("updateProject", v)
}

function onThresholdChange(v: string | number | boolean | null) {
  const n = Number(v)
  if (Number.isFinite(n) && n > 0) emit("updateThreshold", n)
}
</script>
