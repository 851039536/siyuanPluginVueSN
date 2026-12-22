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

  function clearConfig(): void {
    s3Config.value = { ...DEFAULT_S3_CONFIG }
    isConfigured.value = false
    client = null
  }

  /** 应用配置并重建客户端实例 */
  function applyConfig(config: S3Config): void {
    s3Config.value = { ...config }
    isConfigured.value = true
    client = new S3Client(config)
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
   * 启动加载持久化配置（凭证解密；关键字段齐备才应用）。
   * 存储读取与解密均在各自实现内收敛失败（返回 null / 原值），无异常路径可捕获。
   */
  async function loadConfig(): Promise<void> {
    try {
      await deps.storage.connections.initialize()
      scope.value = normalizeS3Scope(await deps.storage.settings.loadOrDefault())
      if (!unsubscribe) {
        unsubscribe = deps.storage.connections.subscribe(() => {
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
      if (resolved && isS3ConfigUsable(resolved)) {
        applyConfig(resolved)
      } else if (resolved) {
        s3Config.value = resolved
        isConfigured.value = false
        client = null
      } else {
        clearConfig()
      }
    } catch (err) {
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
      unsubscribe?.()
      unsubscribe = null
    },
    clearConfig,
  }
}
