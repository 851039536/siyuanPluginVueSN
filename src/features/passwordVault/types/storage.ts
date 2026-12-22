/**
 * 密码箱存储管理
 *
 * 落盘形态：
 * - 条目/分类/验证槽都是「自描述」的：迭代数写在块内，KDF 升级可增量、崩溃可恢复
 * - 提示语必须明文（解锁前要展示），输入处有明确警示
 */
import type { Plugin } from "siyuan"
import type {
  PasswordCategory,
  StoredPasswordEntry,
} from "./index"
import { PluginStorage } from "@/utils/pluginStorage"
import { TypedStorage } from "@/utils/typedStorage"
import { DEFAULT_S3_PREFIX } from "@/utils/s3/types"
import { DEFAULT_UPLOAD_TIMEOUT_SEC } from "@/utils/s3/types"

// ============================================================
// 常量
// ============================================================

/** 条目落盘格式版本（3 = 自描述 KDF 迭代数 + AAD 绑定 id） */
export const ENTRY_FORMAT_VERSION = 3

/** 旧版条目格式（无 kdfIterations，等价 100000 次迭代、无 AAD） */
export const LEGACY_ENTRY_FORMAT_VERSION = 2

/** 旧版 PBKDF2 迭代数（历史数据的默认值） */
export const LEGACY_PBKDF2_ITERATIONS = 100000

/**
 * 目标 PBKDF2 迭代数（OWASP 2023 对 PBKDF2-HMAC-SHA256 的建议值）。
 * 升级必须由用户在「设置」中显式触发，且迁移前强制本地全量备份。
 */
export const TARGET_PBKDF2_ITERATIONS = 600000

/** 自动锁定可选分钟数（0 = 不自动锁定） */
export const AUTO_LOCK_OPTIONS = [0, 5, 10, 30] as const

/** 云端快照可选保留份数 */
export const SNAPSHOT_KEEP_OPTIONS = [5, 10, 20, 30] as const

/**
 * 存储键常量
 */
export const STORAGE_KEYS = {
  MASTER_PASSWORD: "password-vault-master-password",
  VERIFY_SALT: "password-vault-verify-salt",
  ENCRYPTION_SALT: "password-vault-encryption-salt",
  ENTRIES: "password-vault-entries",
  CATEGORIES: "password-vault-categories",
  PASSWORD_HINT: "password-vault-hint",
  BACKUP_SALT: "password-vault-backup-salt",
  BACKUP_SETTINGS: "password-vault-backup-settings",
  BACKUP_STATE: "password-vault-backup-state",
  SECURITY: "password-vault-security",
} as const

// ============================================================
// 落盘记录类型
// ============================================================

/**
 * 验证槽记录。
 * 旧版直接存 Base64 哈希字符串（迭代数固定 100000），读取时自动归一化为本结构。
 */
export interface MasterPasswordRecord {
  hash: string
  /** 生成该哈希所用的 PBKDF2 迭代数 */
  iterations: number
}

/** 自描述加密块（分类 / 提示以外的一切加密值） */
export interface EncryptedBlock {
  format: number
  /** 加密该块所用的 PBKDF2 迭代数 */
  kdfIterations: number
  iv: string
  data: string
}

/** 分类槽：新格式为单个加密块（分类名属于敏感信息）；读到数组即旧明文，下次保存自动升级 */
export type StoredCategories = EncryptedBlock | PasswordCategory[]

/** 云端备份设置 */
export interface BackupSettings {
  autoBackupEnabled: boolean
  keepSnapshotCount: number
  /** 共享 S3 连接档案引用；credentials 不在此槽 */
  s3ProfileId: string
  /** 密码箱在桶中的根目录；只管自己，不再跟随备份目录变化 */
  s3RootPrefix: string
  /** 密码箱快照上传超时 */
  s3UploadTimeoutSec: number
}

/** 云端备份运行时状态（最近一次成功上传的指纹 / 设备标识 / 最近错误） */
export interface BackupState {
  /** 本设备随机标识（写进快照文件名，用于「只修剪本设备旧快照」） */
  deviceId: string
  lastUploadedHash: string
  lastUploadedKey: string
  lastUploadedAt: number
  lastError: string
}

/** 安全设置 */
export interface SecuritySettings {
  /** 空闲多少分钟自动锁定；0 = 不自动锁定 */
  autoLockMinutes: number
  /** 关闭密码箱弹窗时是否立即锁定 */
  lockOnClose: boolean
}

export const DEFAULT_BACKUP_SETTINGS: BackupSettings = {
  autoBackupEnabled: false,
  keepSnapshotCount: 10,
  s3ProfileId: "",
  s3RootPrefix: DEFAULT_S3_PREFIX,
  s3UploadTimeoutSec: DEFAULT_UPLOAD_TIMEOUT_SEC,
}

export const DEFAULT_BACKUP_STATE: BackupState = {
  deviceId: "",
  lastUploadedHash: "",
  lastUploadedKey: "",
  lastUploadedAt: 0,
  lastError: "",
}

export const DEFAULT_SECURITY_SETTINGS: SecuritySettings = {
  autoLockMinutes: 10,
  lockOnClose: false,
}

/** 迭代数归一化：非法值（0 / 负数 / NaN / 非整数）回退旧版默认，避免用坏参数派生 */
export function normalizeKdfIterations(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) && n >= 1000 ? Math.floor(n) : LEGACY_PBKDF2_ITERATIONS
}

// ============================================================
// 存储类
// ============================================================

/**
 * 密码箱存储管理类
 */
export class PasswordVaultStorage {
  readonly masterPassword: TypedStorage<MasterPasswordRecord | string>
  readonly verifySalt: TypedStorage<string>
  readonly encryptionSalt: TypedStorage<string>
  readonly passwordHint: TypedStorage<string>
  readonly entries: TypedStorage<StoredPasswordEntry[]>
  readonly categories: TypedStorage<StoredCategories>
  readonly backupSalt: TypedStorage<string>
  readonly backupSettings: TypedStorage<BackupSettings>
  readonly backupState: TypedStorage<BackupState>
  readonly security: TypedStorage<SecuritySettings>

  private storage: PluginStorage

  constructor(plugin: Plugin) {
    this.storage = new PluginStorage(plugin)
    this.masterPassword = new TypedStorage(this.storage, STORAGE_KEYS.MASTER_PASSWORD)
    this.verifySalt = new TypedStorage(this.storage, STORAGE_KEYS.VERIFY_SALT)
    this.encryptionSalt = new TypedStorage(this.storage, STORAGE_KEYS.ENCRYPTION_SALT)
    this.passwordHint = new TypedStorage(this.storage, STORAGE_KEYS.PASSWORD_HINT)
    this.entries = new TypedStorage(this.storage, STORAGE_KEYS.ENTRIES, [])
    this.categories = new TypedStorage(this.storage, STORAGE_KEYS.CATEGORIES)
    this.backupSalt = new TypedStorage(this.storage, STORAGE_KEYS.BACKUP_SALT)
    this.backupSettings = new TypedStorage(
      this.storage,
      STORAGE_KEYS.BACKUP_SETTINGS,
      { ...DEFAULT_BACKUP_SETTINGS },
    )
    this.backupState = new TypedStorage(
      this.storage,
      STORAGE_KEYS.BACKUP_STATE,
      { ...DEFAULT_BACKUP_STATE },
    )
    this.security = new TypedStorage(
      this.storage,
      STORAGE_KEYS.SECURITY,
      { ...DEFAULT_SECURITY_SETTINGS },
    )
  }

  /**
   * 批量保存初始化数据（首次创建主密码 / 还原快照）
   */
  async saveInitData(data: {
    hash: string
    iterations: number
    verifySalt: string
    encryptionSalt: string
    hint?: string
  }): Promise<void> {
    await Promise.all([
      this.masterPassword.save({
        hash: data.hash,
        iterations: data.iterations,
      }),
      this.verifySalt.save(data.verifySalt),
      this.encryptionSalt.save(data.encryptionSalt),
      data.hint ? this.passwordHint.save(data.hint) : Promise.resolve(true),
    ])
  }

  /**
   * 加载所有验证数据（旧版字符串哈希自动归一化为 `MasterPasswordRecord`）
   */
  async loadVerificationData(): Promise<{
    hash: string | null
    iterations: number
    verifySalt: string | null
    encryptionSalt: string | null
    hint: string | null
  }> {
    const [rawHash, verifySalt, encryptionSalt, hint] = await Promise.all([
      this.masterPassword.load(),
      this.verifySalt.load(),
      this.encryptionSalt.load(),
      this.passwordHint.load(),
    ])

    let hash: string | null = null
    let iterations = LEGACY_PBKDF2_ITERATIONS
    if (typeof rawHash === "string") {
      // 旧版：纯哈希字符串，迭代数固定 100000
      hash = rawHash || null
    } else if (rawHash && typeof rawHash === "object") {
      hash = rawHash.hash || null
      iterations = normalizeKdfIterations(rawHash.iterations)
    }

    return {
      hash,
      iterations,
      verifySalt,
      encryptionSalt,
      hint,
    }
  }

  /** 检查是否已设置主密码 */
  async hasMasterPassword(): Promise<boolean> {
    const { hash } = await this.loadVerificationData()
    return !!hash
  }

  /**
   * 清除所有数据（含备份设置 / 安全设置；不可恢复）
   */
  async clearAll(): Promise<void> {
    await Promise.all([
      this.masterPassword.remove(),
      this.verifySalt.remove(),
      this.encryptionSalt.remove(),
      this.entries.remove(),
      this.categories.remove(),
      this.passwordHint.remove(),
      this.backupSalt.remove(),
      this.backupSettings.remove(),
      this.backupState.remove(),
      this.security.remove(),
    ])
  }
}
