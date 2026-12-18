// 后台远程检查的统一计划器（需同步 / 网络轮询共用，纯函数便于 Node 单测）
import type { PlatformKey } from "../types/meta"

/**
 * 后台/自动远程检查的固定超时（ms）：与设置里的「手动网络命令超时」分开口径，
 * 避免不可达远程按 240s 挂住整批；设置页 tooltip 与本模块共用这组数字。
 */
export const NEEDS_SYNC_FETCH_TIMEOUT_MS = 20_000
export const BATCH_REFRESH_TIMEOUT_MS = 30_000
export const PLATFORM_REFRESH_TIMEOUT_MS = 120_000
export const NETWORK_POLL_FETCH_TIMEOUT_MS = 30_000

export interface RemoteCheckCandidate {
  key: PlatformKey
  name: string
}

export interface RemoteCheckPlanInput {
  configured: readonly RemoteCheckCandidate[]
  /** 平台白名单；缺省或空数组按全部平台 */
  enabledPlatforms?: readonly PlatformKey[]
  force?: boolean
  isFresh: (remoteName: string) => boolean
  isCoolingDown: (remoteName: string) => boolean
}

export interface RemoteCheckPlan {
  /** 项目是否配置了至少一个被勾选的平台 */
  hasEnabledRemotes: boolean
  /** 本次真正要发 fetch 的远程名（已排除新鲜 / 冷却中） */
  requestRemotes: string[]
  /** 仍需检查但处于失败冷却中的远程数：不 spawn，但项目本轮按未查全计 */
  coolingCount: number
  /** 所有启用的远程都在新鲜窗口内（force 时恒 false） */
  allFresh: boolean
}

/** 只保留勾选平台对应的远程；缺省/空白名单按全部平台 */
export function resolveEnabledCheckRemotes<T extends { key: PlatformKey }>(
  configured: readonly T[],
  enabledPlatforms?: readonly PlatformKey[],
): T[] {
  if (!enabledPlatforms || enabledPlatforms.length === 0) return [...configured]
  const allowed = new Set(enabledPlatforms)
  return configured.filter((r) => allowed.has(r.key))
}

/**
 * 计算后台检查本轮要尝试哪些远程：
 *   · 未勾选平台的远程整条忽略（不刷新、不写新鲜度）；
 *   · `force` 跳过新鲜度但仍受平台白名单约束，也不读冷却；
 *   · 非 force 只补查过期的；其中处于失败冷却的剔出 request，单独计数用于展示「没查全」。
 */
export function planRemoteCheck(input: RemoteCheckPlanInput): RemoteCheckPlan {
  const enabled = resolveEnabledCheckRemotes(input.configured, input.enabledPlatforms)
  if (enabled.length === 0) {
    return { hasEnabledRemotes: false, requestRemotes: [], coolingCount: 0, allFresh: true }
  }
  if (input.force) {
    return {
      hasEnabledRemotes: true,
      requestRemotes: enabled.map((r) => r.name),
      coolingCount: 0,
      allFresh: false,
    }
  }
  const stale = enabled.filter((r) => !input.isFresh(r.name))
  if (stale.length === 0) {
    return { hasEnabledRemotes: true, requestRemotes: [], coolingCount: 0, allFresh: true }
  }
  const requestRemotes: string[] = []
  let coolingCount = 0
  for (const remote of stale) {
    if (input.isCoolingDown(remote.name)) coolingCount++
    else requestRemotes.push(remote.name)
  }
  return {
    hasEnabledRemotes: true,
    requestRemotes,
    coolingCount,
    allFresh: false,
  }
}
