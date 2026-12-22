<!-- S3 连接档案编辑器：两处功能共用同一组字段定义，目录前缀与超时仍由各功能提供模型 -->
<template>
  <div class="s3-connection-editor">
    <p class="s3-connection-editor__shared-hint">{{ i18n.profileSharedHint }}</p>
    <div class="s3-connection-editor__grid">
      <div class="s3-connection-editor__group">
        <Select
          :model-value="model.profileId"
          :options="profileOptions"
          :size="size"
          :label="i18n.profileLabel"
          :placeholder="i18n.profilePlaceholder"
          @update:model-value="handleProfileSelected"
        />
      </div>
      <div class="s3-connection-editor__group">
        <Input
          v-model="profileName"
          :size="size"
          :label="i18n.profileName"
          :placeholder="i18n.profileNameHint"
        />
      </div>
      <div class="s3-connection-editor__group">
        <Button variant="ghost" :size="size" @click="handleNewProfile">
          {{ i18n.newProfile }}
        </Button>
      </div>
      <div class="s3-connection-editor__group">
        <Input
          v-model="endpoint"
          :size="size"
          :label="i18n.endpoint"
          :placeholder="i18n.endpointHint"
        />
      </div>
      <div class="s3-connection-editor__group">
        <Input
          v-model="accessKey"
          :size="size"
          :label="i18n.accessKey"
          placeholder="AKIAIOSFODNN7EXAMPLE"
        />
      </div>
      <div class="s3-connection-editor__group">
        <Input
          v-model="secretKey"
          type="password"
          show-password
          :size="size"
          :label="i18n.secretKey"
          placeholder="wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"
        />
      </div>
      <div class="s3-connection-editor__group">
        <Input
          v-model="bucket"
          :size="size"
          :label="i18n.bucket"
          :placeholder="i18n.bucketHint"
        />
      </div>
      <div class="s3-connection-editor__group">
        <Input
          v-model="region"
          :size="size"
          :label="i18n.region"
          :placeholder="i18n.regionHint"
        />
      </div>
      <div class="s3-connection-editor__group">
        <Input
          v-model="prefix"
          :size="size"
          :label="i18n.prefix"
          :placeholder="i18n.prefixHint"
        />
      </div>
      <div class="s3-connection-editor__group">
        <Input
          v-model="uploadTimeoutSec"
          type="number"
          :size="size"
          :label="timeoutLabel || i18n.uploadTimeout"
          :placeholder="String(DEFAULT_UPLOAD_TIMEOUT_SEC)"
        />
        <span v-if="timeoutHint" class="s3-connection-editor__hint">{{ timeoutHint }}</span>
      </div>
      <div class="s3-connection-editor__group">
        <Switch
          v-model="pathStyle"
          :size="size"
          :label="i18n.pathStyle"
        />
        <span v-if="pathStyleHint" class="s3-connection-editor__hint">{{ pathStyleHint }}</span>
      </div>
      <div class="s3-connection-editor__group">
        <Switch
          v-model="useSSL"
          :size="size"
          :label="i18n.useSSL"
        />
      </div>
      <div class="s3-connection-editor__group">
        <Switch
          v-model="allowSelfSigned"
          :size="size"
          :label="i18n.allowSelfSigned"
        />
        <span v-if="allowSelfSignedHint" class="s3-connection-editor__hint">{{ allowSelfSignedHint }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue"
import type { S3ConnectionProfile } from "@/utils/s3/types"
import { DEFAULT_S3_CONNECTION, DEFAULT_UPLOAD_TIMEOUT_SEC } from "@/utils/s3/types"
import Button from "./Button.vue"
import Input from "./Input.vue"
import Select from "./Select.vue"
import Switch from "./Switch.vue"

export interface S3ConnectionEditorModel {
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

const model = defineModel<S3ConnectionEditorModel>({ required: true })

const props = withDefaults(defineProps<{
  profiles: S3ConnectionProfile[]
  i18n: Record<string, string>
  size?: "small" | "xsmall"
  timeoutLabel?: string
  timeoutHint?: string
  pathStyleHint?: string
  allowSelfSignedHint?: string
}>(), {
  size: "small",
})

const profileOptions = computed(() => props.profiles.map((profile) => ({
  label: profile.name || profile.bucket || profile.endpoint,
  value: profile.id,
})))

/** 每个字段都替换整个模型发回父组件，避免直接改 props 对象 */
function field<K extends keyof S3ConnectionEditorModel>(key: K) {
  return computed({
    get: () => model.value[key],
    set: (value) => {
      model.value = { ...model.value, [key]: value }
    },
  })
}

const profileName = field("profileName")
const endpoint = field("endpoint")
const accessKey = field("accessKey")
const secretKey = field("secretKey")
const bucket = field("bucket")
const region = field("region")
const prefix = field("prefix")
const uploadTimeoutSec = field("uploadTimeoutSec")
const pathStyle = field("pathStyle")
const useSSL = field("useSSL")
const allowSelfSigned = field("allowSelfSigned")

function handleProfileSelected(value: string | number): void {
  const id = String(value || "")
  const profile = props.profiles.find((item) => item.id === id)
  if (!profile) {
    model.value = { ...model.value, profileId: id, profileName: "" }
    return
  }
  model.value = {
    ...model.value,
    profileId: profile.id,
    profileName: profile.name,
    endpoint: profile.endpoint,
    accessKey: profile.accessKey,
    secretKey: profile.secretKey,
    bucket: profile.bucket,
    region: profile.region,
    pathStyle: profile.pathStyle,
    useSSL: profile.useSSL,
    allowSelfSigned: profile.allowSelfSigned,
  }
}

function handleNewProfile(): void {
  model.value = {
    ...model.value,
    ...DEFAULT_S3_CONNECTION,
    profileId: "",
    profileName: "",
    // 新建连接不应顺带改变当前功能的目录范围与超时
    prefix: model.value.prefix,
    uploadTimeoutSec: model.value.uploadTimeoutSec,
  }
}
</script>

<style scoped lang="scss">
@use "./styles/S3ConnectionEditor.scss";
</style>
