// 敏感信息人工标记的本地读写：标记、撤销、本地密钥与“全部项目”摘要所需的版本号。
//
// 任何写入失败都不更新内存里的 store（宁可列表不消失，也不能假装修订成功）；
// 读取失败时返回空标记并按“全部待处理”展示，不吞掉已有命中。
import type {
  GitPushManager,
  SecretFinding,
  SecretResolution,
  SecretResolutionKey,
  SecretResolutionKind,
  SecretResolutionStore,
  SecretScanScope,
} from "../types"
import { ref } from "vue"
import { getNodeCrypto } from "@/utils/nodeModules"
import { getErrorMessage } from "@/utils/stringUtils"
import {
  SECRET_RESOLUTION_VERSION,
  createSecretMarkerKey,
  createSecretResolution,
  isValidSecretMarkerKey,
  normalizeSecretRepoPath,
  putSecretResolution,
  removeSecretResolution,
  sanitizeSecretResolutionStore,
  secretMarksForRepo,
} from "../utils/secretResolution"

/** 单项目扫描与全部项目扫描共用的标记访问面 */
export interface SecretResolutionAccess {
  ensureReady(): Promise<void>
  ensureMarkerKey(): Promise<string>
  revision(): string
  marksFor(repoPath: string): Record<string, SecretResolution>
}

function errorText(i18n: Record<string, any>, key: string, fallback: string, error?: unknown): string {
  const prefix = String(i18n[key] ?? fallback)
  const detail = error instanceof Error ? getErrorMessage(error) : error ? String(error) : ""
  return detail ? `${prefix}：${detail}` : prefix
}

function nextRevision(): string {
  const crypto = getNodeCrypto()?.crypto
  if (crypto && typeof crypto.randomUUID === "function") return crypto.randomUUID()
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export function useSecretResolutions(manager: GitPushManager, i18n: Record<string, any>) {
  const store = ref<SecretResolutionStore>({ version: SECRET_RESOLUTION_VERSION, revision: "", repos: {} })
  const loading = ref(true)
  const loadError = ref("")
  const writeError = ref("")
  let markerKey = ""
  let readyPromise: Promise<void> | null = null
  let writeChain: Promise<unknown> = Promise.resolve()

  async function loadKey(): Promise<void> {
    try {
      const loaded = await manager.storage.secretResolutionKey.loadSafe()
      if (!loaded.ok) {
        loadError.value = errorText(i18n, "repoCleanSecretMarkKeyLoadFailed", "读取本地标记密钥失败", loaded.error)
        return
      }
      const record = loaded.value as Partial<SecretResolutionKey> | null
      if (record?.version === 1 && isValidSecretMarkerKey(record.secret)) {
        markerKey = record.secret
        return
      }
      const secret = createSecretMarkerKey()
      if (!secret) {
        loadError.value = String(i18n.repoCleanSecretMarkCryptoUnavailable ?? "当前环境不能安全生成标记标识")
        return
      }
      const saved = await manager.storage.secretResolutionKey.save({ version: 1, secret })
      if (!saved) {
        loadError.value = String(i18n.repoCleanSecretMarkKeySaveFailed ?? "保存本地标记密钥失败")
        return
      }
      // 密钥无效/丢失后旧标记无法再匹配新扫描，只是不命中；不删除旧文件，避免把一次读坏变成永久丢标记。
      markerKey = secret
    } catch (error: unknown) {
      loadError.value = errorText(i18n, "repoCleanSecretMarkKeyLoadFailed", "读取本地标记密钥失败", error)
    }
  }

  async function loadStore(): Promise<void> {
    try {
      const loaded = await manager.storage.secretResolutions.loadSafe()
      if (!loaded.ok) {
        loadError.value = errorText(i18n, "repoCleanSecretMarkLoadFailed", "读取本地标记失败", loaded.error)
        return
      }
      store.value = sanitizeSecretResolutionStore(loaded.value)
    } catch (error: unknown) {
      loadError.value = errorText(i18n, "repoCleanSecretMarkLoadFailed", "读取本地标记失败", error)
    }
  }

  async function initialize(): Promise<void> {
    await Promise.all([loadKey(), loadStore()])
    loading.value = false
  }

  /** 加载只跑一次；扫描前也先等它完成，免得同一次操作拿到半套状态 */
  function ensureReady(): Promise<void> {
    if (!readyPromise) readyPromise = initialize()
    return readyPromise
  }
  void ensureReady()

  /** 准备本地 HMAC 密钥；不可用时返回空串并保留界面错误，不阻止离线扫描 */
  async function ensureMarkerKey(): Promise<string> {
    await ensureReady()
    return markerKey
  }

  function revision(): string {
    return store.value.revision
  }

  function marksFor(repoPath: string): Record<string, SecretResolution> {
    return secretMarksForRepo(store.value, repoPath)
  }

  async function mutate(
    repoPath: string,
    finding: SecretFinding,
    action: "put" | "remove",
    kind?: SecretResolutionKind,
    scope?: SecretScanScope,
  ): Promise<boolean> {
    writeError.value = ""
    await ensureReady()
    if (loadError.value) {
      writeError.value = String(i18n.repoCleanSecretMarkUnavailable ?? "本地标记当前不可用，请重试")
      return false
    }
    if (!normalizeSecretRepoPath(repoPath) || !finding.resolutionKey) {
      writeError.value = String(i18n.repoCleanSecretMarkUnavailable ?? "本地标记当前不可用，请重试")
      return false
    }

    const run = async (): Promise<boolean> => {
      const current = store.value
      const next = action === "put"
        ? (() => {
            if (!kind || !scope) return null
            const resolution = createSecretResolution(finding, kind, scope)
            if (!resolution) return null
            return putSecretResolution(current, repoPath, finding.resolutionKey!, resolution, nextRevision())
          })()
        : removeSecretResolution(current, repoPath, finding.resolutionKey!, nextRevision())
      if (!next) {
        writeError.value = String(i18n.repoCleanSecretMarkUnavailable ?? "本地标记当前不可用，请重试")
        return false
      }
      if (next === current) return true
      try {
        const saved = await manager.storage.secretResolutions.save(next)
        if (!saved) {
          writeError.value = String(i18n.repoCleanSecretMarkSaveFailed ?? "保存本地标记失败，请重试")
          return false
        }
      } catch (error: unknown) {
        writeError.value = errorText(i18n, "repoCleanSecretMarkSaveFailed", "保存本地标记失败，请重试", error)
        return false
      }
      store.value = next
      return true
    }

    const queued = writeChain.then(run, run)
    writeChain = queued.catch(() => undefined)
    try {
      return await queued
    } catch (error: unknown) {
      writeError.value = errorText(i18n, "repoCleanSecretMarkSaveFailed", "保存本地标记失败，请重试", error)
      return false
    }
  }

  /** 人工标记为已清理 / 误报；证据来自刚完成、未过期的结果 */
  function mark(
    repoPath: string,
    finding: SecretFinding,
    kind: SecretResolutionKind,
    scope: SecretScanScope,
  ): Promise<boolean> {
    return mutate(repoPath, finding, "put", kind, scope)
  }

  /** 撤销标记（或把证据已变化的旧标记删掉） */
  function unmark(repoPath: string, finding: SecretFinding): Promise<boolean> {
    return mutate(repoPath, finding, "remove")
  }

  return {
    store,
    loading,
    loadError,
    writeError,
    ensureReady,
    ensureMarkerKey,
    revision,
    marksFor,
    mark,
    unmark,
  }
}
