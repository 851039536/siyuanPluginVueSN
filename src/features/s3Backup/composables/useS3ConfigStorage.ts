/**
 * S3 备份的连接档案接线
 *
 * 凭证、端点与桶由共享连接注册表统一保存；本功能只保存档案引用、
 * 自己的备份根目录/子目录和上传超时。共享档案更新后，新操作自动使用新连接。
 */
import type { S3Config } from "../types"
import type { S3ConnectionProfile } from "@/utils/s3/types"
import type { S3ConnectionScope } from "@/utils/s3/connections"
import {
  findSelectedS3Profile,
  toS3RuntimeConfig,
} from "@/utils/s3/connections"
import { toS3ConnectionPatch } from "@/utils/s3/profileDraft"
import {
  getS3BackupInstance,
} from "../instance"
import { getErrorMessage } from "@/utils/stringUtils"
import { reportOperation } from "@/utils/operationLog"
import { ref } from "vue"

export interface SaveS3ConfigResult {
  success: boolean
  /** 失败时的技术原因（展示层负责拼接 i18n 前缀） */
  error?: string
  /** 另一个面板已修改同一档案；需重新加载后再保存 */
  conflict?: boolean
  profileId?: string
  revision?: number
}

export interface S3ConfigStorageDeps {
  getScope: () => S3ConnectionScope
  applyScope: (scope: S3ConnectionScope) => void
  persistScope: () => Promise<boolean>
  /** 加载后应用（档案与范围都有效时生效） */
  loadConfig: (config: S3Config) => void
  /** 当前选中的档案不存在时停用运行时客户端 */
  clearConfig: () => void
  /** 保存成功后应用或共享档案变更后重新应用 */
  applyConfig: (config: S3Config) => void
  /** 保存成功后刷新云端列表 */
  refreshBackupList: () => Promise<void>
  /** 本功能文案（操作日志标题/安全失败说明） */
  i18n: Record<string, string>
}

export function useS3ConfigStorage(deps: S3ConfigStorageDeps) {
  let saveChain: Promise<void> = Promise.resolve()
  let unsubscribe: (() => void) | null = null
  /** 面板已卸载：迟到的 loadS3Config 恢复不得再订阅/应用配置/刷新，残留监听也不再生效 */
  let disposed = false
  const profiles = ref<S3ConnectionProfile[]>([])
  const revision = ref(0)

  function composeConfig(profile: S3ConnectionProfile, scope: S3ConnectionScope): S3Config {
    return toS3RuntimeConfig(profile, scope)
  }

  function applySelected(profile: S3ConnectionProfile | null): void {
    if (!profile) {
      deps.clearConfig()
      return
    }
    const config = composeConfig(profile, deps.getScope())
    deps.applyConfig(config)
    void deps.refreshBackupList()
  }

  /** 读取共享注册表并订阅变更；首次接入会执行一次性旧配置迁移 */
  async function loadS3Config(): Promise<void> {
    if (disposed) {
      return
    }
    const instance = getS3BackupInstance()
    if (!instance) {
      return
    }
    try {
      const store = instance.getS3Connections()
      await store.initialize()
      // initialize 可能跨越面板卸载：dispose 后不得再订阅/应用配置/刷新
      if (disposed) {
        return
      }
      profiles.value = store.getProfiles()
      revision.value = store.getRevision()
      if (!unsubscribe) {
        unsubscribe = store.subscribe((snapshot) => {
          // 已卸载后即使旧监听被触发也不再应用配置或触发刷新（dispose 正常会先解绑）
          if (disposed) {
            return
          }
          profiles.value = snapshot.profiles
          revision.value = snapshot.revision
          const currentProfile = getS3BackupInstance()?.getS3Connections().getProfile(deps.getScope().profileId)
          applySelected(currentProfile || null)
        })
      }
      const profile = findSelectedS3Profile(store.getProfiles(), deps.getScope())
      if (profile) {
        deps.loadConfig(composeConfig(profile, deps.getScope()))
      } else {
        deps.clearConfig()
      }
    } catch (err: unknown) {
      if (disposed) {
        return
      }
      console.error("[S3备份] 加载 S3 连接档案失败:", getErrorMessage(err))
    }
  }

  /**
   * 保存连接档案并切换本功能的目录范围。
   * profileId 为空表示新档案；expectedRevision 是表单打开时的注册表修订号。
   */
  async function doSaveS3Config(
    config: S3Config,
    profileId: string | undefined,
    expectedRevision: number | undefined,
    name?: string,
  ): Promise<SaveS3ConfigResult> {
    const instance = getS3BackupInstance()
    if (!instance) {
      return { success: false }
    }
    try {
      const store = instance.getS3Connections()
      await store.initialize()
      const expected = expectedRevision ?? store.getRevision()
      let savedProfile: S3ConnectionProfile | null = null
      if (profileId) {
        const existing = store.getProfile(profileId)
        if (!existing) {
          return { success: false, error: "profile not found" }
        }
        const result = await store.updateProfile({
          ...existing,
          ...toS3ConnectionPatch(config),
          name: name?.trim() || existing.name,
        }, expected)
        if (!result.ok) {
          return { success: false, conflict: result.conflict, error: result.error || "conflict" }
        }
        savedProfile = result.profile
      } else {
        const result = await store.createProfile(toS3ConnectionPatch(config), expected, name)
        if (!result.ok) {
          return { success: false, conflict: result.conflict, error: result.error || "conflict" }
        }
        savedProfile = result.profile
      }

      const scope: S3ConnectionScope = {
        profileId: savedProfile.id,
        prefix: config.prefix,
        uploadTimeoutSec: config.uploadTimeoutSec,
      }
      const previousScope = deps.getScope()
      deps.applyScope(scope)
      if (!await deps.persistScope()) {
        deps.applyScope(previousScope)
        return { success: false, error: "scope save failed" }
      }
      // 用户主动保存已落盘，不因 disposed 回退；但卸载后不再应用运行时配置或刷新 UI
      if (disposed) {
        return { success: true, profileId: savedProfile.id, revision: store.getRevision() }
      }
      deps.applyConfig(composeConfig(savedProfile, scope))
      profiles.value = store.getProfiles()
      revision.value = store.getRevision()
      void deps.refreshBackupList()
      return { success: true, profileId: savedProfile.id, revision: store.getRevision() }
    } catch (err: unknown) {
      console.error("[S3备份] 保存 S3 连接档案失败:", err)
      return { success: false, error: getErrorMessage(err) }
    }
  }

  /** 接入路由，串行执行；空档案时由表单创建，已有档案时更新 */
  function saveS3Config(
    config: S3Config,
    profileId?: string,
    expectedRevision?: number,
    name?: string,
  ): Promise<SaveS3ConfigResult> {
    const startedAt = Date.now()
    const task = saveChain.then(async () => {
      const result = await doSaveS3Config(config, profileId, expectedRevision, name)
      // 只记动作与新建/更新类别；端点、桶、档案名、AccessKey/SecretKey 一律不落日志
      reportOperation({
        module: "s3Backup",
        action: "config.save",
        title: deps.i18n.logSaveConfig || deps.i18n.saveConfig || "",
        facts: [{
          label: deps.i18n.logConfigOperation || "",
          value: profileId
            ? (deps.i18n.logConfigUpdate || "")
            : (deps.i18n.logConfigCreate || ""),
        }],
      }, result.success
        ? { outcome: "success", durationMs: Math.max(0, Date.now() - startedAt) }
        : {
            outcome: "failed",
            error: result.conflict
              ? (deps.i18n.profileConflict || "")
              : (deps.i18n.configSaveFailed || ""),
            durationMs: Math.max(0, Date.now() - startedAt),
          })
      return result
    })
    saveChain = task.then(() => undefined, () => undefined)
    return task
  }

  function dispose(): void {
    disposed = true
    unsubscribe?.()
    unsubscribe = null
  }

  return {
    loadS3Config,
    saveS3Config,
    dispose,
    profiles,
    revision,
  }
}
