/**
 * S3 备份功能类型定义和存储
 *
 * 定义 S3Config 接口、BackupSettings 接口、
 * BackupMode 接口、LocalBackupInfo 接口以及 S3BackupStorage 存储槽。
 * 使用 PluginStorage + TypedStorage 模式管理配置持久化。
 */
import type { Plugin } from "siyuan"
import type { S3FileInfo } from "@/utils/s3/types"
import {
  DEFAULT_S3_PREFIX,
  DEFAULT_UPLOAD_TIMEOUT_SEC,
} from "@/utils/s3/types"
import { PluginStorage } from "@/utils/pluginStorage"
import { TypedStorage } from "@/utils/typedStorage"

// ========== S3 共享层再导出（定义已提升至 @/utils/s3/types，保持原路径可用） ==========

export type {
  S3Config,
  S3FileInfo,
} from "@/utils/s3/types"
export {
  DEFAULT_S3_CONFIG,
  DEFAULT_S3_PREFIX,
  DEFAULT_UPLOAD_TIMEOUT_SEC,
  MAX_LOG_COUNT,
  MSG_DESKTOP_ONLY, // 跨模块共享常量（与 s3FileManager 同名同值，提升后避免各自维护一份）
  TRANSFER_MAX_RETRIES,
} from "@/utils/s3/types"

// ========== 备份模式接口 ==========

export interface BackupMode {
  /** 是否启用本地 ZIP 备份 */
  localZip: boolean
  /** 是否启用 S3 上传 */
  s3Upload: boolean
}

// ========== 备份设置接口 ==========

/** 自动备份频率（拼错字符串会导致定时器 switch 全不命中，收窄为联合类型在编译期拦截） */
export type BackupFrequency = "minute" | "hourly" | "daily"

export interface BackupSettings {
  /** 上次备份时间文本 */
  lastBackupTime: string
  /** 工作区路径（@deprecated 与 workspaceRoot 恒等，仅为旧数据兼容保留；新代码一律读 workspaceRoot） */
  workspacePath: string
  /** 工作区根目录 */
  workspaceRoot: string
  /** 是否生成日期文件夹（默认 true） */
  useDateFolder: boolean
  /** 是否启用自动备份 */
  autoBackupEnabled: boolean
  /** 启动后是否自动执行一次思源同步 S3 只读检查 */
  autoCheckNativeSync: boolean
  /** 是否在思源底部状态栏常驻显示同步检查结论 */
  showNativeSyncStatusBar: boolean
  /** 状态栏自动刷新间隔（分钟；0 = 不自动刷新，只在手动/启动检查后更新） */
  nativeSyncRefreshMinutes: number
  /** 备份频率 */
  backupFrequency: BackupFrequency
  /** 每日备份时间 */
  backupTime: string
  /** 保留备份份数 */
  keepBackupCount: number
  /** 备份模式（本地 ZIP / S3 上传） */
  backupMode: BackupMode
  /** 上次备份时间戳 */
  lastBackupTimestamp: number
  /** 本地备份目录名（相对于工作区根目录，默认 "data-backup"） */
  localBackupDir: string
  /** S3 上传子路径（拼在 prefix 之后，默认 "data-backup"） */
  s3SubPrefix: string
  /** 共享连接档案 id；凭证只存在共享档案注册表中 */
  s3ProfileId: string
  /** 备份在桶中的根前缀（原 S3Config.prefix，范围归备份自己所有） */
  s3BasePrefix: string
  /** 备份上传使用的超时秒数 */
  s3UploadTimeoutSec: number
}

// ========== 本地备份文件信息接口 ==========

export interface LocalBackupInfo extends BackupListDisplayItem {
  path: string
}

// ========== 备份列表展示项基础类型 ==========

/** 列表展示项基础类型（LocalBackupInfo / S3FileInfo 均满足此约束），供 BackupListCard 泛型化使用 */
export interface BackupListDisplayItem {
  name: string
  size: number
  /** 云端对象完整 key（S3 列表条目，用作稳定唯一 v-for key） */
  key?: string
  /** 本地文件绝对路径（本地列表条目，用作稳定唯一 v-for key） */
  path?: string
  time?: string
  lastModified?: string
  /** 真实 epoch 毫秒时间戳，存在时额外展示相对时间（如"5分钟前"） */
  timestamp?: number
}

// ========== 共享工具类型 ==========

/**
 * 持久化辅助函数类型：由 instance.ts 的 persistS3BackupStorage（宽松：实例缺失跳过、不判定返回值）
 * 与 persistS3BackupStorageStrict（严格：实例缺失或 save 返回 false 抛错）实现，统一「获取实例 → 存储槽 save」样板
 */
export type PersistFn = (save: (storage: S3BackupStorage) => Promise<unknown>) => Promise<void>

// ========== 备份日志接口 ==========

export interface BackupLog {
  /** 唯一 ID（时间戳） */
  id: string
  /** 操作类型 */
  type: "localZip" | "s3Upload" | "s3Download" | "s3Delete" | "autoBackup"
  /** 操作描述文字 */
  action: string
  /** 相关文件名 */
  fileName: string
  /** 文件大小（字节） */
  fileSize?: number
  /** 操作时间（ISO 字符串） */
  time: string
  /** 是否成功 */
  success: boolean
  /** 附加消息 */
  message?: string
  /** 操作来源设备名 */
  hostname?: string
}

/** 新增日志入参：id / time / hostname 由 useBackupLogs 统一补齐 */
export type BackupLogInput = Omit<BackupLog, "id" | "time" | "hostname">

// ========== 默认值常量 ==========

/** 全量上传并发数（对象为大 ZIP，带宽易饱和，用小并发） */
export const FULL_UPLOAD_CONCURRENCY = 2

export const DEFAULT_BACKUP_MODE: BackupMode = {
  localZip: true,
  s3Upload: false,
}

/** 本地备份列表最大显示条数 */
export const MAX_LOCAL_BACKUP_COUNT = 50

/** 校验值列表最大保留条数（超限丢弃最旧条目，抑制存储单调膨胀） */
export const MAX_CHECKSUM_COUNT = 100

/** 上传来源设备映射最大条目数（超限丢弃最旧条目） */
export const MAX_UPLOAD_HOST_MAP = 200

/** 自动备份定时器 → 面板 的自定义事件名（index.ts 派发，index.vue 监听） */
export const AUTO_BACKUP_TRIGGER_EVENT = "autoBackupTrigger"

/** 本地备份目录 / S3 子路径默认值（兜底用） */
export const DEFAULT_BACKUP_DIR = "data-backup"

/**
 * 状态栏自动刷新可选间隔（分钟）。
 * 0 = 不自动刷新：状态只在手动检查 / 启动自动检查 / 备份动作后更新。
 * 增量检查本身几乎零 IO，档位跨度按「多久能接受一次结论过期」划分，而不是按开销。
 */
export const NATIVE_SYNC_REFRESH_OPTIONS = [0, 5, 15, 30, 60] as const

/** 状态栏自动刷新默认间隔（分钟）：比 10 分钟的全量对账更密，但多数 tick 走增量 */
export const DEFAULT_NATIVE_SYNC_REFRESH_MINUTES = 15

/** 备份设置默认值（单一事实源：TypedStorage 默认值与各处兜底均引用此常量） */
export const DEFAULT_BACKUP_SETTINGS: BackupSettings = {
  lastBackupTime: "",
  workspacePath: "",
  workspaceRoot: "",
  useDateFolder: true,
  autoBackupEnabled: false,
  autoCheckNativeSync: false,
  showNativeSyncStatusBar: false,
  nativeSyncRefreshMinutes: DEFAULT_NATIVE_SYNC_REFRESH_MINUTES,
  backupFrequency: "daily",
  backupTime: "03:00",
  keepBackupCount: 7,
  backupMode: { ...DEFAULT_BACKUP_MODE },
  lastBackupTimestamp: 0,
  localBackupDir: DEFAULT_BACKUP_DIR,
  s3SubPrefix: DEFAULT_BACKUP_DIR,
  s3ProfileId: "",
  s3BasePrefix: DEFAULT_S3_PREFIX,
  s3UploadTimeoutSec: DEFAULT_UPLOAD_TIMEOUT_SEC,
}

// ========== 扫描条目 ==========

/** 目录扫描条目（scanDirectory 产出；ZIP 打包与 S3 上传共用同一结构） */
export interface DataFileEntry {
  fullPath: string
  relativePath: string
  mtime: number
  size: number
}

// ========== 工作区与云端最新备份对比 ==========

/** 工作区 data 目录中修改时间最新的文件 */
export interface LatestDataFile {
  relativePath: string
  /** 文件修改时间（本地时区 epoch 毫秒） */
  mtime: number
  size: number
}

/** 工作区最新修改扫描结果 */
export interface LatestDataScanResult {
  latest: LatestDataFile | null
  /**
   * 扫描到的文件数。
   * 阈值早退时为「已访问数」，增量检查（statChangedPaths）时为「变更文件数」，
   * 两者都不是工作区文件总数 —— 只有完整全量扫描才是。
   * 传入路径过滤规则时（思源同步检查）只统计参与同步的文件。
   */
  fileCount: number
  /** 无法读取元信息的文件数（>0 时对比结果可能不完整） */
  skippedCount: number
}

/** 云端最新备份及其时间来源 */
export interface LatestCloudBackup {
  file: S3FileInfo
  /** 用于比较的 epoch 毫秒时间 */
  timestamp: number
  /** filename=备份文件名逻辑时间；upload=对象上传时间（文件名无法解析时的兜底） */
  timeSource: "filename" | "upload"
}

/** 工作区数据与云端最新备份的对比结论 */
export type LatestCompareStatus =
  | "noCloudBackup"
  | "emptyWorkspace"
  | "workspaceNewer"
  | "cloudUpToDate"

// ========== 思源内置同步 S3 检查 ==========

/** 思源同步提供商：S3（与 kernel/conf/sync.go 的 ProviderS3 保持一致） */
export const SYNC_PROVIDER_S3 = 2

/** 从 window.siyuan.config.sync 读取的只读配置快照（不含密钥） */
export interface NativeSyncConfig {
  provider: number
  enabled: boolean
  configured: boolean
  endpoint: string
  bucket: string
  /** 最近同步时间（epoch 毫秒，0 表示从未同步） */
  synced: number
  /** 最近同步结果：0 未知，1 成功，2 失败 */
  lastResult: number
}

/** 云端同步快照（/api/repo/getCloudRepoSnapshots 返回条目的展示投影） */
export interface NativeSyncCloudSnapshot {
  id: string
  created: number
  systemName: string
  systemOS: string
}

/** 本地最新快照（/api/repo/getRepoSnapshots 返回条目的展示投影） */
export interface NativeSyncLocalSnapshot {
  id: string
  created: number
}

/** 思源内置同步 S3 的只读检查结论 */
export type NativeSyncCheckStatus =
  | "notS3"
  | "notConfigured"
  | "noCloudSnapshot"
  | "emptyWorkspace"
  | "workspaceNewer"
  | "cloudNewer"
  | "bothChanged"
  | "cloudUpToDate"
  | "syncing"
  | "syncFailed"
  | "failed"

/**
 * 结论依据：
 * - snapshot：本地 / 云端快照 ID + checkSnapshot，精确判定
 * - mtime：快照接口不可用或后台刷新未做内容校验，回退到文件修改时间
 */
export type NativeSyncCheckBasis = "snapshot" | "mtime"

/**
 * 内核同步事件（WebSocket 广播）的状态投影。
 * 解析见 modules/syncEvents.ts：`syncPending` 表示本地是否有待同步改动；
 * `syncing` 的 phase 对应内核 code 0/1/2（进行中/成功/失败）。
 */
export type SyncRealtimeEvent =
  | {
      kind: "pending"
      pending: boolean
    }
  | {
      kind: "syncing"
      phase: "start" | "success" | "failed"
      message: string
    }

/** 本次结论的扫描方式：full=遍历 data/；incremental=只核对监听到的变更 */
export type NativeSyncScanMode = "full" | "incremental"

/**
 * 检查触发方式。
 * - manual：用户主动（按钮 / 状态栏点击 / 浮框 / 启动自动检查）→ 允许为对账跑全量扫描
 * - background：状态栏定时刷新 → 只走增量，避免每次刷新都撞上对账变成全扫
 */
export type NativeSyncCheckMode = "manual" | "background"

/** 思源内置同步 S3 的只读检查结果 */
export interface NativeSyncCheckResult {
  status: NativeSyncCheckStatus
  config: NativeSyncConfig
  workspace: LatestDataScanResult | null
  cloud: NativeSyncCloudSnapshot | null
  /** 本地最新快照；读取失败或仓库未初始化时为 null */
  local: NativeSyncLocalSnapshot | null
  /**
   * 本地数据相对本地最新快照是否有改动。
   * true/false 来自官方 /api/repo/checkSnapshot；null = 后台刷新未校验或接口不可用
   */
  localChanged: boolean | null
  /** 本次结论依据（快照索引 / 修改时间回退） */
  basis: NativeSyncCheckBasis
  /** 结论来源：full=全量扫描（基线/对账/回退）；incremental=只看变更（O(变更数)） */
  scan: NativeSyncScanMode
  /** 目录监听是否可用；false 时每次检查都是全量扫描（卡片据此提示原因） */
  watcherActive: boolean
  error?: string
}

// ========== 备份校验值接口 ==========

export interface FileChecksum {
  /** 文件名（key） */
  fileName: string
  /** 完整路径（验证时需要） */
  filePath: string
  /** SHA-256 十六进制摘要 */
  checksum: string
  /** 文件大小（字节） */
  fileSize: number
  /** 计算时间（ISO 字符串） */
  time: string
}

// ========== 模块级错误（可本地化） ==========

/**
 * 备份模块错误码。
 * 模块层（BackupManager / backupScanner）零文案依赖：只产出错误码与不含文案的技术细节，
 * 文案由视图层经 BACKUP_ERROR_KEYS 映射 i18n 键后拼接展示（localizeBackupError）。
 */
export type BackupErrorCode =
  | "dataEmpty"
  | "dirNotFound"
  | "refuseNonArchive"
  | "scanDirFailed"
  | "managerNotInitialized"

/** 错误码 → i18n 键映射（键名统一加 err 前缀，避免与合并后的全局 i18n 命名空间冲突） */
export const BACKUP_ERROR_KEYS: Record<BackupErrorCode, string> = {
  dataEmpty: "errDataEmpty",
  dirNotFound: "errDirNotFound",
  refuseNonArchive: "errRefuseNonArchive",
  scanDirFailed: "errScanDirFailed",
  managerNotInitialized: "errManagerNotInitialized",
}

/** 带错误码的模块级异常；detail 仅承载不含文案的技术细节（文件路径 / 底层错误文本） */
export class BackupError extends Error {
  readonly code: BackupErrorCode
  readonly detail: string

  constructor(code: BackupErrorCode, detail = "") {
    // message 为技术形式（非展示文案），展示统一走 localizeBackupError
    super(detail ? `${code}: ${detail}` : code)
    this.name = "BackupError"
    this.code = code
    this.detail = detail
  }
}

// ========== 存储键常量 ==========

const STORAGE_KEYS = {
  BACKUP_SETTINGS: "s3-backup-settings",
  BACKUP_HISTORY: "s3-backup-history",
  BACKUP_LOG: "s3-backup-log",
  CHECKSUMS: "s3-backup-checksums",
  UPLOAD_HOST_MAP: "s3-backup-upload-host-map",
} as const

// ========== 存储类 ==========

export class S3BackupStorage {
  readonly backupSettings: TypedStorage<BackupSettings>
  readonly backupHistory: TypedStorage<{ list: LocalBackupInfo[] }>
  readonly backupLogs: TypedStorage<{ logs: BackupLog[] }>
  readonly checksums: TypedStorage<{ items: FileChecksum[] }>
  /** 文件名 → 上传来源设备名映射 */
  readonly uploadHostMap: TypedStorage<{ map: Record<string, string> }>

  constructor(plugin: Plugin) {
    const storage = new PluginStorage(plugin)
    this.backupSettings = new TypedStorage(storage, STORAGE_KEYS.BACKUP_SETTINGS, {
      ...DEFAULT_BACKUP_SETTINGS,
      backupMode: { ...DEFAULT_BACKUP_MODE },
    })
    this.backupHistory = new TypedStorage(storage, STORAGE_KEYS.BACKUP_HISTORY, { list: [] })
    this.backupLogs = new TypedStorage(storage, STORAGE_KEYS.BACKUP_LOG, { logs: [] })
    this.checksums = new TypedStorage(storage, STORAGE_KEYS.CHECKSUMS, { items: [] })
    this.uploadHostMap = new TypedStorage(storage, STORAGE_KEYS.UPLOAD_HOST_MAP, { map: {} })
  }
}
