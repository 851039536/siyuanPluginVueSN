/**
 * useS3Backup 配置可用性一致性测试
 *
 * 口径统一为共享判据 isS3ConfigUsable（endpoint / bucket / accessKey / secretKey 全非空）：
 * 不完整配置也要回填 s3Config 供表单展示，但必须停用并丢弃旧客户端；
 * 只断言纯状态与 requireClient 的既有报错，不触网。
 */
import { describe, expect, it } from "vitest"
import type { S3Config } from "../types"
import { DEFAULT_S3_CONFIG } from "../types"
import { useS3Backup } from "./useS3Backup"

const i18n = {
  clientNotInitialized: "S3 client not initialized",
}

function makeBackup(): ReturnType<typeof useS3Backup> {
  return useS3Backup({
    i18n,
    getSubPrefix: () => "data-backup",
  })
}

const FULL_CONFIG: S3Config = {
  ...DEFAULT_S3_CONFIG,
  endpoint: "https://s3.example.com",
  bucket: "my-bucket",
  accessKey: "ak",
  secretKey: "sk",
  prefix: "backup-root/",
  uploadTimeoutSec: 60,
}

/** endpoint 非空但缺 bucket / 凭证：旧口径会误判已配置，新口径必须为 false */
const INCOMPLETE_CONFIG: S3Config = {
  ...DEFAULT_S3_CONFIG,
  endpoint: "https://s3.example.com",
  bucket: "",
  accessKey: "ak",
  secretKey: "",
  prefix: "backup-root/",
}

describe("useS3Backup 配置可用性", () => {
  it("applyConfig：endpoint 非空但缺 bucket/凭证时 isConfigured=false，s3Config 仍更新且不可发请求", async () => {
    const backup = makeBackup()
    backup.applyConfig(INCOMPLETE_CONFIG)

    expect(backup.isConfigured.value).toBe(false)
    expect(backup.s3Config.value).toMatchObject({
      endpoint: INCOMPLETE_CONFIG.endpoint,
      bucket: "",
      accessKey: "ak",
      secretKey: "",
      prefix: "backup-root/",
    })
    // 未初始化客户端时走既有 requireClient 文案（不会使用旧客户端）
    await expect(backup.downloadBackup("remote.zip", "local.zip"))
      .rejects.toThrow(i18n.clientNotInitialized)
  })

  it("loadConfig：初始加载不完整配置同样 isConfigured=false 并抛既有 clientNotInitialized", async () => {
    const backup = makeBackup()
    backup.loadConfig(INCOMPLETE_CONFIG)

    expect(backup.isConfigured.value).toBe(false)
    expect(backup.s3Config.value.endpoint).toBe(INCOMPLETE_CONFIG.endpoint)
    await expect(backup.downloadBackup("remote.zip", "local.zip"))
      .rejects.toThrow(i18n.clientNotInitialized)
  })

  it("完整配置：applyConfig / loadConfig 后 isConfigured=true，纯状态方法保持可用", () => {
    const viaApply = makeBackup()
    viaApply.applyConfig(FULL_CONFIG)
    expect(viaApply.isConfigured.value).toBe(true)
    expect(viaApply.s3Config.value).toEqual(FULL_CONFIG)
    expect(viaApply.getListPrefix()).toBe("backup-root/data-backup/")
    expect(viaApply.phaseLabel.value).toBe("scanning")

    const viaLoad = makeBackup()
    viaLoad.loadConfig(FULL_CONFIG)
    expect(viaLoad.isConfigured.value).toBe(true)
    expect(viaLoad.s3Config.value).toEqual(FULL_CONFIG)
    expect(viaLoad.getListPrefix()).toBe("backup-root/data-backup/")
  })

  it("从完整到不完整（applyConfig）：必须清掉旧客户端，后续操作抛 clientNotInitialized", async () => {
    const backup = makeBackup()
    backup.applyConfig(FULL_CONFIG)
    expect(backup.isConfigured.value).toBe(true)

    backup.applyConfig(INCOMPLETE_CONFIG)
    expect(backup.isConfigured.value).toBe(false)
    expect(backup.s3Config.value.bucket).toBe("")
    await expect(backup.downloadBackup("remote.zip", "local.zip"))
      .rejects.toThrow(i18n.clientNotInitialized)
  })

  it("从完整到不完整（loadConfig）：同样清掉旧客户端", async () => {
    const backup = makeBackup()
    backup.loadConfig(FULL_CONFIG)
    expect(backup.isConfigured.value).toBe(true)

    backup.loadConfig(INCOMPLETE_CONFIG)
    expect(backup.isConfigured.value).toBe(false)
    await expect(backup.listExistingKeys()).rejects.toThrow(i18n.clientNotInitialized)
  })

  it("loadConfig 空 endpoint：不保留旧客户端（沿用统一逻辑）", async () => {
    const backup = makeBackup()
    backup.applyConfig(FULL_CONFIG)
    expect(backup.isConfigured.value).toBe(true)

    backup.loadConfig({ ...DEFAULT_S3_CONFIG, endpoint: "", bucket: "", accessKey: "", secretKey: "" })
    expect(backup.isConfigured.value).toBe(false)
    await expect(backup.downloadBackup("remote.zip", "local.zip"))
      .rejects.toThrow(i18n.clientNotInitialized)
  })

  it("clearConfig 语义保持：重置配置、禁用并丢弃客户端", async () => {
    const backup = makeBackup()
    backup.applyConfig(FULL_CONFIG)
    backup.clearConfig()

    expect(backup.isConfigured.value).toBe(false)
    expect(backup.s3Config.value).toEqual(DEFAULT_S3_CONFIG)
    await expect(backup.downloadBackup("remote.zip", "local.zip"))
      .rejects.toThrow(i18n.clientNotInitialized)
  })
})
