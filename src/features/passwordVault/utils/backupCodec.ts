/**
 * 密码箱云端快照编解码（纯函数层）
 *
 * 一个快照 = 一个「加密信封」：
 *   信封头（明文）：format / version / createdAt / deviceId / KDF 参数
 *   信封体（密文）：AES-256-GCM(载荷 JSON)，AAD 绑定信封头元数据
 *
 * 载荷内含明文条目 —— 只存在于内存与密文内部；落盘/上云永远只有信封。
 * 所有错误都以 `VaultBackupError` 的错误码抛出，文案由视图层按 i18n 组装。
 */
import type { PasswordCategory, PasswordEntry } from "../types"
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  arrayBufferToBase64,
  base64ToUint8Array,
} from "@/utils/cryptoPrimitives"
import { deriveBackupKey, hashMasterPassword } from "./crypto"
import { normalizeKdfIterations } from "../types/storage"

// ============================================================
// 常量
// ============================================================

/** 信封/载荷共用的格式标识（与文件名无关，用于识别「这不是随便一个 JSON」） */
export const VAULT_SNAPSHOT_FORMAT = "siyuan-password-vault-backup"

/** 信封与载荷的当前版本 */
export const VAULT_SNAPSHOT_VERSION = 1

/** S3 上的固定子目录（拼在 S3 配置的 prefix 之后） */
export const VAULT_S3_SUB_DIR = "password-vault"

/** 快照文件名前缀 */
export const SNAPSHOT_FILE_PREFIX = "vault-"

/** 新快照使用的 PBKDF2 迭代数（与本地 KDF 升级解耦：新信封直接高配） */
export const SNAPSHOT_KDF_ITERATIONS = 600000

// ============================================================
// 错误
// ============================================================

export type VaultBackupErrorCode =
  | "invalidJson"
  | "unsupportedFormat"
  | "unsupportedVersion"
  | "corrupted"
  | "decryptFailed"
  | "inconsistentSnapshot"
  | "desktopOnly"
  | "notConfigured"
  | "noSnapshots"
  | "locked"
  | "localBackupFailed"

/** 带错误码的备份异常；detail 只放技术细节，不放展示文案 */
export class VaultBackupError extends Error {
  readonly code: VaultBackupErrorCode
  readonly detail: string

  constructor(code: VaultBackupErrorCode, detail = "") {
    super(detail ? `${code}: ${detail}` : code)
    this.name = "VaultBackupError"
    this.code = code
    this.detail = detail
  }
}

// ============================================================
// 类型
// ============================================================

export interface VaultBackupKdf {
  name: "PBKDF2-SHA256"
  iterations: number
  /** Base64 盐：随信封携带，换机还原时不依赖本地槽 */
  salt: string
}

export interface VaultBackupCipher {
  name: "AES-GCM-256"
  iv: string
  data: string
}

export interface VaultBackupEnvelope {
  format: typeof VAULT_SNAPSHOT_FORMAT
  version: number
  createdAt: number
  /** 生成该快照的设备标识（明文：用于「只修剪本设备旧快照」） */
  deviceId: string
  kdf: VaultBackupKdf
  cipher: VaultBackupCipher
}

export interface VaultBackupVault {
  /** 生成快照时的主密码验证哈希 */
  masterPasswordHash: string
  /** 生成该哈希所用的 PBKDF2 迭代数 */
  masterPasswordIterations: number
  verifySalt: string
  encryptionSalt: string
  /** 还原时重加密条目所用的 PBKDF2 迭代数（快照拍摄时的写入迭代数） */
  entriesIterations: number
  hint: string
  entries: PasswordEntry[]
  categories: PasswordCategory[]
}

export interface VaultBackupPayload {
  format: typeof VAULT_SNAPSHOT_FORMAT
  version: number
  /** 条目内部格式版本（记录用，便于将来兼容判断） */
  dataVersion: number
  createdAt: number
  hostname?: string
  vault: VaultBackupVault
}

// ============================================================
// 工具
// ============================================================

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

/** 数字补零 */
function pad(n: number): string {
  return n.toString().padStart(2, "0")
}

/** 快照时间戳（本地时区 `YYYYMMDD-HHmmss`，与文件名同源） */
export function formatSnapshotStamp(date: Date = new Date()): string {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
    + `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

/** 生成快照文件名（含设备标识，便于按设备修剪与识别来源） */
export function buildSnapshotFileName(createdAt: number, deviceId: string): string {
  const safeDevice = (deviceId || "unknown").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 16) || "unknown"
  return `${SNAPSHOT_FILE_PREFIX}${formatSnapshotStamp(new Date(createdAt))}-${safeDevice}.json`
}

/** 从文件名/对象 key 解析快照时间（本地时区 epoch 毫秒）；无法解析返回 null */
export function parseSnapshotTimestamp(nameOrKey: string): number | null {
  const base = nameOrKey.replace(/\\/g, "/").split("/").pop() || ""
  const match = /^vault-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-[A-Za-z0-9_-]+\.json$/.exec(base)
  if (!match) {
    return null
  }
  const [, year, month, day, hour, minute, second] = match
  const date = new Date(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
  )
  return Number.isNaN(date.getTime()) ? null : date.getTime()
}

/** 取对象 key 的末段文件名 */
export function snapshotBaseName(key: string): string {
  return key.replace(/\\/g, "/").split("/").pop() || key
}

/**
 * 计算「应删除」的本设备旧快照 key 列表（保留最新 keepCount 份）。
 *
 * 保守规则：
 * - 只处理本设备、且文件名能解析出时间的对象；无法解析的一律不删
 * - keepCount <= 0 视为不修剪（避免"全部删光"的误配置）
 */
export function selectSnapshotsToPrune(
  keys: string[],
  deviceId: string,
  keepCount: number,
): string[] {
  if (keepCount <= 0) {
    return []
  }
  const safeDevice = (deviceId || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 16)
  if (!safeDevice) {
    return []
  }
  const owned: Array<{ key: string, timestamp: number }> = []
  for (const key of keys) {
    const base = snapshotBaseName(key)
    if (!base.startsWith(`${SNAPSHOT_FILE_PREFIX}`)) {
      continue
    }
    const parsed = parseSnapshotTimestamp(base)
    if (parsed === null) {
      continue
    }
    // 仅本设备：文件名末段的设备标识必须一致
    if (!base.includes(`-${safeDevice}.json`)) {
      continue
    }
    owned.push({
      key,
      timestamp: parsed,
    })
  }
  owned.sort((a, b) => b.timestamp - a.timestamp)
  return owned.slice(keepCount).map((item) => item.key)
}

/** 稳定序列化：对象键按字典序递归排序（同一内容顺序不同 → 同一字符串） */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`
  }
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(",")}}`
}

/** 载荷指纹（内容去重与"最近一次上传"比对用；不含 createdAt/hostname） */
export async function computePayloadHash(payload: VaultBackupPayload): Promise<string> {
  const material = stableStringify({
    dataVersion: payload.dataVersion,
    vault: {
      ...payload.vault,
      entries: [...payload.vault.entries].sort((a, b) => a.id.localeCompare(b.id)),
      categories: [...payload.vault.categories].sort((a, b) => a.id.localeCompare(b.id)),
    },
  })
  const digest = await crypto.subtle.digest("SHA-256", textEncoder.encode(material))
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
}

// ============================================================
// 校验
// ============================================================

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * 解析信封文本/对象并做结构校验（不涉及密码，不做解密）
 */
export function parseEnvelope(raw: string | unknown): VaultBackupEnvelope {
  let data: unknown = raw
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw)
    } catch (err) {
      throw new VaultBackupError("invalidJson", err instanceof Error ? err.message : "")
    }
  }
  if (!isRecord(data)) {
    throw new VaultBackupError("corrupted", "not an object")
  }
  if (data.format !== VAULT_SNAPSHOT_FORMAT) {
    throw new VaultBackupError("unsupportedFormat", String(data.format))
  }
  const version = Number(data.version)
  if (!Number.isFinite(version) || version < 1) {
    throw new VaultBackupError("corrupted", "version")
  }
  if (version > VAULT_SNAPSHOT_VERSION) {
    throw new VaultBackupError("unsupportedVersion", String(version))
  }
  const kdf = data.kdf
  const cipher = data.cipher
  if (
    !isRecord(kdf)
    || typeof kdf.salt !== "string"
    || !kdf.salt
    || !Number.isFinite(Number(kdf.iterations))
    || !isRecord(cipher)
    || typeof cipher.iv !== "string"
    || typeof cipher.data !== "string"
  ) {
    throw new VaultBackupError("corrupted", "kdf/cipher")
  }
  return data as unknown as VaultBackupEnvelope
}

/**
 * 载荷结构校验（解密之后）
 */
export function validateVaultPayload(payload: unknown): VaultBackupPayload {
  if (!isRecord(payload)) {
    throw new VaultBackupError("corrupted", "payload")
  }
  if (payload.format !== VAULT_SNAPSHOT_FORMAT) {
    throw new VaultBackupError("unsupportedFormat", String(payload.format))
  }
  const version = Number(payload.version)
  if (version > VAULT_SNAPSHOT_VERSION) {
    throw new VaultBackupError("unsupportedVersion", String(version))
  }
  const vault = payload.vault
  if (
    !isRecord(vault)
    || typeof vault.masterPasswordHash !== "string"
    || typeof vault.verifySalt !== "string"
    || typeof vault.encryptionSalt !== "string"
    || !Array.isArray(vault.entries)
    || !Array.isArray(vault.categories)
  ) {
    throw new VaultBackupError("corrupted", "vault")
  }
  return payload as unknown as VaultBackupPayload
}

// ============================================================
// 信封加解密
// ============================================================

/** 信封头的附加认证数据：篡改 version/createdAt/deviceId 会导致解密失败 */
export function buildEnvelopeAad(header: {
  version: number
  createdAt: number
  deviceId: string
}): Uint8Array {
  return textEncoder.encode(
    `${VAULT_SNAPSHOT_FORMAT}|${header.version}|${header.createdAt}|${header.deviceId}`,
  )
}

/**
 * 生成信封（加密）
 *
 * @param options.key 已派生的备份密钥（会话内由 `deriveBackupKey(password, backupSalt, N)` 得到，
 *   避免每次备份都重新跑 PBKDF2，也避免在内存里长期保存主密码字符串）
 * @param options.saltBase64 该密钥派生所用的盐（写进信封头，供换机还原时重新派生）
 * @param options.iterations 新快照应传 `SNAPSHOT_KDF_ITERATIONS`
 */
export async function sealVaultPayload(options: {
  payload: VaultBackupPayload
  key: CryptoKey
  saltBase64: string
  deviceId: string
  iterations: number
}): Promise<VaultBackupEnvelope> {
  const {
    payload,
    key,
    saltBase64,
    deviceId,
    iterations,
  } = options
  const aad = buildEnvelopeAad({
    version: VAULT_SNAPSHOT_VERSION,
    createdAt: payload.createdAt,
    deviceId,
  })
  const {
    iv,
    ciphertext,
  } = await aesGcmEncrypt(
    textEncoder.encode(JSON.stringify(payload)),
    key,
    undefined,
    aad,
  )
  return {
    format: VAULT_SNAPSHOT_FORMAT,
    version: VAULT_SNAPSHOT_VERSION,
    createdAt: payload.createdAt,
    deviceId,
    kdf: {
      name: "PBKDF2-SHA256",
      iterations: normalizeKdfIterations(iterations),
      salt: saltBase64,
    },
    cipher: {
      name: "AES-GCM-256",
      iv: arrayBufferToBase64(iv),
      data: arrayBufferToBase64(ciphertext),
    },
  }
}

/** 序列化信封为落盘/上传内容（保留可读缩进便于人工排查） */
export function serializeEnvelope(envelope: VaultBackupEnvelope): string {
  return JSON.stringify(envelope, null, 2)
}

/**
 * 打开信封（解密 + 结构校验 + 内层密码一致性校验）
 *
 * @throws VaultBackupError decryptFailed（密码错误或密文损坏，两者在密码学上不可区分）
 * @throws VaultBackupError inconsistentSnapshot（信封能解但内层哈希与输入的密码不符）
 */
export async function openVaultEnvelope(
  envelope: VaultBackupEnvelope,
  password: string,
): Promise<VaultBackupPayload> {
  if (!password) {
    throw new VaultBackupError("decryptFailed", "empty password")
  }
  const iterations = normalizeKdfIterations(envelope.kdf.iterations)
  const key = await deriveBackupKey(password, envelope.kdf.salt, iterations)
  const aad = buildEnvelopeAad({
    version: envelope.version,
    createdAt: envelope.createdAt,
    deviceId: envelope.deviceId,
  })

  let plaintext: string
  try {
    const decrypted = await aesGcmDecrypt(
      base64ToUint8Array(envelope.cipher.data),
      key,
      base64ToUint8Array(envelope.cipher.iv),
      aad,
    )
    plaintext = textDecoder.decode(decrypted)
  } catch (err) {
    throw new VaultBackupError("decryptFailed", err instanceof Error ? err.message : "")
  }

  let payload: unknown
  try {
    payload = JSON.parse(plaintext)
  } catch (err) {
    throw new VaultBackupError("corrupted", err instanceof Error ? err.message : "")
  }
  const validated = validateVaultPayload(payload)

  // 内层自洽：用输入的密码重算验证哈希，必须与快照里记录的一致
  const iterationsForHash = normalizeKdfIterations(validated.vault.masterPasswordIterations)
  const recomputed = await hashMasterPassword(password, validated.vault.verifySalt, iterationsForHash)
  if (recomputed !== validated.vault.masterPasswordHash) {
    throw new VaultBackupError("inconsistentSnapshot", "master password hash mismatch")
  }

  return validated
}

// ============================================================
// 载荷构造
// ============================================================

/** 构造备份载荷（条目/分类都是已解密的明文，只进密文） */
export function buildVaultPayload(options: {
  entries: PasswordEntry[]
  categories: PasswordCategory[]
  masterPasswordHash: string
  masterPasswordIterations: number
  entriesIterations: number
  verifySalt: string
  encryptionSalt: string
  hint: string
  createdAt?: number
  hostname?: string
  dataVersion?: number
}): VaultBackupPayload {
  return {
    format: VAULT_SNAPSHOT_FORMAT,
    version: VAULT_SNAPSHOT_VERSION,
    dataVersion: options.dataVersion ?? 3,
    createdAt: options.createdAt ?? Date.now(),
    hostname: options.hostname,
    vault: {
      masterPasswordHash: options.masterPasswordHash,
      masterPasswordIterations: options.masterPasswordIterations,
      entriesIterations: options.entriesIterations,
      verifySalt: options.verifySalt,
      encryptionSalt: options.encryptionSalt,
      hint: options.hint,
      entries: options.entries,
      categories: options.categories,
    },
  }
}
