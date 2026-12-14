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
        :disabled="scanning || batchRunning || pruning || reclaiming"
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
          :disabled="scanning || batchRunning || pruning || reclaiming"
          @update:model-value="emit('updateAutoPrune', !!$event)"
        />
      </span>
      <Button
        variant="ghost"
        size="xsmall"
        dense
        :icon="pruning ? 'loading' : 'refresh'"
        :loading="pruning"
        :disabled="scanning || batchRunning || pruning || reclaiming"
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
          :disabled="scanning || batchRunning || pruning || reclaiming"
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
  /** 回收旧历史对象（reflog 过期 + gc）进行中：写操作期间禁止换项目/联网复核/发起清理 */
  reclaiming: boolean
  /** 扫描前是否自动 fetch --prune 全部远程（持久化偏好，单项目扫描共用） */
  autoPruneRemote: boolean
  /** 敏感信息扫描进行中（面板可能切走，状态行仍需可见） */
  secretScanning: boolean
  /** 敏感信息扫描进度 */
  secretProgress: SecretScanProgress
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
 * 全部体检中 / 大文件扫描中 / 远程复核中 / 敏感扫描中 / 上次扫描相对时间 / 扫描失败 / 未扫描。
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
