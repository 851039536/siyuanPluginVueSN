/**
 * S3 连接档案编辑草稿的纯转换
 *
 * 统一各处对编辑器草稿、运行时配置与共享档案连接字段的转换：
 * - draft → S3Config（归一化超时）
 * - 共享档案 / 已加载配置 + 本功能范围 → draft
 * - S3Config → 档案连接字段补丁
 *
 * 不读写响应式状态、不落盘；事务顺序、默认名称与 i18n 仍由各功能保留。
 */
import type {
  S3Config,
  S3ConnectionConfig,
  S3ConnectionEditorModel,
  S3ConnectionProfile,
} from "./types"
import type { S3ConnectionScope } from "./connections"
import { DEFAULT_S3_CONFIG } from "./types"
import { normalizeS3UploadTimeoutSec } from "./connections"

/** 编辑器草稿 → 本功能运行时配置；超时按共享规则归一化（空串/非法值回退默认） */
export function draftToS3Config(draft: S3ConnectionEditorModel): S3Config {
  return {
    endpoint: draft.endpoint,
    accessKey: draft.accessKey,
    secretKey: draft.secretKey,
    bucket: draft.bucket,
    region: draft.region,
    pathStyle: draft.pathStyle,
    useSSL: draft.useSSL,
    allowSelfSigned: draft.allowSelfSigned,
    prefix: draft.prefix,
    uploadTimeoutSec: normalizeS3UploadTimeoutSec(draft.uploadTimeoutSec),
  }
}

/** S3Config → 共享档案连接字段补丁（不含 id / 名称 / 目录范围 / 超时） */
export function toS3ConnectionPatch(config: S3ConnectionConfig): S3ConnectionConfig {
  return {
    endpoint: config.endpoint,
    accessKey: config.accessKey,
    secretKey: config.secretKey,
    bucket: config.bucket,
    region: config.region,
    pathStyle: config.pathStyle,
    useSSL: config.useSSL,
    allowSelfSigned: config.allowSelfSigned,
  }
}

/**
 * 共享档案 + 本功能范围 → 编辑器草稿（文件管理配置弹窗挂载回填）。
 * 没有档案时连接字段取默认值；`prefix` / `uploadTimeoutSec` 始终来自本功能范围。
 */
export function profileScopeToDraft(
  profile: S3ConnectionProfile | null | undefined,
  scope: Pick<S3ConnectionScope, "prefix" | "uploadTimeoutSec">,
): S3ConnectionEditorModel {
  const connection = profile ? toS3ConnectionPatch(profile) : null
  return {
    ...DEFAULT_S3_CONFIG,
    prefix: scope.prefix,
    uploadTimeoutSec: scope.uploadTimeoutSec,
    profileId: profile?.id || "",
    profileName: profile?.name || "",
    ...connection,
    allowSelfSigned: connection?.allowSelfSigned ?? true,
  }
}

/**
 * 已加载的运行时配置 → 编辑器草稿（备份配置表单首次回填）。
 * 旧配置缺 `allowSelfSigned` 时按开启处理；超时归一化。
 */
export function configToDraft(
  config: S3Config,
  profileId: string,
  profileName: string,
): S3ConnectionEditorModel {
  return {
    ...DEFAULT_S3_CONFIG,
    ...toS3ConnectionPatch(config),
    allowSelfSigned: config.allowSelfSigned ?? true,
    prefix: config.prefix,
    uploadTimeoutSec: normalizeS3UploadTimeoutSec(config.uploadTimeoutSec),
    profileId: profileId || "",
    profileName: profileName || "",
  }
}
