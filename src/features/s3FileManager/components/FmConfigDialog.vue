<!-- S3 配置弹窗 — 选择/新建共享连接档案、测试草稿连接；保存后由父组件写本功能的浏览范围 -->
<template>
  <Teleport to="body">
    <Dialog
      :visible="true"
      size="medium"
      :header="i18n.configTitle"
      @update:visible="emit('close')"
    >
      <S3ConnectionEditor
        v-model="draft"
        :profiles="profiles"
        :i18n="i18n"
        size="small"
        :timeout-label="i18n.uploadTimeoutSec"
        @update:model-value="clearFeedback"
      />

      <!-- 连接测试结果 -->
      <div
        v-if="testResult"
        class="fm-config-result"
        :class="testResult.success ? 'success' : 'error'"
      >
        {{ testResult.message }}
      </div>
      <Message
        v-if="saveError"
        severity="error"
        size="xsmall"
        closable
        @close="saveError = null"
      >
        {{ saveError }}
      </Message>

      <template #footer>
        <div class="fm-dialog-footer-right">
          <!-- 按钮："测试连接"（Button 内部已把 loading 并入 disabled） -->
          <Button
            variant="ghost"
            size="small"
            :loading="testing"
            @click="handleTest"
          >
            {{ i18n.testConnection }}
          </Button>
          <!-- 按钮："保存" -->
          <Button
            variant="primary"
            size="small"
            :loading="saving"
            @click="handleSave"
          >
            {{ i18n.save }}
          </Button>
        </div>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue"
import type { S3Config } from "@/utils/s3/types"
import type { S3ConnectionProfile } from "@/utils/s3/types"
import { DEFAULT_S3_CONFIG } from "@/utils/s3/types"
import type { S3ConnectionScope } from "@/utils/s3/connections"
import {
  EMPTY_S3_SCOPE,
  findSelectedS3Profile,
  normalizeS3UploadTimeoutSec,
  suggestS3ProfileName,
} from "@/utils/s3/connections"
import { S3Client, composeS3TestMessage } from "@/utils/s3/s3Client"
import type { S3TestTexts } from "@/utils/s3/s3Client"
import { getErrorMessage } from "@/utils/stringUtils"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import Message from "@/components/Message.vue"
import S3ConnectionEditor from "@/components/S3ConnectionEditor.vue"
import type { S3FileManagerI18n } from "../types"
import type { S3FileManagerStorage } from "../types/storage"

const props = defineProps<{
  storage: S3FileManagerStorage
  i18n: S3FileManagerI18n
}>()

const emit = defineEmits<{
  /** 共享档案已保存；父组件保存自己的浏览范围、应用配置并刷新 */
  saved: [{ config: S3Config, profileId: string, revision: number }]
  close: []
}>()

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

const draft = ref<EditorDraft>({
  ...DEFAULT_S3_CONFIG,
  profileId: "",
  profileName: "",
})
const testing = ref(false)
const saving = ref(false)
const testResult = ref<{ success: boolean; message: string } | null>(null)
const saveError = ref<string | null>(null)
const profiles = ref<S3ConnectionProfile[]>([])
const revision = ref(0)
const scope = ref<S3ConnectionScope>({ ...EMPTY_S3_SCOPE })

// 全文件统一用解构后的 i18n，不再与 props.i18n 混写
const { i18n } = props

/** 归一化超时字段（空值/非法值回退默认） */
function normalizeTimeout(value: unknown): number {
  return normalizeS3UploadTimeoutSec(value)
}

function clearFeedback(): void {
  testResult.value = null
  saveError.value = null
}

/** 归一化并快照当前表单为 S3Config */
function snapshot(): S3Config {
  const timeout = normalizeTimeout(draft.value.uploadTimeoutSec)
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

/** 将共享档案投影到表单；目录范围只来自本功能自己的设置 */
function fillForm(profile: S3ConnectionProfile | null): void {
  draft.value = {
    ...DEFAULT_S3_CONFIG,
    prefix: scope.value.prefix,
    uploadTimeoutSec: scope.value.uploadTimeoutSec,
    profileId: profile?.id || "",
    profileName: profile?.name || "",
    ...profile,
  }
}

/** 挂载时读取共享档案与本功能范围 */
onMounted(async () => {
  try {
    await props.storage.connections.initialize()
    scope.value = await props.storage.settings.loadOrDefault()
    profiles.value = props.storage.connections.getProfiles()
    revision.value = props.storage.connections.getRevision()
    const selected = findSelectedS3Profile(profiles.value, scope.value)
    fillForm(selected)
  } catch (err) {
    saveError.value = `${i18n.configLoadFailed}: ${getErrorMessage(err)}`
  }
})

/** 测试连接：S3Client.testConnection 内部已收敛所有异常为结果对象，故无需 try/catch */
async function handleTest(): Promise<void> {
  if (testing.value) { return }
  testing.value = true
  testResult.value = null
  try {
    // 共享层只返回结果码，展示文案按本模块 i18n 组装（避免英文界面混入中文）
    const result = await new S3Client(snapshot()).testConnection()
    testResult.value = {
      success: result.success,
      message: composeS3TestMessage(result, {
        connected: i18n.testConnected,
        connectedViaList: i18n.testConnectedViaList,
        authFailed: i18n.testAuthFailed,
        bucketMissing: i18n.testBucketMissing,
        httpFailed: i18n.testHttpFailed,
        exception: i18n.testException,
      } satisfies S3TestTexts),
    }
  } finally {
    // 放 finally：构造客户端/组装文案若有意外异常，按钮不会永久停在 loading
    testing.value = false
  }
}

/** 保存共享档案并通知父组件写本功能的浏览范围 */
async function handleSave(): Promise<void> {
  if (saving.value) { return }
  saving.value = true
  try {
    const config = snapshot()
    saveError.value = null
    const store = props.storage.connections
    let savedId = draft.value.profileId
    if (savedId) {
      const existing = store.getProfile(savedId)
      if (!existing) {
        throw new Error(i18n.clientNotInitialized)
      }
      const result = await store.updateProfile({
        ...existing,
        name: draft.value.profileName.trim() || suggestS3ProfileName(config, "S3 File Manager"),
        endpoint: config.endpoint,
        accessKey: config.accessKey,
        secretKey: config.secretKey,
        bucket: config.bucket,
        region: config.region,
        pathStyle: config.pathStyle,
        useSSL: config.useSSL,
        allowSelfSigned: config.allowSelfSigned,
      }, revision.value)
      if (!result.ok) {
        saveError.value = result.conflict ? i18n.profileConflict : `${i18n.saveFailed}: ${result.error || ""}`
        return
      }
      revision.value = result.revision
    } else {
      const result = await store.createProfile(
        config,
        revision.value,
        draft.value.profileName.trim() || suggestS3ProfileName(config, "S3 File Manager"),
      )
      if (!result.ok) {
        saveError.value = result.conflict ? i18n.profileConflict : `${i18n.saveFailed}: ${result.error || ""}`
        return
      }
      savedId = result.profile.id
      draft.value.profileId = savedId
      revision.value = result.revision
    }
    profiles.value = store.getProfiles()
    emit("saved", { config, profileId: savedId, revision: revision.value })
  } catch (err) {
    saveError.value = `${i18n.saveFailed}: ${getErrorMessage(err)}`
  } finally {
    saving.value = false
  }
}
</script>

<style scoped lang="scss">
@use "../styles/FmConfigDialog.scss";
</style>
