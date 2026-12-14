// src/features/passwordVault/utils/backupCodec.spec.ts
//
// 覆盖：信封加解密封装（往返 / 错密码 / 篡改 / 版本与结构校验 / 内层一致性）、
// 载荷指纹稳定性、快照文件名解析、按设备的保留份数裁剪。
import { describe, expect, it } from "vitest"
import type { VaultBackupPayload } from "./backupCodec"
import {
  buildSnapshotFileName,
  buildVaultPayload,
  computePayloadHash,
  openVaultEnvelope,
  parseEnvelope,
  parseSnapshotTimestamp,
  sealVaultPayload,
  selectSnapshotsToPrune,
  serializeEnvelope,
  VAULT_SNAPSHOT_FORMAT,
  VAULT_SNAPSHOT_VERSION,
} from "./backupCodec"
import { deriveBackupKey, hashMasterPassword } from "./crypto"
import { VAULT_BACKUP_ERROR_KEYS } from "../modules/vaultBackup/types"

/** 测试用低迭代数（生产用 600000，这里只要语义正确） */
const ITERATIONS = 1000
const PASSWORD = "correct horse battery staple"
const BACKUP_SALT = "YmFja3VwLXNhbHQtMDEyMzQ1Ng=="
const VERIFY_SALT = "dmVyaWZ5LXNhbHQtMDEyMzQ1Ng=="
const ENCRYPT_SALT = "ZW5jcnlwdC1zYWx0LTAxMjM0NTY="
const DEVICE = "dev12345"
const CREATED_AT = new Date(2026, 0, 2, 3, 4, 5).getTime()

/** 构造一份带正确验证哈希的载荷 */
async function makePayload(
  options: { password?: string, createdAt?: number, entries?: VaultBackupPayload["vault"]["entries"] } = {},
): Promise<VaultBackupPayload> {
  const password = options.password ?? PASSWORD
  const masterPasswordHash = await hashMasterPassword(password, VERIFY_SALT, ITERATIONS)
  return buildVaultPayload({
    entries: options.entries ?? [
      {
        id: "entry-1",
        category: "default",
        name: "GitHub",
        account: "me@example.com",
        password: "s3cret",
        description: "",
        createdAt: 1,
        updatedAt: 2,
      },
    ],
    categories: [{
      id: "default",
      name: "默认",
      color: "#b0aea5",
    }],
    masterPasswordHash,
    masterPasswordIterations: ITERATIONS,
    entriesIterations: ITERATIONS,
    verifySalt: VERIFY_SALT,
    encryptionSalt: ENCRYPT_SALT,
    hint: "生日",
    createdAt: options.createdAt ?? CREATED_AT,
    hostname: "test-host",
  })
}

/** 生成已加密信封文本 */
async function makeEnvelopeText(payload: VaultBackupPayload): Promise<string> {
  const key = await deriveBackupKey(PASSWORD, BACKUP_SALT, ITERATIONS)
  const envelope = await sealVaultPayload({
    payload,
    key,
    saltBase64: BACKUP_SALT,
    deviceId: DEVICE,
    iterations: ITERATIONS,
  })
  return serializeEnvelope(envelope)
}

describe("信封加解密", () => {
  it("seal → open 往返后载荷完全一致", async () => {
    const payload = await makePayload()
    const text = await makeEnvelopeText(payload)
    const opened = await openVaultEnvelope(parseEnvelope(text), PASSWORD)
    expect(opened).toEqual(payload)
  })

  it("信封本身不含明文条目", async () => {
    const text = await makeEnvelopeText(await makePayload())
    expect(text).not.toContain("s3cret")
    expect(text).not.toContain("GitHub")
    expect(text).toContain(VAULT_SNAPSHOT_FORMAT)
  })

  it("错误密码 → decryptFailed", async () => {
    const text = await makeEnvelopeText(await makePayload())
    await expect(openVaultEnvelope(parseEnvelope(text), "wrong password"))
      .rejects.toMatchObject({ name: "VaultBackupError", code: "decryptFailed" })
  })

  it("密文被篡改 → decryptFailed", async () => {
    const text = await makeEnvelopeText(await makePayload())
    const envelope = parseEnvelope(text)
    const tampered = {
      ...envelope,
      cipher: {
        ...envelope.cipher,
        data: `A${envelope.cipher.data.slice(1)}`,
      },
    }
    await expect(openVaultEnvelope(tampered, PASSWORD))
      .rejects.toMatchObject({ code: "decryptFailed" })
  })

  it("信封头元数据被篡改（AAD 绑定）→ decryptFailed", async () => {
    const text = await makeEnvelopeText(await makePayload())
    const envelope = parseEnvelope(text)
    await expect(openVaultEnvelope({ ...envelope, deviceId: "attacker" }, PASSWORD))
      .rejects.toMatchObject({ code: "decryptFailed" })
  })

  it("信封能解但内层哈希与密码不符 → inconsistentSnapshot", async () => {
    // 用 A 密码生成哈希，却用 PASSWORD 加密信封
    const mismatched = await makePayload({ password: "another password" })
    const text = await makeEnvelopeText(mismatched)
    await expect(openVaultEnvelope(parseEnvelope(text), PASSWORD))
      .rejects.toMatchObject({ code: "inconsistentSnapshot" })
  })
})

describe("信封结构校验", () => {
  it("非 JSON → invalidJson", () => {
    expect(() => parseEnvelope("{")).toThrowError(/invalidJson/)
  })

  it("format 不符 → unsupportedFormat", () => {
    expect(() => parseEnvelope(JSON.stringify({ format: "other", version: 1 })))
      .toThrowError(/unsupportedFormat/)
  })

  it("版本过高 → unsupportedVersion", async () => {
    const envelope = parseEnvelope(await makeEnvelopeText(await makePayload()))
    expect(() => parseEnvelope({ ...envelope, version: VAULT_SNAPSHOT_VERSION + 1 }))
      .toThrowError(/unsupportedVersion/)
  })

  it("缺 kdf/cipher → corrupted", () => {
    expect(() => parseEnvelope({
      format: VAULT_SNAPSHOT_FORMAT,
      version: 1,
      createdAt: 1,
      deviceId: DEVICE,
    })).toThrowError(/corrupted/)
  })

  it("载荷缺 vault → corrupted（解密后校验）", async () => {
    const payload = await makePayload()
    const broken = {
      ...payload,
      vault: undefined,
    } as unknown as VaultBackupPayload
    const text = await makeEnvelopeText(broken)
    await expect(openVaultEnvelope(parseEnvelope(text), PASSWORD))
      .rejects.toMatchObject({ code: "corrupted" })
  })
})

describe("载荷指纹", () => {
  it("条目顺序不影响指纹", async () => {
    const first = await makePayload()
    const second = await makePayload({
      entries: [{
        ...first.vault.entries[0],
      }],
    })
    expect(await computePayloadHash(first)).toBe(await computePayloadHash(second))
  })

  it("内容改变则指纹变化；createdAt 不参与指纹", async () => {
    const base = await makePayload()
    const changed = await makePayload({
      entries: [{
        ...base.vault.entries[0],
        password: "another",
      }],
    })
    const later = await makePayload({
      createdAt: CREATED_AT + 60_000,
      entries: base.vault.entries,
    })
    expect(await computePayloadHash(changed)).not.toBe(await computePayloadHash(base))
    expect(await computePayloadHash(later)).toBe(await computePayloadHash(base))
  })
})

describe("快照文件名", () => {
  it("生成格式为 vault-YYYYMMDD-HHmmss-<device>.json 且可反解析", () => {
    const fileName = buildSnapshotFileName(CREATED_AT, DEVICE)
    expect(fileName).toMatch(/^vault-\d{8}-\d{6}-dev12345\.json$/)
    expect(parseSnapshotTimestamp(fileName)).toBe(CREATED_AT)
  })

  it("非法设备标识被清洗为空时回退 unknown", () => {
    expect(buildSnapshotFileName(CREATED_AT, "!!!")).toContain("-unknown.json")
  })

  it("无法解析的文件名返回 null", () => {
    expect(parseSnapshotTimestamp("data-20260101-000000.zip")).toBeNull()
    expect(parseSnapshotTimestamp("vault-bad.json")).toBeNull()
  })
})

describe("按设备裁剪旧快照", () => {
  const keys = [
    "siyuan-backup/password-vault/vault-20260101-000000-dev12345.json",
    "siyuan-backup/password-vault/vault-20260102-000000-dev12345.json",
    "siyuan-backup/password-vault/vault-20260103-000000-dev12345.json",
    "siyuan-backup/password-vault/vault-20260101-000000-other999.json",
    "siyuan-backup/password-vault/vault-20260102-000000-other999.json",
    "siyuan-backup/data-backup/data-20260101-000000.zip",
  ]

  it("保留最新 N 份，只删本设备、且不碰其他设备与无关对象", () => {
    const result = selectSnapshotsToPrune(keys, DEVICE, 2)
    expect(result).toEqual([
      "siyuan-backup/password-vault/vault-20260101-000000-dev12345.json",
    ])
  })

  it("份数未超限时不删", () => {
    expect(selectSnapshotsToPrune(keys, DEVICE, 5)).toEqual([])
  })

  it("keepCount <= 0 视为不修剪（防误配置删光）", () => {
    expect(selectSnapshotsToPrune(keys, DEVICE, 0)).toEqual([])
  })

  it("设备标识为空时不删任何东西", () => {
    expect(selectSnapshotsToPrune(keys, "", 1)).toEqual([])
  })

  it("无法解析时间的对象一律不删", () => {
    const withBroken = [...keys, "siyuan-backup/password-vault/vault-broken-dev12345.json"]
    expect(selectSnapshotsToPrune(withBroken, DEVICE, 1)).not.toContain(
      "siyuan-backup/password-vault/vault-broken-dev12345.json",
    )
  })
})

describe("错误码映射", () => {
  it("所有错误码都有 i18n 键且键名唯一", () => {
    const codes = [
      "invalidJson",
      "unsupportedFormat",
      "unsupportedVersion",
      "corrupted",
      "decryptFailed",
      "inconsistentSnapshot",
      "desktopOnly",
      "notConfigured",
      "noSnapshots",
      "locked",
      "localBackupFailed",
    ] as const
    for (const code of codes) {
      expect(VAULT_BACKUP_ERROR_KEYS[code]).toBeTruthy()
    }
    const values = Object.values(VAULT_BACKUP_ERROR_KEYS)
    expect(new Set(values).size).toBe(values.length)
  })
})
