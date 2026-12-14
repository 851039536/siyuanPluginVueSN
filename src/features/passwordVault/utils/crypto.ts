/**
 * 密码保险柜加密工具
 *
 * - 验证哈希：PBKDF2-SHA256(主密码, verifySalt, N) —— N 记录在验证槽里
 * - 条目密钥：PBKDF2-SHA256(主密码, encryptionSalt, N) → AES-256-GCM
 * - 条目密文的 AAD 绑定 `id`：密文在条目间被互换会解密失败
 * - 加密块（分类等）自描述迭代数：KDF 升级可增量迁移，任何中间态仍可读
 */
import type {
  PasswordEntry,
  StoredPasswordEntry,
} from "../types"
import type { EncryptedBlock } from "../types/storage"
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  arrayBufferToBase64,
  base64ToUint8Array,
  deriveAESKey,
  deriveBits,
  generateSalt as generateSaltPrimitive,
} from "@/utils/cryptoPrimitives"
import {
  ENTRY_FORMAT_VERSION,
  LEGACY_PBKDF2_ITERATIONS,
} from "../types/storage"

/**
 * 加密配置（迭代数不在此处固定：一律由调用方按槽/块里记录的 N 传入）
 */
const CRYPTO_CONFIG = {
  keyLength: 256,
  saltLength: 16,
}

/** 云端备份密钥的域标签：同一主密码派生出与条目密钥不同的密钥 */
const BACKUP_KEY_LABEL = "siyuan-password-vault-backup-v1:"

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

/**
 * 生成随机盐值（Base64）
 */
export function generateSalt(): string {
  return arrayBufferToBase64(generateSaltPrimitive(CRYPTO_CONFIG.saltLength))
}

/**
 * 从主密码派生条目加密密钥
 * @param masterPassword 主密码
 * @param salt 盐值 (Base64)
 * @param iterations PBKDF2 迭代数（缺省为旧版 100000，务必按验证槽记录的 N 传入）
 */
export async function deriveKey(
  masterPassword: string,
  salt: string,
  iterations: number = LEGACY_PBKDF2_ITERATIONS,
): Promise<CryptoKey> {
  const passwordData = textEncoder.encode(masterPassword)
  const saltData = base64ToUint8Array(salt)
  return deriveAESKey(
    passwordData,
    saltData,
    iterations,
    CRYPTO_CONFIG.keyLength,
    ["encrypt", "decrypt"],
  )
}

/**
 * 从主密码派生「云端备份信封」密钥（域分离：与条目密钥不同源）
 */
export async function deriveBackupKey(
  masterPassword: string,
  salt: string,
  iterations: number,
): Promise<CryptoKey> {
  const passwordData = textEncoder.encode(BACKUP_KEY_LABEL + masterPassword)
  const saltData = base64ToUint8Array(salt)
  return deriveAESKey(
    passwordData,
    saltData,
    iterations,
    CRYPTO_CONFIG.keyLength,
    ["encrypt", "decrypt"],
  )
}

/** 条目密文的附加认证数据：绑定条目 id */
export function entryAad(id: string): Uint8Array {
  return textEncoder.encode(`password-vault-entry:${id}`)
}

/** 通用文本 AAD（加密块用，区分用途） */
export function textAad(label: string): Uint8Array {
  return textEncoder.encode(label)
}

/**
 * 解密旧版 v1 密码字段（仅迁移路径使用）
 */
export async function decryptPassword(
  encryptedData: string,
  iv: string,
  key: CryptoKey,
): Promise<string> {
  const data = base64ToUint8Array(encryptedData)
  const ivData = base64ToUint8Array(iv)
  const decrypted = await aesGcmDecrypt(data, key, ivData)
  return textDecoder.decode(decrypted)
}

/** 条目敏感字段集合（名称、账号、密码、描述整体加密） */
export interface EntryPayloadData {
  name: string
  account: string
  password: string
  description: string
}

/**
 * 加密条目敏感字段集合 → 单一加密 blob
 * @param aad 附加认证数据（v3 传 `entryAad(id)`；解密时必须一致）
 */
export async function encryptEntryPayload(
  data: EntryPayloadData,
  key: CryptoKey,
  aad?: Uint8Array,
): Promise<{ encryptedPayload: string, iv: string }> {
  const json = JSON.stringify(data)
  const {
    iv,
    ciphertext,
  } = await aesGcmEncrypt(
    textEncoder.encode(json),
    key,
    undefined,
    aad,
  )
  return {
    encryptedPayload: arrayBufferToBase64(ciphertext),
    iv: arrayBufferToBase64(iv),
  }
}

/**
 * 解密条目敏感字段 → 还原四个明文字段
 */
export async function decryptEntryPayload(
  encryptedPayload: string,
  iv: string,
  key: CryptoKey,
  aad?: Uint8Array,
): Promise<EntryPayloadData> {
  const data = base64ToUint8Array(encryptedPayload)
  const ivData = base64ToUint8Array(iv)
  const decrypted = await aesGcmDecrypt(data, key, ivData, aad)
  const json = textDecoder.decode(decrypted)
  return JSON.parse(json) as EntryPayloadData
}

/**
 * 批量加密条目（保存 / 换密钥共用，避免两处各写一份循环）
 *
 * @param iterations 本次加密使用的 PBKDF2 迭代数
 */
export async function encryptEntriesWithKey(
  entries: PasswordEntry[],
  key: CryptoKey,
  iterations: number,
): Promise<StoredPasswordEntry[]> {
  const stored: StoredPasswordEntry[] = []
  for (const entry of entries) {
    const {
      encryptedPayload,
      iv,
    } = await encryptEntryPayload(
      {
        name: entry.name,
        account: entry.account,
        password: entry.password,
        description: entry.description,
      },
      key,
      entryAad(entry.id),
    )
    stored.push({
      id: entry.id,
      category: entry.category,
      encryptedPayload,
      iv,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
      version: ENTRY_FORMAT_VERSION,
      kdfIterations: iterations,
    })
  }
  return stored
}

/**
 * 加密任意 JSON 值为自描述加密块（分类等）
 */
export async function encryptJsonBlock<T>(
  value: T,
  key: CryptoKey,
  iterations: number,
  aadLabel: string,
): Promise<EncryptedBlock> {
  const {
    iv,
    ciphertext,
  } = await aesGcmEncrypt(
    textEncoder.encode(JSON.stringify(value)),
    key,
    undefined,
    textAad(aadLabel),
  )
  return {
    format: ENTRY_FORMAT_VERSION,
    kdfIterations: iterations,
    iv: arrayBufferToBase64(iv),
    data: arrayBufferToBase64(ciphertext),
  }
}

/**
 * 解密自描述加密块
 */
export async function decryptJsonBlock<T>(
  block: EncryptedBlock,
  key: CryptoKey,
  aadLabel: string,
): Promise<T> {
  const decrypted = await aesGcmDecrypt(
    base64ToUint8Array(block.data),
    key,
    base64ToUint8Array(block.iv),
    textAad(aadLabel),
  )
  return JSON.parse(textDecoder.decode(decrypted)) as T
}

/**
 * 生成主密码哈希（用于验证）
 * @param iterations PBKDF2 迭代数（务必与验证槽里记录的一致）
 */
export async function hashMasterPassword(
  masterPassword: string,
  verifySalt: string,
  iterations: number = LEGACY_PBKDF2_ITERATIONS,
): Promise<string> {
  const passwordData = textEncoder.encode(masterPassword)
  const saltData = base64ToUint8Array(verifySalt)
  const derivedBits = await deriveBits(
    passwordData,
    saltData,
    iterations,
    256,
  )
  return arrayBufferToBase64(derivedBits)
}
