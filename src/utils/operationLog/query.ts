/** 操作日志 - 纯查询、计数与稳定排序（不依赖 Vue、DOM、Node 或思源）。 */
import type {
  OperationLogEntry,
  OperationLogModule,
  OperationLogQuery,
  OperationLogQueryResult,
} from "./types"

function matches(
  entry: OperationLogEntry,
  query: OperationLogQuery,
  options?: { ignoreModule?: boolean; keyword?: string },
): boolean {
  if (!options?.ignoreModule && query.modules?.length && !query.modules.includes(entry.module)) {
    return false
  }
  if (query.outcomes?.length && !query.outcomes.includes(entry.outcome)) return false
  if (query.triggers?.length && !query.triggers.includes(entry.trigger)) return false
  if (query.from !== undefined && entry.at < query.from) return false
  if (query.to !== undefined && entry.at >= query.to) return false

  const keyword = options?.keyword ?? query.keyword?.trim().toLowerCase() ?? ""
  if (!keyword) return true
  const searchable = [
    entry.action,
    entry.title,
    entry.target || "",
    entry.scope || "",
    entry.error || "",
    ...(entry.facts || []).flatMap(fact => [fact.label, fact.value]),
  ].join("\n").toLowerCase()
  return searchable.includes(keyword)
}

/**
 * 过滤并按时间倒序返回。时间相同时后写入的记录排在前面（输入数组即写入顺序）。
 * moduleCounts 不受当前模块筛选影响，便于界面在切换模块前先展示各模块数量。
 */
export function queryOperationLog(
  entries: readonly OperationLogEntry[],
  query: OperationLogQuery = {},
): OperationLogQueryResult {
  const keyword = query.keyword?.trim().toLowerCase() || ""
  const moduleCounts: Partial<Record<OperationLogModule, number>> = {}
  for (const entry of entries) {
    if (matches(entry, query, { ignoreModule: true, keyword })) {
      moduleCounts[entry.module] = (moduleCounts[entry.module] || 0) + 1
    }
  }

  const indexed = entries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => matches(entry, query, { keyword }))
  indexed.sort((a, b) => (b.entry.at - a.entry.at) || (b.index - a.index))
  const result = indexed.map(({ entry }) => entry)
  return {
    entries: result,
    total: result.length,
    moduleCounts,
  }
}

/** 1 基页码收敛，供实时刷新后仍保持有效页码。 */
export function clampOperationLogPage(page: number, pageSize: number, total: number): number {
  const pages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)))
  if (!Number.isFinite(page)) return 1
  return Math.min(pages, Math.max(1, Math.floor(page)))
}
