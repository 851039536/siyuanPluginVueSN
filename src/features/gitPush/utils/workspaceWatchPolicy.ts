// 工作区根监听的选租策略（纯函数，组件与探测层共用同一口径）

/** 同时保留的根监听上限。Windows 单个递归监听成本较低，但持续构建仍会送进大量事件。 */
export const WORKSPACE_WATCH_MAX_PROJECTS = 4

/**
 * 从「展开项优先、其余按进入视口的顺序」的候选里选出有界的监听集合。
 * 只返回当前仍在轮询可见范围内且仍存在的项目，避免列表过渡态留下旧租约。
 *
 * @param candidates 有序候选，重复 id 会保留最靠前的一次
 * @param eligible 当前可见且仍存在的项目 id
 * @param limit 上限；非正数按 0 处理
 */
export function selectWorkspaceWatchIds(
  candidates: readonly string[],
  eligible: ReadonlySet<string>,
  limit = WORKSPACE_WATCH_MAX_PROJECTS,
): string[] {
  const max = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0
  if (max === 0) return []
  const selected: string[] = []
  const seen = new Set<string>()
  for (const id of candidates) {
    if (seen.has(id) || !eligible.has(id)) continue
    seen.add(id)
    selected.push(id)
    if (selected.length >= max) break
  }
  return selected
}
