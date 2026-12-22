// S3 连接可用性判定（配置持久化已收拢到 connectionStore.ts 的共享档案注册表）
import type { S3ConnectionConfig } from "./types"

/**
 * 配置是否「可用于发起请求」。
 * 比「endpoint 非空即算已配置」更严：缺桶名或凭证时请求必然失败，提前判定可给出明确文案。
 */
export function isS3ConfigUsable(config: Partial<S3ConnectionConfig> | null | undefined): boolean {
  return Boolean(config && config.endpoint && config.bucket && config.accessKey && config.secretKey)
}
