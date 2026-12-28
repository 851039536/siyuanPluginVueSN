/**
 * useS3ConfigStorage 订阅生命周期测试
 *
 * 覆盖：
 * - loadS3Config 在 await initialize 后若已 dispose：不得再订阅 / 应用配置 / 刷新 UI
 * - dispose 解绑订阅；残留 listener 触发时不再应用配置或刷新
 * - dispose 后再调用 loadS3Config 直接返回，不重新订阅
 * - 用户主动保存仍可落盘；但保存完成时已 dispose 则不再 applyConfig / refreshBackupList
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import type { S3ConnectionScope } from "@/utils/s3/connections"
import type { S3ConnectionSaveResult } from "@/utils/s3/connectionStore"
import type { S3Config, S3ConnectionProfile } from "@/utils/s3/types"
import type { S3Backup } from "../index"
import { setS3BackupInstance } from "../instance"
import type { S3ConfigStorageDeps } from "./useS3ConfigStorage"
import { useS3ConfigStorage } from "./useS3ConfigStorage"

const DEFAULT_SCOPE: S3ConnectionScope = {
  profileId: "p1",
  prefix: "backup/",
  uploadTimeoutSec: 120,
}

const FULL_PROFILE: S3ConnectionProfile = {
  id: "p1",
  name: "Primary",
  endpoint: "https://s3.example.com",
  accessKey: "ak",
  secretKey: "sk",
  bucket: "my-bucket",
  region: "us-east-1",
  pathStyle: true,
  useSSL: true,
  allowSelfSigned: true,
}

const INCOMPLETE_PROFILE: S3ConnectionProfile = {
  ...FULL_PROFILE,
  bucket: "",
  accessKey: "",
  secretKey: "",
}

const SECOND_PROFILE: S3ConnectionProfile = {
  ...FULL_PROFILE,
  id: "p2",
  name: "Secondary",
  bucket: "other-bucket",
}

const FULL_CONFIG: S3Config = {
  ...FULL_PROFILE,
  prefix: "backup/",
  uploadTimeoutSec: 120,
}

interface Snapshot {
  revision: number
  profiles: S3ConnectionProfile[]
}

type Listener = (snapshot: Snapshot) => void

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function createHarness(options: {
  profiles?: S3ConnectionProfile[]
  initialize?: () => Promise<void>
  updateProfile?: (profile: S3ConnectionProfile, expectedRevision: number) => Promise<S3ConnectionSaveResult>
} = {}) {
  let profiles = [...(options.profiles ?? [])]
  let revision = 1
  let listener: Listener | null = null

  const unsubscribe = vi.fn()
  const subscribe = vi.fn((fn: Listener) => {
    listener = fn
    return unsubscribe
  })
  const initialize = vi.fn(options.initialize ?? (() => Promise.resolve()))
  const getProfiles = vi.fn(() => profiles.map((profile) => ({ ...profile })))
  const getRevision = vi.fn(() => revision)
  const getProfile = vi.fn((id: string) => {
    const found = profiles.find((profile) => profile.id === id)
    return found ? { ...found } : null
  })
  const updateProfile = vi.fn(options.updateProfile ?? (async (profile: S3ConnectionProfile) => ({
    ok: true as const,
    profile,
    revision: revision + 1,
  })))

  const store = {
    initialize,
    getProfiles,
    getRevision,
    getProfile,
    subscribe,
    updateProfile,
    createProfile: vi.fn(),
  }
  setS3BackupInstance({ getS3Connections: () => store } as unknown as S3Backup)

  let currentScope: S3ConnectionScope = { ...DEFAULT_SCOPE }
  let persistOk = true
  const deps: S3ConfigStorageDeps = {
    getScope: () => ({ ...currentScope }),
    applyScope: vi.fn((scope: S3ConnectionScope) => {
      currentScope = { ...scope }
    }),
    persistScope: vi.fn(async () => persistOk),
    loadConfig: vi.fn(),
    clearConfig: vi.fn(),
    applyConfig: vi.fn(),
    refreshBackupList: vi.fn(async () => {}),
    i18n: {},
  }
  const client = useS3ConfigStorage(deps)

  return {
    client,
    deps,
    subscribe,
    unsubscribe,
    initialize,
    getProfile,
    updateProfile,
    setPersistOk(value: boolean) {
      persistOk = value
    },
    getScope: () => ({ ...currentScope }),
    setProfiles(next: S3ConnectionProfile[]) {
      profiles = [...next]
    },
    /** 模拟共享注册表广播；即使已 dispose 也可手工触发，用于验证残留监听守卫 */
    emit() {
      revision++
      listener?.({ revision, profiles: profiles.map((profile) => ({ ...profile })) })
    },
  }
}

afterEach(() => {
  setS3BackupInstance(null)
  vi.restoreAllMocks()
})

describe("useS3ConfigStorage 订阅生命周期", () => {
  it("dispose 发生在 initialize pending 期间：resolve 后不订阅、不应用配置、不刷新", async () => {
    const initGate = deferred<void>()
    const h = createHarness({
      profiles: [FULL_PROFILE],
      initialize: () => initGate.promise,
    })

    const loading = h.client.loadS3Config()
    expect(h.initialize).toHaveBeenCalledTimes(1)
    h.client.dispose()
    initGate.resolve()
    await loading

    expect(h.subscribe).not.toHaveBeenCalled()
    expect(h.deps.loadConfig).not.toHaveBeenCalled()
    expect(h.deps.applyConfig).not.toHaveBeenCalled()
    expect(h.deps.clearConfig).not.toHaveBeenCalled()
    expect(h.deps.refreshBackupList).not.toHaveBeenCalled()
    expect(h.client.profiles.value).toEqual([])
    expect(h.client.revision.value).toBe(0)
  })

  it("dispose 后再次 loadS3Config 直接返回，不重新订阅/应用", async () => {
    const initGate = deferred<void>()
    const h = createHarness({
      profiles: [FULL_PROFILE],
      initialize: () => initGate.promise,
    })

    const loading = h.client.loadS3Config()
    h.client.dispose()
    initGate.resolve()
    await loading

    await h.client.loadS3Config()
    expect(h.initialize).toHaveBeenCalledTimes(1)
    expect(h.subscribe).not.toHaveBeenCalled()
    expect(h.deps.loadConfig).not.toHaveBeenCalled()
    expect(h.deps.applyConfig).not.toHaveBeenCalled()
    expect(h.deps.refreshBackupList).not.toHaveBeenCalled()
  })

  it("初始加载完整档案：订阅一次并按范围应用配置；初始加载不触发 refreshBackupList", async () => {
    const h = createHarness({ profiles: [FULL_PROFILE] })
    await h.client.loadS3Config()

    expect(h.subscribe).toHaveBeenCalledTimes(1)
    expect(h.deps.loadConfig).toHaveBeenCalledTimes(1)
    expect(h.deps.loadConfig).toHaveBeenCalledWith(expect.objectContaining({
      endpoint: FULL_PROFILE.endpoint,
      bucket: FULL_PROFILE.bucket,
      accessKey: FULL_PROFILE.accessKey,
      secretKey: FULL_PROFILE.secretKey,
      prefix: "backup/",
      uploadTimeoutSec: 120,
    }))
    expect(h.deps.applyConfig).not.toHaveBeenCalled()
    expect(h.deps.clearConfig).not.toHaveBeenCalled()
    expect(h.deps.refreshBackupList).not.toHaveBeenCalled()
    expect(h.client.profiles.value).toEqual([FULL_PROFILE])
    expect(h.client.revision.value).toBe(1)
  })

  it("初始加载时选中档案不存在：调用 clearConfig，不应用配置", async () => {
    const h = createHarness({ profiles: [SECOND_PROFILE] })
    await h.client.loadS3Config()

    expect(h.deps.clearConfig).toHaveBeenCalledTimes(1)
    expect(h.deps.loadConfig).not.toHaveBeenCalled()
    expect(h.deps.applyConfig).not.toHaveBeenCalled()
    expect(h.deps.refreshBackupList).not.toHaveBeenCalled()
    expect(h.subscribe).toHaveBeenCalledTimes(1)
  })

  it("订阅回调：档案更新时 applyConfig 并刷新；档案缺失时 clearConfig；profiles/revision 同步", async () => {
    const h = createHarness({ profiles: [FULL_PROFILE] })
    await h.client.loadS3Config()
    vi.mocked(h.deps.loadConfig).mockClear()

    h.setProfiles([INCOMPLETE_PROFILE])
    h.emit()
    expect(h.deps.applyConfig).toHaveBeenCalledTimes(1)
    expect(h.deps.applyConfig).toHaveBeenCalledWith(expect.objectContaining({
      endpoint: FULL_PROFILE.endpoint,
      bucket: "",
      accessKey: "",
      secretKey: "",
      prefix: "backup/",
      uploadTimeoutSec: 120,
    }))
    expect(h.deps.refreshBackupList).toHaveBeenCalledTimes(1)
    expect(h.deps.loadConfig).not.toHaveBeenCalled()
    expect(h.client.profiles.value).toEqual([INCOMPLETE_PROFILE])
    expect(h.client.revision.value).toBe(2)

    h.setProfiles([])
    h.emit()
    expect(h.deps.clearConfig).toHaveBeenCalledTimes(1)
    expect(h.deps.refreshBackupList).toHaveBeenCalledTimes(1)
    expect(h.client.profiles.value).toEqual([])
    expect(h.client.revision.value).toBe(3)
  })

  it("已订阅后 dispose：解绑且幂等；残留 listener 不再应用配置或刷新", async () => {
    const h = createHarness({ profiles: [FULL_PROFILE] })
    await h.client.loadS3Config()
    expect(h.subscribe).toHaveBeenCalledTimes(1)

    h.client.dispose()
    expect(h.unsubscribe).toHaveBeenCalledTimes(1)
    h.client.dispose()
    expect(h.unsubscribe).toHaveBeenCalledTimes(1)

    h.setProfiles([INCOMPLETE_PROFILE])
    h.emit()
    expect(h.deps.applyConfig).not.toHaveBeenCalled()
    expect(h.deps.clearConfig).not.toHaveBeenCalled()
    expect(h.deps.refreshBackupList).not.toHaveBeenCalled()
    expect(h.client.profiles.value).toEqual([FULL_PROFILE])
  })
})

describe("useS3ConfigStorage 保存流程与 disposed", () => {
  it("正常保存：落盘后应用配置并刷新列表", async () => {
    const h = createHarness({ profiles: [FULL_PROFILE] })
    await h.client.loadS3Config()
    vi.mocked(h.deps.applyConfig).mockClear()
    vi.mocked(h.deps.refreshBackupList).mockClear()

    const result = await h.client.saveS3Config({ ...FULL_CONFIG, prefix: "saved-root/" }, "p1", 1)
    expect(result.success).toBe(true)
    expect(h.deps.persistScope).toHaveBeenCalledTimes(1)
    expect(h.deps.applyConfig).toHaveBeenCalledTimes(1)
    expect(h.deps.applyConfig).toHaveBeenCalledWith(expect.objectContaining({
      prefix: "saved-root/",
      uploadTimeoutSec: 120,
    }))
    expect(h.deps.refreshBackupList).toHaveBeenCalledTimes(1)
  })

  it("保存过程中 dispose：仍落盘 scope，但完成后不 applyConfig / 不刷新列表", async () => {
    const saveGate = deferred<S3ConnectionSaveResult>()
    const saveStarted = deferred<void>()
    const h = createHarness({
      profiles: [FULL_PROFILE],
      updateProfile: () => {
        saveStarted.resolve()
        return saveGate.promise
      },
    })
    await h.client.loadS3Config()
    vi.mocked(h.deps.applyConfig).mockClear()
    vi.mocked(h.deps.refreshBackupList).mockClear()
    vi.mocked(h.deps.persistScope).mockClear()

    const saving = h.client.saveS3Config({ ...FULL_CONFIG, prefix: "saved-root/" }, "p1", 1)
    await saveStarted.promise
    h.client.dispose()
    saveGate.resolve({ ok: true, profile: FULL_PROFILE, revision: 2 })
    const result = await saving

    expect(result.success).toBe(true)
    expect(result.profileId).toBe("p1")
    expect(h.deps.persistScope).toHaveBeenCalledTimes(1)
    // 新范围已随保存落入 workspace 设置，但不再应用到运行时配置或触发 UI 刷新
    expect(h.getScope()).toEqual({
      profileId: "p1",
      prefix: "saved-root/",
      uploadTimeoutSec: 120,
    })
    expect(h.deps.applyConfig).not.toHaveBeenCalled()
    expect(h.deps.refreshBackupList).not.toHaveBeenCalled()
  })
})
