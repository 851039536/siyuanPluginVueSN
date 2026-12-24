// 密码箱数据层 composable — 唯一 Storage 实例 + 会话状态 + 条目/类别 CRUD + 快照数据出口
//
// 设计要点：
// - 所有写操作走同一条串行队列（persistence.md §4.4），并发 mutata 不会互相覆盖
// - 加密块自描述迭代数：读到旧格式（v2 / v1 / 明文分类）也能解，写出统一升级为最新格式
// - 主密码只在 unlock 过程中短暂出现，会话内只持有不可导出的 CryptoKey
import type { Plugin } from "siyuan"
import type {
  LegacyStoredPasswordEntry,
  PasswordCategory,
  PasswordEntry,
  StoredPasswordEntry,
} from "../types"
import type { VaultBackupPayload } from "../utils/backupCodec"
import type {
  BackupSettings,
  SecuritySettings,
  StoredCategories,
} from "../types/storage"
import { showMessage } from "siyuan"
import {
  computed,
  ref,
} from "vue"
import { resolvePluginDataDirSync } from "@/utils/pluginDataDir"
import { reportOperation } from "@/utils/operationLog"
import {
  DEFAULT_BACKUP_SETTINGS,
  DEFAULT_SECURITY_SETTINGS,
  LEGACY_ENTRY_FORMAT_VERSION,
  LEGACY_PBKDF2_ITERATIONS,
  normalizeKdfIterations,
  PasswordVaultStorage,
  STORAGE_KEYS,
  TARGET_PBKDF2_ITERATIONS,
} from "../types/storage"
import {
  decryptEntryPayload,
  decryptJsonBlock,
  decryptPassword,
  deriveBackupKey,
  deriveKey,
  encryptEntriesWithKey,
  encryptJsonBlock,
  entryAad,
  hashMasterPassword,
  generateSalt,
} from "../utils/crypto"
import { SNAPSHOT_KDF_ITERATIONS } from "../utils/backupCodec"

// ============================================================
// 模块级单例状态（父组件与各弹窗子组件、认证 composable 共享同一份引用）
// ============================================================

/** 分类加密块的 AAD 标签（换标签会导致旧分类解不开，勿改） */
const CATEGORIES_AAD = "password-vault-categories"

/** 默认分类（首次使用 / 删除分类时的迁移目标） */
const DEFAULT_CATEGORY: PasswordCategory = {
  id: "default",
  name: "默认",
  color: "#b0aea5",
}

let storage: PasswordVaultStorage | null = null
/** 仅用于读取 passwordVault 分片的日志文案；不参与数据读写 */
let vaultPlugin: Plugin | null = null
/** 写串行链：load → 改 → save 必须串行，否则并发操作互相覆盖 */
let writeQueue: Promise<unknown> = Promise.resolve()
/** 会话内按迭代数缓存的条目密钥（登录时一次派生，避免每次读写都重算 PBKDF2） */
const sessionKeys = new Map<number, CryptoKey>()
/** 数据变更回调（由备份调度器注册，用于「改完就备份」） */
let changeListener: (() => void) | null = null

/** 是否已解锁 */
export const isLoggedIn = ref(false)
/** 是否首次创建主密码 */
export const isFirstTime = ref(false)
/** 保存的验证哈希 */
export const savedHash = ref("")
/** 验证槽记录的 KDF 迭代数（「升级加密强度」的判据） */
export const vaultIterations = ref(LEGACY_PBKDF2_ITERATIONS)
/** 写入使用的迭代数（>= vaultIterations：升级中断时不会把已升级的条目降级） */
export const writeIterations = ref(LEGACY_PBKDF2_ITERATIONS)
/** 当前会话的条目加密密钥 */
export const encryptionKey = ref<CryptoKey | null>(null)
/** 当前会话的云端备份密钥（信封用；与条目密钥域分离） */
export const backupKey = ref<CryptoKey | null>(null)
/** 密码提示（明文，解锁前展示） */
export const passwordHint = ref("")
/** 解锁时无法解密的条目数（数据损坏告警用） */
export const undecryptableCount = ref(0)

/** 运行时条目（已解密，仅内存） */
export const entries = ref<PasswordEntry[]>([])
/** 类别列表 */
export const categories = ref<PasswordCategory[]>([{ ...DEFAULT_CATEGORY }])
/** 安全设置 */
export const securitySettings = ref<SecuritySettings>({ ...DEFAULT_SECURITY_SETTINGS })
/** 云端备份设置 */
export const backupSettings = ref<BackupSettings>({ ...DEFAULT_BACKUP_SETTINGS })

/** 类别查找缓存 O(1) */
export const categoriesMap = computed(() => {
  const map = new Map<string, PasswordCategory>()
  for (const cat of categories.value) {
    map.set(cat.id, cat)
  }
  return map
})

/** 表单敏感字段集合 */
export interface EntryFormData {
  category: string
  name: string
  account: string
  password: string
  description: string
}

// ============================================================
// 初始化 / 会话
// ============================================================

/** 初始化（或复用）Storage 单例；插件重载后由 resetVaultSession 释放 */
export function initVaultStorage(plugin: Plugin): PasswordVaultStorage {
  vaultPlugin = plugin
  if (!storage) {
    storage = new PasswordVaultStorage(plugin)
  }
  return storage
}

/** 操作日志文案（缺失回退键名，避免日志读取抛错影响密码箱业务） */
export function vaultLogText(key: string): string {
  const table = (vaultPlugin?.i18n as unknown as { passwordVault?: Record<string, string> } | undefined)?.passwordVault
  return table?.[key] || key
}

/** 获取已初始化的 Storage */
export function requireStorage(): PasswordVaultStorage {
  if (!storage) {
    throw new Error("[PasswordVault] storage not initialized")
  }
  return storage
}

/** 注册数据变更回调（备份调度器用；传 null 解除） */
export function setVaultChangeListener(listener: (() => void) | null): void {
  changeListener = listener
}

function notifyChange(): void {
  try {
    changeListener?.()
  } catch (err) {
    console.warn("[密码箱] 数据变更回调失败:", err)
  }
}

/** 供换密 / 提升 KDF 等复合操作在「密钥态就绪」后统一通知备份 */
export function notifyVaultChanged(): void {
  notifyChange()
}

/** 串行执行写操作（所有 load → 改 → save 都必须经过它） */
function runExclusive<T>(task: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(task, task)
  writeQueue = run.catch(() => undefined)
  return run
}

/**
 * 生成条目 / 分类标识。
 * 用 CSPRNG 而不是时间戳：时间戳 id 会泄漏创建顺序与时间；`crypto.getRandomValues`
 * 在非安全上下文也可用（不像 `randomUUID` 有安全上下文要求）。
 */
function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
}

/** 加载验证信息（是否首次使用 + 提示语） */
export async function loadVaultMeta(): Promise<void> {
  try {
    const data = await requireStorage().loadVerificationData()
    isFirstTime.value = !data.hash
    passwordHint.value = data.hint || ""
    vaultIterations.value = data.iterations
  } catch (error) {
    console.error("[密码箱] 加载主密码信息失败:", error)
    isFirstTime.value = true
  }
}

/** 加载安全 / 备份设置（面板初始化用） */
export async function loadVaultSettings(): Promise<void> {
  const s = requireStorage()
  try {
    securitySettings.value = await s.security.loadOrDefault()
    backupSettings.value = await s.backupSettings.loadOrDefault()
  } catch (error) {
    console.error("[密码箱] 加载设置失败:", error)
  }
}

/** 保存安全设置 */
export async function saveSecuritySettings(patch: Partial<SecuritySettings>): Promise<void> {
  securitySettings.value = {
    ...securitySettings.value,
    ...patch,
  }
  await requireStorage().security.save(securitySettings.value)
}

/** 保存备份设置 */
export async function saveBackupSettings(patch: Partial<BackupSettings>): Promise<void> {
  backupSettings.value = {
    ...backupSettings.value,
    ...patch,
  }
  await requireStorage().backupSettings.save(backupSettings.value)
}

/** 确保云端备份盐存在（缺失时生成并落盘；盐随信封携带，重置不影响旧快照） */
async function ensureBackupSalt(): Promise<string> {
  const s = requireStorage()
  const saved = ((await s.backupSalt.load()) || "").trim()
  if (saved) {
    return saved
  }
  const salt = generateSalt()
  await s.backupSalt.save(salt)
  return salt
}

/** 派生并缓存会话备份密钥 */
export async function refreshBackupKey(password: string): Promise<void> {
  const salt = await ensureBackupSalt()
  backupKey.value = await deriveBackupKey(password, salt, SNAPSHOT_KDF_ITERATIONS)
}

/** 取（必要时生成）云端备份盐（备份服务封装信封头用） */
export async function getVaultBackupSalt(): Promise<string> {
  return ensureBackupSalt()
}

/** 会话内取密钥（按迭代数） */
function getSessionKey(iterations: number): CryptoKey | null {
  return sessionKeys.get(normalizeKdfIterations(iterations)) ?? null
}

/**
 * 清空会话敏感状态（锁定 / 卸载）。
 * @param trigger user=用户关闭/手动锁定；background=空闲自动锁定；system=插件卸载（不写操作日志）
 */
export function lockVault(trigger: "user" | "background" | "system" = "user"): void {
  const wasLoggedIn = isLoggedIn.value
  const entryCount = entries.value.length
  sessionKeys.clear()
  encryptionKey.value = null
  backupKey.value = null
  entries.value = []
  categories.value = [{ ...DEFAULT_CATEGORY }]
  savedHash.value = ""
  passwordHint.value = ""
  isLoggedIn.value = false
  undecryptableCount.value = 0
  // 锁定只记“曾有多少条在会话中”，不记任何条目名称/账号/密码/描述
  if (wasLoggedIn && trigger !== "system") {
    reportOperation({
      module: "passwordVault",
      action: "vault.lock",
      title: vaultLogText("logVaultLock"),
      trigger: trigger === "background" ? "background" : "user",
    }, {
      outcome: "success",
      facts: [{ label: vaultLogText("logFactEntries"), value: String(entryCount) }],
    })
  }
}

/** 释放单例与队列（插件卸载） */
export function resetVaultSession(): void {
  lockVault("system")
  storage = null
  vaultPlugin = null
  writeQueue = Promise.resolve()
}

// ============================================================
// 解锁 / 首次创建
// ============================================================

/** 判断旧版 v1 条目（只有 password 字段加密） */
function isLegacyEntry(entry: unknown): entry is LegacyStoredPasswordEntry {
  return typeof entry === "object"
    && entry !== null
    && typeof (entry as LegacyStoredPasswordEntry).encryptedPassword === "string"
    && (entry as LegacyStoredPasswordEntry).encryptedPassword.length > 0
}

/** 解密单条条目（v3 带 AAD；v2 无 AAD；v1 走旧字段） */
async function readStoredEntry(
  entry: StoredPasswordEntry | LegacyStoredPasswordEntry,
): Promise<PasswordEntry> {
  const base = entry as StoredPasswordEntry
  if (isLegacyEntry(entry)) {
    const legacy = entry
    const iterations = LEGACY_PBKDF2_ITERATIONS
    const key = getSessionKey(iterations)
    if (!key) {
      throw new Error("missing legacy key")
    }
    const password = await decryptPassword(legacy.encryptedPassword, legacy.iv, key)
    return {
      id: legacy.id,
      category: legacy.category,
      name: legacy.name,
      account: legacy.account,
      password,
      description: legacy.description ?? "",
      createdAt: legacy.createdAt,
      updatedAt: legacy.updatedAt,
    }
  }

  const iterations = normalizeKdfIterations(base.kdfIterations)
  const key = getSessionKey(iterations)
  if (!key) {
    throw new Error(`missing key for ${iterations}`)
  }
  const isSelfDescribing = (base.version ?? LEGACY_ENTRY_FORMAT_VERSION) >= 3 || !!base.kdfIterations
  const payload = await decryptEntryPayload(
    base.encryptedPayload,
    base.iv,
    key,
    isSelfDescribing ? entryAad(base.id) : undefined,
  )
  return {
    id: base.id,
    category: base.category,
    name: payload.name,
    account: payload.account,
    password: payload.password,
    description: payload.description,
    createdAt: base.createdAt,
    updatedAt: base.updatedAt,
  }
}

/** 解密分类槽（旧版明文数组原样返回并标记待重写） */
async function readStoredCategories(raw: StoredCategories | null): Promise<{
  categories: PasswordCategory[]
  needsRewrite: boolean
}> {
  if (!raw) {
    return {
      categories: [{ ...DEFAULT_CATEGORY }],
      needsRewrite: false,
    }
  }
  if (Array.isArray(raw)) {
    return {
      categories: raw.length > 0 ? raw : [{ ...DEFAULT_CATEGORY }],
      needsRewrite: true,
    }
  }
  const iterations = normalizeKdfIterations(raw.kdfIterations)
  const key = getSessionKey(iterations)
  if (!key) {
    throw new Error(`missing categories key for ${iterations}`)
  }
  const list = await decryptJsonBlock<PasswordCategory[]>(raw, key, CATEGORIES_AAD)
  return {
    categories: list.length > 0 ? list : [{ ...DEFAULT_CATEGORY }],
    needsRewrite: false,
  }
}

/**
 * 「持有密钥」兜底登录。
 *
 * 换密 / 提升 KDF 是「先写密文、后写验证槽」的两步操作；若进程在中间崩溃，
 * 验证槽还是旧密码的哈希，但数据已用新密码加密。此时以「能否解开首条条目」为准判定登录，
 * 并把验证槽自愈到当前密码 —— 用户只需要输入新密码，不会因为那次崩溃失去全部条目。
 */
async function tryKeyPossessionLogin(
  password: string,
  encryptionSalt: string,
  verifySalt: string,
): Promise<{ hash: string, iterations: number } | null> {
  const rawEntries = (await requireStorage().entries.load()) ?? []
  if (rawEntries.length === 0) {
    return null
  }
  const iterationsSet = new Set<number>()
  for (const entry of rawEntries) {
    if (!isLegacyEntry(entry)) {
      iterationsSet.add(normalizeKdfIterations((entry as StoredPasswordEntry).kdfIterations))
    }
  }
  for (const iterations of iterationsSet) {
    const sample = rawEntries.find((entry): entry is StoredPasswordEntry =>
      !isLegacyEntry(entry)
      && normalizeKdfIterations((entry as StoredPasswordEntry).kdfIterations) === iterations)
    if (!sample) {
      continue
    }
    try {
      const key = await deriveKey(password, encryptionSalt, iterations)
      await decryptEntryPayload(
        sample.encryptedPayload,
        sample.iv,
        key,
        entryAad(sample.id),
      )
    } catch {
      continue
    }
    // 能解密即认为密码正确：把验证槽自愈到当前密码
    const hash = await hashMasterPassword(password, verifySalt, iterations)
    await requireStorage().masterPassword.save({
      hash,
      iterations,
    })
    console.info("[密码箱] 验证槽已按当前密码自愈（上次换密/KDF 升级可能中断）")
    return {
      hash,
      iterations,
    }
  }
  return null
}

/**
 * 打开会话：校验主密码 → 按块自述迭代数派生密钥 → 解密条目/分类 → 必要时升级落盘格式
 *
 * @returns 错误文本（空字符串表示成功）
 */
export async function openVaultSession(password: string): Promise<string> {
  if (!password) {
    return ""
  }
  const s = requireStorage()
  const verification = await s.loadVerificationData()
  if (!verification.hash || !verification.verifySalt || !verification.encryptionSalt) {
    return "数据损坏，请联系开发者"
  }

  let verifyHash = verification.hash
  let verifyIterations = normalizeKdfIterations(verification.iterations)
  const hash = await hashMasterPassword(password, verification.verifySalt, verifyIterations)
  if (hash !== verifyHash) {
    const healed = await tryKeyPossessionLogin(password, verification.encryptionSalt, verification.verifySalt)
    if (!healed) {
      return "密码错误，请重试"
    }
    verifyHash = healed.hash
    verifyIterations = healed.iterations
  }

  const rawEntries = (await s.entries.load()) ?? []
  const rawCategories = await s.categories.load()

  // 收集所有需要的迭代数（验证槽 / 各条目 / 分类块），一次性派生并缓存
  const needed = new Set<number>()
  needed.add(verifyIterations)
  for (const entry of rawEntries) {
    needed.add(normalizeKdfIterations((entry as StoredPasswordEntry).kdfIterations))
    if (isLegacyEntry(entry)) {
      needed.add(LEGACY_PBKDF2_ITERATIONS)
    }
  }
  if (rawCategories && !Array.isArray(rawCategories)) {
    needed.add(normalizeKdfIterations(rawCategories.kdfIterations))
  }
  sessionKeys.clear()
  for (const iterations of needed) {
    sessionKeys.set(
      iterations,
      await deriveKey(password, verification.encryptionSalt, iterations),
    )
  }

  // 逐条解密：单条损坏不阻断整次登录（跳过并计数，避免「一条坏数据锁死整个密码箱」）
  const decrypted: PasswordEntry[] = []
  let failed = 0
  let needsRewrite = rawCategories !== null && Array.isArray(rawCategories)
  for (const entry of rawEntries) {
    try {
      decrypted.push(await readStoredEntry(entry))
      if (isLegacyEntry(entry)) {
        needsRewrite = true
      }
    } catch (err) {
      failed++
      console.warn("[密码箱] 条目解密失败，已跳过:", (entry as { id?: string }).id, err)
    }
  }

  const categoriesResult = await readStoredCategories(rawCategories)
  needsRewrite = needsRewrite || categoriesResult.needsRewrite

  // 状态落地
  const maxIterations = Math.max(...needed)
  savedHash.value = verifyHash
  passwordHint.value = verification.hint || ""
  vaultIterations.value = verifyIterations
  writeIterations.value = maxIterations
  encryptionKey.value = sessionKeys.get(maxIterations) ?? null
  entries.value = decrypted
  categories.value = categoriesResult.categories
  undecryptableCount.value = failed
  isFirstTime.value = false
  isLoggedIn.value = true

  await refreshBackupKey(password)

  // 旧格式（v1 / 明文分类 / 未自描述条目）立即以最新格式重写，之后不再探测
  if (needsRewrite && encryptionKey.value) {
    await saveEntries()
    await saveCategories()
  }

  return ""
}

/**
 * 首次创建主密码（新库直接使用 600000 次迭代，无需后续升级）
 * @returns 错误文本（空字符串表示成功）
 */
export async function createVaultSession(password: string, hint?: string): Promise<string> {
  if (!password) {
    return ""
  }
  const s = requireStorage()
  const verifySalt = generateSalt()
  const encryptSalt = generateSalt()
  const iterations = TARGET_PBKDF2_ITERATIONS
  const hash = await hashMasterPassword(password, verifySalt, iterations)

  await s.saveInitData({
    hash,
    iterations,
    verifySalt,
    encryptionSalt: encryptSalt,
    hint: hint || "",
  })

  sessionKeys.clear()
  const key = await deriveKey(password, encryptSalt, iterations)
  sessionKeys.set(iterations, key)

  savedHash.value = hash
  passwordHint.value = hint || ""
  vaultIterations.value = iterations
  writeIterations.value = iterations
  encryptionKey.value = key
  entries.value = []
  categories.value = [{ ...DEFAULT_CATEGORY }]
  undecryptableCount.value = 0
  isFirstTime.value = false
  isLoggedIn.value = true

  await refreshBackupKey(password)
  await saveCategories()
  return ""
}

// ============================================================
// 条目 / 类别写盘
// ============================================================

/** 加密并写回条目（调用方须已在串行队列内，或使用公开的 saveEntries） */
async function persistEntriesUnsafe(): Promise<boolean> {
  const key = encryptionKey.value
  if (!key) {
    return false
  }
  const stored = await encryptEntriesWithKey(entries.value, key, writeIterations.value)
  return requireStorage().entries.save(stored)
}

/** 加密并写回分类（调用方须已在串行队列内，或使用公开的 saveCategories） */
async function persistCategoriesUnsafe(): Promise<boolean> {
  const key = encryptionKey.value
  if (!key) {
    return false
  }
  const block = await encryptJsonBlock(categories.value, key, writeIterations.value, CATEGORIES_AAD)
  return requireStorage().categories.save(block)
}

/** 保存条目（串行） */
export async function saveEntries(): Promise<boolean> {
  const saved = await runExclusive(() => persistEntriesUnsafe())
  if (saved) {
    notifyChange()
  }
  return saved
}

/** 保存分类（串行） */
export async function saveCategories(): Promise<boolean> {
  const saved = await runExclusive(() => persistCategoriesUnsafe())
  if (saved) {
    notifyChange()
  }
  return saved
}

/** 同时写条目 + 分类（单个串行任务，避免两次排队之间被读到中间态） */
async function persistBoth(): Promise<boolean> {
  const saved = await runExclusive(async () => {
    const entriesOk = await persistEntriesUnsafe()
    const categoriesOk = await persistCategoriesUnsafe()
    return entriesOk && categoriesOk
  })
  if (saved) {
    notifyChange()
  }
  return saved
}

/**
 * 用给定密码与迭代数重写全部密文并切换会话密钥（换主密码 / 提升 KDF 强度共用）。
 *
 * 刻意**不轮换盐**：盐保持稳定，使「先写密文、后写验证槽」两步操作中若进程中断，
 * 仍可用新密码解开数据并由 `tryKeyPossessionLogin` 自愈验证槽（见 openVaultSession）。
 * 换盐会让中断态同时丢失两套可用密钥，代价远大于盐复用的理论弱点。
 *
 * 不通知备份：调用方须在验证槽与新备份密钥都就绪后调用 `notifyVaultChanged()`。
 */
export async function rotateVaultData(password: string, iterations: number): Promise<boolean> {
  const s = requireStorage()
  const verification = await s.loadVerificationData()
  if (!verification.encryptionSalt) {
    return false
  }
  const key = await deriveKey(password, verification.encryptionSalt, iterations)
  const storedEntries = await encryptEntriesWithKey(entries.value, key, iterations)
  const categoriesBlock = await encryptJsonBlock(categories.value, key, iterations, CATEGORIES_AAD)

  const ok = await runExclusive(async () => {
    const entriesOk = await s.entries.save(storedEntries)
    const categoriesOk = await s.categories.save(categoriesBlock)
    return entriesOk && categoriesOk
  })
  if (!ok) {
    return false
  }

  sessionKeys.clear()
  sessionKeys.set(iterations, key)
  encryptionKey.value = key
  writeIterations.value = iterations
  return true
}

// ============================================================
// 条目 / 类别 CRUD
// ============================================================

const getCategoryById = (id: string): PasswordCategory | undefined => categoriesMap.value.get(id)

const getCategoryEntryCount = (categoryId: string): number => {
  let count = 0
  for (const e of entries.value) {
    if (e.category === categoryId) count++
  }
  return count
}

/** 新增类别（返回是否成功） */
async function addCategory(name: string, color: string): Promise<boolean> {
  const trimmed = name.trim()
  if (!trimmed) {
    return false
  }
  if (categories.value.some((c) => c.name === trimmed)) {
    showMessage("类别已存在", 2000, "error")
    return false
  }
  const startedAt = Date.now()
  // 操作日志只记分类名/分类数量，分类名不涉及账号、密码、URL 或备注
  const spec = {
    module: "passwordVault" as const,
    action: "category.create",
    title: vaultLogText("logCategoryCreate"),
    target: trimmed,
  }
  try {
    categories.value.push({
      id: newId(),
      name: trimmed,
      color,
    })
    const saved = await saveCategories()
    reportOperation(spec, {
      outcome: saved ? "success" : "failed",
      ...(saved ? {} : { error: vaultLogText("logCategorySaveFailed") }),
      facts: [{ label: vaultLogText("logFactCategories"), value: String(categories.value.length) }],
      durationMs: Date.now() - startedAt,
    })
    showMessage("类别已添加", 2000, "info")
    return true
  } catch (error) {
    reportOperation(spec, {
      outcome: "failed",
      error: vaultLogText("logCategorySaveFailed"),
      durationMs: Date.now() - startedAt,
    })
    throw error
  }
}

/** 删除类别，将其下条目迁移到默认类别，返回受影响条目数 */
async function deleteCategory(categoryId: string): Promise<number> {
  if (categoryId === DEFAULT_CATEGORY.id) {
    showMessage("默认类别不能删除", 2000, "error")
    return 0
  }
  const startedAt = Date.now()
  // target 用分类名（删除后不可查）；事实只记迁移条目数与剩余分类数
  const spec = {
    module: "passwordVault" as const,
    action: "category.delete",
    title: vaultLogText("logCategoryDelete"),
    target: getCategoryById(categoryId)?.name || categoryId,
  }
  try {
    const affectedEntries = entries.value.filter((e) => e.category === categoryId)
    for (const entry of affectedEntries) {
      entry.category = DEFAULT_CATEGORY.id
    }
    categories.value = categories.value.filter((c) => c.id !== categoryId)

    const saved = await persistBoth()
    reportOperation(spec, {
      outcome: saved ? "success" : "failed",
      ...(saved ? {} : { error: vaultLogText("logCategorySaveFailed") }),
      facts: [
        { label: vaultLogText("logFactMoved"), value: String(affectedEntries.length) },
        { label: vaultLogText("logFactCategories"), value: String(categories.value.length) },
      ],
      durationMs: Date.now() - startedAt,
    })
    return affectedEntries.length
  } catch (error) {
    reportOperation(spec, {
      outcome: "failed",
      error: vaultLogText("logCategoryDeleteFailed"),
      durationMs: Date.now() - startedAt,
    })
    throw error
  }
}

/** 新增或更新条目 */
async function upsertEntry(form: EntryFormData, editingId?: string): Promise<void> {
  const startedAt = Date.now()
  // 绝不记录条目名称/账号/密码/描述；target 用所属分类名，事实只记条目总数
  const spec = {
    module: "passwordVault" as const,
    action: editingId ? "entry.update" : "entry.create",
    title: vaultLogText(editingId ? "logEntryUpdate" : "logEntryCreate"),
    target: getCategoryById(form.category)?.name || form.category,
  }
  try {
    if (editingId) {
      const index = entries.value.findIndex((e) => e.id === editingId)
      if (index !== -1) {
        entries.value[index] = {
          ...entries.value[index],
          category: form.category,
          name: form.name,
          account: form.account,
          password: form.password,
          description: form.description,
          updatedAt: Date.now(),
        }
      }
    } else {
      entries.value.push({
        id: newId(),
        category: form.category,
        name: form.name,
        account: form.account,
        password: form.password,
        description: form.description,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      })
    }
    const saved = await saveEntries()
    reportOperation(spec, {
      outcome: saved ? "success" : "failed",
      ...(saved ? {} : { error: vaultLogText("logEntrySaveFailed") }),
      facts: [{ label: vaultLogText("logFactEntries"), value: String(entries.value.length) }],
      durationMs: Date.now() - startedAt,
    })
  } catch (error) {
    reportOperation(spec, {
      outcome: "failed",
      error: vaultLogText("logEntrySaveFailed"),
      durationMs: Date.now() - startedAt,
    })
    throw error
  }
}

/** 删除条目 */
async function removeEntry(id: string): Promise<void> {
  const startedAt = Date.now()
  const targetEntry = entries.value.find((e) => e.id === id)
  // 不记条目名称：有分类用分类名，否则用不透明 id 前缀
  const target = targetEntry
    ? (getCategoryById(targetEntry.category)?.name || targetEntry.category)
    : `entry:${id.slice(0, 8)}`
  const spec = {
    module: "passwordVault" as const,
    action: "entry.delete",
    title: vaultLogText("logEntryDelete"),
    target,
  }
  try {
    entries.value = entries.value.filter((e) => e.id !== id)
    const saved = await saveEntries()
    reportOperation(spec, {
      outcome: saved ? "success" : "failed",
      ...(saved ? {} : { error: vaultLogText("logEntryDeleteFailed") }),
      facts: [{ label: vaultLogText("logFactEntries"), value: String(entries.value.length) }],
      durationMs: Date.now() - startedAt,
    })
  } catch (error) {
    reportOperation(spec, {
      outcome: "failed",
      error: vaultLogText("logEntryDeleteFailed"),
      durationMs: Date.now() - startedAt,
    })
    throw error
  }
}

/** 判断条目是否已存在（名称 + 账号 均一致） */
function isEntryDuplicate(data: { name: string, account: string }): boolean {
  if (!data.account) return false
  return entries.value.some((e) => e.name === data.name && e.account === data.account)
}

// ============================================================
// 快照数据出口 / 还原落盘
// ============================================================

/** 备份载荷的输入（仅解锁后可用；条目/分类为内存明文，只进密文） */
export interface VaultSnapshotInput {
  entries: PasswordEntry[]
  categories: PasswordCategory[]
  hint: string
  masterPasswordHash: string
  masterPasswordIterations: number
  verifySalt: string
  encryptionSalt: string
  /** 条目重加密使用的迭代数 */
  entriesIterations: number
}

/** 收集当前保险箱内容（供备份服务构造载荷） */
export async function collectVaultSnapshotInput(): Promise<VaultSnapshotInput | null> {
  const key = encryptionKey.value
  if (!key || !isLoggedIn.value) {
    return null
  }
  const verification = await requireStorage().loadVerificationData()
  if (!verification.hash || !verification.verifySalt || !verification.encryptionSalt) {
    return null
  }
  return {
    entries: entries.value.map((entry) => ({ ...entry })),
    categories: categories.value.map((category) => ({ ...category })),
    hint: passwordHint.value,
    // 用**会话内**的验证哈希/迭代数：换密或 KDF 升级中断时，落盘验证槽可能是旧的，
    // 而本会话的值与当前密文匹配（否则快照还原会因内层哈希不符被拒绝）
    masterPasswordHash: savedHash.value || verification.hash,
    masterPasswordIterations: vaultIterations.value,
    verifySalt: verification.verifySalt,
    encryptionSalt: verification.encryptionSalt,
    entriesIterations: writeIterations.value,
  }
}

/**
 * 覆盖写回一份快照（还原）。
 *
 * - 用快照里的 encryptionSalt + 输入的密码重加密条目（复原为等价密文）
 * - 写盘串行；写完后复用 openVaultSession 重建会话状态
 * - ⚠️ 调用方必须先完成本地全量备份
 */
export async function applyVaultRestore(payload: VaultBackupPayload, password: string): Promise<void> {
  const s = requireStorage()
  const vault = payload.vault
  const iterations = normalizeKdfIterations(vault.entriesIterations)
  const key = await deriveKey(password, vault.encryptionSalt, iterations)

  const storedEntries = await encryptEntriesWithKey(vault.entries, key, iterations)
  const categoriesBlock = await encryptJsonBlock(vault.categories, key, iterations, CATEGORIES_AAD)

  await runExclusive(async () => {
    await s.masterPassword.save({
      hash: vault.masterPasswordHash,
      iterations: normalizeKdfIterations(vault.masterPasswordIterations),
    })
    await s.verifySalt.save(vault.verifySalt)
    await s.encryptionSalt.save(vault.encryptionSalt)
    await s.passwordHint.save(vault.hint || "")
    await s.entries.save(storedEntries)
    await s.categories.save(categoriesBlock)
  })

  const error = await openVaultSession(password)
  if (error) {
    throw new Error(error)
  }
  notifyChange()
}

// ============================================================
// composable 入口
// ============================================================

/**
 * 密码箱数据层 composable（单例状态）
 * 父组件首次调用时传入 plugin 完成 Storage 初始化，子组件后续无参调用复用同一状态
 */
export function usePasswordVaultData(plugin?: Plugin) {
  if (plugin) {
    initVaultStorage(plugin)
  }

  const storagePath = computed(() => {
    if (!plugin) return ""
    const key = STORAGE_KEYS.ENTRIES
    const dir = resolvePluginDataDirSync(plugin)
    return dir
      ? `${dir}/${key}`
      : `data/storage/petal/${plugin.name}/${key}`
  })

  return {
    // 状态
    isLoggedIn,
    entries,
    categories,
    categoriesMap,
    securitySettings,
    backupSettings,
    storagePath,
    undecryptableCount,
    vaultIterations,
    // 数据 CRUD
    saveEntries,
    saveCategories,
    getCategoryById,
    getCategoryEntryCount,
    addCategory,
    deleteCategory,
    upsertEntry,
    removeEntry,
    isEntryDuplicate,
  }
}
