// 「需同步」后台远程检查的平台选择（纯模块：存储归一化 / 调度白名单共用）
import type { PlatformKey } from "./meta"

/** 可选平台及固定展示顺序（与 PLATFORM_META 的平台集合一致） */
export const ALL_REMOTE_CHECK_PLATFORMS: readonly PlatformKey[] = ["github", "gitee", "gitea", "cnb"]

/** 默认检查全部平台（保持旧行为） */
export const DEFAULT_REMOTE_CHECK_PLATFORMS: PlatformKey[] = [...ALL_REMOTE_CHECK_PLATFORMS]

/**
 * 归一化存储/界面传入的平台列表：
 *   · 只保留已知平台，并按固定顺序去重；
 *   · 空列表 / 非法输入回落为「全部平台」，避免用户误操作后后台再也不检查远程
 *     （「需同步」从未 fetch 时 behind 恒为 0，会长期空态或误报）。
 */
export function clampRemoteCheckPlatforms(input: unknown): PlatformKey[] {
  if (!Array.isArray(input)) return [...DEFAULT_REMOTE_CHECK_PLATFORMS]
  const selected = new Set<string>()
  for (const item of input) {
    if (typeof item === "string") selected.add(item)
  }
  const ordered = ALL_REMOTE_CHECK_PLATFORMS.filter((key) => selected.has(key))
  return ordered.length > 0 ? ordered : [...DEFAULT_REMOTE_CHECK_PLATFORMS]
}
