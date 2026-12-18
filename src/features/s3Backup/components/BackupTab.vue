<!-- 备份 Tab 容器 — 工作区信息/进度/手动备份/本地与云端备份列表，数据与操作来自 BackupOrchestrator -->
<template>
  <div class="settings-container">
    <!-- 工作区信息 -->
    <WorkspaceInfoCard
      :workspace-root="orch.workspaceRoot"
      :last-backup-time="orch.lastBackupTime"
      :i18n="i18n"
      @open-folder="orch.openWorkspaceFolder"
    />

    <!-- 备份进度（立即备份 / 压缩包备份运行期间） -->
    <BackupProgressSection
      v-if="orch.isAnyTaskRunning"
      :progress="orch.backupProgress"
      :phase-label="orch.phaseLabel"
      :i18n="i18n"
    />

    <!-- 手动备份 -->
    <ManualBackupCard
      v-model:use-date-folder="orch.useDateFolder"
      v-model:local-backup-dir="orch.localBackupDir"
      v-model:s3-sub-prefix="orch.s3SubPrefix"
      :is-any-task-running="orch.isAnyTaskRunning"
      :is-backing-up="orch.isBackingUp"
      :can-backup="orch.canBackup"
      :workspace-path="orch.workspaceRoot"
      :resolved-local-backup-path="orch.resolvedLocalBackupPath"
      :resolved-s3-path="orch.resolvedS3Path"
      :backup-mode-local-zip="orch.backupModeLocal.localZip"
      :backup-mode-s3-upload="orch.backupModeLocal.s3Upload"
      :is-zip-backing-up="orch.isZipBackingUp"
      :can-compare="orch.isConfigured && !!orch.workspaceRoot"
      :is-comparing="orch.isComparing"
      :i18n="i18n"
      @perform-backup="orch.performManualBackup()"
      @trigger-zip-backup="orch.triggerZipBackupOnly()"
      @compare-latest="orch.compareLatest()"
      @update:local-backup-dir="orch.onLocalBackupDirChanged()"
    />

    <!-- 工作区数据 vs 云端最新备份（只读对比，结果常驻面板） -->
    <section
      v-if="orch.latestCompareResult"
      class="card-section latest-compare-result"
      :class="`is-${orch.latestCompareResult.status}`"
    >
      <div class="section-header">
        <h4>{{ i18n.latestCompareTitle }}</h4>
      </div>
      <div
        class="latest-compare-conclusion"
        :class="`is-${orch.latestCompareResult.status}`"
      >
        <div class="latest-compare-conclusion-text">
          {{ compareTagText }}
        </div>
        <div
          v-if="compareHintText"
          class="latest-compare-conclusion-hint"
        >
          {{ compareHintText }}
        </div>
      </div>
      <template v-if="orch.latestCompareResult.status !== 'failed'">
        <div
          v-if="orch.latestCompareResult.workspace?.latest"
          class="latest-compare-row"
        >
          <span class="latest-compare-label">{{ i18n.workspaceData }}</span>
          <span class="latest-compare-value">{{ compareWorkspaceText }}</span>
        </div>
        <div
          v-if="orch.latestCompareResult.cloud"
          class="latest-compare-row"
        >
          <span class="latest-compare-label">{{ i18n.cloudLatestBackup }}</span>
          <span class="latest-compare-value">{{ compareCloudText }}</span>
        </div>
        <!-- 有文件无法读取时提示结果可能不完整 -->
        <p
          v-if="compareSkippedText"
          class="latest-compare-warning"
        >
          {{ compareSkippedText }}
        </p>
      </template>
      <p
        v-else
        class="latest-compare-error"
      >
        {{ orch.latestCompareResult.error }}
      </p>
      <p
        v-if="orch.latestCompareResult.status === 'failed'"
        class="latest-compare-error-hint"
      >
        {{ i18n.compareFailedHint }}
      </p>
    </section>

    <!-- 思源内置同步 S3（只读检查，不是插件自己的 S3 备份配置） -->
    <NativeSyncCheckCard
      v-model:auto-check="orch.autoCheckNativeSync"
      v-model:status-bar="orch.showNativeSyncStatusBar"
      v-model:refresh-minutes="orch.nativeSyncRefreshMinutes"
      :config="orch.nativeSyncConfig"
      :result="orch.nativeSyncCheckResult"
      :is-checking="orch.isCheckingNativeSync"
      :i18n="i18n"
      @check="orch.checkNativeSync()"
    />

    <!-- 本地备份列表 -->
    <BackupListCard
      :title="i18n.localBackups"
      :empty-text="i18n.noLocalBackups"
      :items="orch.localBackupList"
      :disable-refresh="orch.isLoadingLocal || !orch.workspaceRoot"
      :i18n="i18n"
      @refresh="orch.loadLocalBackupList()"
    >
      <template #actions="{ item }">
        <Button
          size="xsmall"
          :disabled="!orch.isConfigured || orch.uploadingItems[item.path] || orch.isAlreadyUploaded(item.name)"
          @click="orch.uploadLocalBackup(item)"
        >
          {{ orch.isAlreadyUploaded(item.name) ? i18n.alreadyUploaded : i18n.uploadToS3 }}
        </Button>
        <Button
          variant="danger"
          size="xsmall"
          @click="orch.deleteLocalBackup(item)"
        >
          {{ i18n.deleteBackup }}
        </Button>
      </template>
    </BackupListCard>

    <!-- S3 备份列表 -->
    <BackupListCard
      :title="i18n.s3Backups"
      :empty-text="i18n.noBackups"
      :items="orch.backupList"
      :disable-refresh="orch.isLoading || !orch.isConfigured"
      :i18n="i18n"
      :host-map="orch.uploadHostMap"
      @refresh="orch.refreshBackupList()"
    >
      <template #actions="{ item }">
        <Button
          size="xsmall"
          :loading="orch.downloadingKey === item.key"
          :disabled="orch.downloadingKey !== null || orch.isAnyTaskRunning"
          @click="orch.handleDownload(item)"
        >
          {{ orch.downloadingKey === item.key ? i18n.downloading : i18n.download }}
        </Button>
        <Button
          variant="danger"
          size="xsmall"
          @click="orch.handleDelete(item)"
        >
          {{ i18n.deleteBackup }}
        </Button>
      </template>
    </BackupListCard>

    <!-- 下载进度：按已接收/总字节展示百分比；服务端未给 Content-Length 时走不确定态（不定态动画） -->
    <div
      v-if="orch.downloadingKey !== null"
      class="download-progress"
    >
      <ProgressBar
        :value="orch.downloadPercent ?? undefined"
        :mode="orch.downloadPercent === null ? 'indeterminate' : 'determinate'"
        :show-value="false"
        :indeterminate-label="i18n.downloading"
        size="small"
      />
      <div class="progress-info">
        <span class="progress-phase">{{ i18n.downloading }}</span>
        <span class="progress-percent">
          {{ orch.downloadPercent === null ? i18n.downloadUnknownSize : `${orch.downloadPercent}%` }}
        </span>
      </div>
    </div>

    <!-- 下载结果常驻提示：面板打开时全局 toast 被遮罩盖住，需在面板内同步反馈 -->
    <div
      v-if="orch.lastDownloadResult"
      class="download-result"
      :class="orch.lastDownloadResult.success ? 'success' : 'error'"
    >
      <span class="download-result-text">{{ orch.lastDownloadResult.text }}</span>
      <!-- 成功时提供直达入口：避免用户找不到文件落盘位置 -->
      <Button
        v-if="orch.lastDownloadResult.localPath"
        variant="ghost"
        size="xsmall"
        @click="openDownloadFolder(orch.lastDownloadResult.localPath)"
      >
        {{ i18n.openFolder }}
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { BackupOrchestrator } from "../composables/useBackupOrchestrator"
import { computed } from "vue"
import Button from "@/components/Button.vue"
import ProgressBar from "@/components/ProgressBar.vue"
import { openFolderInExplorer } from "@/utils/electronDialog"
import {
  formatFileSize,
  formatTime,
} from "@/utils/format"
import { getNodeModules } from "@/utils/nodeModules"
import BackupListCard from "./BackupListCard.vue"
import BackupProgressSection from "./BackupProgressSection.vue"
import ManualBackupCard from "./ManualBackupCard.vue"
import NativeSyncCheckCard from "./NativeSyncCheckCard.vue"
import WorkspaceInfoCard from "./WorkspaceInfoCard.vue"

const props = defineProps<{
  /** 备份编排聚合对象（由面板持有，本组件仅做视图投影） */
  orch: BackupOrchestrator
  i18n: Record<string, string>
}>()

/** 对比结论 → 主文案 */
const compareTagText = computed(() => {
  switch (props.orch.latestCompareResult?.status) {
    case "workspaceNewer":
      return props.i18n.compareWorkspaceNewer
    case "cloudUpToDate":
      return props.i18n.compareCloudUpToDate
    case "emptyWorkspace":
      return props.i18n.compareEmptyWorkspace
    case "noCloudBackup":
      return props.i18n.compareNoCloud
    default:
      return props.i18n.compareFailed
  }
})

/** 工作区最新修改文件展示 */
const compareWorkspaceText = computed(() => {
  const latest = props.orch.latestCompareResult?.workspace?.latest
  if (!latest) {
    return props.i18n.compareWorkspaceEmpty
  }
  return props.i18n.compareWorkspaceValue
    .replace("{time}", formatTime(latest.mtime))
    .replace("{file}", latest.relativePath)
})

/** 云端最新备份展示（文件名无法解析时标注按上传时间） */
const compareCloudText = computed(() => {
  const cloud = props.orch.latestCompareResult?.cloud
  if (!cloud) {
    return props.i18n.compareCloudNone
  }
  const timeText = formatTime(cloud.timestamp)
    + (cloud.timeSource === "upload" ? ` ${props.i18n.compareUploadTimeNote}` : "")
  return props.i18n.compareCloudValue
    .replace("{file}", cloud.file.name)
    .replace("{time}", timeText)
    .replace("{size}", formatFileSize(cloud.file.size))
})

/** 对比结论说明 */
const compareHintText = computed(() => {
  switch (props.orch.latestCompareResult?.status) {
    case "workspaceNewer":
      return props.i18n.compareWorkspaceNewerHint
    case "cloudUpToDate":
      return props.i18n.compareCloudUpToDateHint
    case "emptyWorkspace":
      return props.i18n.compareEmptyWorkspaceHint
    case "noCloudBackup":
      return props.i18n.compareNoCloudHint
    default:
      return ""
  }
})

/** 有文件无法读取时提示结果可能不完整 */
const compareSkippedText = computed(() => {
  const count = props.orch.latestCompareResult?.workspace?.skippedCount ?? 0
  return count > 0 ? props.i18n.compareSkipped.replace("{count}", String(count)) : ""
})

/** 打开下载文件所在目录（先由文件路径取父目录） */
function openDownloadFolder(localPath: string): void {
  const pathModule = getNodeModules()?.path
  const dir = pathModule ? pathModule.dirname(localPath) : localPath
  void openFolderInExplorer(dir)
}
</script>

<style scoped lang="scss">
@use "../styles/layout.scss";
@use "../styles/cards.scss";
@use "../styles/backup.scss";
</style>
