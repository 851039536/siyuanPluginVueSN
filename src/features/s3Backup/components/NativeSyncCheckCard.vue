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

    <!-- 结论：大号彩色高亮，放在最显眼位置 -->
    <div
      v-if="result"
      class="native-sync-conclusion"
      :class="`is-${result.status}`"
    >
      <div class="native-sync-conclusion-text">
        {{ resultText }}
      </div>
      <div
        v-if="resultHint"
        class="native-sync-conclusion-hint"
      >
        {{ resultHint }}
      </div>
    </div>

    <!-- 关键时间：只保留时间与设备，细节降级 -->
    <template v-if="result && result.status !== 'failed'">
      <div
        v-if="result.workspace?.latest"
        class="native-sync-result-row"
      >
        <span class="native-sync-label">{{ i18n.workspaceData }}</span>
        <span
          class="native-sync-value"
          :title="workspaceTitle"
        >{{ workspaceText }}</span>
      </div>
      <div
        v-if="result.cloud"
        class="native-sync-result-row"
      >
        <span class="native-sync-label">{{ i18n.nativeSyncCloudSnapshot }}</span>
        <span class="native-sync-value">{{ cloudSnapshotText }}</span>
      </div>
      <p
        v-if="compareSkippedText"
        class="native-sync-warning"
      >
        {{ compareSkippedText }}
      </p>
      <!-- 本次结论的扫描方式：监听失效时说明为何退回全量，正常时说明只核对了变更 -->
      <template v-if="showsScanMode">
        <p
          v-if="result?.watcherActive === false"
          class="native-sync-warning"
        >
          {{ i18n.nativeSyncWatcherOff }}
        </p>
        <p
          v-else-if="result?.scan === 'incremental'"
          class="native-sync-readonly"
        >
          {{ incrementalText }}
        </p>
      </template>
    </template>
    <p
      v-else-if="result?.status === 'failed'"
      class="native-sync-error"
    >
      {{ result.error }}
    </p>

    <div class="backup-actions-row">
      <Button
        variant="primary"
        size="xsmall"
        :disabled="isChecking"
        :loading="isChecking"
        @click="$emit('check')"
      >
        {{ isChecking ? i18n.nativeSyncChecking : i18n.nativeSyncCheck }}
      </Button>
      <!-- 持久化开关：勾选后启动思源自动检查一次 -->
      <Checkbox
        v-model="autoCheck"
        :label="i18n.autoCheckNativeSync"
        size="xsmall"
      />
    </div>

    <!-- 同步配置（不含密钥，降为次要信息） -->
    <div class="native-sync-meta">
      <div class="native-sync-meta-row">
        <span class="native-sync-label">{{ i18n.nativeSyncEndpoint }}</span>
        <span
          class="native-sync-value"
          :title="config.endpoint"
        >{{ config.endpoint || i18n.notSet }}</span>
      </div>
      <div class="native-sync-meta-row">
        <span class="native-sync-label">{{ i18n.nativeSyncBucket }}</span>
        <span
          class="native-sync-value"
          :title="config.bucket"
        >{{ config.bucket || i18n.notSet }}</span>
      </div>
      <div class="native-sync-meta-row">
        <span class="native-sync-label">{{ i18n.nativeSyncLastSync }}</span>
        <span class="native-sync-value">{{ lastSyncText }}</span>
      </div>
    </div>

    <!-- 只读边界说明 -->
    <p class="native-sync-readonly">
      {{ i18n.nativeSyncReadOnlyHint }}
    </p>
  </section>
</template>

<script setup lang="ts">
import type {
  NativeSyncCheckResult,
  NativeSyncConfig,
} from "../types"
import { computed } from "vue"
import Button from "@/components/Button.vue"
import Checkbox from "@/components/Checkbox.vue"
import Tag from "@/components/Tag.vue"
import { formatTime } from "@/utils/format"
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

/** 持久化开关：启动后自动检查 */
const autoCheck = defineModel<boolean>("autoCheck", { required: true })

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

/** 结论主文案：直接用一句话说明哪一边更新 */
const resultText = computed(() => {
  switch (props.result?.status) {
    case "workspaceNewer":
      return props.i18n.nativeSyncWorkspaceNewer
    case "cloudUpToDate":
      return props.i18n.nativeSyncCloudUpToDate
    case "emptyWorkspace":
      return props.i18n.nativeSyncEmptyWorkspace
    case "noCloudSnapshot":
      return props.i18n.nativeSyncNoSnapshot
    case "notS3":
      return props.i18n.nativeSyncNotS3
    case "notConfigured":
      return props.i18n.nativeSyncNotConfigured
    default:
      return props.i18n.nativeSyncFailed
  }
})

/** 工作区最新修改时间（文件名放 title，不占版面） */
const workspaceText = computed(() => {
  const latest = props.result?.workspace?.latest
  return latest ? formatTime(latest.mtime) : props.i18n.nativeSyncEmptyWorkspace
})

const workspaceTitle = computed(() => props.result?.workspace?.latest?.relativePath || "")

/** 云端最新快照时间与设备 */
const cloudSnapshotText = computed(() => {
  const cloud = props.result?.cloud
  if (!cloud) {
    return ""
  }
  const device = cloud.systemName || cloud.systemOS || props.i18n.notSet
  return props.i18n.nativeSyncCloudSnapshotValue
    .replace("{time}", formatTime(cloud.created))
    .replace("{device}", device)
})

/** 结论下方的一行短提示 */
const resultHint = computed(() => {
  switch (props.result?.status) {
    case "workspaceNewer":
      return props.i18n.nativeSyncWorkspaceNewerHint
    case "cloudUpToDate":
      return props.i18n.nativeSyncCloudUpToDateHint
    case "emptyWorkspace":
      return props.i18n.nativeSyncEmptyWorkspaceHint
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

/** 仅「真正做过本地比对」的结论才展示扫描方式（notS3 / notConfigured 没有扫描可言） */
const showsScanMode = computed(() => {
  switch (props.result?.status) {
    case "workspaceNewer":
    case "cloudUpToDate":
    case "emptyWorkspace":
    case "noCloudSnapshot":
      return true
    default:
      return false
  }
})

/** 增量结论：本次只核对了 N 个变更文件（N=0 表示监听到零变更，走的是零 IO 分支） */
const incrementalText = computed(() => {
  const count = props.result?.workspace?.fileCount ?? 0
  return props.i18n.nativeSyncIncrementalHint.replace("{count}", String(count))
})
</script>

<style scoped lang="scss">
@use "../styles/NativeSyncCheckCard.scss";
@use "../styles/cards.scss";
@use "../styles/backup.scss";
</style>
