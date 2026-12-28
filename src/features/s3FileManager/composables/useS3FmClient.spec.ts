/**
 * useS3FmClient 测试
 *
 * 覆盖：
 * - 初始加载与订阅回调统一按 isS3ConfigUsable 判定（不完整档案禁用客户端但保留展示值）
 * - 完整 → 不完整切换时丢弃旧客户端（requireClient 报既有文案）
 * - onProfileChanged 仅在共享档案变更回调时触发
 * - subscribe 仅注册一次、dispose 解绑；dispose 发生在 initialize / loadOrDefault pending 期间
 *   或已订阅后残留 listener 触发时，不得再订阅/应用配置/回调
 * - scope / saveScope 语义保持
 */
import { describe, expect, it, vi } from "vitest"
import type { S3ConnectionScope } from "@/utils/s3/connections"
import type { S3ConnectionProfile } from "@/utils/s3/types"
import { DEFAULT_S3_CONFIG } from "@/utils/s3/types"
import type { S3FileManagerI18n } from "../types"
import type { S3FileManagerStorage } from "../types/storage"
import { useS3FmClient } from "./useS3FmClient"

const I18N = {
  clientNotInitialized: "S3 client not initialized",
} as unknown as S3FileManagerI18n

const DEFAULT_SCOPE: S3ConnectionScope = {
  profileId: "p1",
  prefix: "fm-root/",
  uploadTimeoutSec: 90,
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

/** endpoint 非空但缺 bucket / 凭证：不可用于发起请求 */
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
  scope?: S3ConnectionScope
  initialize?: () => Promise<void>
  loadScope?: () => Promise<S3ConnectionScope>
} = {}) {
  let profiles = [...(options.profiles ?? [])]
  let listener: Listener | null = null
  const scope = options.scope ?? { ...DEFAULT_SCOPE }

  const unsubscribe = vi.fn()
  const subscribe = vi.fn((fn: Listener) => {
    listener = fn
    return unsubscribe
  })
  const initialize = vi.fn(options.initialize ?? (() => Promise.resolve()))
  const getProfiles = vi.fn(() => [...profiles])
  const settings = {
    loadOrDefault: vi.fn(options.loadScope ?? (() => Promise.resolve({ ...scope }))),
    save: vi.fn(async () => true),
  }
  const storage = {
    connections: { initialize, getProfiles, subscribe },
    settings,
  } as unknown as S3FileManagerStorage

  const onProfileChanged = vi.fn()
  const client = useS3FmClient({ storage, i18n: I18N, onProfileChanged })

  return {
    client,
    onProfileChanged,
    subscribe,
    unsubscribe,
    initialize,
    getProfiles,
    settings,
    setProfiles(next: S3ConnectionProfile[]) {
      profiles = [...next]
    },
    /** 模拟共享连接注册表广播（即使已 dispose 也能手工触发，用于验证残留监听守卫） */
    emit() {
      listener?.({ revision: 1, profiles: [...profiles] })
    },
  }
}

describe("useS3FmClient 配置可用性", () => {
  it("初始加载完整档案：isConfigured=true、可用客户端、订阅一次且不触发 onProfileChanged", async () => {
    const h = createHarness({ profiles: [FULL_PROFILE] })
    await h.client.loadConfig()

    expect(h.client.isConfigured.value).toBe(true)
    expect(h.client.s3Config.value).toMatchObject({
      endpoint: FULL_PROFILE.endpoint,
      bucket: FULL_PROFILE.bucket,
      accessKey: FULL_PROFILE.accessKey,
      secretKey: FULL_PROFILE.secretKey,
      prefix: "fm-root/",
      uploadTimeoutSec: 90,
    })
    expect(() => h.client.requireClient()).not.toThrow()
    expect(h.client.getRootPrefix()).toBe("fm-root/")
    expect(h.subscribe).toHaveBeenCalledTimes(1)
    expect(h.onProfileChanged).not.toHaveBeenCalled()
  })

  it("初始加载不完整档案：保留 s3Config 展示值，但 isConfigured=false 且 requireClient 抛错", async () => {
    const h = createHarness({ profiles: [INCOMPLETE_PROFILE] })
    await h.client.loadConfig()

    expect(h.client.isConfigured.value).toBe(false)
    expect(h.client.s3Config.value).toMatchObject({
      endpoint: INCOMPLETE_PROFILE.endpoint,
      bucket: "",
      accessKey: "",
      secretKey: "",
      prefix: "fm-root/",
    })
    expect(() => h.client.requireClient()).toThrow(I18N.clientNotInitialized)
    // 仍注册订阅，后续档案补全时能恢复可用
    expect(h.subscribe).toHaveBeenCalledTimes(1)
    expect(h.onProfileChanged).not.toHaveBeenCalled()
  })

  it("订阅回调：完整 → 不完整清掉旧客户端；再补全恢复；档案缺失时 clearConfig", async () => {
    const h = createHarness({ profiles: [FULL_PROFILE] })
    await h.client.loadConfig()
    expect(h.client.isConfigured.value).toBe(true)

    h.setProfiles([INCOMPLETE_PROFILE])
    h.emit()
    expect(h.client.isConfigured.value).toBe(false)
    expect(h.client.s3Config.value.bucket).toBe("")
    expect(() => h.client.requireClient()).toThrow(I18N.clientNotInitialized)
    expect(h.onProfileChanged).toHaveBeenCalledTimes(1)

    h.setProfiles([FULL_PROFILE])
    h.emit()
    expect(h.client.isConfigured.value).toBe(true)
    expect(h.client.s3Config.value.bucket).toBe(FULL_PROFILE.bucket)
    expect(() => h.client.requireClient()).not.toThrow()
    expect(h.onProfileChanged).toHaveBeenCalledTimes(2)

    h.setProfiles([])
    h.emit()
    expect(h.client.isConfigured.value).toBe(false)
    expect(h.client.s3Config.value).toEqual(DEFAULT_S3_CONFIG)
    expect(() => h.client.requireClient()).toThrow(I18N.clientNotInitialized)
    expect(h.onProfileChanged).toHaveBeenCalledTimes(3)
  })

  it("applyConfig 直接调用：不可用时保留 s3Config、isConfigured=false、client=null", async () => {
    const h = createHarness({ profiles: [FULL_PROFILE] })
    h.client.applyConfig({
      ...FULL_PROFILE,
      bucket: "",
      secretKey: "",
      prefix: "custom/",
      uploadTimeoutSec: 30,
    })

    expect(h.client.isConfigured.value).toBe(false)
    expect(h.client.s3Config.value).toMatchObject({
      endpoint: FULL_PROFILE.endpoint,
      bucket: "",
      secretKey: "",
      prefix: "custom/",
      uploadTimeoutSec: 30,
    })
    expect(() => h.client.requireClient()).toThrow(I18N.clientNotInitialized)
  })
})

describe("useS3FmClient 订阅生命周期", () => {
  it("loadConfig 重复调用只注册一次订阅", async () => {
    const h = createHarness({ profiles: [FULL_PROFILE] })
    await h.client.loadConfig()
    await h.client.loadConfig()

    expect(h.subscribe).toHaveBeenCalledTimes(1)
    expect(h.client.isConfigured.value).toBe(true)
    expect(h.onProfileChanged).not.toHaveBeenCalled()
  })

  it("dispose 解绑并幂等；已订阅后残留 listener 触发不再改配置或回调", async () => {
    const h = createHarness({ profiles: [FULL_PROFILE] })
    await h.client.loadConfig()
    expect(h.client.isConfigured.value).toBe(true)

    h.client.dispose()
    expect(h.unsubscribe).toHaveBeenCalledTimes(1)
    h.client.dispose()
    expect(h.unsubscribe).toHaveBeenCalledTimes(1)

    h.setProfiles([INCOMPLETE_PROFILE])
    h.emit()
    expect(h.client.isConfigured.value).toBe(true)
    expect(h.client.s3Config.value.bucket).toBe(FULL_PROFILE.bucket)
    expect(h.onProfileChanged).not.toHaveBeenCalled()
  })

  it("dispose 发生在 initialize pending 期间：resolve 后不订阅、不读档案、不应用配置、不回调", async () => {
    const initGate = deferred<void>()
    const h = createHarness({
      profiles: [FULL_PROFILE],
      initialize: () => initGate.promise,
    })

    const loading = h.client.loadConfig()
    expect(h.initialize).toHaveBeenCalledTimes(1)
    h.client.dispose()
    initGate.resolve()
    await loading

    expect(h.subscribe).not.toHaveBeenCalled()
    expect(h.getProfiles).not.toHaveBeenCalled()
    expect(h.settings.loadOrDefault).not.toHaveBeenCalled()
    expect(h.onProfileChanged).not.toHaveBeenCalled()
    expect(h.client.isConfigured.value).toBe(false)
    expect(() => h.client.requireClient()).toThrow(I18N.clientNotInitialized)
  })

  it("dispose 发生在 loadOrDefault pending 期间：resolve 后不再订阅/应用配置/回调", async () => {
    const scopeGate = deferred<S3ConnectionScope>()
    const loadStarted = deferred<void>()
    const h = createHarness({
      profiles: [FULL_PROFILE],
      loadScope: () => {
        loadStarted.resolve()
        return scopeGate.promise
      },
    })

    const loading = h.client.loadConfig()
    await loadStarted.promise
    h.client.dispose()
    scopeGate.resolve({ ...DEFAULT_SCOPE })
    await loading

    expect(h.subscribe).not.toHaveBeenCalled()
    expect(h.onProfileChanged).not.toHaveBeenCalled()
    expect(h.client.isConfigured.value).toBe(false)
    expect(h.client.s3Config.value).toEqual(DEFAULT_S3_CONFIG)
    expect(() => h.client.requireClient()).toThrow(I18N.clientNotInitialized)
  })

  it("dispose 后再次 loadConfig 直接返回，不恢复订阅/应用", async () => {
    const h = createHarness({ profiles: [FULL_PROFILE] })
    h.client.dispose()
    await h.client.loadConfig()

    expect(h.initialize).not.toHaveBeenCalled()
    expect(h.subscribe).not.toHaveBeenCalled()
    expect(h.onProfileChanged).not.toHaveBeenCalled()
    expect(h.client.isConfigured.value).toBe(false)
  })
})

describe("useS3FmClient scope / saveScope 语义", () => {
  it("saveScope 成功更新 scope，resolveConfig 按新范围组合", async () => {
    const h = createHarness({ profiles: [FULL_PROFILE, SECOND_PROFILE] })
    await h.client.loadConfig()
    expect(h.client.resolveConfig()).toMatchObject({ bucket: "my-bucket", prefix: "fm-root/", uploadTimeoutSec: 90 })

    const saved = await h.client.saveScope({
      profileId: "p2",
      prefix: "other-root/",
      uploadTimeoutSec: 120,
    })
    expect(saved).toBe(true)
    expect(h.client.resolveConfig()).toMatchObject({
      bucket: "other-bucket",
      prefix: "other-root/",
      uploadTimeoutSec: 120,
    })
  })

  it("saveScope 落盘失败回滚 scope，并返回 false", async () => {
    const h = createHarness({ profiles: [FULL_PROFILE, SECOND_PROFILE] })
    await h.client.loadConfig()
    h.settings.save.mockResolvedValueOnce(false)

    const saved = await h.client.saveScope({
      profileId: "p2",
      prefix: "should-not-stick/",
      uploadTimeoutSec: 120,
    })
    expect(saved).toBe(false)
    expect(h.client.resolveConfig()).toMatchObject({
      bucket: "my-bucket",
      prefix: "fm-root/",
      uploadTimeoutSec: 90,
    })
  })
})
