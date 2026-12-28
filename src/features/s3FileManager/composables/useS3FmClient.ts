/**
 * S3 文件管理器客户端配置管理 composable
 *
 * 维护共享连接档案在文件管理侧的运行时投影：只缓存解密后的运行时配置，
 * 不单独落盘凭证；档案更新后为新操作重建客户端。
 */
import { ref } from "vue"
import type { S3Config } from "@/utils/s3/types"
import { DEFAULT_S3_CONFIG } from "@/utils/s3/types"
import type { S3ConnectionScope } from "@/utils/s3/connections"
import {
  EMPTY_S3_SCOPE,
  findSelectedS3Profile,
  normalizeS3Scope,
  toS3RuntimeConfig,
} from "@/utils/s3/connections"
import { S3Client } from "@/utils/s3/s3Client"
import { isS3ConfigUsable } from "@/utils/s3/configStore"
import type { S3FileManagerI18n } from "../types"
import type { S3FileManagerStorage } from "../types/storage"

export function useS3FmClient(deps: {
  storage: S3FileManagerStorage
  i18n: S3FileManagerI18n
  /** 共享档案被本面板或另一面板更新：旧连接的目录缓存/探测必须失效 */
  onProfileChanged?: () => void
}) {
  const s3Config = ref<S3Config>({ ...DEFAULT_S3_CONFIG })
  const isConfigured = ref(false)
  const scope = ref<S3ConnectionScope>({ ...EMPTY_S3_SCOPE })

  let client: S3Client | null = null
  let unsubscribe: (() => void) | null = null
  /** 面板已卸载：迟到的异步加载/残留监听不得再订阅、应用配置或回调刷新 */
  let disposed = false

  function clearConfig(): void {
    s3Config.value = { ...DEFAULT_S3_CONFIG }
    isConfigured.value = false
    client = null
  }

  /**
   * 应用配置：可用性统一按共享判据 isS3ConfigUsable（endpoint/bucket/accessKey/secretKey 全非空）。
   * 不可用时仍保留 s3Config 供展示，但 isConfigured=false 且丢弃旧客户端，避免用不完整档案请求。
   */
  function applyConfig(config: S3Config): void {
    s3Config.value = { ...config }
    const usable = isS3ConfigUsable(config)
    isConfigured.value = usable
    client = usable ? new S3Client(config) : null
  }

  function resolveConfig(profileId?: string): S3Config | null {
    const currentScope = profileId
      ? { ...scope.value, profileId }
      : scope.value
    const profile = findSelectedS3Profile(deps.storage.connections.getProfiles(), currentScope)
    if (!profile) {
      return null
    }
    return toS3RuntimeConfig(profile, currentScope)
  }

  function applyScope(next: S3ConnectionScope): void {
    scope.value = normalizeS3Scope(next)
  }

  async function saveScope(next: S3ConnectionScope): Promise<boolean> {
    const previous = scope.value
    scope.value = normalizeS3Scope(next)
    const saved = await deps.storage.settings.save(scope.value)
    if (!saved) {
      scope.value = previous
    }
    return saved
  }

  /** 获取已初始化的客户端，未配置时抛错（文案进入 UI 错误提示） */
  function requireClient(): S3Client {
    if (!client) { throw new Error(deps.i18n.clientNotInitialized) }
    return client
  }

  /**
   * 启动加载持久化配置（凭证解密；关键字段齐备才建客户端）。
   * 存储读取与解密均在各自实现内收敛失败（返回 null / 原值），无异常路径可捕获。
   * 首次加载与订阅回调统一走 applyConfig：不完整档案保留 s3Config 展示但不启用客户端。
   */
  async function loadConfig(): Promise<void> {
    if (disposed) {
      return
    }
    try {
      await deps.storage.connections.initialize()
      if (disposed) {
        return
      }
      const loadedScope = normalizeS3Scope(await deps.storage.settings.loadOrDefault())
      if (disposed) {
        return
      }
      scope.value = loadedScope
      if (!unsubscribe) {
        unsubscribe = deps.storage.connections.subscribe(() => {
          // 已卸载后即使旧监听被触发也不再应用配置或回调（dispose 正常会先解绑）
          if (disposed) {
            return
          }
          const next = resolveConfig()
          if (next) {
            applyConfig(next)
            deps.onProfileChanged?.()
          } else {
            clearConfig()
            deps.onProfileChanged?.()
          }
        })
      }
      const resolved = resolveConfig()
      if (resolved) {
        applyConfig(resolved)
      } else {
        clearConfig()
      }
    } catch (err) {
      if (disposed) {
        return
      }
      console.error("[S3文件管理] 加载共享连接失败:", err)
      clearConfig()
    }
  }

  /** 归一化的根前缀（空串或以 / 结尾），作为文件管理器的浏览根 */
  function getRootPrefix(): string {
    // 先 trim 再去前导斜杠：粘贴 " /a/ " 这类带空格的值时，先 replace 会因首字符是空格而不命中
    const p = s3Config.value.prefix.trim().replace(/^\/+/, "")
    if (!p) { return "" }
    return p.endsWith("/") ? p : `${p}/`
  }

  return {
    s3Config,
    isConfigured,
    applyConfig,
    requireClient,
    loadConfig,
    getRootPrefix,
    applyScope,
    saveScope,
    resolveConfig,
    dispose: () => {
      disposed = true
      unsubscribe?.()
      unsubscribe = null
    },
    clearConfig,
  }
}
