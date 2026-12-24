// 密码箱云端备份的共享响应式状态 + 面板动作
//
// 管理器（自动备份/空闲锁定）与弹窗（手动操作）共用同一份状态；
// 服务层只抛错误码，这里负责把它翻成文案。
import type { VaultBackupPayload } from "../utils/backupCodec"
import type { S3ConnectionProfile } from "@/utils/s3/types"
import type {
  VaultBackupOutcome,
  VaultRestoreOutcome,
  VaultSnapshotListItem,
} from "../modules/vaultBackup/types"
import type { Plugin } from "siyuan"
import { ref } from "vue"
import { isS3ConfigUsable } from "@/utils/s3/configStore"
import { getS3ConnectionStore } from "@/utils/s3/connectionStore"
import { findSelectedS3Profile, toS3RuntimeConfig } from "@/utils/s3/connections"
import { summarizeS3ErrorText } from "@/utils/s3/errorText"
import { joinS3KeyPath } from "@/utils/s3/keys"
import { getErrorMessage } from "@/utils/stringUtils"
import { runLoggedOperation } from "@/utils/operationLog"
import { entries, requireStorage } from "./usePasswordVaultData"
import { useVaultI18n } from "./useVaultI18n"
import {
  deleteCloudSnapshot,
  exportVaultSnapshotToFile,
  listCloudSnapshots,
  openVaultSnapshot,
  performVaultBackup,
  restoreVault,
} from "../modules/vaultBackup/service"
import {
  VAULT_BACKUP_ERROR_KEYS,
} from "../modules/vaultBackup/types"
import { VAULT_S3_SUB_DIR, VaultBackupError } from "../utils/backupCodec"

/** 正在执行备份（手动/自动都会置位） */
export const vaultBackupBusy = ref(false)
/** 正在加载快照列表 */
export const vaultSnapshotsLoading = ref(false)
/** 云端快照列表 */
export const vaultSnapshots = ref<VaultSnapshotListItem[]>([])
/** 最近一次操作错误（已本地化；空串表示无错误） */
export const vaultBackupError = ref("")
/** 最近一次成功操作的结果文案（已本地化） */
export const vaultBackupNotice = ref("")
/** 最近一次成功上传的时间（epoch 毫秒） */
export const vaultLastUploadedAt = ref(0)
/** 最近一次上传的文件名 */
export const vaultLastUploadedName = ref("")
/** 最近一次上传的完整对象 key（云端路径，便于用户定位/复制） */
export const vaultLastUploadedKey = ref("")
/** 云端备份是否可用（桌面端 + 已配置 S3） */
export const vaultCloudAvailable = ref(false)
/** 云端配置摘要（只读展示） */
export const vaultCloudSummary = ref("")
/** 快照所在的云端目录（`s3://bucket/<prefix>/password-vault/`，便于用户定位/复制） */
export const vaultCloudDir = ref("")
/** 可供密码箱选择的共享连接档案；密码箱只在备份设置中保存所选的 id */
export const vaultS3Profiles = ref<S3ConnectionProfile[]>([])
export const vaultS3ProfileId = ref("")

/**
 * 把服务层异常翻成可展示文案。
 * @param t `useVaultI18n().t`
 */
export function localizeVaultBackupError(
  error: unknown,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  if (error instanceof VaultBackupError) {
    const key = VAULT_BACKUP_ERROR_KEYS[error.code]
    return summarizeS3ErrorText(key ? t(key) : error.code)
  }
  return summarizeS3ErrorText(getErrorMessage(error))
}

export function useVaultBackup(plugin: Plugin) {
  const { t } = useVaultI18n()

  /** 读取 S3 配置摘要 + 可用性（面板初始化 / 打开设置后调用） */
  async function refreshCloudStatus(): Promise<void> {
    try {
      const store = getS3ConnectionStore(plugin)
      await store.initialize()
      const settings = await requireStorage().backupSettings.loadOrDefault()
      vaultS3Profiles.value = store.getProfiles()
      vaultS3ProfileId.value = settings.s3ProfileId
      const scope = {
        profileId: settings.s3ProfileId,
        prefix: settings.s3RootPrefix,
        uploadTimeoutSec: settings.s3UploadTimeoutSec,
      }
      const profile = findSelectedS3Profile(store.getProfiles(), scope)
      const config = profile ? toS3RuntimeConfig(profile, scope) : null
      const usable = Boolean(profile) && isS3ConfigUsable(profile)
      vaultCloudAvailable.value = usable
      vaultCloudSummary.value = usable && config
        ? `${config.endpoint} / ${config.bucket} / ${config.prefix}`
        : ""
      vaultCloudDir.value = usable && config
        ? `s3://${config.bucket}/${joinS3KeyPath(config.prefix, VAULT_S3_SUB_DIR)}/`
        : ""
    } catch (err) {
      vaultCloudAvailable.value = false
      vaultCloudSummary.value = ""
      vaultCloudDir.value = ""
      console.warn("[密码箱] 读取 S3 配置失败:", getErrorMessage(err))
    }
  }

  /** 切换密码箱使用的共享连接；目录与超时仍保存在密码箱自己的备份设置中 */
  async function selectVaultProfile(profileId: string | number): Promise<void> {
    const id = String(profileId || "")
    try {
      const storage = requireStorage()
      const settings = await storage.backupSettings.loadOrDefault()
      if (settings.s3ProfileId === id) {
        return
      }
      const saved = await storage.backupSettings.save({ ...settings, s3ProfileId: id })
      if (!saved) {
        throw new Error("save failed")
      }
      await refreshCloudStatus()
      if (vaultCloudAvailable.value) {
        await refreshSnapshots()
      }
    } catch (err) {
      vaultBackupError.value = getErrorMessage(err)
    }
  }

  /** 读取最近一次上传时间（面板打开时回填） */
  async function refreshLastUploaded(): Promise<void> {
    try {
      const state = await requireStorage().backupState.loadOrDefault()
      vaultLastUploadedAt.value = state.lastUploadedAt
      vaultLastUploadedName.value = state.lastUploadedKey.split("/").pop() || ""
      vaultLastUploadedKey.value = state.lastUploadedKey
      if (state.lastError) {
        vaultBackupError.value = summarizeS3ErrorText(state.lastError)
      }
    } catch (err) {
      console.warn("[密码箱] 读取备份状态失败:", getErrorMessage(err))
    }
  }

  /** 刷新云端快照列表 */
  async function refreshSnapshots(): Promise<void> {
    vaultSnapshotsLoading.value = true
    vaultBackupError.value = ""
    try {
      vaultSnapshots.value = await listCloudSnapshots(plugin)
    } catch (err) {
      vaultSnapshots.value = []
      vaultBackupError.value = localizeVaultBackupError(err, t)
    } finally {
      vaultSnapshotsLoading.value = false
    }
  }

  /** 立即备份（返回结果；失败时把错误写进共享状态并抛出，便于调用方决定提示方式） */
  async function backupNow(force = true): Promise<VaultBackupOutcome> {
    vaultBackupBusy.value = true
    vaultBackupError.value = ""
    vaultBackupNotice.value = ""
    try {
      // 手动备份：只记条目数与生成的快照文件名；不记 S3 凭据、快照内容或密文
      const outcome = await runLoggedOperation({
        module: "passwordVault",
        action: "backup.cloud",
        title: t("logBackupCloud"),
        facts: [{ label: t("logFactEntries"), value: String(entries.value.length) }],
      }, () => performVaultBackup(plugin, { force }), {
        classifyResult: result => ({
          ...(result.skipped ? {} : { target: result.fileName }),
          facts: [{
            label: t("logFactResult"),
            value: result.skipped ? t("backupSkippedUnchanged") : t("logResultUploaded"),
          }],
        }),
        classifyError: () => ({ error: t("logBackupCloudFailed") }),
      })
      if (outcome.skipped) {
        vaultBackupNotice.value = t("backupSkippedUnchanged")
      } else {
        vaultLastUploadedAt.value = outcome.createdAt
        vaultLastUploadedName.value = outcome.fileName
        vaultLastUploadedKey.value = outcome.key
        vaultBackupNotice.value = t("backupSucceeded", {
          name: outcome.fileName,
          path: outcome.key,
        })
        await refreshSnapshots()
      }
      return outcome
    } catch (err) {
      vaultBackupError.value = localizeVaultBackupError(err, t)
      throw err
    } finally {
      vaultBackupBusy.value = false
    }
  }

  /** 删除云端快照 */
  async function deleteSnapshot(key: string): Promise<void> {
    vaultBackupError.value = ""
    try {
      // 只记快照文件名（不透明生成名），不记 S3 连接信息
      await runLoggedOperation({
        module: "passwordVault",
        action: "backup.delete",
        title: t("logBackupDelete"),
        target: key.split("/").pop() || t("logTargetSnapshot"),
      }, () => deleteCloudSnapshot(plugin, key), {
        classifyError: () => ({ error: t("logBackupDeleteFailed") }),
      })
      vaultBackupNotice.value = t("backupDeleted")
      await refreshSnapshots()
    } catch (err) {
      vaultBackupError.value = localizeVaultBackupError(err, t)
      throw err
    }
  }

  /** 解密快照并返回摘要（不落盘） */
  async function inspectSnapshot(text: string, password: string, fileName: string) {
    return openVaultSnapshot(text, password, fileName)
  }

  /** 覆盖式还原（调用前须先 inspect + 用户确认） */
  async function restore(
    payload: VaultBackupPayload,
    password: string,
    fileName: string,
  ): Promise<VaultRestoreOutcome> {
    vaultBackupError.value = ""
    vaultBackupNotice.value = ""
    try {
      // 还原：只记快照条目/分类数量与固定目标描述；不记主密码、快照文件名（本地文件名可能含用户信息）或内容
      const outcome = await runLoggedOperation({
        module: "passwordVault",
        action: "backup.restore",
        title: t("logBackupRestore"),
        target: t("logTargetSnapshot"),
        facts: [{ label: t("logFactSnapshotEntries"), value: String(payload.vault.entries.length) }],
      }, () => restoreVault(plugin, payload, password, fileName), {
        classifyResult: result => ({
          facts: [
            { label: t("logFactSnapshotEntries"), value: String(result.preview.entryCount) },
            { label: t("logFactCategories"), value: String(result.preview.categoryCount) },
          ],
        }),
        classifyError: () => ({ error: t("logBackupRestoreFailed") }),
      })
      vaultBackupNotice.value = t("restoreSucceeded", { count: outcome.preview.entryCount })
      await refreshLastUploaded()
      return outcome
    } catch (err) {
      vaultBackupError.value = localizeVaultBackupError(err, t)
      throw err
    }
  }

  /** 导出加密快照到本地文件 */
  async function exportToFile(): Promise<void> {
    vaultBackupError.value = ""
    try {
      // 导出加密快照：只记生成的文件名与条目数，不记快照内容/密钥
      const fileName = await runLoggedOperation({
        module: "passwordVault",
        action: "backup.export",
        title: t("logBackupExport"),
        facts: [{ label: t("logFactEntries"), value: String(entries.value.length) }],
      }, () => exportVaultSnapshotToFile(), {
        classifyResult: name => ({ target: name }),
        classifyError: () => ({ error: t("logBackupExportFailed") }),
      })
      vaultBackupNotice.value = t("exportSucceeded", { name: fileName })
    } catch (err) {
      vaultBackupError.value = localizeVaultBackupError(err, t)
      throw err
    }
  }

  return {
    t,
    // 共享状态（模板直接绑定模块级 ref）
    vaultBackupBusy,
    vaultSnapshotsLoading,
    vaultSnapshots,
    vaultBackupError,
    vaultBackupNotice,
    vaultLastUploadedAt,
    vaultLastUploadedName,
    vaultLastUploadedKey,
    vaultCloudAvailable,
    vaultCloudSummary,
    vaultCloudDir,
    vaultS3Profiles,
    vaultS3ProfileId,
    // 动作
    refreshCloudStatus,
    selectVaultProfile,
    refreshLastUploaded,
    refreshSnapshots,
    backupNow,
    deleteSnapshot,
    inspectSnapshot,
    restore,
    exportToFile,
  }
}
