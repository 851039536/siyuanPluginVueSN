<!-- 配置 Tab — 备份模式 / 自动备份 / S3 配置表单 + 保存内联反馈 -->
<template>
  <div class="settings-container">
    <BackupModeSelector
      :model-value="orch.backupModeLocal"
      :i18n="i18n"
      @update:model-value="orch.onBackupModeChanged"
    />

    <AutoBackupCard
      v-model:auto-backup-enabled="orch.autoBackupEnabled"
      v-model:backup-frequency="orch.backupFrequency"
      v-model:backup-time="orch.backupTime"
      v-model:keep-backup-count="orch.keepBackupCount"
      :i18n="i18n"
    />

    <section class="card-section">
      <S3ConfigForm
        ref="configFormRef"
        :config="orch.s3Config"
        :profiles="orch.s3Profiles"
        :revision="orch.s3ConnectionsRevision"
        :profile-id="orch.s3ProfileId"
        :i18n="i18n"
        :on-test-connection="orch.testConnection"
        @saved="handleConfigSaved"
      />
      <!-- 保存结果内联提示：面板遮罩会盖住全局 toast，必须在面板内反馈 -->
      <Message
        v-if="saveFeedback"
        class="config-save-feedback"
        :severity="saveFeedback.severity"
        size="xsmall"
        closable
        :life="saveFeedback.severity === 'success' ? 4000 : 0"
        @close="saveFeedback = null"
      >
        {{ saveFeedback.text }}
      </Message>
    </section>
  </div>
</template>

<script setup lang="ts">
import type { BackupOrchestrator } from "../composables/useBackupOrchestrator"
import type { S3Config } from "../types"
import { ref } from "vue"
import Message from "@/components/Message.vue"
import AutoBackupCard from "./AutoBackupCard.vue"
import BackupModeSelector from "./BackupModeSelector.vue"
import S3ConfigForm from "./S3ConfigForm.vue"

const props = defineProps<{
  /** 备份编排聚合对象（由面板持有，本组件仅做视图投影） */
  orch: BackupOrchestrator
  i18n: Record<string, string>
}>()

interface SaveFeedback {
  severity: "success" | "error"
  text: string
}

const saveFeedback = ref<SaveFeedback | null>(null)
const configFormRef = ref<{ markSaved: (revision: number, profileId?: string) => void } | null>(null)

/** 保存配置：加密落盘成功后才应用；结果写回面板内联提示 */
async function handleConfigSaved(payload: {
  config: S3Config
  profileId?: string
  name?: string
  expectedRevision: number
}): Promise<void> {
  const result = await props.orch.saveS3Config(
    payload.config,
    payload.profileId,
    payload.expectedRevision,
    payload.name,
  )
  if (result.success) {
    configFormRef.value?.markSaved(result.revision || 0, result.profileId)
    // 提示："配置已保存"
    saveFeedback.value = {
      severity: "success",
      text: props.i18n.configSaved,
    }
    return
  } else if (result.conflict) {
    saveFeedback.value = {
      severity: "error",
      text: props.i18n.profileConflict,
    }
    return
  }
  // 提示："配置保存失败"（技术原因仅作补充）
  saveFeedback.value = {
    severity: "error",
    text: result.error
      ? `${props.i18n.configSaveFailed}: ${result.error}`
      : props.i18n.configSaveFailed,
  }
}
</script>

<style scoped lang="scss">
@use "../styles/ConfigTab.scss";
@use "../styles/cards.scss";
@use "../styles/layout.scss";
</style>
