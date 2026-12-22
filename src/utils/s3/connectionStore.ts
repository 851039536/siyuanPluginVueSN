// 共享 S3 连接档案注册表：迁移旧配置、加解密、串行保存与变更通知
import type { Plugin } from "siyuan"
import type {
  S3Config,
  S3ConnectionConfig,
  S3ConnectionProfile,
} from "./types"
import {
  DEFAULT_S3_PREFIX,
  DEFAULT_UPLOAD_TIMEOUT_SEC,
  LEGACY_S3_FILE_MANAGER_CONFIG_KEY,
  PASSWORD_VAULT_BACKUP_SETTINGS_KEY,
  S3_BACKUP_CONFIG_KEY,
  S3_BACKUP_SETTINGS_KEY,
  S3_CONNECTIONS_KEY,
  S3_FILE_MANAGER_SETTINGS_KEY,
} from "./types"
import {
  normalizeS3Connection,
  normalizeS3Scope,
  normalizeS3UploadTimeoutSec,
  planLegacyS3Migration,
  suggestS3ProfileName,
} from "./connections"
import type { S3ConnectionScope } from "./connections"
import { PluginStorage } from "@/utils/pluginStorage"
import { TypedStorage } from "@/utils/typedStorage"
import { decryptSetting, encryptSettingStrict } from "@/utils/settingsCrypto"
import { getErrorMessage } from "@/utils/stringUtils"

type MigrationStatus = "pending" | "done"

/** 实际落盘的形态：凭证永远是密文 */
interface PersistedS3Connections {
  version: 1
  status: MigrationStatus
  revision: number
  profiles: S3ConnectionProfile[]
}

export interface S3ConnectionsSnapshot {
  revision: number
  profiles: S3ConnectionProfile[]
}

export type S3ConnectionSaveResult =
  | { ok: true, profile: S3ConnectionProfile, revision: number }
  | { ok: false, conflict?: boolean, error?: string }

export type S3ConnectionDeleteResult =
  | { ok: true, revision: number }
  | { ok: false, conflict?: boolean, inUse?: boolean, error?: string }

type Listener = (snapshot: S3ConnectionsSnapshot) => void

/** 每个 Plugin 只有一份连接状态，备份 / 文件管理 / 密码箱订阅同一修订号 */
const stores = new WeakMap<Plugin, S3ConnectionStore>()

export function getS3ConnectionStore(plugin: Plugin): S3ConnectionStore {
  const existing = stores.get(plugin)
  if (existing) {
    return existing
  }
  const created = new S3ConnectionStore(plugin)
  stores.set(plugin, created)
  return created
}

function normalizeProfile(input: S3ConnectionProfile): S3ConnectionProfile {
  return {
    ...normalizeS3Connection(input),
    id: String(input.id || "").trim(),
    name: String(input.name || "").trim() || suggestS3ProfileName(input),
  }
}

function cloneProfiles(profiles: S3ConnectionProfile[]): S3ConnectionProfile[] {
  return profiles.map((profile) => ({ ...profile }))
}

function legacyConfigFrom(raw: unknown): S3Config | null {
  if (!raw || typeof raw !== "object") {
    return null
  }
  const source = raw as Partial<S3Config> & Record<string, unknown>
  return {
    ...normalizeS3Connection(source),
    prefix: typeof source.prefix === "string" ? source.prefix : DEFAULT_S3_PREFIX,
    uploadTimeoutSec: normalizeS3UploadTimeoutSec(source.uploadTimeoutSec),
  }
}

export class S3ConnectionStore {
  private readonly plugin: Plugin
  private readonly pluginStorage: PluginStorage
  private readonly slot: TypedStorage<PersistedS3Connections>
  private profiles: S3ConnectionProfile[] = []
  private revision = 0
  private initialized = false
  private initPromise: Promise<void> | null = null
  private saveChain: Promise<unknown> = Promise.resolve()
  private idSeq = 0
  private listeners = new Set<Listener>()

  constructor(plugin: Plugin) {
    this.plugin = plugin
    this.pluginStorage = new PluginStorage(plugin)
    this.slot = new TypedStorage<PersistedS3Connections>(
      new PluginStorage(plugin),
      S3_CONNECTIONS_KEY,
    )
  }

  /** 幂等初始化；失败时保留旧数据并允许下次重试 */
  initialize(): Promise<void> {
    if (this.initialized) {
      return Promise.resolve()
    }
    if (!this.initPromise) {
      this.initPromise = this.doInitialize().catch((err: unknown) => {
        this.initPromise = null
        throw err
      })
    }
    return this.initPromise
  }

  isInitialized(): boolean {
    return this.initialized
  }

  getRevision(): number {
    return this.revision
  }

  getProfiles(): S3ConnectionProfile[] {
    return cloneProfiles(this.profiles)
  }

  getProfile(id: string): S3ConnectionProfile | null {
    const profile = this.profiles.find((item) => item.id === id)
    return profile ? { ...profile } : null
  }

  /** 当前各功能的档案引用；删除前和编辑器的“正在使用”提示共用这一份判断 */
  async getProfileUsage(): Promise<Record<string, string[]>> {
    const usage: Record<string, string[]> = {}
    const add = (profileId: unknown, feature: string): void => {
      const id = String(profileId || "")
      if (!id) {
        return
      }
      if (!usage[id]) {
        usage[id] = []
      }
      usage[id].push(feature)
    }
    const read = async (key: string, field: string, feature: string): Promise<void> => {
      const loaded = await new TypedStorage<Record<string, unknown>>(
        new PluginStorage(this.plugin),
        key,
      ).loadSafe()
      if (loaded.ok && loaded.value && typeof loaded.value === "object") {
        add(loaded.value[field], feature)
      }
    }
    await Promise.all([
      read(S3_BACKUP_SETTINGS_KEY, "s3ProfileId", "s3Backup"),
      read(S3_FILE_MANAGER_SETTINGS_KEY, "profileId", "s3FileManager"),
      read(PASSWORD_VAULT_BACKUP_SETTINGS_KEY, "s3ProfileId", "passwordVault"),
    ])
    return usage
  }

  /** 订阅成功提交后的状态；返回退订函数 */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** 创建档案；调用方提交的是它打开编辑器时看到的修订号 */
  createProfile(
    input: S3ConnectionConfig,
    expectedRevision: number,
    name?: string,
  ): Promise<S3ConnectionSaveResult> {
    return this.enqueue(async () => {
      if (expectedRevision !== this.revision) {
        return { ok: false, conflict: true }
      }
      const profile = normalizeProfile({
        ...normalizeS3Connection(input),
        id: this.nextProfileId(),
        name: name || suggestS3ProfileName(input),
      })
      const next = [...this.profiles, profile]
      const saved = await this.persist(next, this.revision + 1, "done")
      if (!saved) {
        return { ok: false, error: "save failed" }
      }
      this.commit(next, this.revision + 1)
      return { ok: true, profile: { ...profile }, revision: this.revision }
    })
  }

  /** 更新档案；已有业务引用不会因改名或改连接而改变引用关系 */
  updateProfile(
    profile: S3ConnectionProfile,
    expectedRevision: number,
  ): Promise<S3ConnectionSaveResult> {
    return this.enqueue(async () => {
      if (expectedRevision !== this.revision) {
        return { ok: false, conflict: true }
      }
      if (!this.profiles.some((item) => item.id === profile.id)) {
        return { ok: false, error: "profile not found" }
      }
      const normalized = normalizeProfile(profile)
      const next = this.profiles.map((item) => item.id === normalized.id ? normalized : item)
      const saved = await this.persist(next, this.revision + 1, "done")
      if (!saved) {
        return { ok: false, error: "save failed" }
      }
      this.commit(next, this.revision + 1)
      return { ok: true, profile: { ...normalized }, revision: this.revision }
    })
  }

  /** 删除档案；引用检查由界面与调用方完成，本方法不猜测引用关系 */
  deleteProfile(id: string, expectedRevision: number): Promise<S3ConnectionDeleteResult> {
    return this.enqueue(async () => {
      if (expectedRevision !== this.revision) {
        return { ok: false, conflict: true }
      }
      if (!this.profiles.some((item) => item.id === id)) {
        return { ok: true, revision: this.revision }
      }
      const usage = await this.getProfileUsage()
      if ((usage[id] || []).length > 0) {
        return { ok: false, inUse: true, error: "profile in use" }
      }
      const next = this.profiles.filter((item) => item.id !== id)
      const saved = await this.persist(next, this.revision + 1, "done")
      if (!saved) {
        return { ok: false, error: "save failed" }
      }
      this.commit(next, this.revision + 1)
      return { ok: true, revision: this.revision }
    })
  }

  /** 首次可保存前等待初始化完成；并发保存在这里排队 */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.saveChain.then(async () => {
      await this.initialize()
      return task()
    })
    this.saveChain = run.catch(() => undefined)
    return run
  }

  private nextProfileId(): string {
    this.idSeq += 1
    return `s3-${Date.now().toString(36)}-${this.idSeq.toString(36)}`
  }

  private commit(profiles: S3ConnectionProfile[], revision: number): void {
    this.profiles = cloneProfiles(profiles)
    this.revision = revision
    const snapshot: S3ConnectionsSnapshot = {
      revision,
      profiles: this.getProfiles(),
    }
    for (const listener of this.listeners) {
      try {
        listener(snapshot)
      } catch (err: unknown) {
        console.warn("[S3连接] 变更通知处理失败:", getErrorMessage(err))
      }
    }
  }

  private async persist(
    profiles: S3ConnectionProfile[],
    revision: number,
    status: MigrationStatus,
  ): Promise<boolean> {
    try {
      const encrypted = await Promise.all(profiles.map(async (profile) => ({
        ...profile,
        accessKey: await encryptSettingStrict(profile.accessKey),
        secretKey: await encryptSettingStrict(profile.secretKey),
      })))
      const record: PersistedS3Connections = {
        version: 1,
        status,
        revision,
        profiles: encrypted,
      }
      return this.slot.save(record)
    } catch (err: unknown) {
      console.error("[S3连接] 保存连接档案失败:", getErrorMessage(err))
      return false
    }
  }

  private async doInitialize(): Promise<void> {
    const loaded = await this.slot.loadSafe()
    if (!loaded.ok) {
      throw loaded.error
    }
    if (!loaded.value) {
      await this.migrateLegacy()
      return
    }
    const record = loaded.value
    if (record.version !== 1 || !Array.isArray(record.profiles)) {
      throw new Error("unsupported S3 connections record")
    }
    if (record.status === "pending") {
      // 上次迁移未提交：旧槽尚未清除，可以幂等重做各功能的目录/引用写入
      await this.migrateLegacy(record.revision)
      return
    }
    this.profiles = await this.decryptProfiles(record.profiles)
    this.revision = record.revision
    this.initialized = true
    await this.cleanupLegacyCredentials()
  }

  private async decryptProfiles(profiles: S3ConnectionProfile[]): Promise<S3ConnectionProfile[]> {
    return Promise.all(profiles.map(async (profile) => ({
      ...normalizeS3Connection(profile),
      id: String(profile.id || "").trim(),
      name: String(profile.name || "").trim() || suggestS3ProfileName(profile),
      accessKey: await decryptSetting(profile.accessKey ?? ""),
      secretKey: await decryptSetting(profile.secretKey ?? ""),
    })))
  }

  private async readLegacyConfig<T extends S3Config>(key: string): Promise<T | null> {
    const slot = new TypedStorage<unknown>(
      new PluginStorage(this.plugin),
      key,
    )
    const loaded = await slot.loadSafe()
    if (!loaded.ok) {
      throw loaded.error
    }
    if (!loaded.value) {
      return null
    }
    const raw = loaded.value as Record<string, unknown>
    const decrypted: S3Config = {
      ...(legacyConfigFrom(raw) as S3Config),
      accessKey: await decryptSetting(String(raw.accessKey ?? "")),
      secretKey: await decryptSetting(String(raw.secretKey ?? "")),
    }
    return decrypted as T
  }

  private async migrateLegacy(existingRevision = 0): Promise<void> {
    const backup = await this.readLegacyConfig<S3Config>(S3_BACKUP_CONFIG_KEY)
    const fileManager = await this.readLegacyConfig<S3Config>(LEGACY_S3_FILE_MANAGER_CONFIG_KEY)

    const oldRecord = await this.slot.loadSafe()
    if (!oldRecord.ok) {
      throw oldRecord.error
    }
    if (!backup && !fileManager) {
      // 上次写到一半但旧槽已被消费：保留已解密出的档案，只补提交状态
      if (oldRecord.value?.status === "pending") {
        this.profiles = await this.decryptProfiles(oldRecord.value.profiles)
        this.revision = oldRecord.value.revision
        if (!await this.persist(this.profiles, this.revision, "done")) {
          throw new Error("save failed")
        }
        this.commit(this.profiles, this.revision)
        this.initialized = true
        return
      }
      const emptyRevision = existingRevision || 0
      if (!await this.persist([], emptyRevision, "done")) {
        throw new Error("save failed")
      }
      this.profiles = []
      this.revision = emptyRevision
      this.initialized = true
      return
    }

    const {
      profiles,
      backupProfileId,
      fileManagerProfileId,
    } = planLegacyS3Migration(backup, fileManager)

    // 先落待提交档案，再写功能目录与引用；旧配置最后才清除
    const pendingRevision = Math.max(existingRevision, 1)
    if (!await this.persist(profiles, pendingRevision, "pending")) {
      throw new Error("save failed")
    }
    if (backup) {
      await this.writeBackupScope(backup, backupProfileId)
      await this.writeVaultScope(backup, backupProfileId)
    }
    if (fileManager) {
      await this.writeFileManagerScope(fileManager, fileManagerProfileId)
    }
    if (!await this.persist(profiles, pendingRevision + 1, "done")) {
      throw new Error("save failed")
    }
    this.profiles = profiles
    this.revision = pendingRevision + 1
    this.initialized = true
    await this.cleanupLegacyCredentials()
  }

  private async writeBackupScope(config: S3Config, profileId: string): Promise<void> {
    const slot = new TypedStorage<Record<string, unknown>>(
      new PluginStorage(this.plugin),
      S3_BACKUP_SETTINGS_KEY,
      {},
    )
    const current = await slot.loadSafe()
    if (!current.ok) {
      throw current.error
    }
    const saved = await slot.save({
      ...(current.value || {}),
      s3ProfileId: profileId,
      s3BasePrefix: config.prefix || DEFAULT_S3_PREFIX,
      s3UploadTimeoutSec: config.uploadTimeoutSec || DEFAULT_UPLOAD_TIMEOUT_SEC,
    })
    if (!saved) {
      throw new Error("backup scope save failed")
    }
  }

  private async writeFileManagerScope(config: S3Config, profileId: string): Promise<void> {
    const slot = new TypedStorage<S3ConnectionScope>(
      new PluginStorage(this.plugin),
      S3_FILE_MANAGER_SETTINGS_KEY,
    )
    const saved = await slot.save(normalizeS3Scope({
      profileId,
      prefix: config.prefix,
      uploadTimeoutSec: config.uploadTimeoutSec,
    }))
    if (!saved) {
      throw new Error("file manager scope save failed")
    }
  }

  private async writeVaultScope(config: S3Config, profileId: string): Promise<void> {
    const slot = new TypedStorage<Record<string, unknown>>(
      new PluginStorage(this.plugin),
      PASSWORD_VAULT_BACKUP_SETTINGS_KEY,
      {},
    )
    const current = await slot.loadSafe()
    if (!current.ok) {
      throw current.error
    }
    const saved = await slot.save({
      ...(current.value || {}),
      s3ProfileId: profileId,
      // 密码箱旧实现直接使用原始 prefix（空串也合法），不能套用备份的空值回退
      s3RootPrefix: config.prefix,
      s3UploadTimeoutSec: config.uploadTimeoutSec || DEFAULT_UPLOAD_TIMEOUT_SEC,
    })
    if (!saved) {
      throw new Error("vault scope save failed")
    }
  }

  /** 成功后清除两份旧凭证；失败会在下次加载时重试，绝不在新档案提交前执行 */
  private async cleanupLegacyCredentials(): Promise<void> {
    for (const key of [S3_BACKUP_CONFIG_KEY, LEGACY_S3_FILE_MANAGER_CONFIG_KEY]) {
      try {
        const removed = await this.pluginStorage.remove(key)
        if (!removed) {
          console.warn(`[S3连接] 旧配置清理未完成，将在下次加载重试: ${key}`)
          return
        }
      } catch (err: unknown) {
        console.warn(`[S3连接] 旧配置清理失败，将在下次加载重试: ${key}`, getErrorMessage(err))
        return
      }
    }
  }
}
