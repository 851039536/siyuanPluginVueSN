<!-- S3 配置表单：共享连接字段由 S3ConnectionEditor 维护，备份只追加自己的目录范围与操作 -->
<template>
  <div class="s3-config-form">
    <div class="section-header">
      <h4>{{ i18n.s3Config }}</h4>
      <div class="header-actions">
        <Tag
          v-if="connectionStatus"
          :variant="isConnected ? 'success' : 'danger'"
          size="small"
        >
          {{ connectionStatus }}
        </Tag>
        <Button
          variant="ghost"
          size="xsmall"
          icon="help"
          :title="i18n.configGuide"
          @click="showGuide = !showGuide"
        />
      </div>
    </div>

    <Transition name="guide-fade">
      <div v-if="showGuide" class="config-guide-panel">
        <div class="guide-title">
          <Icon icon="mdi:lightbulb-outline" />
          <span>{{ i18n.configGuide }}</span>
          <Button variant="ghost" size="xsmall" icon="close" title="关闭" @click="showGuide = false" />
        </div>
        <div class="guide-content">
          <div class="guide-item">
            <span class="guide-label">Endpoint</span>
            <span class="guide-desc">{{ i18n.guideEndpoint }}</span>
          </div>
          <div class="guide-item">
            <span class="guide-label">Access Key / Secret Key</span>
            <span class="guide-desc">{{ i18n.guideKeys }}</span>
          </div>
          <div class="guide-item">
            <span class="guide-label">Bucket</span>
            <span class="guide-desc">{{ i18n.guideBucket }}</span>
          </div>
          <div class="guide-item">
            <span class="guide-label">Region</span>
            <span class="guide-desc">{{ i18n.guideRegion }}</span>
          </div>
          <div class="guide-item">
            <span class="guide-label">Path Style</span>
            <span class="guide-desc">{{ i18n.guidePathStyle }}</span>
          </div>
          <div class="guide-item">
            <span class="guide-label">{{ i18n.useSSL }}</span>
            <span class="guide-desc">{{ i18n.guideSSL }}</span>
          </div>
        </div>
      </div>
    </Transition>

    <!-- 端点、凭证、桶等只编辑共享档案；prefix / timeout 是备份自己的范围策略 -->
    <S3ConnectionEditor
      v-model="draft"
      :profiles="profiles"
      :i18n="i18n"
      size="xsmall"
      :timeout-label="i18n.uploadTimeout"
      :timeout-hint="i18n.uploadTimeoutHint"
      :path-style-hint="i18n.pathStyleHint"
      :allow-self-signed-hint="i18n.allowSelfSignedHint"
      @update:model-value="lastTestResult = null"
    />

    <div class="form-actions">
      <Button
        variant="ghost"
        size="xsmall"
        :disabled="isConnecting"
        :loading="isConnecting"
        @click="handleTestConnection"
      >
        {{ i18n.testConnection }}
      </Button>
      <Button
        variant="primary"
        size="xsmall"
        @click="handleSave"
      >
        {{ i18n.saveConfig }}
      </Button>
    </div>

    <div
      v-if="lastTestResult"
      class="connection-result"
      :class="lastTestResult.success ? 'success' : 'error'"
    >
      {{ lastTestResult.message }}
    </div>
  </div>
</template>

<script setup lang="ts">
import type { S3Config, S3ConnectionProfile } from "@/utils/s3/types"
import {
  DEFAULT_S3_CONFIG,
} from "@/utils/s3/types"
import {
  normalizeS3UploadTimeoutSec,
  suggestS3ProfileName,
} from "@/utils/s3/connections"
import { computed, ref, watch } from "vue"
import { Icon } from "@iconify/vue"
import { getErrorMessage } from "@/utils/stringUtils"
import Button from "@/components/Button.vue"
import S3ConnectionEditor from "@/components/S3ConnectionEditor.vue"
import Tag from "@/components/Tag.vue"

interface EditorDraft {
  profileId: string
  profileName: string
  endpoint: string
  accessKey: string
  secretKey: string
  bucket: string
  region: string
  pathStyle: boolean
  useSSL: boolean
  allowSelfSigned?: boolean
  prefix: string
  uploadTimeoutSec: number | string
}

const props = defineProps<{
  config: S3Config | null
  profiles: S3ConnectionProfile[]
  revision: number
  profileId: string
  i18n: Record<string, string>
  onTestConnection: (config: S3Config) => Promise<{ success: boolean, message: string }>
}>()

const emit = defineEmits<{
  (e: "saved", payload: {
    config: S3Config
    profileId?: string
    name?: string
    expectedRevision: number
  }): void
}>()

const showGuide = ref(false)
const isConnecting = ref(false)
const lastTestResult = ref<{ success: boolean, message: string } | null>(null)
const baseRevision = ref(props.revision)
let hydrated = false
const draft = ref<EditorDraft>({
  ...DEFAULT_S3_CONFIG,
  profileId: props.profileId || "",
  profileName: "",
})

const isConnected = computed(() => lastTestResult.value?.success === true)
const connectionStatus = computed(() => {
  if (!lastTestResult.value) return ""
  return lastTestResult.value.success
    ? props.i18n.statusConnected
    : props.i18n.statusDisconnected
})

function toConfig(): S3Config {
  const timeout = normalizeS3UploadTimeoutSec(draft.value.uploadTimeoutSec)
  draft.value.uploadTimeoutSec = timeout
  return {
    endpoint: draft.value.endpoint,
    accessKey: draft.value.accessKey,
    secretKey: draft.value.secretKey,
    bucket: draft.value.bucket,
    region: draft.value.region,
    pathStyle: draft.value.pathStyle,
    useSSL: draft.value.useSSL,
    allowSelfSigned: draft.value.allowSelfSigned,
    prefix: draft.value.prefix,
    uploadTimeoutSec: timeout,
  }
}

function syncFromProps(): void {
  if (!props.config || hydrated) {
    return
  }
  hydrated = true
  baseRevision.value = props.revision
  draft.value = {
    ...props.config,
    allowSelfSigned: props.config.allowSelfSigned ?? true,
    uploadTimeoutSec: normalizeS3UploadTimeoutSec(props.config.uploadTimeoutSec),
    profileId: props.profileId || "",
    profileName: props.profiles.find((item) => item.id === props.profileId)?.name || "",
  }
}

watch(() => props.config, syncFromProps, { immediate: true })
watch(() => props.profiles, (profiles) => {
  const profile = profiles.find((item) => item.id === draft.value.profileId)
  if (profile) {
    draft.value.profileName = profile.name
  }
})

function handleSave(): void {
  const config = toConfig()
  const profileName = draft.value.profileName.trim()
    || suggestS3ProfileName(config, "S3 Backup")
  const expectedRevision = baseRevision.value
  emit("saved", {
    config,
    profileId: draft.value.profileId || undefined,
    name: profileName,
    expectedRevision,
  })
  lastTestResult.value = null
}

/** 父级确认落盘后同步修订号；失败时不改基线，下一次提交仍会触发冲突保护 */
function markSaved(revision: number, profileId?: string): void {
  baseRevision.value = revision
  if (profileId) {
    draft.value.profileId = profileId
    const profile = props.profiles.find((item) => item.id === profileId)
    if (profile) {
      draft.value.profileName = profile.name
    }
  }
}

defineExpose({ markSaved })

async function handleTestConnection(): Promise<void> {
  if (isConnecting.value) return
  isConnecting.value = true
  lastTestResult.value = null
  try {
    lastTestResult.value = await props.onTestConnection(toConfig())
  } catch (err: unknown) {
    lastTestResult.value = {
      success: false,
      message: `${props.i18n.testException}: ${getErrorMessage(err)}`,
    }
  } finally {
    isConnecting.value = false
  }
}
</script>

<style scoped lang="scss">
@use "../styles/S3ConfigForm.scss";
@use "../styles/cards.scss";
@use "../styles/forms.scss";
</style>
