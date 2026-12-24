/**
 * S3 全量上传编排 composable
 *
 * 上传 data-backup/ 中的备份 ZIP（或本次刚生成的 ZIP）到 S3：
 * 列举云端已有对象做防重（全 key 精确匹配 + basename 尾部匹配兜底）→ 有界并发上传（单文件失败重试后继续）
 * → 上传与哈希并行执行 → 记录校验值与上传来源设备名（仅实际上传成功的文件）。
 * 日期子文件夹的 key 只取日期部分（YYYYMMDD），与本地 ZIP 目录语义一致。
 * 依赖由编排层 useBackupOrchestrator 注入，不接触其他 composable 的内部状态。
 */
import type { Ref } from "vue"
import type {
  BackupManager,
  BackupProgress,
  BackupResult,
  WorkspaceFile,
} from "../modules/BackupManager"
import type { BackupLogInput } from "../types"
import { showMessage } from "siyuan"
import { getNodeModules } from "@/utils/nodeModules"
import { summarizeS3ErrorText } from "@/utils/s3/errorText"
import { getErrorMessage } from "@/utils/stringUtils"
import {
  FULL_UPLOAD_CONCURRENCY,
  MSG_DESKTOP_ONLY,
} from "../types"
import {
  getBaseName,
  makeBackupTimestamp,
  runWithConcurrency,
} from "../utils"

/** 依赖注入：全部来自 index.vue 已有的状态与方法 */
export interface FullS3UploadDeps {
  getBackupManager: () => BackupManager | null
  isConfigured: Ref<boolean>
  /** 上传 key 构建（由编排层单点提供，与手动上传共用同一规则） */
  buildUploadKey: (relativePath: string, dateStamp?: string) => string
  listExistingKeys: () => Promise<Set<string>>
  /** 大文件感知上传磁盘文件（>100MB 自动分片；onProgress 按文件总字节上报，供进度条流动） */
  uploadFileSmart: (filePath: string, key: string, onProgress?: (sent: number, total: number) => void) => Promise<void>
  backupProgress: Ref<BackupProgress>
  addLog: (entry: BackupLogInput) => void
  /** 保存校验值（persistNow=false 仅更新内存不落盘，供批量循环使用） */
  saveChecksum: (fileName: string, filePath: string, fileSize: number, checksum: string, persistNow?: boolean) => Promise<void>
  /** 将内存中的校验值列表统一落盘（批量场景循环结束后调用一次） */
  persistChecksums: () => Promise<void>
  /** 批量记录上传来源设备名（仅实际上传成功的文件） */
  recordUploadHosts: (fileNames: string[]) => Promise<void>
  refreshBackupList: () => Promise<void>
  i18n: Record<string, string>
  /** 云端连接/上传失败：把短摘要交给面板统一提示（不写控制台） */
  onConnectionError?: (detail: string) => void
  /** 云端列表/上传恢复成功：清空面板提示 */
  onConnectionRestored?: () => void
}

/** 一次 S3 上传批次的最终计数（供编排层按同一结果记一条操作日志） */
export interface S3UploadSummary {
  totalFiles: number
  uploadedCount: number
  skippedCount: number
  failedCount: number
}

export function useFullS3Upload(deps: FullS3UploadDeps) {
  const {
    backupProgress,
    addLog,
    i18n,
  } = deps

  /** 收集待上传文件：latestZip 存在时仅上传该文件，否则扫描本地备份目录 */
  async function resolveFilesToUpload(
    backupManager: BackupManager,
    latestZip?: BackupResult | null,
  ): Promise<WorkspaceFile[]> {
    if (latestZip) {
      return [{
        fullPath: latestZip.filePath,
        relativePath: latestZip.fileName,
      }]
    }
    try {
      return await backupManager.getWorkspaceFiles((p) => {
        backupProgress.value = { ...p }
      })
    } catch (err: unknown) {
      // 扫描失败：记录失败日志后再抛出，避免整次上传在日志中不留痕迹
      addLog({
        type: "s3Upload",
        action: i18n.s3Upload,
        fileName: "",
        success: false,
        message: getErrorMessage(err),
      })
      throw err
    }
  }

  /**
   * 拉取云端已有对象（全 key 精确匹配 + basename 兜底，兼容历史目录布局）。
   * 列举失败时降级为「全部上传」并标记 listFailed，供结束后兜底刷新列表。
   */
  async function collectExistingObjects(): Promise<{
    keys: Set<string>
    baseNames: Set<string>
    listFailed: boolean
  }> {
    try {
      const keys = await deps.listExistingKeys()
      deps.onConnectionRestored?.()
      return {
        keys,
        baseNames: new Set([...keys].map((k) => getBaseName(k))),
        listFailed: false,
      }
    } catch (err: unknown) {
      deps.onConnectionError?.(summarizeS3ErrorText(getErrorMessage(err)) || "unknown")
      return {
        keys: new Set(),
        baseNames: new Set(),
        listFailed: true,
      }
    }
  }

  /** 上报上传进度（并发 worker 共享计数，只写展示所需字段） */
  function reportUploadProgress(fileName: string, processedCount: number, totalFiles: number): void {
    backupProgress.value = {
      phase: "uploading",
      currentFile: fileName,
      filesProcessed: processedCount,
      totalFiles,
      percent: Math.round((processedCount / totalFiles) * 100),
    }
  }

  /** 构建上传结果文案与消息级别（含失败文件数补充说明） */
  function buildUploadSummary(
    uploadedCount: number,
    skippedCount: number,
    failedCount: number,
  ): { msg: string, msgType: "info" | "error" } {
    let msg = uploadedCount > 0
      ? i18n.s3UploadResult.replace("{uploaded}", String(uploadedCount)).replace("{skipped}", String(skippedCount))
      : i18n.allFilesExist.replace("{skipped}", String(skippedCount))
    let msgType: "info" | "error" = "info"
    if (failedCount > 0) {
      msg += i18n.s3UploadFailedPart.replace("{failed}", String(failedCount))
      msgType = "error"
    }
    return {
      msg,
      msgType,
    }
  }

  /**
   * S3 备份
   * @param latestZip 若提供则只上传该 ZIP 文件（用于本地+S3 同时备份场景，避免重复上传历史备份）
   */
  async function performS3Backup(latestZip?: BackupResult | null): Promise<S3UploadSummary | null> {
    const backupManager = deps.getBackupManager()
    if (!backupManager) {
      return null
    }

    if (!deps.isConfigured.value) {
      throw new Error(i18n.s3NotConfigured)
    }

    const files = await resolveFilesToUpload(backupManager, latestZip)
    if (files.length === 0) {
      showMessage(i18n.noFilesToBackup, 3000, "info")
      return null
    }

    // 日期段取当日（作为 key 中备份文件自身日期缺失时的回退值）
    const dateStamp = makeBackupTimestamp().slice(0, 8)
    const node = getNodeModules()
    if (!node) {
      throw new Error(MSG_DESKTOP_ONLY)
    }
    const fs = node.fs.promises

    // 去重优化：上传前先获取 S3 已有文件列表，已存在的文件跳过上传
    // fetchBackupList 成功时已同步更新 backupList，无需备份结束后再次拉取
    const {
      keys: existingKeys,
      baseNames: existingBaseNames,
      listFailed,
    } = await collectExistingObjects()

    let skippedCount = 0
    let uploadedCount = 0
    let failedCount = 0 // 读取失败 + 上传失败
    let processedCount = 0 // 已处理文件数（含跳过 + 上传 + 失败）
    const uploadedNames: string[] = [] // 实际上传成功的文件名（hostMap 只记录这些）
    let firstUploadFailure: { label: string, error: string } | undefined

    // try/catch/finally 兜底：worker 意外抛错时记录失败日志，且保住已成功文件的校验值落盘
    try {
      await runWithConcurrency(files, FULL_UPLOAD_CONCURRENCY, async (file) => {
        const s3Key = deps.buildUploadKey(file.relativePath, dateStamp)

        // 去重：全 key 精确匹配，或 basename 已存在（历史目录布局兜底）即跳过
        if (existingKeys.has(s3Key) || existingBaseNames.has(getBaseName(file.relativePath))) {
          skippedCount++
          processedCount++
          reportUploadProgress(`${file.relativePath} (已跳过)`, processedCount, files.length)
          return
        }

        reportUploadProgress(file.relativePath, processedCount, files.length)

        // 先 stat 获取大小（校验值记录用）并兜底文件缺失；大文件分片与否由共享层 uploadFileSmart 内部判定
        let fileSize = 0
        try {
          const stats = await fs.stat(file.fullPath)
          fileSize = stats.size
        } catch (readErr: unknown) {
          console.warn(`[S3备份] 跳过无法读取的文件: ${file.relativePath}`, getErrorMessage(readErr))
          failedCount++
          processedCount++
          return
        }

        // 本 worker 已上报的最大百分比（并发 worker 间共享 processedCount 会造成读值竞态，用本地值去重）
        let lastReportedPercent = -1
        // 上传（重试由共享层 uploadFileSmart 内部按文件/分片处理，避免外层再整文件重传）与哈希并行执行
        const uploadPromise = (async (): Promise<boolean> => {
          try {
            // 字节级进度：单文件内发送比例折算到总进度（否则单大 ZIP 上传全程 0% 直跳 100%）
            await deps.uploadFileSmart(file.fullPath, s3Key, (sent, total) => {
              // 空文件 total 为 0（避免 0/0 得到 NaN）；并发 worker 共享 processedCount 时上限截断到 100
              const fileRatio = total > 0 ? sent / total : 1
              const percent = Math.min(100, Math.round(((processedCount + fileRatio) / files.length) * 100))
              if (percent !== lastReportedPercent) { // 整数百分比变化才更新，避免高频响应式触发
                lastReportedPercent = percent
                backupProgress.value = {
                  ...backupProgress.value,
                  percent,
                }
              }
            })
            return true
          } catch (error) {
            firstUploadFailure ??= {
              label: file.relativePath,
              error: getErrorMessage(error),
            }
            return false
          }
        })()
        const [uploadResult, hashResult] = await Promise.allSettled([
          uploadPromise,
          backupManager.computeFileHash(file.fullPath),
        ])

        // 失败原因已收集到 firstUploadFailure，批末统一输出；此处只判返回值
        if (uploadResult.status === "rejected" || uploadResult.value === false) {
          failedCount++
          processedCount++
          return
        }

        // 上传成功：保存校验值（哈希失败仅告警，不阻断）
        if (hashResult.status === "fulfilled") {
          await deps.saveChecksum(file.relativePath, file.fullPath, fileSize, hashResult.value, false)
        } else {
          console.warn("[S3备份] 计算校验值失败:", file.relativePath, getErrorMessage(hashResult.reason))
        }
        uploadedNames.push(file.relativePath)
        uploadedCount++
        processedCount++
      })
    } catch (err: unknown) {
      // 防御性兜底：worker 意外异常时记录失败日志再抛出，交由上层统一提示
      addLog({
        type: "s3Upload",
        action: i18n.s3Upload,
        fileName: "",
        success: false,
        message: getErrorMessage(err),
      })
      throw err
    } finally {
      // 批量统一落盘校验值（O(N) 写入 → O(1)）；零上传时跳过无意义写入
      // 落盘失败仅告警，避免掩盖循环内的原始上传错误
      if (uploadedCount > 0) {
        await deps.persistChecksums().catch((persistErr: unknown) => {
          console.warn("[S3备份] 校验值落盘失败:", getErrorMessage(persistErr))
        })
      }
    }

    // 同批次只把首个失败的短摘要交给面板提示（不放控制台，也避免逐文件刷屏）
    if (firstUploadFailure) {
      deps.onConnectionError?.(summarizeS3ErrorText(firstUploadFailure.error) || "unknown")
    } else {
      deps.onConnectionRestored?.()
    }

    backupProgress.value = {
      phase: "uploading",
      currentFile: "",
      filesProcessed: processedCount,
      totalFiles: files.length,
      percent: 100,
    }

    // 构建结果消息
    const {
      msg,
      msgType,
    } = buildUploadSummary(uploadedCount, skippedCount, failedCount)
    showMessage(msg, 3000, msgType)

    addLog({
      type: "s3Upload",
      action: i18n.s3Upload,
      // 日志文件名："N 个文件"（多文件时）；全部跳过时无文件名
      fileName: uploadedCount > 1 ? i18n.filesCount.replace("{count}", String(uploadedCount)) : (uploadedNames[0] ?? ""),
      success: failedCount === 0,
      message: msg,
    })

    // 仅记录实际上传成功的文件，避免覆盖其他设备的上传来源标记
    await deps.recordUploadHosts(uploadedNames)

    // 列表已在去重检查时刷新；仅当去重列举失败时兜底刷新一次
    if (listFailed) {
      await deps.refreshBackupList()
    }
    return {
      totalFiles: files.length,
      uploadedCount,
      skippedCount,
      failedCount,
    }
  }

  return { performS3Backup }
}
