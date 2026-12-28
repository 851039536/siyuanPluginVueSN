/**
 * S3 备份编排 composable
 *
 * 聚合 useS3Backup/useWorkspaceSettings/useLocalBackupList/useFullS3Upload/
 * useCloudBackupActions 五个领域 composable，
 * 统一持有备份管理器初始化、备份入口互斥守卫（进入即置位、finally 复位）、
 * 自动备份触发与状态栏进度上报，以 reactive 聚合对象供面板与各 Tab 绑定。
 */
import type { BackupResult } from "../modules/BackupManager"
import type { BackupMode } from "../types"
import { showMessage } from "siyuan"
import {
  computed,
  reactive,
  ref,
  watch,
} from "vue"
import {
  checkRepoSnapshot,
  getCloudRepoSnapshotsStrict,
  getRepoSnapshotsStrict,
} from "@/api"
import { useStatusBarTask } from "@/features/statusBar/composables/useStatusBarTask"
import { getErrorMessage } from "@/utils/stringUtils"
import type { OperationLogFact, OperationLogSpec } from "@/utils/operationLog"
import { reportOperation } from "@/utils/operationLog"
import {
  getS3BackupInstance,
  persistS3BackupStorage,
} from "../instance"
import { BackupManager } from "../modules/BackupManager"
import {
  buildBackupUploadKey,
  localizeBackupError,
  makeBackupTimestamp,
  resolveBackupDir,
} from "../utils"
import { useAutoBackupTrigger } from "./useAutoBackupTrigger"
import { useBackupRecords } from "./useBackupRecords"
import { useCloudBackupActions } from "./useCloudBackupActions"
import { useFullS3Upload } from "./useFullS3Upload"
import type { S3UploadSummary } from "./useFullS3Upload"
import { useLatestCompare } from "./useLatestCompare"
import { useLocalBackupList } from "./useLocalBackupList"
import { useLocalZipBackup } from "./useLocalZipBackup"
import { useNativeSyncCheck } from "./useNativeSyncCheck"
import { useS3Backup } from "./useS3Backup"
import { useS3ConfigStorage } from "./useS3ConfigStorage"
import { useWorkspaceSettings } from "./useWorkspaceSettings"

/** 依赖注入：面板传入 i18n；日志/校验值与配置持久化由本层内部 composable 持有 */
export interface BackupOrchestratorDeps {
  i18n: Record<string, string>
}

export function useBackupOrchestrator(deps: BackupOrchestratorDeps) {
  const { i18n } = deps

  // ========== 记录状态（操作日志 / 文件校验值） ==========

  const {
    backupLogs,
    addLog,
    clearLogs: clearLogsRaw,
    checksums,
    saveChecksum,
    persistChecksums,
    clearChecksums: clearChecksumsRaw,
    removeOneChecksum: removeOneChecksumRaw,
    hydrate,
  } = useBackupRecords()

  // ========== 记录操作的 UI 安全包装 ==========
  // 日志/校验值走严格落盘后，清空/删除失败会向上抛错；而 UI 事件（@clear/@remove-one）
  // 不 await 返回的 Promise，直接暴露会变成 unhandled rejection。这里统一捕获：
  // 控制台告警 + 复用既有 i18n.failed 文案提示用户，不新增 i18n key。
  function reportRecordPersistFailure(message: string, err: unknown): void {
    console.warn(message, getErrorMessage(err))
    showMessage(i18n.failed, 3000, "error")
  }

  async function clearLogs(): Promise<void> {
    try {
      await clearLogsRaw()
    } catch (err: unknown) {
      reportRecordPersistFailure("[S3备份] 清空操作日志落盘失败:", err)
    }
  }

  async function clearChecksums(): Promise<void> {
    try {
      await clearChecksumsRaw()
    } catch (err: unknown) {
      reportRecordPersistFailure("[S3备份] 清空校验值落盘失败:", err)
    }
  }

  async function removeOneChecksum(fileName: string): Promise<void> {
    try {
      await removeOneChecksumRaw(fileName)
    } catch (err: unknown) {
      reportRecordPersistFailure("[S3备份] 删除校验值落盘失败:", err)
    }
  }

  // ========== 基础状态 ==========

  const isZipBackingUp = ref(false)
  /** 面板顶部的 S3 连接/操作提示（短摘要，经界面内 Message 展示，不写控制台） */
  const connectionNotice = ref("")

  function reportConnectionError(detail: string): void {
    connectionNotice.value = detail
  }

  function clearConnectionNotice(): void {
    connectionNotice.value = ""
  }

  // 状态栏后台任务：备份进度显示在底部状态栏（自动备份时弹窗隐藏，状态栏是唯一可见反馈）
  const statusTask = useStatusBarTask("s3Backup", "mdi:cloud-upload")

  // ========== Manager 实例 ==========

  let backupManager: BackupManager | null = null

  const {
    workspaceRoot,
    lastBackupTime,
    useDateFolder,
    localBackupDir,
    s3SubPrefix,
    s3ProfileId,
    s3BasePrefix,
    s3UploadTimeoutSec,
    backupModeLocal,
    autoBackupEnabled,
    autoCheckNativeSync,
    showNativeSyncStatusBar,
    nativeSyncRefreshMinutes,
    backupFrequency,
    backupTime,
    keepBackupCount,
    detectWorkspacePath,
    openWorkspaceFolder,
    loadWorkspaceSettings,
    saveWorkspaceSettings,
    markBackupCompleted,
  } = useWorkspaceSettings({
    getBackupManager: () => backupManager,
    // 路径变更时幂等创建/同步 BackupManager（覆盖启动时无工作区、之后才检测到路径的场景）
    onWorkspaceUpdated: () => initBackupManager(),
    i18n,
  })

  // ========== 领域 composable 组合 ==========

  const {
    s3Config,
    isConfigured,
    isBackingUp,
    isLoading,
    backupProgress,
    backupList,
    phaseLabel,
    testConnection,
    applyConfig,
    uploadFileSmart,
    deleteObject,
    listBackups,
    listBackupsStrict,
    listExistingKeys,
    downloadBackup,
    loadConfig,
    clearConfig,
    getListPrefix,
  } = useS3Backup({
    i18n,
    getSubPrefix: () => s3SubPrefix.value,
    onConnectionError: reportConnectionError,
    onConnectionRestored: clearConnectionNotice,
  })

  // ========== S3 配置持久化（加解密读写，存储键与 enc: 格式保持不变） ==========

  const {
    loadS3Config,
    saveS3Config,
    dispose: disposeS3Connections,
    profiles: s3Profiles,
    revision: s3ConnectionsRevision,
  } = useS3ConfigStorage({
    getScope: () => ({
      profileId: s3ProfileId.value,
      prefix: s3BasePrefix.value,
      uploadTimeoutSec: s3UploadTimeoutSec.value,
    }),
    applyScope: (scope) => {
      s3ProfileId.value = scope.profileId
      s3BasePrefix.value = scope.prefix
      s3UploadTimeoutSec.value = scope.uploadTimeoutSec
    },
    persistScope: saveWorkspaceSettings,
    loadConfig,
    clearConfig,
    applyConfig,
    refreshBackupList,
    i18n,
  })

  // ========== 路径预览 ==========

  /** 本地备份 ZIP 文件保存的完整路径预览（与下载落盘共用 resolveBackupDir 规则） */
  const resolvedLocalBackupPath = computed(() => {
    if (!workspaceRoot.value || !localBackupDir.value) {
      return ""
    }
    return resolveBackupDir(workspaceRoot.value, localBackupDir.value)
  })

  /** S3 上传在桶中的完整路径预览（复用 useS3Backup.getListPrefix，消除重复拼接） */
  const resolvedS3Path = computed(() => {
    return getListPrefix()
  })

  /**
   * 统一上传 key 构建（单一事实源）：全量上传与手动上传共用同一 key 规则，
   * 日期段取备份文件自身日期，dateStamp 缺省取当日（手动上传场景）。
   */
  function buildUploadKey(relativePath: string, dateStamp?: string): string {
    return buildBackupUploadKey(
      s3Config.value.prefix,
      s3SubPrefix.value,
      relativePath,
      useDateFolder.value,
      dateStamp ?? makeBackupTimestamp().slice(0, 8),
    )
  }

  // ========== 计算属性 ==========

  /** 是否有任一备份模式被选中 */
  const canBackup = computed(() => {
    return backupModeLocal.localZip || (backupModeLocal.s3Upload && isConfigured.value)
  })

  /** 是否有任一备份/下载任务正在运行（互斥守卫，防止流程并发写共享进度与状态栏） */
  const isAnyTaskRunning = computed(() => {
    return isBackingUp.value || isZipBackingUp.value
  })

  // ========== 备份管理器初始化 ==========

  /** 幂等初始化/同步备份管理器：工作区路径就绪后可随时调用（含启动后首次选择路径场景） */
  function initBackupManager(): void {
    if (!workspaceRoot.value) {
      return
    }
    if (backupManager) {
      backupManager.updateWorkspacePaths(workspaceRoot.value)
    } else {
      backupManager = new BackupManager(workspaceRoot.value)
    }
    backupManager.setBackupDir(localBackupDir.value)
  }

  /** 本地备份目录变更：仅同步 BackupManager（持久化由 useWorkspaceSettings 的 watch 统一处理） */
  function onLocalBackupDirChanged(): void {
    if (backupManager) {
      backupManager.setBackupDir(localBackupDir.value)
    }
  }

  /** 备份模式变更：逐字段同步（持久化由 useWorkspaceSettings 的 watch 统一处理） */
  function onBackupModeChanged(mode: BackupMode): void {
    backupModeLocal.localZip = mode.localZip
    backupModeLocal.s3Upload = mode.s3Upload
  }

  /** 确保工作区路径就绪：未就绪时再向内核确认一次，仍失败则提示并返回 false */
  async function ensureWorkspaceReady(): Promise<boolean> {
    if (!workspaceRoot.value) {
      await detectWorkspacePath()
    }
    if (workspaceRoot.value) {
      return true
    }
    showMessage(i18n.noWorkspace, 3000, "info")
    return false
  }

  // ========== 本地备份列表管理（composable） ==========

  const {
    localBackupList,
    isLoadingLocal,
    uploadingItems,
    uploadHostMap,
    loadLocalBackupList,
    deleteLocalBackup,
    uploadLocalBackup,
    isAlreadyUploaded,
    recordUploadHosts,
  } = useLocalBackupList({
    getBackupManager: () => backupManager,
    persist: persistS3BackupStorage,
    getStorageHistory: async () => {
      const instance = getS3BackupInstance()
      return instance ? instance.getStorage().backupHistory.load() : null
    },
    isConfigured,
    backupList,
    // 与全量上传共用同一 buildUploadKey（日期段取备份文件自身日期），消除两套 key 规则
    buildUploadKey,
    uploadFileSmart,
    refreshBackupList,
    addLog,
    i18n,
    onConnectionError: reportConnectionError,
  })

  /** 水合上传来源设备映射（云端备份列表展示用）；失败仅告警 */
  async function hydrateUploadHostMap(): Promise<void> {
    const instance = getS3BackupInstance()
    if (!instance) {
      return
    }
    try {
      const data = await instance.getStorage().uploadHostMap.load()
      if (data?.map) {
        uploadHostMap.value = data.map
      }
    } catch (err: unknown) {
      console.warn("[S3备份] 加载上传来源映射失败:", getErrorMessage(err))
    }
  }

  // ========== 本地 ZIP 备份流程（composable） ==========

  const {
    performLocalBackup,
    triggerZipBackupOnly,
  } = useLocalZipBackup({
    i18n,
    addLog,
    getBackupManager: () => backupManager,
    backupProgress,
    useDateFolder,
    keepBackupCount,
    localBackupList,
    persist: persistS3BackupStorage,
    saveChecksum,
    isAnyTaskRunning,
    isZipBackingUp,
    ensureWorkspaceReady,
    statusTask,
  })

  // ========== S3 全量上传 / 云端操作（仅接线） ==========

  const { performS3Backup } = useFullS3Upload({
    getBackupManager: () => backupManager,
    isConfigured,
    // key 规则由编排层单点提供（与手动上传共用），composable 内不再自行拼接
    buildUploadKey,
    listExistingKeys,
    uploadFileSmart,
    backupProgress,
    addLog,
    saveChecksum,
    persistChecksums,
    recordUploadHosts,
    refreshBackupList,
    i18n,
    onConnectionError: reportConnectionError,
    onConnectionRestored: clearConnectionNotice,
  })

  const {
    handleDownload,
    handleDelete,
    downloadingKey,
    downloadPercent,
    lastDownloadResult,
  } = useCloudBackupActions({
    workspaceRoot,
    localBackupDir,
    downloadBackup,
    deleteObject,
    addLog,
    // 下载期间在状态栏展示进度（面板打开时全局 toast 被遮罩盖住，状态栏是面板内的可靠反馈）
    statusTask,
    // 惰性求值：isAnyTaskRunning 依赖本块解构的运行标志，构造期不可直接读值
    isAnyTaskRunning: () => isAnyTaskRunning.value,
    i18n,
    onConnectionError: reportConnectionError,
  })

  // ========== 工作区 vs 云端最新备份（只读对比） ==========

  const {
    isComparing,
    latestCompareResult,
    compareLatest,
    resetLatestCompare,
  } = useLatestCompare({
    getBackupManager: () => backupManager,
    workspaceRoot,
    isConfigured,
    // 惰性求值：对比守卫与备份/下载互斥，避免任务运行期间列表状态交叉
    isAnyTaskRunning: () => isAnyTaskRunning.value,
    listBackupsStrict,
    i18n,
  })

  // ========== 思源内置同步 S3（只读检查） ==========

  // 状态栏显示与刷新间隔：设置变更即时生效（apply 幂等，重复调用不会叠加定时器）
  watch([showNativeSyncStatusBar, nativeSyncRefreshMinutes], () => {
    getS3BackupInstance()?.applyNativeSyncStatusSettings(
      showNativeSyncStatusBar.value,
      nativeSyncRefreshMinutes.value,
    )
  })

  const {
    nativeSyncConfig,
    isCheckingNativeSync,
    nativeSyncCheckResult,
    refreshNativeSyncConfig,
    checkNativeSync,
  } = useNativeSyncCheck({
    getBackupManager: () => backupManager,
    fetchCloudSnapshots: getCloudRepoSnapshotsStrict,
    fetchLocalSnapshots: getRepoSnapshotsStrict,
    checkLocalChanged: checkRepoSnapshot,
    i18n,
  })

  // 任务运行中实时同步进度到状态栏；结束时的 complete/fail 由各入口函数显式调用
  // 注：watch 会在 setup 阶段立即求值源 computed，必须放在状态声明之后，否则触发 TDZ 错误
  watch([isAnyTaskRunning, backupProgress], () => {
    if (!isAnyTaskRunning.value) {
      return
    }
    statusTask.progress({
      // 状态栏主文本："备份中"
      label: i18n.statusBackingUp,
      percent: backupProgress.value.percent,
      phase: phaseLabel.value,
    })
  })

  /** 刷新云端备份列表（listBackups 内部已吞异常，无需再包 try/catch） */
  async function refreshBackupList(): Promise<void> {
    if (!isConfigured.value) {
      return
    }
    await listBackups()
  }

  // ========== 备份操作 ==========

  /** 备份主流程；isAuto 为 true 时为定时触发（无人值守，不弹交互对话框）。返回是否成功，供自动路径失败时回滚防重标记 */
  async function performManualBackup(isAuto = false): Promise<boolean> {
    // backupManager 为 null 时记录警告日志，避免静默失败
    if (!backupManager) {
      console.warn("[S3备份] backupManager 未初始化，无法执行备份")
      return false
    }
    // 互斥守卫：任一备份/下载/只读对比运行中都不启动新的全量流程（防止并发写共享进度或对比读到中间态）
    if (isAnyTaskRunning.value || isComparing.value) {
      return false
    }
    // 备份模式全关（或 S3 模式未配置）时直接跳过，避免空跑却更新备份时间并显示"备份完成"
    if (!canBackup.value) {
      return false
    }

    // 备份会改变工作区/云端状态，旧对比结论立即失效
    resetLatestCompare()
    clearConnectionNotice()

    // 操作日志：整次备份（本地 ZIP 与/或 S3 上传）只记一条，自动触发记为后台任务
    const startedAt = Date.now()
    const describeMode = (): string => {
      const modes: string[] = []
      if (backupModeLocal.localZip) modes.push(i18n.logModeLocal || i18n.localZipBackup || "")
      if (backupModeLocal.s3Upload) modes.push(i18n.logModeS3 || i18n.s3Upload || "")
      return modes.join(" + ")
    }
    const logSpec: OperationLogSpec = {
      module: "s3Backup",
      action: "backup.create",
      title: i18n.logBackupRun || i18n.backupNow || "",
      trigger: isAuto ? "background" : "user",
    }

    // 进入即置位：目录对话框挂起期间也纳入互斥范围，防止自动备份 tick 穿透空窗并发执行
    isBackingUp.value = true
    try {
      if (!workspaceRoot.value) {
        if (isAuto) {
          // 定时触发无人值守，不弹目录选择框，仅记日志跳过
          addLog({
            type: "autoBackup",
            action: i18n.autoBackup,
            fileName: "",
            success: false,
            message: i18n.noWorkspace,
          })
          return false
        }
        if (!(await ensureWorkspaceReady())) {
          return false
        }
      }

      // 根据备份模式分发
      let localResult: BackupResult | null = null
      let s3Summary: S3UploadSummary | null = null
      if (backupModeLocal.localZip) {
        localResult = await performLocalBackup()
      }
      if (backupModeLocal.s3Upload) {
        // 同时勾选本地+S3 时，只上传本次生成的 ZIP，避免重复上传历史备份
        s3Summary = await performS3Backup(localResult)
      }

      // 更新备份时间并持久化（含定时器防重时间戳同步）
      await markBackupCompleted()
      // 状态栏："备份完成"
      statusTask.complete(i18n.statusBackupDone)
      // 无事可做（例如仅 S3 模式且没有任何可上传文件）不记；有实际产出时按最终计数记一条
      if (localResult || s3Summary) {
        const facts: OperationLogFact[] = [
          { label: i18n.logBackupMode || "", value: describeMode() },
        ]
        if (localResult) {
          facts.push({ label: i18n.logLocalFiles || "", value: String(localResult.totalFiles) })
          if (localResult.skippedCount > 0) {
            facts.push({ label: i18n.logSkippedFiles || "", value: String(localResult.skippedCount) })
          }
        }
        if (s3Summary) {
          facts.push({ label: i18n.logUploadedFiles || "", value: String(s3Summary.uploadedCount) })
          facts.push({ label: i18n.logSkippedFiles || "", value: String(s3Summary.skippedCount) })
          if (s3Summary.failedCount > 0) {
            facts.push({ label: i18n.logFailedFiles || "", value: String(s3Summary.failedCount) })
          }
        }
        const s3Failed = (s3Summary?.failedCount ?? 0) > 0
        const anySuccess = Boolean(localResult)
          || (s3Summary?.uploadedCount ?? 0) > 0
          || (s3Summary?.skippedCount ?? 0) > 0
        reportOperation(logSpec, {
          outcome: s3Failed ? (anySuccess ? "partial" : "failed") : "success",
          facts,
          error: s3Failed ? (i18n.uploadFailed || i18n.backupFailed || "") : undefined,
          durationMs: Math.max(0, Date.now() - startedAt),
        })
      }
      return true
    } catch (err: unknown) {
      const reason = localizeBackupError(err, i18n)
      reportOperation(logSpec, {
        outcome: "failed",
        error: i18n.backupFailed || i18n.localBackupFailed || "",
        durationMs: Math.max(0, Date.now() - startedAt),
      })
      reportConnectionError(reason)
      // 状态栏："备份失败"
      statusTask.fail(i18n.statusBackupFailed)
      showMessage(`${i18n.backupFailed}: ${reason}`, 5000, "error")
      return false
    } finally {
      isBackingUp.value = false
    }
  }

  // ========== 自动备份触发与定时器重启（composable） ==========

  const {
    handleAutoBackupTrigger,
    isInitialLoad,
  } = useAutoBackupTrigger({
    i18n,
    isAnyTaskRunning,
    autoBackupEnabled,
    backupFrequency,
    backupTime,
    addLog,
    // 失败/跳过时的防重标记回滚由 useAutoBackupTrigger 统一处理（此处不再重复回滚）
    runAutoBackup: () => performManualBackup(true),
  })

  // ========== 初始化序列 ==========

  /** 面板挂载后的初始化：加载配置/设置 → 检测路径 → 水合记录 → 初始化管理器与列表 */
  async function init(): Promise<void> {
    await loadS3Config()
    await loadWorkspaceSettings()
    // 迁移/首次初始化会补写档案引用；设置水合后再按真实范围应用一次
    await loadS3Config()
    await detectWorkspacePath()
    // 读取思源内置同步配置（不读密钥），供面板展示与只读检查使用
    refreshNativeSyncConfig()
    // 状态栏设置显式应用一次：默认值恰好等于持久化值时上面的 watch 不会触发
    getS3BackupInstance()?.applyNativeSyncStatusSettings(
      showNativeSyncStatusBar.value,
      nativeSyncRefreshMinutes.value,
    )
    isInitialLoad.value = false
    initBackupManager()
    await Promise.all([hydrate(), hydrateUploadHostMap()])
    await loadLocalBackupList()
    if (isConfigured.value) {
      await refreshBackupList()
    }
    // 启动后自动检查（用户勾选）或浮框「检查同步」排队请求：只读，不阻塞面板初始化
    const pendingNativeSyncCheck = getS3BackupInstance()?.consumeNativeSyncCheckRequest() ?? false
    if (autoCheckNativeSync.value || pendingNativeSyncCheck) {
      void checkNativeSync()
    }
  }

  // ========== 聚合导出 ==========

  return reactive({
    // 状态（ref 由 reactive 自动解包，模板/双向绑定可直接读写）
    s3Config,
    isConfigured,
    isBackingUp,
    isLoading,
    backupProgress,
    backupList,
    phaseLabel,
    workspaceRoot,
    lastBackupTime,
    useDateFolder,
    localBackupDir,
    s3SubPrefix,
    s3ProfileId,
    s3BasePrefix,
    s3UploadTimeoutSec,
    s3Profiles,
    s3ConnectionsRevision,
    backupModeLocal,
    autoBackupEnabled,
    autoCheckNativeSync,
    showNativeSyncStatusBar,
    nativeSyncRefreshMinutes,
    backupFrequency,
    backupTime,
    keepBackupCount,
    resolvedLocalBackupPath,
    resolvedS3Path,
    canBackup,
    isAnyTaskRunning,
    isZipBackingUp,
    isComparing,
    latestCompareResult,
    nativeSyncConfig,
    isCheckingNativeSync,
    nativeSyncCheckResult,
    localBackupList,
    isLoadingLocal,
    uploadingItems,
    uploadHostMap,
    backupLogs,
    checksums,
    connectionNotice,
    // 方法
    clearConnectionNotice,
    testConnection,
    saveS3Config,
    disposeS3Connections,
    clearLogs,
    clearChecksums,
    removeOneChecksum,
    openWorkspaceFolder,
    onLocalBackupDirChanged,
    onBackupModeChanged,
    loadLocalBackupList,
    deleteLocalBackup,
    uploadLocalBackup,
    isAlreadyUploaded,
    refreshBackupList,
    compareLatest,
    resetLatestCompare,
    refreshNativeSyncConfig,
    checkNativeSync,
    handleDownload,
    handleDelete,
    downloadingKey,
    downloadPercent,
    lastDownloadResult,
    performManualBackup,
    triggerZipBackupOnly,
    handleAutoBackupTrigger,
    init,
    statusTask,
  })
}

/** 备份编排聚合对象类型（reactive 解包后），供 BackupTab/index.vue 的 props 与模板绑定 */
export type BackupOrchestrator = ReturnType<typeof useBackupOrchestrator>
