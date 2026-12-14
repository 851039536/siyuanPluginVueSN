/**
 * 密码箱云端备份 — 模块内类型与常量
 */
import type { VaultBackupErrorCode } from "../../utils/backupCodec"

/** 列表项（S3 快照 + 解析出的时间/来源设备） */
export interface VaultSnapshotListItem {
  key: string
  name: string
  size: number
  lastModified: string
  /** 文件名解析出的 epoch 毫秒；无法解析为 null */
  timestamp: number | null
  /** 是否本设备（deviceId 命中文件名） */
  isCurrentDevice: boolean
}

/** 一次备份的结果 */
export interface VaultBackupOutcome {
  /** 是否因内容未变化而跳过上传 */
  skipped: boolean
  fileName: string
  key: string
  size: number
  createdAt: number
}

/** 快照摘要（还原确认用） */
export interface VaultRestorePreview {
  fileName: string
  createdAt: number
  deviceId: string
  hostname: string
  entryCount: number
  categoryCount: number
}

/** 还原完成结果 */
export interface VaultRestoreOutcome {
  preview: VaultRestorePreview
  /** 还原前自动生成的本地全量备份路径 */
  localBackupPath: string
}

/** 自动备份触发原因（仅用于日志/调试，不进入 UI 文案） */
export type VaultBackupTrigger = "change" | "login" | "manual"

/** 错误码 → i18n 键（键名在 passwordVault 命名空间下） */
export const VAULT_BACKUP_ERROR_KEYS: Record<VaultBackupErrorCode, string> = {
  invalidJson: "backupErrInvalidJson",
  unsupportedFormat: "backupErrUnsupportedFormat",
  unsupportedVersion: "backupErrUnsupportedVersion",
  corrupted: "backupErrCorrupted",
  decryptFailed: "backupErrDecryptFailed",
  inconsistentSnapshot: "backupErrInconsistent",
  desktopOnly: "backupErrDesktopOnly",
  notConfigured: "backupErrNotConfigured",
  noSnapshots: "backupErrNoSnapshots",
  locked: "backupErrLocked",
  localBackupFailed: "backupErrLocalBackupFailed",
}

/** 变更后延迟多久触发自动备份（毫秒） */
export const AUTO_BACKUP_DEBOUNCE_MS = 2000

/** 两次自动备份之间的最小间隔（毫秒），避免连续编辑造成上传风暴 */
export const AUTO_BACKUP_MIN_INTERVAL_MS = 20000
