/**
 * 工作区数据与云端最新备份的只读对比
 *
 * 并发扫描 data/ 最新修改时间与 S3 云端最新备份，仅读取元信息，
 * 不上传、不下载、不删除、不写持久化；结果供备份 Tab 常驻展示。
 */
import type { Ref } from "vue"
import type { BackupManager } from "../modules/BackupManager"
import type {
  LatestCloudBackup,
  LatestCompareStatus,
  LatestDataScanResult,
  S3FileInfo,
} from "../types"
import { ref } from "vue"
import { reportOperation } from "@/utils/operationLog"
import {
  compareLatestWithWorkspace,
  localizeBackupError,
  pickLatestCloudBackup,
} from "../utils"

/** 对比结果：status 为 failed 时 error 承载可展示原因 */
export interface LatestCompareResult {
  status: LatestCompareStatus | "failed"
  workspace: LatestDataScanResult | null
  cloud: LatestCloudBackup | null
  error?: string
}

/** 依赖注入：状态与读取方法均由编排层提供 */
export interface LatestCompareDeps {
  getBackupManager: () => BackupManager | null
  workspaceRoot: Ref<string>
  isConfigured: Ref<boolean>
  /** 任一备份/下载任务运行中时不启动对比，避免列表与进度状态交叉 */
  isAnyTaskRunning: () => boolean
  /** 严格版云端列表（失败抛出，区分「无备份」与「读取失败」） */
  listBackupsStrict: () => Promise<S3FileInfo[]>
  i18n: Record<string, string>
}

export function useLatestCompare(deps: LatestCompareDeps) {
  const isComparing = ref(false)
  const latestCompareResult = ref<LatestCompareResult | null>(null)

  /** 对比工作区最新修改与云端最新备份；只读，不产生任何备份副作用 */
  async function compareLatest(): Promise<void> {
    if (isComparing.value || deps.isAnyTaskRunning()) {
      return
    }
    if (!deps.isConfigured.value) {
      latestCompareResult.value = {
        status: "failed",
        workspace: null,
        cloud: null,
        error: deps.i18n.s3NotConfigured,
      }
      return
    }
    if (!deps.workspaceRoot.value) {
      latestCompareResult.value = {
        status: "failed",
        workspace: null,
        cloud: null,
        error: deps.i18n.noWorkspace,
      }
      return
    }
    const backupManager = deps.getBackupManager()
    if (!backupManager) {
      latestCompareResult.value = {
        status: "failed",
        workspace: null,
        cloud: null,
        error: deps.i18n.errManagerNotInitialized,
      }
      return
    }

    isComparing.value = true
    latestCompareResult.value = null
    const startedAt = Date.now()
    try {
      // 两侧并行读取：本地仅 stat，云端仅 ListObjects
      const [workspace, cloudFiles] = await Promise.all([
        backupManager.scanLatestData(),
        deps.listBackupsStrict(),
      ])
      const cloud = pickLatestCloudBackup(cloudFiles)
      const status = compareLatestWithWorkspace({
        workspaceMtime: workspace.latest?.mtime ?? null,
        cloudTimestamp: cloud?.timestamp ?? null,
      })
      latestCompareResult.value = {
        status,
        workspace,
        cloud,
      }
      // 显式只读对比：记一条结论，只含状态，不含文件清单或内容
      const statusLabels: Record<LatestCompareStatus, string> = {
        noCloudBackup: deps.i18n.compareNoCloud || "",
        emptyWorkspace: deps.i18n.compareEmptyWorkspace || "",
        workspaceNewer: deps.i18n.compareWorkspaceNewer || "",
        cloudUpToDate: deps.i18n.compareCloudUpToDate || "",
      }
      reportOperation({
        module: "s3Backup",
        action: "backup.compare",
        title: deps.i18n.logCompareLatest || deps.i18n.compareLatest || "",
        facts: [{ label: deps.i18n.logCompareResult || "", value: statusLabels[status] }],
      }, { outcome: "success", durationMs: Math.max(0, Date.now() - startedAt) })
    } catch (err: unknown) {
      latestCompareResult.value = {
        status: "failed",
        workspace: null,
        cloud: null,
        error: localizeBackupError(err, deps.i18n),
      }
      reportOperation({
        module: "s3Backup",
        action: "backup.compare",
        title: deps.i18n.logCompareLatest || deps.i18n.compareLatest || "",
      }, {
        outcome: "failed",
        error: deps.i18n.compareFailed || "",
        durationMs: Math.max(0, Date.now() - startedAt),
      })
    } finally {
      isComparing.value = false
    }
  }

  /** 清空对比结果（备份开始后旧结论即失效） */
  function resetLatestCompare(): void {
    latestCompareResult.value = null
  }

  return {
    isComparing,
    latestCompareResult,
    compareLatest,
    resetLatestCompare,
  }
}
