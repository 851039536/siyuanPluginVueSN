<!-- gitPush 仓库清理顶部区（项目上下文 + 扫描设置 + 状态 + 历史清理 danger 组） -->
<template>
  <div class="grcp-header">
    <!-- 上下文组：项目是整屏数据的来源，固定最左；打开目录紧随其后；状态文案贴在上下文右侧 -->
    <div class="grcp-header-main">
      <Select
        :model-value="projectId"
        class="grcp-project-select"
        size="xsmall"
        :options="projectOptions"
        :placeholder="i18n.ruleCheckSelectProject"
        :max-height="200"
        :filterable="projects.length >= 10"
        :filter-placeholder="i18n.searchPlaceholder"
        :disabled="busy"
        @change="onProjectChange"
      />
      <!-- 打开目录：带文字（纯图标在密集操作条里不可识别），窄屏由样式只留图标 -->
      <Button
        class="grcp-open-folder"
        variant="ghost"
        size="xsmall"
        dense
        icon="folderOpen"
        :title="i18n.repoCleanOpenProjectFolder"
        :aria-label="i18n.repoCleanOpenProjectFolder"
        @click="emit('openFolder')"
      >{{ i18n.repoCleanOpenProjectFolder }}</Button>
      <!-- 状态文案：跨 Tab 的扫描/复核进度与上次扫描时间；超长省略，title 保留全文 -->
      <span
        class="grcp-status"
        :title="statusText"
      >{{ statusText }}</span>
    </div>

    <!-- 操作组：扫描设置与工具靠右；历史清理单独成 danger 组，与常规操作拉开距离 -->
    <div class="grcp-header-actions">
      <span
        class="grcp-auto-prune"
        :title="i18n.repoCleanAutoPruneTip"
      >
        <Checkbox
          binary
          size="xsmall"
          :model-value="autoPruneRemote"
          :label="i18n.repoCleanAutoPrune"
          :disabled="busy"
          @update:model-value="emit('updateAutoPrune', !!$event)"
        />
      </span>
      <!-- 只服务大文件体检：敏感 Tab 的复核入口在区块内（同一动作在另一个 Tab 只重扫大文件会误导） -->
      <Button
        v-if="tab === 'blobs'"
        variant="ghost"
        size="xsmall"
        dense
        :icon="pruning ? 'loading' : 'refresh'"
        :loading="pruning"
        :disabled="busy"
        :title="i18n.repoCleanRefreshRemoteTip"
        @click="emit('refreshRemotes')"
      >{{ i18n.repoCleanRefreshRemote }}</Button>

      <!-- 历史清理是破坏性操作：不再用 primary，与常规操作用分隔线隔开，风险说明紧邻按钮 -->
      <span class="grcp-danger-group">
        <Button
          variant="danger"
          size="xsmall"
          dense
          icon="databaseRemoveOutline"
          :disabled="busy"
          @click="emit('openWizard')"
        >{{ i18n.bfgOpenWizard }}</Button>
        <HelpPopover
          :i18n="i18n"
          :title="i18n.bfgTitle"
          :items="bfgHelpItems"
          :trigger-title="i18n.repoCleanBfgHelpTitle"
          placement="down"
          align="right"
        />
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
// gitPush 仓库清理顶部区：项目上下文 / 打开目录 / 状态 / 自动校验 / 刷新远程 / 历史清理入口。
// 扫描阈值与扫描动作已下移到 Tab 内操作条（RepoCleanScanBar），避免顶部一锅端；
// 自动校验留在顶部，因为它同时作用于大文件体检与敏感扫描，不能只挂在某一个 Tab 上。
import type { GitProject, RepoScanResult, SecretScanProgress } from "../../types"
import { computed } from "vue"
import Button from "@/components/Button.vue"
import Checkbox from "@/components/Checkbox.vue"
import Select from "@/components/Select.vue"
import HelpPopover from "../common/HelpPopover.vue"
import { relativeTime } from "../../utils"
import { fmtTemplate } from "../../utils/i18nFormat"

const props = defineProps<{
  i18n: Record<string, any>
  /** 当前体检类型：状态文案按 Tab 切换（blobs 看大文件体检，secrets 看敏感扫描） */
  tab: "blobs" | "secrets"
  /** 项目列表（供下拉选择） */
  projects: GitProject[]
  /** 当前选中的项目 ID */
  projectId: string
  /**
   * 面板级互斥（两类扫描 + 复核 + 回收的并集）：
   * 所有「会起任务/会改仓库状态」的入口共用这一个布尔，新增并发状态不再逐处补条件。
   */
  busy: boolean
  scanning: boolean
  /** 是否已跑过一次大文件体检（成功或失败都算） */
  scanned: boolean
  /** 大文件体检结果（null = 未扫描或扫描失败；用于状态里的上次扫描时间） */
  result: RepoScanResult | null
  /** 全部项目体检是否在跑（与单项目扫描互斥） */
  batchRunning: boolean
  /** 全部项目体检进度（已处理 / 总数） */
  batchProgress: { done: number, total: number }
  /** 远端引用复核（fetch --prune）进行中 */
  pruning: boolean
  /** 扫描前是否自动 fetch --prune 全部远程（持久化偏好，单项目扫描共用） */
  autoPruneRemote: boolean
  /** 敏感信息扫描进行中（面板可能切走，状态行仍需可见） */
  secretScanning: boolean
  /** 敏感信息扫描进度 */
  secretProgress: SecretScanProgress
  /** 全部项目敏感扫描是否在跑（隐藏 Tab 里也要能在状态行看到） */
  secretBatchRunning: boolean
  /** 全部项目敏感扫描进度 */
  secretBatchProgress: { done: number, total: number }
  /** 敏感信息上次扫描时间（ISO；空串 = 未扫描） */
  secretScannedAt: string
}>()

const emit = defineEmits<{
  updateProject: [projectId: string]
  updateAutoPrune: [value: boolean]
  refreshRemotes: []
  openFolder: []
  openWizard: []
}>()

/** 项目下拉选项 */
const projectOptions = computed(() =>
  props.projects.map((p) => ({ value: p.id, label: p.name })),
)

/** 历史清理风险说明（与清理向导共用同一组文案，避免两套说法） */
const bfgHelpItems = computed(() => [
  { icon: "mdi:alert-circle-outline", text: String(props.i18n.bfgWarnDestructive ?? "") },
  { icon: "mdi:shield-lock-outline", text: String(props.i18n.bfgWarnHeadProtected ?? "") },
  { icon: "mdi:cloud-upload-outline", text: String(props.i18n.bfgWarnForcePushAfter ?? "") },
])

/**
 * 状态文案（按当前 Tab 与任务优先级）：
 * 大文件批量 / 大文件扫描 / 远程复核 / 敏感批量 / 敏感单项 / 上次扫描相对时间 / 扫描失败 / 未扫描。
 * 两类敏感扫描都可能在隐藏 Tab（或后台继续的排行）里跑：不显示进度时按钮全灰、用户无法判断在等什么。
 */
const statusText = computed(() => {
  if (props.batchRunning) {
    return fmtTemplate(props.i18n.repoCleanBatchProgress, props.batchProgress.done, props.batchProgress.total)
  }
  if (props.scanning) return props.i18n.repoCleanScanning
  if (props.pruning) return props.i18n.repoCleanPruning
  // 全部项目敏感扫描在探针/列表 Tab 里也可能在跑：不显示进度时按钮全灰、用户无法判断在等什么
  if (props.secretBatchRunning) {
    return fmtTemplate(props.i18n.repoCleanSecretBatchProgress, props.secretBatchProgress.done, props.secretBatchProgress.total)
  }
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
    return props.i18n.repoCleanNotRunShort
  }
  const scannedAt = props.result?.scannedAt ?? ""
  if (scannedAt) return fmtTemplate(props.i18n.repoCleanLastScan, relativeTime(scannedAt, props.i18n))
  if (props.scanned) return props.i18n.repoCleanFailed
  return props.i18n.repoCleanNotRunShort
})

function onProjectChange(v: string | number | boolean | null) {
  if (typeof v === "string") emit("updateProject", v)
}
</script>

<style lang="scss">
@use "../../styles/RepoCleanHeader.scss";
</style>
