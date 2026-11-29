// 思源内置同步 S3 的只读检查（配置读取 + 云端快照列举）
import type { BackupManager } from "../modules/BackupManager"
import type {
  NativeSyncCheckResult,
  NativeSyncCloudSnapshot,
  NativeSyncConfig,
} from "../types"
/**
 * 思源内置同步 S3 的只读检查
 *
 * 读取 window.siyuan.config.sync（不读密钥），调用内核
 * /api/repo/getCloudRepoSnapshots 获取云端同步快照，并与工作区 data/ 最新修改时间比较。
 * 仅执行配置读取、文件 stat 与云端快照列举，不触发同步上传/下载，不修改同步配置。
 */
import type { SnapshotInfo } from "@/api"
import { ref } from "vue"
import { SYNC_PROVIDER_S3 } from "../types"
import {
  compareLatestWithWorkspace,
  localizeBackupError,
  pickLatestByCreated,
} from "../utils"

/** 依赖注入：本地扫描与云端快照列表均由编排层提供 */
export interface NativeSyncCheckDeps {
  getBackupManager: () => BackupManager | null
  /** 严格版云端快照列表（失败抛出，区分「无快照」与「读取失败」） */
  fetchCloudSnapshots: () => Promise<SnapshotInfo[]>
  i18n: Record<string, string>
}

/** 从渲染进程配置读取思源内置同步的 S3 信息（不读取 accessKey/secretKey） */
function readNativeSyncConfig(): NativeSyncConfig {
  try {
    const sync = window.siyuan?.config?.sync
    return {
      provider: typeof sync?.provider === "number" ? sync.provider : -1,
      enabled: Boolean(sync?.enabled),
      configured: Boolean(sync?.configured),
      endpoint: String(sync?.s3?.endpoint || "").trim(),
      bucket: String(sync?.s3?.bucket || "").trim(),
      synced: typeof sync?.synced === "number" ? sync.synced : 0,
      lastResult: typeof sync?.lastResult === "number" ? sync.lastResult : 0,
    }
  } catch {
    // window/globalThis 不可用（纯 Node 测试）
    return {
      provider: -1,
      enabled: false,
      configured: false,
      endpoint: "",
      bucket: "",
      synced: 0,
      lastResult: 0,
    }
  }
}

export function useNativeSyncCheck(deps: NativeSyncCheckDeps) {
  const nativeSyncConfig = ref<NativeSyncConfig>(readNativeSyncConfig())
  const isCheckingNativeSync = ref(false)
  const nativeSyncCheckResult = ref<NativeSyncCheckResult | null>(null)

  /** 重新读取思源同步配置（配置可能在面板打开期间被修改） */
  function refreshNativeSyncConfig(): void {
    nativeSyncConfig.value = readNativeSyncConfig()
  }

  /** 检查思源内置同步 S3 的云端最新快照与工作区最新修改 */
  async function checkNativeSync(): Promise<void> {
    if (isCheckingNativeSync.value) {
      return
    }
    const config = readNativeSyncConfig()
    nativeSyncConfig.value = config
    if (config.provider !== SYNC_PROVIDER_S3) {
      nativeSyncCheckResult.value = {
        status: "notS3",
        config,
        workspace: null,
        cloud: null,
      }
      return
    }
    if (!config.endpoint || !config.bucket) {
      nativeSyncCheckResult.value = {
        status: "notConfigured",
        config,
        workspace: null,
        cloud: null,
      }
      return
    }
    const backupManager = deps.getBackupManager()
    if (!backupManager) {
      nativeSyncCheckResult.value = {
        status: "failed",
        config,
        workspace: null,
        cloud: null,
        error: deps.i18n.errManagerNotInitialized,
      }
      return
    }

    isCheckingNativeSync.value = true
    nativeSyncCheckResult.value = null
    try {
      // 两侧并行读取：本地仅 stat，云端仅列举快照元数据
      const [workspace, snapshots] = await Promise.all([
        backupManager.scanLatestData(),
        deps.fetchCloudSnapshots(),
      ])
      const latest = pickLatestByCreated(snapshots)
      if (!latest) {
        nativeSyncCheckResult.value = {
          status: "noCloudSnapshot",
          config,
          workspace,
          cloud: null,
        }
        return
      }
      const cloud: NativeSyncCloudSnapshot = {
        id: latest.id,
        created: latest.created ?? 0,
        memo: latest.memo || "",
        count: latest.count ?? 0,
        size: latest.size ?? 0,
        hSize: latest.hSize || "",
        systemName: latest.systemName || "",
        systemOS: latest.systemOS || "",
      }
      const compareStatus = compareLatestWithWorkspace({
        workspaceMtime: workspace.latest?.mtime ?? null,
        cloudTimestamp: cloud.created > 0 ? cloud.created : null,
      })
      nativeSyncCheckResult.value = {
        status: compareStatus === "noCloudBackup" ? "noCloudSnapshot" : compareStatus,
        config,
        workspace,
        cloud,
      }
    } catch (err: unknown) {
      nativeSyncCheckResult.value = {
        status: "failed",
        config,
        workspace: null,
        cloud: null,
        error: localizeBackupError(err, deps.i18n),
      }
      console.warn("[S3备份] 思源同步 S3 检查失败:", err)
    } finally {
      isCheckingNativeSync.value = false
    }
  }

  return {
    nativeSyncConfig,
    isCheckingNativeSync,
    nativeSyncCheckResult,
    refreshNativeSyncConfig,
    checkNativeSync,
  }
}
