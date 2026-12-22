// 共享 S3 连接档案的纯函数：连接归一化、等价判定与目录范围校验
import type {
  S3ClientConfig,
  S3ConnectionConfig,
  S3ConnectionProfile,
  S3Config,
} from "./types"
import {
  DEFAULT_S3_CONNECTION,
  DEFAULT_UPLOAD_TIMEOUT_SEC,
} from "./types"

/** 一个功能使用哪个档案、从哪个目录开始，以及自己的传输超时 */
export interface S3ConnectionScope {
  profileId: string
  prefix: string
  uploadTimeoutSec: number
}

export const EMPTY_S3_SCOPE: S3ConnectionScope = {
  profileId: "",
  prefix: "",
  uploadTimeoutSec: DEFAULT_UPLOAD_TIMEOUT_SEC,
}

/** 去掉协议和首尾斜杠，使同一个服务的两种写法能命中同一档案 */
export function normalizeS3Endpoint(endpoint: string): string {
  return String(endpoint || "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "")
}

/** 归一化连接字段；缺失的旧字段按既有兼容语义补齐 */
export function normalizeS3Connection(
  input: Partial<S3ConnectionConfig> | null | undefined,
): S3ConnectionConfig {
  const source = input || {}
  return {
    endpoint: normalizeS3Endpoint(source.endpoint ?? DEFAULT_S3_CONNECTION.endpoint),
    accessKey: String(source.accessKey ?? "").trim(),
    secretKey: String(source.secretKey ?? ""),
    bucket: String(source.bucket ?? "").trim(),
    region: String(source.region ?? DEFAULT_S3_CONNECTION.region).trim() || DEFAULT_S3_CONNECTION.region,
    pathStyle: source.pathStyle ?? DEFAULT_S3_CONNECTION.pathStyle,
    useSSL: source.useSSL ?? DEFAULT_S3_CONNECTION.useSSL,
    // 旧配置缺该字段时语义为开启，不能让迁移把它变成关闭
    allowSelfSigned: source.allowSelfSigned ?? true,
  }
}

/** 档案的稳定连接指纹：不含 id、名称、目录范围与超时 */
export function s3ConnectionFingerprint(
  input: Partial<S3ConnectionConfig> | null | undefined,
): string {
  const normalized = normalizeS3Connection(input)
  return JSON.stringify([
    normalized.endpoint,
    normalized.accessKey,
    normalized.secretKey,
    normalized.bucket,
    normalized.region,
    normalized.pathStyle,
    normalized.useSSL,
    normalized.allowSelfSigned,
  ])
}

export function isSameS3Connection(
  a: Partial<S3ConnectionConfig> | null | undefined,
  b: Partial<S3ConnectionConfig> | null | undefined,
): boolean {
  return s3ConnectionFingerprint(a) === s3ConnectionFingerprint(b)
}

/** 在已解密档案中查找等价连接；找不到返回 null */
export function findEquivalentS3Profile(
  profiles: readonly S3ConnectionProfile[],
  connection: Partial<S3ConnectionConfig> | null | undefined,
): S3ConnectionProfile | null {
  const fingerprint = s3ConnectionFingerprint(connection)
  return profiles.find((profile) => s3ConnectionFingerprint(profile) === fingerprint) || null
}

export function normalizeS3UploadTimeoutSec(value: unknown): number {
  const timeout = Number(value)
  return Number.isFinite(timeout) && timeout > 0
    ? Math.round(timeout)
    : DEFAULT_UPLOAD_TIMEOUT_SEC
}

export function normalizeS3Scope(
  input: Partial<S3ConnectionScope> | null | undefined,
): S3ConnectionScope {
  return {
    profileId: String(input?.profileId ?? ""),
    prefix: String(input?.prefix ?? ""),
    uploadTimeoutSec: normalizeS3UploadTimeoutSec(input?.uploadTimeoutSec),
  }
}

/** 选择的档案不存在时必须显式失败，不能退回另一个档案或桶根目录 */
export function findSelectedS3Profile(
  profiles: readonly S3ConnectionProfile[],
  scope: S3ConnectionScope,
): S3ConnectionProfile | null {
  if (!scope.profileId) {
    return null
  }
  return profiles.find((profile) => profile.id === scope.profileId) || null
}

/** 用于默认名称；用户可随后在编辑器中改名 */
export function suggestS3ProfileName(
  connection: Partial<S3ConnectionConfig> | null | undefined,
  fallback = "S3",
): string {
  const normalized = normalizeS3Connection(connection)
  if (normalized.bucket) {
    return normalized.bucket
  }
  if (normalized.endpoint) {
    return normalized.endpoint
  }
  return fallback
}

export function displayS3ProfileName(profile: S3ConnectionProfile): string {
  return profile.name.trim() || suggestS3ProfileName(profile)
}

export interface LegacyS3MigrationPlan {
  profiles: S3ConnectionProfile[]
  backupProfileId: string
  fileManagerProfileId: string
}

/**
 * 由两份旧配置推导迁移档案。
 *
 * 只比较连接字段；旧 prefix 与超时不参与。相同连接共用一个档案，
 * 有任一处不同就保留两个档案，不能覆盖任一功能的真实设置。
 */
export function planLegacyS3Migration(
  backup: Partial<S3Config> | null,
  fileManager: Partial<S3Config> | null,
): LegacyS3MigrationPlan {
  const profiles: S3ConnectionProfile[] = []
  let backupProfileId = ""
  let fileManagerProfileId = ""
  if (backup) {
    const profile: S3ConnectionProfile = {
      ...normalizeS3Connection(backup),
      id: "s3-legacy-backup",
      name: suggestS3ProfileName(backup, "S3 Backup"),
    }
    profiles.push(profile)
    backupProfileId = profile.id
  }
  if (fileManager) {
    const matched = findEquivalentS3Profile(profiles, fileManager)
    if (matched) {
      fileManagerProfileId = matched.id
    } else {
      const profile: S3ConnectionProfile = {
        ...normalizeS3Connection(fileManager),
        id: "s3-legacy-file-manager-separate",
        name: suggestS3ProfileName(fileManager, "S3 File Manager"),
      }
      profiles.push(profile)
      fileManagerProfileId = profile.id
    }
  }
  return { profiles, backupProfileId, fileManagerProfileId }
}

/** 共享档案 + 本功能超时 → 客户端运行时配置（不含目录范围） */
export function toS3ClientConfig(
  profile: S3ConnectionProfile,
  uploadTimeoutSec?: number,
): S3ClientConfig {
  return {
    endpoint: profile.endpoint,
    accessKey: profile.accessKey,
    secretKey: profile.secretKey,
    bucket: profile.bucket,
    region: profile.region,
    pathStyle: profile.pathStyle,
    useSSL: profile.useSSL,
    allowSelfSigned: profile.allowSelfSigned,
    uploadTimeoutSec: normalizeS3UploadTimeoutSec(uploadTimeoutSec),
  }
}

/** 共享档案 + 本功能范围 → 功能内部使用的组合（只存在于运行时） */
export function toS3RuntimeConfig(
  profile: S3ConnectionProfile,
  scope: S3ConnectionScope,
): S3Config {
  const timeout = normalizeS3UploadTimeoutSec(scope.uploadTimeoutSec)
  return {
    ...toS3ClientConfig(profile, timeout),
    prefix: scope.prefix,
    uploadTimeoutSec: timeout,
  }
}
