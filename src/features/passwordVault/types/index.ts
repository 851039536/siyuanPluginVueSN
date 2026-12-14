/**
 * 密码箱类型定义 — 仅包含类型和 Manager 类，不放运行时逻辑
 */

// ============================================================
// 类型定义
// ============================================================

/**
 * 运行时密码条目（密码已解密，仅在内存中）
 */
export interface PasswordEntry {
  id: string // 唯一标识
  category: string // 类别
  name: string // 名称
  account: string // 账号
  password: string // 密码（明文，仅在登录后存在于内存）
  description: string // 描述
  createdAt: number // 创建时间
  updatedAt: number // 更新时间
}

/**
 * 存储的加密密码条目（持久化存储）
 *
 * - `version: 3`：自描述格式，`kdfIterations` 记录本条加密所用的 PBKDF2 迭代数，
 *   且密文的 AAD 绑定 `id` —— 支持 KDF 升级的增量迁移，并阻止密文在条目间被互换。
 * - `version: 2`（或缺省）：旧格式，迭代数固定 100000、无 AAD；读取时按旧参数解密。
 */
export interface StoredPasswordEntry {
  id: string // 明文 — 唯一标识
  category: string // 明文 — 分类筛选需要
  encryptedPayload: string // Base64 — AES-GCM({ name, account, password, description })
  iv: string // 初始化向量 (Base64)
  createdAt: number // 明文
  updatedAt: number // 明文
  version?: number // 数据格式版本（2=旧格式，3=自描述格式）
  /** 加密本条所用的 PBKDF2 迭代数（仅 version:3 存在） */
  kdfIterations?: number
}

/**
 * 旧格式条目（v1，仅 password 字段加密）
 * 用于一次性迁移（一次性 marker 守卫），不在每次加载时探测。
 */
export interface LegacyStoredPasswordEntry {
  id: string
  category: string
  name: string
  account: string
  encryptedPassword: string
  iv: string
  description: string
  createdAt: number
  updatedAt: number
}

/**
 * 密码分类
 */
export interface PasswordCategory {
  id: string // 分类ID
  name: string // 分类名称
  color: string // 分类颜色
}

// 导出存储管理
export {
  PasswordVaultStorage,
  STORAGE_KEYS,
} from "./storage"
