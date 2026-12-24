/**
 * 本地备份列表管理 composable
 *
 * 维护本地备份列表 / 上传状态 / 上传来源设备映射，
 * 提供列表扫描加载（backupManager 存在时以磁盘扫描为准，仅 manager 缺失时才读存储兆底）、
 * 删除、单文件上传至 S3 与防重判断。
 * 防重与 hostMap 均按 basename 比较（列表条目 name 可能含日期子目录前缀）。
 */
import type { Ref } from "vue"
import type { BackupManager } from "../modules/BackupManager"
import type {
  BackupLogInput,
  LocalBackupInfo,
  PersistFn,
  S3FileInfo,
} from "../types"
import { showMessage } from "siyuan"
import { ref } from "vue"
import { getNodeModules } from "@/utils/nodeModules"
import { summarizeS3ErrorText } from "@/utils/s3/errorText"
import { getErrorMessage } from "@/utils/stringUtils"
import { reportOperation } from "@/utils/operationLog"
import {
  MAX_LOCAL_BACKUP_COUNT,
  MAX_UPLOAD_HOST_MAP,
} from "../types"
import {
  getBaseName,
  getHostname,
} from "../utils"

/** 依赖注入：状态与方法均由编排层提供 */
export interface LocalBackupListDeps {
  getBackupManager: () => BackupManager | null
  persist: PersistFn
  getStorageHistory: () => Promise<{ list: LocalBackupInfo[] } | null>
  isConfigured: Ref<boolean>
  /** 云端备份列表（防重判断的比对来源） */
  backupList: Ref<S3FileInfo[]>
  /** 由文件 basename 构建 S3 上传 key */
  buildUploadKey: (fileName: string) => string
  /** 大文件感知上传本地备份磁盘文件（>100MB 自动分片，小文件整读单 PUT） */
  uploadFileSmart: (filePath: string, key: string) => Promise<void>
  refreshBackupList: () => Promise<void>
  addLog: (entry: BackupLogInput) => void
  i18n: Record<string, string>
  /** 云端上传失败：把短摘要交给面板统一提示（不写控制台） */
  onConnectionError?: (detail: string) => void
}

export function useLocalBackupList(deps: LocalBackupListDeps) {
  const { i18n } = deps

  const localBackupList = ref<LocalBackupInfo[]>([])
  const isLoadingLocal = ref(false)
  const uploadingItems = ref<Record<string, boolean>>({})
  /** 文件 basename → 上传来源设备名映射（云端列表展示用） */
  const uploadHostMap = ref<Record<string, string>>({})

  async function loadLocalBackupList(): Promise<void> {
    isLoadingLocal.value = true
    try {
      const backupManager = deps.getBackupManager()
      if (backupManager) {
        // 以磁盘扫描结果为准（包括空数组），保持存储与磁盘同步
        const scanned = await backupManager.scanBackupDir()
        const list = scanned.slice(0, MAX_LOCAL_BACKUP_COUNT)
        localBackupList.value = list
        await deps.persist((s) => s.backupHistory.save({ list }))
      } else {
        // backupManager 缺失（未配置工作区）时才读存储兜底
        const history = await deps.getStorageHistory()
        if (history?.list) {
          localBackupList.value = history.list.slice(0, MAX_LOCAL_BACKUP_COUNT)
        }
      }
    } catch (error) {
      console.error("[S3备份] 加载本地备份列表失败:", error)
    } finally {
      isLoadingLocal.value = false
    }
  }

  async function deleteLocalBackup(backup: LocalBackupInfo): Promise<void> {
    try {
      // eslint-disable-next-line no-alert -- 面板内统一使用原生确认框
      const confirmDelete = confirm(i18n.confirmDeleteBackup)
      if (!confirmDelete) {
        return
      }
      const backupManager = deps.getBackupManager()
      if (!backupManager) {
        deps.addLog({
          type: "localZip",
          action: i18n.deleteBackup,
          fileName: backup.name,
          success: false,
          message: i18n.errManagerNotInitialized,
        })
        showMessage(i18n.deleteFailed, 3000, "error")
        return
      }
      const startedAt = Date.now()
      const logSpec = {
        module: "s3Backup" as const,
        action: "backup.delete",
        title: i18n.logDeleteBackup || i18n.deleteBackup || "",
        target: backup.name,
        facts: [
          { label: i18n.logLocation || "", value: i18n.logLocationLocal || i18n.localBackups || "" },
        ],
      }
      await backupManager.deleteBackupFile(backup.path)
      // 按 path 过滤而非 name，避免同名文件误删
      localBackupList.value = localBackupList.value.filter((b) => b.path !== backup.path)
      await deps.persist((s) => s.backupHistory.save({ list: localBackupList.value }))
      // 与云端删除对称：本地删除同样写入操作日志，避免日志页漏记
      deps.addLog({
        type: "localZip",
        action: i18n.deleteBackup,
        fileName: backup.name,
        fileSize: backup.size,
        success: true,
      })
      showMessage(i18n.deleteSuccessBackup, 2000, "info")
      reportOperation(logSpec, { outcome: "success", durationMs: Math.max(0, Date.now() - startedAt) })
    } catch (error) {
      console.error("[S3备份] 删除本地备份失败:", error)
      reportOperation({
        module: "s3Backup",
        action: "backup.delete",
        title: i18n.logDeleteBackup || i18n.deleteBackup || "",
        target: backup.name,
        facts: [
          { label: i18n.logLocation || "", value: i18n.logLocationLocal || i18n.localBackups || "" },
        ],
      }, { outcome: "failed", error: i18n.deleteFailed || "" })
      deps.addLog({
        type: "localZip",
        action: i18n.deleteBackup,
        fileName: backup.name,
        success: false,
        message: getErrorMessage(error),
      })
      showMessage(i18n.deleteFailed, 3000, "error")
    }
  }

  /** 检查文件是否已存在于 S3 备份列表（按 basename 比较，兼容日期子目录条目） */
  function isAlreadyUploaded(fileName: string): boolean {
    const base = getBaseName(fileName)
    return deps.backupList.value.some((f) => f.name === base || f.key.endsWith(`/${base}`))
  }

  /** 批量记录上传来源设备名并持久化（仅传入实际上传成功的文件；超限丢弃最旧条目） */
  async function recordUploadHosts(fileNames: string[]): Promise<void> {
    const hostname = getHostname()
    if (!hostname || fileNames.length === 0) {
      return
    }
    const next = { ...uploadHostMap.value }
    for (const name of fileNames) {
      next[getBaseName(name)] = hostname
    }
    // 上限截断：对象键序即插入序，删除头部最旧条目，防止存储单调膨胀
    const keys = Object.keys(next)
    if (keys.length > MAX_UPLOAD_HOST_MAP) {
      for (const staleKey of keys.slice(0, keys.length - MAX_UPLOAD_HOST_MAP)) {
        delete next[staleKey]
      }
    }
    uploadHostMap.value = next
    await deps.persist((s) => s.uploadHostMap.save({ map: uploadHostMap.value }))
  }

  async function uploadLocalBackup(backup: LocalBackupInfo): Promise<void> {
    if (!getNodeModules() || !deps.isConfigured.value) {
      return
    }
    // 检查 S3 上是否已存在同名文件，已存在则提示并跳过
    if (isAlreadyUploaded(backup.name)) {
      showMessage(i18n.alreadyUploaded, 3000, "info")
      return
    }
    uploadingItems.value = {
      ...uploadingItems.value,
      [backup.path]: true,
    }
    const startedAt = Date.now()
    const logSpec = {
      module: "s3Backup" as const,
      action: "backup.upload",
      title: i18n.logUploadBackup || i18n.uploadToS3 || "",
      target: backup.name,
    }
    let logged = false
    try {
      // 上传 key 使用 basename：日期子目录条目上云后与顶层文件保持同一层级规则；磁盘路径版自动分片，不再整包 readFile
      const s3Key = deps.buildUploadKey(getBaseName(backup.name))
      await deps.uploadFileSmart(backup.path, s3Key)
      await recordUploadHosts([backup.name])
      deps.addLog({
        type: "s3Upload",
        action: i18n.uploadToS3,
        fileName: backup.name,
        success: true,
      })
      showMessage(i18n.uploadSuccess, 2000, "info")
      reportOperation(logSpec, { outcome: "success", durationMs: Math.max(0, Date.now() - startedAt) })
      logged = true
      await deps.refreshBackupList()
    } catch (err: unknown) {
      if (!logged) {
        reportOperation(logSpec, {
          outcome: "failed",
          error: i18n.uploadFailed || "",
          durationMs: Math.max(0, Date.now() - startedAt),
        })
      }
      const detail = summarizeS3ErrorText(getErrorMessage(err)) || i18n.uploadFailed
      deps.onConnectionError?.(detail)
      deps.addLog({
        type: "s3Upload",
        action: i18n.uploadToS3,
        fileName: backup.name,
        success: false,
        message: detail,
      })
      showMessage(`${i18n.uploadFailed}: ${detail}`, 5000, "error")
    } finally {
      // 删除键而非置 false，避免 uploadingItems 无限膨胀
      const next = { ...uploadingItems.value }
      delete next[backup.path]
      uploadingItems.value = next
    }
  }

  return {
    localBackupList,
    isLoadingLocal,
    uploadingItems,
    uploadHostMap,
    loadLocalBackupList,
    deleteLocalBackup,
    uploadLocalBackup,
    isAlreadyUploaded,
    recordUploadHosts,
  }
}
