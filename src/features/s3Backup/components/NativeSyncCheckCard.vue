<!-- 思源内置同步 S3 检查卡片 — 只读展示同步配置与云端/工作区最新时间 -->
<template>
  <section class="card-section native-sync-card">
    <div class="section-header">
      <h4>{{ i18n.nativeSyncTitle }}</h4>
      <Tag
        :variant="configTagVariant"
        size="xsmall"
      >
        {{ configTagText }}
      </Tag>
    </div>

    <!-- 同步配置（不含密钥） -->
    <div class="native-sync-meta">
      <div class="native-sync-meta-row">
        <span class="native-sync-label">{{ i18n.nativeSyncEndpoint }}</span>
        <span class="native-sync-value">{{ config.endpoint || i18n.notSet }}</span>
      </div>
      <div class="native-sync-meta-row">
        <span class="native-sync-label">{{ i18n.nativeSyncBucket }}</span>
        <span class="native-sync-value">{{ config.bucket || i18n.notSet }}</span>
      </div>
      <div class="native-sync-meta-row">
        <span class="native-sync-label">{{ i18n.nativeSyncLastSync }}</span>
        <span class="native-sync-value">{{ lastSyncText }}</span>
      </div>
    </div>

    <div class="backup-actions-row">
      <Button
        variant="ghost"
        size="xsmall"
        :disabled="isChecking"
        :loading="isChecking"
        @click="$emit('check')"
      >
        {{ isChecking ? i18n.nativeSyncChecking : i18n.nativeSyncCheck }}
      </Button>
    </div>

    <!-- 只读边界说明 -->
    <p class="native-sync-readonly">
      {{ i18n.nativeSyncReadOnlyHint }}
    </p>

    <!-- 检查结果 -->
    <div
      v-if="result"
      class="native-sync-result"
      :class="`is-${result.status}`"
    >
      <div class="native-sync-result-header">
        <span>{{ i18n.nativeSyncResultTitle }}</span>
        <Tag
          :variant="resultTagVariant"
          size="xsmall"
        >
          {{ resultTagText }}
        </Tag>
      </div>

      <template v-if="result.status !== 'failed'">
        <div
          v-if="result.workspace"
          class="native-sync-result-row"
        >
          <span class="native-sync-label">{{ i18n.workspaceData }}</span>
          <span class="native-sync-value">{{ workspaceText }}</span>
        </div>
        <div
          v-if="result.cloud"
          class="native-sync-result-row"
        >
          <span class="native-sync-label">{{ i18n.nativeSyncCloudSnapshot }}</span>
          <span class="native-sync-value">{{ cloudSnapshotText }}</span>
        </div>
        <div
          v-if="result.cloud?.memo"
          class="native-sync-memo"
        >
          {{ result.cloud.memo }}
        </div>
        <p
          v-if="compareSkippedText"
          class="native-sync-warning"
        >
          {{ compareSkippedText }}
        </p>
      </template>

      <p
        v-if="result.status === 'failed'"
        class="native-sync-error"
      >
        {{ result.error }}
      </p>
      <p
        v-else
        class="native-sync-hint"
      >
        {{ resultHint }}
      </p>
    </div>
  </section>
</template>

<script setup lang="ts">
import type {
  NativeSyncCheckResult,
  NativeSyncConfig,
} from "../types"
import { computed } from "vue"
import Button from "@/components/Button.vue"
import Tag from "@/components/Tag.vue"
import {
  formatFileSize,
  formatTime,
} from "@/utils/format"
import { SYNC_PROVIDER_S3 } from "../types"

const props = defineProps<{
  config: NativeSyncConfig
  result: NativeSyncCheckResult | null
  isChecking: boolean
  i18n: Record<string, string>
}>()

defineEmits<{
  (e: "check"): void
}>()

type SyncTagVariant = "default" | "info" | "warning" | "success" | "danger"

/** 仅当思源同步提供商为 S3 且 Endpoint/Bucket 都非空时才允许检查 */
const canCheck = computed(() => {
  return props.config.provider === SYNC_PROVIDER_S3
    && Boolean(props.config.endpoint)
    && Boolean(props.config.bucket)
})

/** 配置区徽章：未用 S3 / 未配置 / 已配置 */
const configTagVariant = computed<SyncTagVariant>(() => {
  if (props.config.provider !== SYNC_PROVIDER_S3) {
    return "default"
  }
  return canCheck.value ? "info" : "warning"
})

const configTagText = computed(() => {
  if (props.config.provider !== SYNC_PROVIDER_S3) {
    return props.i18n.nativeSyncNotS3
  }
  return canCheck.value ? props.i18n.nativeSyncS3Ready : props.i18n.nativeSyncNotConfigured
})

/** 上次同步时间与结果（0 未知 / 1 成功 / 2 失败） */
const lastSyncText = computed(() => {
  if (!props.config.synced) {
    return props.i18n.nativeSyncNever
  }
  const time = formatTime(props.config.synced)
  if (props.config.lastResult === 1) {
    return `${time}${props.i18n.nativeSyncLastSuccess}`
  }
  if (props.config.lastResult === 2) {
    return `${time}${props.i18n.nativeSyncLastFailed}`
  }
  return time
})

/** 检查结论徽章配色 */
const resultTagVariant = computed<SyncTagVariant>(() => {
  switch (props.result?.status) {
    case "workspaceNewer":
      return "danger"
    case "cloudUpToDate":
      return "success"
    case "emptyWorkspace":
    case "notConfigured":
      return "warning"
    case "noCloudSnapshot":
      return "info"
    case "notS3":
      return "default"
    default:
      return "danger"
  }
})

/** 检查结论徽章文案 */
const resultTagText = computed(() => {
  switch (props.result?.status) {
    case "workspaceNewer":
      return props.i18n.compareWorkspaceNewer
    case "cloudUpToDate":
      return props.i18n.compareCloudUpToDate
    case "emptyWorkspace":
      return props.i18n.compareEmptyWorkspace
    case "noCloudSnapshot":
      return props.i18n.nativeSyncNoSnapshot
    case "notS3":
      return props.i18n.nativeSyncNotS3
    case "notConfigured":
      return props.i18n.nativeSyncNotConfigured
    default:
      return props.i18n.compareFailed
  }
})

/** 工作区最新修改展示 */
const workspaceText = computed(() => {
  const latest = props.result?.workspace?.latest
  if (!latest) {
    return props.i18n.compareWorkspaceEmpty
  }
  return props.i18n.compareWorkspaceValue
    .replace("{file}", latest.relativePath)
    .replace("{time}", formatTime(latest.mtime))
    .replace("{count}", String(props.result?.workspace?.fileCount ?? 0))
})

/** 云端最新快照展示 */
const cloudSnapshotText = computed(() => {
  const cloud = props.result?.cloud
  if (!cloud) {
    return ""
  }
  const device = cloud.systemName || cloud.systemOS || props.i18n.notSet
  const size = cloud.hSize || formatFileSize(cloud.size)
  return props.i18n.nativeSyncCloudSnapshotValue
    .replace("{time}", formatTime(cloud.created))
    .replace("{device}", device)
    .replace("{size}", size)
})

/** 结论说明 */
const resultHint = computed(() => {
  switch (props.result?.status) {
    case "workspaceNewer":
      return props.i18n.nativeSyncWorkspaceNewerHint
    case "cloudUpToDate":
      return props.i18n.nativeSyncCloudUpToDateHint
    case "emptyWorkspace":
      return props.i18n.compareEmptyWorkspaceHint
    case "noCloudSnapshot":
      return props.i18n.nativeSyncNoSnapshotHint
    case "notS3":
      return props.i18n.nativeSyncNotS3Hint
    case "notConfigured":
      return props.i18n.nativeSyncNotConfiguredHint
    default:
      return ""
  }
})

/** 有文件无法读取时提示结果可能不完整 */
const compareSkippedText = computed(() => {
  const count = props.result?.workspace?.skippedCount ?? 0
  return count > 0 ? props.i18n.compareSkipped.replace("{count}", String(count)) : ""
})
</script>

<style scoped lang="scss">
@use "../styles/NativeSyncCheckCard.scss";
@use "../styles/cards.scss";
@use "../styles/backup.scss";
</style>
