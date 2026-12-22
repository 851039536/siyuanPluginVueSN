<!-- 密码箱备份面板 — 通用 Dialog 承载：快照（立即备份 / 还原 / 下载 / 删除）+ 设置（自动备份 / 保留份数 / 自动锁定 / KDF 升级） -->
<template>
  <!-- 统一 Teleport 到 body：与密码箱主弹窗（同为 z-index 10000）靠 DOM 顺序压在其上，
       否则 Dialog 的遮罩会被先挂载的主弹窗遮住 -->
  <Teleport to="body">
  <!-- ============ 主面板 ============ -->
  <Dialog
    :visible="visible"
    :header="t('backupTitle')"
    size="large"
    header-size="small"
    :close-label="t('backupClose')"
    :close-on-escape="restoreStep === 'idle'"
    dismissable-mask
    @update:visible="onDialogVisible"
  >
    <div
      class="backup-content"
      @mousemove="touch"
      @keydown="touch"
    >
      <Tabs
        :value="tab"
        size="small"
        @update:value="onTabChange"
      >
        <TabList :aria-label="t('backupTitle')">
          <Tab value="snapshots">
            {{ t('backupTabSnapshots') }}
          </Tab>
          <Tab value="settings">
            {{ t('backupTabSettings') }}
          </Tab>
        </TabList>

        <TabPanels>
          <!-- ============ 快照 ============ -->
          <TabPanel value="snapshots">
            <div class="backup-panel">
              <div class="backup-status">
                <div
                  v-if="vaultS3Profiles.length > 0"
                  class="status-row"
                >
                  <span class="status-label">{{ t('backupS3Profile') }}</span>
                  <Select
                    :model-value="vaultS3ProfileId"
                    :options="vaultS3ProfileOptions"
                    size="xsmall"
                    :aria-label="t('backupS3Profile')"
                    @update:model-value="selectVaultProfile"
                  />
                </div>
                <div class="status-row">
                  <span class="status-label">{{ t('backupCloudStatus') }}</span>
                  <span class="status-value">
                    {{ vaultCloudAvailable ? vaultCloudSummary : t('backupNotConfigured') }}
                  </span>
                </div>
                <div
                  v-if="vaultCloudAvailable"
                  class="status-row"
                >
                  <span class="status-label">{{ t('backupCloudDir') }}</span>
                  <span class="status-value path-value">
                    {{ vaultCloudDir }}
                    <Button
                      icon="copy"
                      variant="ghost"
                      size="xsmall"
                      dense
                      :title="t('backupCopyPath')"
                      @click="copyPath(vaultCloudDir)"
                    />
                  </span>
                </div>
                <div class="status-row">
                  <span class="status-label">{{ t('backupLastUploaded') }}</span>
                  <span class="status-value">
                    {{ vaultLastUploadedAt ? formatTime(vaultLastUploadedAt) : t('backupNeverUploaded') }}
                  </span>
                </div>
                <div
                  v-if="vaultLastUploadedKey"
                  class="status-row"
                >
                  <span class="status-label">{{ t('backupLocation') }}</span>
                  <span class="status-value path-value">
                    {{ vaultLastUploadedKey }}
                    <Button
                      icon="copy"
                      variant="ghost"
                      size="xsmall"
                      dense
                      :title="t('backupCopyPath')"
                      @click="copyPath(vaultLastUploadedKey)"
                    />
                  </span>
                </div>
                <Button
                  v-if="!vaultCloudAvailable"
                  size="small"
                  icon="settings"
                  @click="openS3Panel"
                >
                  {{ t('backupOpenS3Settings') }}
                </Button>
              </div>

              <div class="backup-actions">
                <Button
                  variant="primary"
                  size="small"
                  icon="cloudUpload"
                  :loading="vaultBackupBusy"
                  :disabled="!canOperateCloud"
                  @click="handleBackupNow"
                >
                  {{ t('backupNow') }}
                </Button>
                <Button
                  size="small"
                  icon="history"
                  :loading="vaultSnapshotsLoading"
                  :disabled="!vaultCloudAvailable"
                  @click="refreshSnapshots"
                >
                  {{ t('backupRefresh') }}
                </Button>
                <Button
                  size="small"
                  icon="download"
                  :disabled="!isLoggedIn"
                  @click="handleExportFile"
                >
                  {{ t('backupExportFile') }}
                </Button>
                <FileUpload
                  mode="basic"
                  accept=".json"
                  size="small"
                  :multiple="false"
                  :choose-label="t('restoreFromFile')"
                  @select="handleFileSelect"
                />
              </div>

              <div
                v-if="vaultBackupNotice"
                class="backup-notice"
              >
                {{ vaultBackupNotice }}
              </div>
              <div
                v-if="vaultBackupError"
                class="backup-error"
              >
                {{ vaultBackupError }}
              </div>

              <div class="snapshot-list">
                <div
                  v-for="item in vaultSnapshots"
                  :key="item.key"
                  class="snapshot-row"
                  :title="item.key"
                >
                  <div class="snapshot-main">
                    <span class="snapshot-time">
                      {{ item.timestamp ? formatTime(item.timestamp) : item.name }}
                    </span>
                    <Tag
                      size="xsmall"
                      :variant="item.isCurrentDevice ? 'primary' : 'secondary'"
                    >
                      {{ item.isCurrentDevice ? t('backupThisDevice') : t('backupOtherDevice') }}
                    </Tag>
                    <span class="snapshot-size">{{ formatFileSize(item.size) }}</span>
                  </div>
                  <div class="snapshot-actions">
                    <Button
                      icon="copy"
                      variant="ghost"
                      size="xsmall"
                      :title="t('backupCopyPath')"
                      @click="copyPath(item.key)"
                    />
                    <Button
                      icon="counterClockwise"
                      variant="ghost"
                      size="xsmall"
                      :title="t('restore')"
                      @click="startRestoreFromCloud(item)"
                    />
                    <Button
                      icon="download"
                      variant="ghost"
                      size="xsmall"
                      :title="t('backupDownload')"
                      @click="downloadSnapshot(item)"
                    />
                    <Button
                      icon="delete"
                      variant="ghost"
                      size="xsmall"
                      :title="t('delete')"
                      @click="deleteTarget = item"
                    />
                  </div>
                </div>
                <div
                  v-if="!vaultSnapshots.length && !vaultSnapshotsLoading"
                  class="snapshot-empty"
                >
                  {{ vaultCloudAvailable ? t('backupEmpty') : t('backupConfigureFirst') }}
                </div>
              </div>
            </div>
          </TabPanel>

          <!-- ============ 设置 ============ -->
          <TabPanel value="settings">
            <div class="backup-panel settings-panel">
              <div class="settings-block">
                <Switch
                  :model-value="autoBackupEnabled"
                  :label="t('backupAuto')"
                  :disabled="!isLoggedIn"
                  @update:model-value="onAutoBackupToggle"
                />
                <p class="hint-text">
                  {{ t('backupAutoHint') }}
                </p>

                <div class="field-row">
                  <span class="field-label">{{ t('backupKeepCount') }}</span>
                  <Select
                    :model-value="keepCount"
                    :options="keepOptions"
                    size="small"
                    :aria-label="t('backupKeepCount')"
                    @update:model-value="onKeepCountChange"
                  />
                </div>
              </div>

              <Divider />

              <div class="settings-block">
                <div class="field-row">
                  <span class="field-label">{{ t('securityAutoLock') }}</span>
                  <Select
                    :model-value="autoLockMinutes"
                    :options="autoLockOptions"
                    size="small"
                    :aria-label="t('securityAutoLock')"
                    @update:model-value="onAutoLockChange"
                  />
                </div>
                <Switch
                  :model-value="lockOnClose"
                  :label="t('securityLockOnClose')"
                  @update:model-value="onLockOnCloseChange"
                />
              </div>

              <Divider />

              <div class="settings-block">
                <div class="section-title">
                  {{ t('securityUpgradeTitle') }}
                </div>
                <p class="hint-text">
                  {{ t('securityUpgradeDesc', { current: vaultIterations, target: targetIterations }) }}
                </p>
                <div class="upgrade-row">
                  <Input
                    v-model="upgradePassword"
                    type="password"
                    size="small"
                    show-password
                    :placeholder="t('securityMasterPassword')"
                    :disabled="!isLoggedIn"
                  />
                  <Button
                    size="small"
                    :loading="upgrading"
                    :disabled="!canUpgrade"
                    @click="handleUpgrade"
                  >
                    {{ t('securityUpgradeAction') }}
                  </Button>
                </div>
                <div
                  v-if="upgradeNotice"
                  class="backup-notice"
                >
                  {{ upgradeNotice }}
                </div>
                <div
                  v-if="upgradeError"
                  class="backup-error"
                >
                  {{ upgradeError }}
                </div>
              </div>

              <p class="hint-text security-note">
                {{ t('securityNote') }}
              </p>
            </div>
          </TabPanel>
        </TabPanels>
      </Tabs>
    </div>

    <template #footer>
      <Button
        size="small"
        @click="onDialogVisible(false)"
      >
        {{ t('backupClose') }}
      </Button>
    </template>
  </Dialog>

  <!-- ============ 还原流程 ============ -->
  <Dialog
    :visible="restoreStep !== 'idle'"
    :header="t('restoreTitle')"
    size="small"
    header-size="xsmall"
    :close-label="t('backupClose')"
    dismissable-mask
    @update:visible="cancelRestore"
  >
    <div class="restore-content">
      <p class="restore-file">
        {{ restoreFileName }}
      </p>
      <p
        v-if="restoreSourceKey"
        class="restore-file muted"
      >
        {{ t('backupLocation') }}: {{ restoreSourceKey }}
      </p>

      <!-- 输入该快照的主密码 -->
      <template v-if="restoreStep === 'password'">
        <p class="hint-text">
          {{ t('restorePasswordHint') }}
        </p>
        <Input
          v-model="restorePassword"
          type="password"
          size="small"
          show-password
          :placeholder="t('securityMasterPassword')"
          @keydown.enter="verifyRestore"
        />
        <p
          v-if="restoreError"
          class="backup-error"
        >
          {{ restoreError }}
        </p>
      </template>

      <!-- 摘要 + 覆盖确认 -->
      <template v-else-if="restoreStep === 'preview'">
        <div class="preview-grid">
          <div class="preview-row">
            <span>{{ t('restoreCreatedAt') }}</span>
            <span>{{ preview ? formatTime(preview.createdAt) : '' }}</span>
          </div>
          <div class="preview-row">
            <span>{{ t('restoreDevice') }}</span>
            <span>{{ preview?.hostname || preview?.deviceId || '-' }}</span>
          </div>
          <div class="preview-row">
            <span>{{ t('restoreEntryCount') }}</span>
            <span>{{ preview?.entryCount ?? 0 }}</span>
          </div>
          <div class="preview-row">
            <span>{{ t('restoreCategoryCount') }}</span>
            <span>{{ preview?.categoryCount ?? 0 }}</span>
          </div>
          <div class="preview-row">
            <span>{{ t('restoreLocalEntryCount') }}</span>
            <span>{{ entries.length }}</span>
          </div>
        </div>
        <p class="warning-text">
          {{ t('restoreWarning') }}
        </p>
        <p
          v-if="restoreError"
          class="backup-error"
        >
          {{ restoreError }}
        </p>
      </template>

      <!-- 完成 -->
      <template v-else>
        <p class="backup-notice">
          {{ t('restoreDone', { count: preview?.entryCount ?? 0 }) }}
        </p>
        <p class="hint-text">
          {{ t('restoreLocalBackupAt') }}<br>
          <span class="mono">{{ localBackupPath }}</span>
        </p>
      </template>
    </div>

    <template #footer>
      <template v-if="restoreStep === 'password'">
        <Button
          size="small"
          variant="ghost"
          @click="cancelRestore"
        >
          {{ t('cancel') }}
        </Button>
        <Button
          size="small"
          variant="primary"
          :loading="restoreBusy"
          :disabled="!restorePassword.trim()"
          @click="verifyRestore"
        >
          {{ t('restoreContinue') }}
        </Button>
      </template>
      <template v-else-if="restoreStep === 'preview'">
        <Button
          size="small"
          variant="ghost"
          @click="cancelRestore"
        >
          {{ t('cancel') }}
        </Button>
        <Button
          size="small"
          variant="primary"
          :loading="restoreBusy"
          @click="confirmRestore"
        >
          {{ t('restoreConfirm') }}
        </Button>
      </template>
      <Button
        v-else
        size="small"
        variant="primary"
        @click="finishRestore"
      >
        {{ t('restoreFinish') }}
      </Button>
    </template>
  </Dialog>

  <!-- 删除云端快照二次确认 -->
  <ConfirmDialog
    :visible="deleteTarget !== null"
    :header="t('backupDeleteTitle')"
    :message="deleteTarget ? t('backupDeleteMessage', { name: deleteTarget.name }) : ''"
    :accept-label="t('delete')"
    :reject-label="t('cancel')"
    accept-severity="danger"
    @confirm="confirmDelete"
    @cancel="deleteTarget = null"
  />
  </Teleport>
</template>

<script setup lang="ts">
import type { VaultBackupPayload } from "../utils/backupCodec"
import type { VaultRestorePreview, VaultSnapshotListItem } from "../modules/vaultBackup/types"
import { computed, ref, watch } from "vue"
import Button from "@/components/Button.vue"
import ConfirmDialog from "@/components/ConfirmDialog.vue"
import Dialog from "@/components/Dialog.vue"
import Divider from "@/components/Divider.vue"
import FileUpload from "@/components/FileUpload.vue"
import Input from "@/components/Input.vue"
import Select from "@/components/Select.vue"
import Switch from "@/components/Switch.vue"
import Tab from "@/components/Tab.vue"
import TabList from "@/components/TabList.vue"
import TabPanel from "@/components/TabPanel.vue"
import TabPanels from "@/components/TabPanels.vue"
import Tabs from "@/components/Tabs.vue"
import Tag from "@/components/Tag.vue"
import { usePlugin } from "@/main"
import { copyToClipboard, triggerBlobDownload } from "@/utils/domUtils"
import { CUSTOM_EVENTS, emitCustomEvent } from "@/utils/eventBus"
import { formatFileSize, formatTime } from "@/utils/format"
import { showMessage } from "siyuan"
import {
  backupSettings,
  entries,
  isLoggedIn,
  lockVault,
  saveBackupSettings,
  saveSecuritySettings,
  securitySettings,
  vaultIterations,
} from "../composables/usePasswordVaultData"
import { usePasswordVaultAuth } from "../composables/usePasswordVaultAuth"
import { localizeVaultBackupError, useVaultBackup } from "../composables/useVaultBackup"
import { useVaultI18n } from "../composables/useVaultI18n"
import { getVaultBackupManager } from "../modules/vaultBackup/manager"
import { fetchCloudSnapshotText } from "../modules/vaultBackup/service"
import { AUTO_LOCK_OPTIONS, SNAPSHOT_KEEP_OPTIONS, TARGET_PBKDF2_ITERATIONS } from "../types/storage"

interface Props {
  visible: boolean
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: "close"): void
}>()

const plugin = usePlugin()
const { t } = useVaultI18n()
const { upgradeEncryption } = usePasswordVaultAuth()
const {
  vaultBackupBusy,
  vaultSnapshotsLoading,
  vaultSnapshots,
  vaultBackupError,
  vaultBackupNotice,
  vaultLastUploadedAt,
  vaultLastUploadedKey,
  vaultCloudAvailable,
  vaultCloudSummary,
  vaultCloudDir,
  vaultS3Profiles,
  vaultS3ProfileId,
  refreshCloudStatus,
  selectVaultProfile,
  refreshLastUploaded,
  refreshSnapshots,
  backupNow,
  deleteSnapshot,
  inspectSnapshot,
  restore,
  exportToFile,
} = useVaultBackup(plugin)

const vaultS3ProfileOptions = computed(() => vaultS3Profiles.value.map((profile) => ({
  label: profile.name || profile.bucket || profile.endpoint,
  value: profile.id,
})))

// ============ 视图状态 ============

const tab = ref<"snapshots" | "settings">("snapshots")

/** 设置项本地副本（改完立即落盘） */
const autoBackupEnabled = ref(backupSettings.value.autoBackupEnabled)
const keepCount = ref(backupSettings.value.keepSnapshotCount)
const autoLockMinutes = ref(securitySettings.value.autoLockMinutes)
const lockOnClose = ref(securitySettings.value.lockOnClose)

const keepOptions = SNAPSHOT_KEEP_OPTIONS.map((value) => ({
  value,
  label: t('backupKeepCountUnit', { count: value }),
}))
const autoLockOptions = AUTO_LOCK_OPTIONS.map((value) => ({
  value,
  label: value === 0 ? t('securityAutoLockNever') : t('securityAutoLockUnit', { count: value }),
}))

const targetIterations = TARGET_PBKDF2_ITERATIONS
const canUpgrade = computed(() => isLoggedIn.value && upgradePassword.value.trim().length > 0)
const canOperateCloud = computed(() => vaultCloudAvailable.value && isLoggedIn.value && !vaultBackupBusy.value)

/** KDF 升级 */
const upgradePassword = ref("")
const upgrading = ref(false)
const upgradeNotice = ref("")
const upgradeError = ref("")

// ============ 还原流程状态 ============

const restoreStep = ref<"idle" | "password" | "preview" | "done">("idle")
const restoreFileName = ref("")
/** 从云端还原时的对象 key（本地文件还原为空串） */
const restoreSourceKey = ref("")
const restoreText = ref("")
const restorePassword = ref("")
const restoreError = ref("")
const restoreBusy = ref(false)
const preview = ref<VaultRestorePreview | null>(null)
const restorePayload = ref<VaultBackupPayload | null>(null)
const localBackupPath = ref("")

/** 删除确认 */
const deleteTarget = ref<VaultSnapshotListItem | null>(null)

// ============ 生命周期 ============

let lastTouchAt = 0

/** 用户活动：重置空闲锁定计时（5s 节流，避免 mousemove 高频重建定时器） */
function touch(): void {
  const now = Date.now()
  if (now - lastTouchAt < 5000) {
    return
  }
  lastTouchAt = now
  getVaultBackupManager()?.touch()
}

function onTabChange(value: string | number): void {
  tab.value = value === "settings" ? "settings" : "snapshots"
}

/** Dialog 的关闭请求（关闭按钮 / Esc / 遮罩）统一走这里，顺带处理「关闭即锁定」 */
function onDialogVisible(value: boolean): void {
  if (value) {
    return
  }
  cancelRestore()
  if (securitySettings.value.lockOnClose) {
    lockVault()
  }
  emit("close")
}

/** 打开面板时刷新云端状态与列表，并重置还原流程 */
watch(
  () => props.visible,
  async (visible) => {
    if (!visible) {
      return
    }
    autoBackupEnabled.value = backupSettings.value.autoBackupEnabled
    keepCount.value = backupSettings.value.keepSnapshotCount
    autoLockMinutes.value = securitySettings.value.autoLockMinutes
    lockOnClose.value = securitySettings.value.lockOnClose
    upgradePassword.value = ""
    upgradeNotice.value = ""
    upgradeError.value = ""
    cancelRestore()
    touch()
    await refreshCloudStatus()
    await refreshLastUploaded()
    if (vaultCloudAvailable.value) {
      await refreshSnapshots()
    }
  },
  { immediate: true },
)

// ============ 动作 ============

function openS3Panel(): void {
  emitCustomEvent(CUSTOM_EVENTS.OPEN_S3_BACKUP)
}

async function handleBackupNow(): Promise<void> {
  try {
    await backupNow(true)
  } catch {
    // 错误已写进 vaultBackupError，由模板展示
  }
}

async function handleExportFile(): Promise<void> {
  try {
    await exportToFile()
  } catch {
    // 同上
  }
}

async function onAutoBackupToggle(value: boolean): Promise<void> {
  autoBackupEnabled.value = value
  await saveBackupSettings({ autoBackupEnabled: value })
}

async function onKeepCountChange(value: unknown): Promise<void> {
  const count = Number(value)
  if (!Number.isFinite(count)) {
    return
  }
  keepCount.value = count
  await saveBackupSettings({ keepSnapshotCount: count })
}

async function onAutoLockChange(value: unknown): Promise<void> {
  const minutes = Number(value)
  if (!Number.isFinite(minutes)) {
    return
  }
  autoLockMinutes.value = minutes
  await saveSecuritySettings({ autoLockMinutes: minutes })
  getVaultBackupManager()?.applySettings()
}

async function onLockOnCloseChange(value: boolean): Promise<void> {
  lockOnClose.value = value
  await saveSecuritySettings({ lockOnClose: value })
}

async function handleUpgrade(): Promise<void> {
  if (upgrading.value) {
    return
  }
  upgrading.value = true
  upgradeNotice.value = ""
  upgradeError.value = ""
  try {
    const error = await upgradeEncryption(upgradePassword.value.trim())
    if (error) {
      upgradeError.value = error
      return
    }
    upgradePassword.value = ""
    upgradeNotice.value = t('securityUpgradeDone')
  } catch (err) {
    upgradeError.value = err instanceof Error ? err.message : String(err)
  } finally {
    upgrading.value = false
  }
}

async function confirmDelete(): Promise<void> {
  const target = deleteTarget.value
  deleteTarget.value = null
  if (!target) {
    return
  }
  try {
    await deleteSnapshot(target.key)
  } catch {
    // 错误已写进 vaultBackupError
  }
}

/** 下载云端快照为本地文件（密文原样） */
async function downloadSnapshot(item: VaultSnapshotListItem): Promise<void> {
  try {
    const text = await fetchCloudSnapshotText(plugin, item.key)
    triggerBlobDownload(new Blob([text], { type: "application/json" }), item.name)
    showMessage(t('backupDownloadDone'), 2000, "info")
  } catch (err) {
    showMessage(err instanceof Error ? err.message : String(err), 3000, "error")
  }
}

/** 复制云端地址（目录 / 对象 key） */
async function copyPath(text: string): Promise<void> {
  if (!text) {
    return
  }
  const ok = await copyToClipboard(text)
  showMessage(ok ? t('backupCopied') : t('copyFailed'), 2000, ok ? "info" : "error")
}

// ============ 还原 ============

function resetRestoreState(): void {
  restoreStep.value = "idle"
  restoreFileName.value = ""
  restoreSourceKey.value = ""
  restoreText.value = ""
  restorePassword.value = ""
  restoreError.value = ""
  restoreBusy.value = false
  preview.value = null
  restorePayload.value = null
  localBackupPath.value = ""
}

function cancelRestore(): void {
  resetRestoreState()
}

async function startRestoreFromCloud(item: VaultSnapshotListItem): Promise<void> {
  restoreBusy.value = true
  restoreError.value = ""
  try {
    restoreText.value = await fetchCloudSnapshotText(plugin, item.key)
    restoreFileName.value = item.name
    restoreSourceKey.value = item.key
    restoreStep.value = "password"
  } catch (err) {
    vaultBackupError.value = err instanceof Error ? err.message : String(err)
  } finally {
    restoreBusy.value = false
  }
}

async function handleFileSelect(files: File[]): Promise<void> {
  const file = files[0]
  if (!file) {
    return
  }
  try {
    restoreText.value = await file.text()
    restoreFileName.value = file.name
    restoreSourceKey.value = ""
    restoreError.value = ""
    restoreStep.value = "password"
  } catch {
    vaultBackupError.value = t('backupErrInvalidJson')
  }
}

async function verifyRestore(): Promise<void> {
  if (restoreBusy.value) {
    return
  }
  restoreBusy.value = true
  restoreError.value = ""
  try {
    const opened = await inspectSnapshot(restoreText.value, restorePassword.value, restoreFileName.value)
    restorePayload.value = opened.payload
    preview.value = opened.preview
    restoreStep.value = "preview"
  } catch (err) {
    restoreError.value = localizeVaultBackupError(err, t)
  } finally {
    restoreBusy.value = false
  }
}

async function confirmRestore(): Promise<void> {
  const payload = restorePayload.value
  if (!payload || restoreBusy.value) {
    return
  }
  restoreBusy.value = true
  restoreError.value = ""
  try {
    const outcome = await restore(payload, restorePassword.value, restoreFileName.value)
    preview.value = outcome.preview
    localBackupPath.value = outcome.localBackupPath
    restoreStep.value = "done"
  } catch (err) {
    restoreError.value = localizeVaultBackupError(err, t)
  } finally {
    restoreBusy.value = false
  }
}

function finishRestore(): void {
  resetRestoreState()
  onDialogVisible(false)
}
</script>

<style lang="scss" scoped>
@use '../styles/VaultBackupModal.scss';
</style>
