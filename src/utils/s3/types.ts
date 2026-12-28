/**
 * S3 共享层类型与常量
 *
 * 从 s3Backup 提升的 S3 连接配置接口、对象信息接口与默认值常量，
 * 供 s3Backup / s3FileManager 等功能模块共用（功能模块间禁止直接互导）。
 */

// ========== S3 连接配置接口 ==========

/**
 * 一次 S3 连接所需的信息。
 *
 * 不包含 `prefix`：前缀是各功能自己的目录范围，不是连接身份的一部分。
 * 也不包含超时：同一个连接可以被备份和文件管理以不同超时使用。
 */
export interface S3ConnectionConfig {
  /** S3 服务端点，如 http://localhost:9000 或 https://s3.amazonaws.com */
  endpoint: string
  /** Access Key */
  accessKey: string
  /** Secret Key */
  secretKey: string
  /** 存储桶名称 */
  bucket: string
  /** 区域，如 us-east-1 */
  region: string
  /** 是否使用路径风格访问 (bucket 在路径中而非域名中) */
  pathStyle: boolean
  /** 是否使用 HTTPS */
  useSSL: boolean
  /** 允许自签名证书（跳过 TLS 校验；默认开启以兼容 MinIO/OpenList 等自建服务，旧配置缺字段时视为开启） */
  allowSelfSigned?: boolean
}

/** 共享连接档案：连接信息由 S3 备份、文件管理、密码箱共用 */
export interface S3ConnectionProfile extends S3ConnectionConfig {
  id: string
  name: string
}

/** 客户端运行时使用的连接信息：连接 + 本功能自己的超时 */
export interface S3ClientConfig extends S3ConnectionConfig {
  /** 上传请求超时秒数（大文件/慢网络可调大，默认 240） */
  uploadTimeoutSec?: number
}

/**
 * 功能内部的运行时组合（连接 + 自己的目录范围 + 自己的超时）。
 * 只由共享档案和功能范围推导，不再作为含凭证的独立配置落盘。
 */
export interface S3Config extends S3ConnectionConfig {
  /** 本功能的根目录前缀 */
  prefix: string
  /** 上传请求超时秒数 */
  uploadTimeoutSec: number
}

// ========== 连接档案编辑器草稿 ==========

/**
 * 共享连接编辑器（`S3ConnectionEditor.vue`）的 `v-model` 草稿。
 *
 * 复用同一组字段承载「共享连接档案 + 各功能自己的目录范围/超时」：
 * `profileId` / `profileName` 标识正在编辑的档案，其余连接字段是档案内容；
 * `prefix` 与 `uploadTimeoutSec` 属于功能自身，不随档案保存。
 * `uploadTimeoutSec` 允许字符串，因为输入框编辑过程中可能是空串或非法值，提交时归一化。
 */
export interface S3ConnectionEditorModel {
  profileId: string
  profileName: string
  endpoint: string
  accessKey: string
  secretKey: string
  bucket: string
  region: string
  pathStyle: boolean
  useSSL: boolean
  allowSelfSigned?: boolean
  prefix: string
  uploadTimeoutSec: number | string
}

// ========== S3 文件信息接口 ==========

export interface S3FileInfo {
  name: string
  key: string
  size: number
  lastModified: string
  /** 真实 epoch 毫秒时间戳（lastModified 为 UTC 墙钟串不可反解析，相对时间显示用） */
  timestamp?: number
}

// ========== 连接测试结果（共享层零文案） ==========

/**
 * 连接测试结果码。
 * 共享层只产出结果码与技术细节，不内置任何展示文案：
 * 文案由各功能模块按自身 i18n 组装（经 `composeS3TestMessage`），避免中文混入英文界面。
 */
export type S3TestCode =
  | "connected"
  | "connectedViaList"
  | "authFailed"
  | "bucketMissing"
  | "httpFailed"
  | "exception"

export interface S3TestResult {
  success: boolean
  code: S3TestCode
  /** HTTP 状态码（httpFailed 分支） */
  status?: number
  /** 技术细节：桶名（bucketMissing）/ 服务端错误或异常文本（其余失败分支），不含展示文案 */
  detail?: string
}

// ========== 常量 ==========

/** 非桌面端无法访问文件系统的统一错误消息（模块内部使用，不经 i18n） */
export const MSG_DESKTOP_ONLY = "无法访问文件系统，请使用桌面版思源笔记"

/** 上传请求默认超时秒数（旧配置缺字段/表单非法输入时的回退值） */
export const DEFAULT_UPLOAD_TIMEOUT_SEC = 240

/** S3 目录前缀默认值（兜底用） */
export const DEFAULT_S3_PREFIX = "siyuan-backup/"

/**
 * 大文件警告阈值（100MB）
 * 语义升级：既是整包读入内存的降级警告阈值，也是自动切换 Multipart 分片上传的最小文件大小
 * （≤100MB 走整包单 PUT 且不警告，>100MB 自动分片；代理不支持分片时才降级整包并给出警告）
 */
export const LARGE_FILE_WARN_SIZE = 100 * 1024 * 1024

/** 走 Multipart 分片上传的最小文件大小（复用 100MB 阈值单一数据源，保证边界语义与旧版一致） */
export const MULTIPART_MIN_SIZE = LARGE_FILE_WARN_SIZE

/** Multipart 单分片大小（16MB）：分片路径内存峰值 ≈ 单片大小 + 常数开销，逐片独立签名上传 */
export const MULTIPART_PART_SIZE = 16 * 1024 * 1024

// ========== 跨模块共享常量（s3Backup / s3FileManager 共用，功能模块间禁止直接互导） ==========

/** 单文件传输（上传/下载）最大重试次数（不含首次尝试） */
export const TRANSFER_MAX_RETRIES = 2

/** 操作日志最大保留条数 */
export const MAX_LOG_COUNT = 200

/** 操作日志 detail 中每类文件清单的存储上限（超出记入 omitted 计数） */
export const MAX_LOG_DETAIL_FILES = 200

/**
 * s3Backup 的 S3 连接配置存储键。
 * 提升为共享常量：s3FileManager 的「从 S3 备份导入」为只读消费方，
 * 键名靠字符串字面量维系会在 s3Backup 改名时静默失效（load 返回默认值，不报错）。
 */
export const S3_BACKUP_CONFIG_KEY = "s3-backup-config"

/** 共享连接档案槽（多档案注册表） */
export const S3_CONNECTIONS_KEY = "s3-connections"

/** 各功能只保存「引用哪个档案 + 自己的目录范围」，不再保存第二份凭证 */
export const S3_FILE_MANAGER_SETTINGS_KEY = "s3-file-manager-settings"

/** 旧版 S3 文件管理配置槽（仅一次性迁移读取，迁移完成后清除） */
export const LEGACY_S3_FILE_MANAGER_CONFIG_KEY = "s3-file-manager-config"

/** 备份设置的存储槽；迁移时只补写连接引用与目录字段 */
export const S3_BACKUP_SETTINGS_KEY = "s3-backup-settings"

/** 密码箱云端备份设置的存储槽；迁移时只补写连接引用与目录字段 */
export const PASSWORD_VAULT_BACKUP_SETTINGS_KEY = "password-vault-backup-settings"

// ========== S3 配置默认值 ==========

export const DEFAULT_S3_CONFIG: S3Config = {
  endpoint: "http://localhost:9000",
  accessKey: "",
  secretKey: "",
  bucket: "",
  region: "us-east-1",
  pathStyle: true,
  prefix: DEFAULT_S3_PREFIX,
  useSSL: false,
  uploadTimeoutSec: DEFAULT_UPLOAD_TIMEOUT_SEC,
  allowSelfSigned: true,
}

/** 连接档案默认值（不含目录范围与超时） */
export const DEFAULT_S3_CONNECTION: S3ConnectionConfig = {
  endpoint: "http://localhost:9000",
  accessKey: "",
  secretKey: "",
  bucket: "",
  region: "us-east-1",
  pathStyle: true,
  useSSL: false,
  allowSelfSigned: true,
}
