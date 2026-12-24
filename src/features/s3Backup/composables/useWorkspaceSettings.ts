import type { BackupManager } from "../modules/BackupManager"
import type {
  BackupFrequency,
  BackupMode,
  BackupSettings,
} from "../types"
import { showMessage } from "siyuan"
/**
 * 工作区路径与备份设置管理 composable
 *
 * 拥有工作区路径、备份模式、自动备份设置等持久化状态，
 * 提供路径检测、设置加载/保存与备份完成时间标记能力。
 * 通过 getS3BackupInstance 与插件实例侧的设置存储同步。
 */
import {
  reactive,
  ref,
  watch,
} from "vue"
import { getWorkspaceDir } from "@/api"
import {
  openFolderInExplorer,
} from "@/utils/electronDialog"
import { getNodeModules } from "@/utils/nodeModules"
import { reportOperation } from "@/utils/operationLog"
import { getS3BackupInstance } from "../instance"
import {
  DEFAULT_BACKUP_DIR,
  DEFAULT_BACKUP_MODE,
  DEFAULT_NATIVE_SYNC_REFRESH_MINUTES,
  DEFAULT_S3_PREFIX,
  DEFAULT_UPLOAD_TIMEOUT_SEC,
} from "../types"
import { normalizeNativeSyncRefreshMinutes } from "../utils"

/** 依赖注入：backupManager 由编排层持有（面板 onMounted 后初始化） */
export interface WorkspaceSettingsDeps {
  getBackupManager: () => BackupManager | null
  /** 工作区路径变更后回调：由宿主幂等创建/同步 BackupManager（覆盖启动后首次选择路径场景） */
  onWorkspaceUpdated?: () => void
  i18n: Record<string, string>
}

export function useWorkspaceSettings(deps: WorkspaceSettingsDeps) {
  const { i18n } = deps

  /** 合法频率集合：持久化数据可能来自旧版本/手改存储，非法值会让定时器 switch 全不命中 */
  const FREQUENCIES: readonly BackupFrequency[] = ["minute", "hourly", "daily"]

  // 工作区根目录为运行时单一事实源（持久化对象的 workspacePath 字段仅作旧数据兼容保留）
  const workspaceRoot = ref("")
  const lastBackupTime = ref("")
  const useDateFolder = ref(true)
  const localBackupDir = ref(DEFAULT_BACKUP_DIR)
  const s3SubPrefix = ref(DEFAULT_BACKUP_DIR)
  const s3ProfileId = ref("")
  const s3BasePrefix = ref(DEFAULT_S3_PREFIX)
  const s3UploadTimeoutSec = ref(DEFAULT_UPLOAD_TIMEOUT_SEC)
  const backupModeLocal = reactive<BackupMode>({ ...DEFAULT_BACKUP_MODE })
  const autoBackupEnabled = ref(false)
  const autoCheckNativeSync = ref(false)
  const showNativeSyncStatusBar = ref(false)
  const nativeSyncRefreshMinutes = ref(DEFAULT_NATIVE_SYNC_REFRESH_MINUTES)
  const backupFrequency = ref<BackupFrequency>("daily")
  const backupTime = ref("03:00")
  const keepBackupCount = ref(7)

  // ========== 工作区路径 ==========

  function applyWorkspaceRoot(root: string, shouldSave = false): void {
    workspaceRoot.value = root
    // 通知宿主幂等创建/同步 BackupManager（启动时无工作区、之后才选择路径时在此补建）
    deps.onWorkspaceUpdated?.()
    if (shouldSave) {
      saveWorkspaceSettings()
    }
  }

  async function fetchWorkspacePath(): Promise<string | null> {
    try {
      const dir = await getWorkspaceDir()
      return dir || null
    } catch (e) {
      console.error("[S3备份] 通过 API 获取工作区路径失败:", e)
    }
    return null
  }

  /** 校验路径是否仍为有效工作区（含 data 目录）；无 Node 能力时不做阻断 */
  async function isUsableWorkspaceRoot(root: string): Promise<boolean> {
    const node = getNodeModules()
    if (!node) {
      return true
    }
    try {
      const stats = await node.fs.promises.stat(node.path.join(root, "data"))
      return stats.isDirectory()
    } catch {
      return false
    }
  }

  /**
   * 以思源 API 返回的当前工作区为准。
   * 多台电脑共用同一份插件存储时，持久化的绝对路径在另一台机器上必然失效，
   * 因此每次初始化都向内核确认当前工作区；API 不可用时才保留持久化兜底值。
   */
  async function detectWorkspacePath(): Promise<void> {
    const apiPath = await fetchWorkspacePath()
    if (!apiPath || apiPath === workspaceRoot.value) {
      return
    }
    applyWorkspaceRoot(apiPath)
  }

  async function openWorkspaceFolder(): Promise<void> {
    if (!workspaceRoot.value) {
      return
    }
    const opened = await openFolderInExplorer(workspaceRoot.value)
    if (!opened) {
      showMessage(`${i18n.workspacePath}: ${workspaceRoot.value}`, 3000, "info")
    }
  }

  // ========== 设置持久化 ==========

  /** 用户可编辑设置的稳定签名：仅变更时才落盘，避免初始化赋值触发回写 */
  function settingsSignature(): string {
    return JSON.stringify({
      useDateFolder: useDateFolder.value,
      localBackupDir: localBackupDir.value,
      s3SubPrefix: s3SubPrefix.value,
      s3ProfileId: s3ProfileId.value,
      s3BasePrefix: s3BasePrefix.value,
      s3UploadTimeoutSec: s3UploadTimeoutSec.value,
      backupMode: { ...backupModeLocal },
      autoBackupEnabled: autoBackupEnabled.value,
      autoCheckNativeSync: autoCheckNativeSync.value,
      showNativeSyncStatusBar: showNativeSyncStatusBar.value,
      nativeSyncRefreshMinutes: nativeSyncRefreshMinutes.value,
      backupFrequency: backupFrequency.value,
      backupTime: backupTime.value,
      keepBackupCount: keepBackupCount.value,
    })
  }

  let persistedSignature = ""

  /**
   * 需要以「保存备份设置」记录的用户可编辑项（不含由 S3 配置保存一并更新的
   * 连接档案/根前缀/超时，那部分已由 config.save 记录，避免一次保存记两条）。
   */
  function loggableSettingsSignature(): string {
    return JSON.stringify({
      useDateFolder: useDateFolder.value,
      localBackupDir: localBackupDir.value,
      s3SubPrefix: s3SubPrefix.value,
      backupMode: { ...backupModeLocal },
      autoBackupEnabled: autoBackupEnabled.value,
      autoCheckNativeSync: autoCheckNativeSync.value,
      showNativeSyncStatusBar: showNativeSyncStatusBar.value,
      nativeSyncRefreshMinutes: nativeSyncRefreshMinutes.value,
      backupFrequency: backupFrequency.value,
      backupTime: backupTime.value,
      keepBackupCount: keepBackupCount.value,
    })
  }

  let loggedSettingsSignature = ""

  /** 将持久化设置回填到运行时状态（字段兜底与旧数据兼容集中在此） */
  async function applyPersistedSettings(data: BackupSettings): Promise<void> {
    lastBackupTime.value = data.lastBackupTime
    useDateFolder.value = data.useDateFolder
    autoBackupEnabled.value = data.autoBackupEnabled
    autoCheckNativeSync.value = Boolean(data.autoCheckNativeSync)
    showNativeSyncStatusBar.value = Boolean(data.showNativeSyncStatusBar)
    nativeSyncRefreshMinutes.value = normalizeNativeSyncRefreshMinutes(data.nativeSyncRefreshMinutes)
    backupFrequency.value = FREQUENCIES.includes(data.backupFrequency) ? data.backupFrequency : "daily"
    backupTime.value = data.backupTime
    // 保留份数下限 1：0 会让保留清理把刚生成的备份立即删掉（旧数据/手改存储可能为 0）
    keepBackupCount.value = Math.max(1, Math.floor(data.keepBackupCount) || 7)
    // 空字符串视为未设置，回退默认目录
    localBackupDir.value = data.localBackupDir || DEFAULT_BACKUP_DIR
    s3SubPrefix.value = data.s3SubPrefix || DEFAULT_BACKUP_DIR
    s3ProfileId.value = data.s3ProfileId || ""
    s3BasePrefix.value = data.s3BasePrefix || DEFAULT_S3_PREFIX
    s3UploadTimeoutSec.value = data.s3UploadTimeoutSec > 0
      ? data.s3UploadTimeoutSec
      : DEFAULT_UPLOAD_TIMEOUT_SEC

    // 备份模式（同一份数据，无需二次读取存储）
    // 旧数据可能残留已下线的 s3Incremental 字段，读取时直接忽略（不再回填到运行时状态）
    if (data.backupMode) {
      backupModeLocal.localZip = data.backupMode.localZip ?? true
      backupModeLocal.s3Upload = data.backupMode.s3Upload ?? false
    }

    // 持久化路径仅作 API 不可用时的兜底；换机后旧路径可能已不存在，需校验 data 目录
    if (!workspaceRoot.value && data.workspaceRoot && await isUsableWorkspaceRoot(data.workspaceRoot)) {
      workspaceRoot.value = data.workspaceRoot
    }
  }

  async function loadWorkspaceSettings(): Promise<void> {
    try {
      const instance = getS3BackupInstance()
      if (instance) {
        // loadOrDefault 已与 DEFAULT_BACKUP_SETTINGS 浅合并，字段保证完整，无需逐字段兜底
        await applyPersistedSettings(await instance.loadWorkspaceSettings())
      }
    } catch (err) {
      console.error("[S3备份] 加载工作区设置失败:", err)
    }
    // 水合完成后再建立基线：阻断初始化赋值被 watch 当作编辑回写
    persistedSignature = settingsSignature()
    loggedSettingsSignature = loggableSettingsSignature()
  }

  /** 构建持久化设置对象（消除 markBackupCompleted 与 saveWorkspaceSettings 的参数重复构造） */
  function buildWorkspaceSettings(): BackupSettings {
    return {
      lastBackupTime: lastBackupTime.value,
      // 旧数据兼容字段：与 workspaceRoot 恒等，读侧新代码只认 workspaceRoot
      workspacePath: workspaceRoot.value,
      workspaceRoot: workspaceRoot.value,
      useDateFolder: useDateFolder.value,
      autoBackupEnabled: autoBackupEnabled.value,
      backupFrequency: backupFrequency.value,
      backupTime: backupTime.value,
      keepBackupCount: keepBackupCount.value,
      backupMode: { ...backupModeLocal },
      autoCheckNativeSync: autoCheckNativeSync.value,
      showNativeSyncStatusBar: showNativeSyncStatusBar.value,
      nativeSyncRefreshMinutes: nativeSyncRefreshMinutes.value,
      // 备份时间戳以插件实例为运行时单一事实源（markBackupCompleted 先更新实例再落盘）
      lastBackupTimestamp: getS3BackupInstance()?.getLastBackupTimestamp() ?? 0,
      localBackupDir: localBackupDir.value,
      s3SubPrefix: s3SubPrefix.value,
      s3ProfileId: s3ProfileId.value,
      s3BasePrefix: s3BasePrefix.value,
      s3UploadTimeoutSec: s3UploadTimeoutSec.value,
    }
  }

  async function saveWorkspaceSettings(): Promise<boolean> {
    try {
      const instance = getS3BackupInstance()
      if (instance) {
        await instance.saveWorkspaceSettings(buildWorkspaceSettings())
        return true
      }
      return false
    } catch (err) {
      console.error("[S3备份] 保存工作区设置失败:", err)
      return false
    }
  }

  // 用户编辑设置后统一落盘：替代各组件逐个 @update 调用 saveWorkspaceSettings
  watch(settingsSignature, (next) => {
    if (next === persistedSignature) {
      return
    }
    persistedSignature = next
    // 仅连接档案/根前缀/超时变化时由 config.save 记一条，这里不再重复记
    const loggable = loggableSettingsSignature()
    const shouldLog = loggable !== loggedSettingsSignature
    loggedSettingsSignature = loggable
    const startedAt = Date.now()
    const frequencyLabel = backupFrequency.value === "minute"
      ? (i18n.everyMinute || "")
      : backupFrequency.value === "hourly"
        ? (i18n.everyHour || "")
        : (i18n.everyDay || "")
    const facts = [
      {
        label: i18n.logAutoBackup || "",
        value: autoBackupEnabled.value
          ? (i18n.logEnabled || i18n.enabledLabel || "")
          : (i18n.logDisabled || i18n.disabledLabel || ""),
      },
      { label: i18n.logBackupFrequency || "", value: frequencyLabel },
      { label: i18n.logKeepCount || "", value: String(keepBackupCount.value) },
    ]
    void saveWorkspaceSettings().then((saved) => {
      if (!shouldLog) return
      reportOperation({
        module: "s3Backup",
        action: "settings.save",
        title: i18n.logSaveSettings || i18n.configSaved || "",
        facts,
      }, saved
        ? { outcome: "success", durationMs: Math.max(0, Date.now() - startedAt) }
        : { outcome: "failed", error: i18n.configSaveFailed || "", durationMs: Math.max(0, Date.now() - startedAt) })
    })
  })

  /** 备份完成后更新上次备份时间并同步定时器防重时间戳 + 持久化（复用 saveWorkspaceSettings 的错误处理，保存失败不向备份流程抛异常） */
  async function markBackupCompleted(): Promise<void> {
    lastBackupTime.value = new Date().toLocaleString()
    // 时间戳先写入实例（单一事实源），随后 buildWorkspaceSettings 从实例读取一并落盘
    getS3BackupInstance()?.updateLastBackupTime(Date.now())
    await saveWorkspaceSettings()
  }

  return {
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
  }
}
