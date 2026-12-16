/**
 * 状态栏「文档动态」的纯函数层：快照抓取、全量 diff、删除确认、列表合并与结构变更计数。
 *
 * ⚠️ 思源 `/api/query/sql` 会对**未显式写 LIMIT** 的查询施加 `search.limit`（默认 64）并截断，
 * 响应顶层的 `limit` / `truncated` 必须检查。截断后的结果缺少大量文档，若直接参与 diff
 * 会把它们误报成「删除」（本模块的由来）。因此：
 * 1. 每页 SQL 显式写 LIMIT，并以 `id` 做 keyset 分页，直到返回空页；
 * 2. `truncated === true` 时直接失败，绝不让不完整结果进入比对；
 * 3. 文档从快照中消失后要连续缺席两次完整快照才确认删除，避免索引瞬时抖动误报。
 */
import type { DocActivity, StructuralActivityAction } from "../types"
import {
  ACTIVITY_BULK_CHANGE_MIN,
  DOC_SNAPSHOT_PAGE_SIZE,
} from "../types"

export interface DocSnapshotItem {
  id: string
  content: string
  path: string
  hpath: string
  updated: string
}

export interface DocSnapshotQueryResult {
  rows: readonly any[]
  /** 服务端是否截断了结果；缺省视为未截断（旧版本无此字段） */
  truncated?: boolean
}

export type DocSnapshotQueryFn = (stmt: string) => Promise<DocSnapshotQueryResult>

export interface DocSnapshotAdvance {
  events: DocActivity[]
  previous: Map<string, DocSnapshotItem>
  pendingDeletions: Map<string, DocSnapshotItem>
}

/** SQL 字符串字面量转义（思源 SQL 不支持参数绑定，单引号加倍） */
export function escapeSqlString(value: string): string {
  return value.replace(/'/g, "''")
}

/** 构造按 `id` 升序的 keyset 分页查询（必须是显式 LIMIT，才能绕过服务端默认截断） */
export function buildDocSnapshotPageSql(lastId: string, pageSize: number = DOC_SNAPSHOT_PAGE_SIZE): string {
  const limit = Math.max(1, Math.trunc(pageSize))
  return "SELECT id, content, path, hpath, updated FROM blocks"
    + " WHERE type = 'd'"
    + ` AND id > '${escapeSqlString(lastId)}'`
    + ` ORDER BY id LIMIT ${limit}`
}

export function toDocSnapshotItem(row: any): DocSnapshotItem | null {
  const id = String(row?.id ?? "").trim()
  if (!id) return null
  return {
    id,
    content: String(row?.content ?? ""),
    path: String(row?.path ?? ""),
    hpath: String(row?.hpath ?? ""),
    updated: String(row?.updated ?? ""),
  }
}

export function buildDocSnapshot(rows: readonly any[]): Map<string, DocSnapshotItem> {
  const snapshot = new Map<string, DocSnapshotItem>()
  for (const row of rows) {
    const item = toDocSnapshotItem(row)
    if (item) snapshot.set(item.id, item)
  }
  return snapshot
}

/**
 * 抓取完整的文档快照。
 *
 * 分页直到空页而不是「短页即结束」：即使某个思源版本无视请求的 LIMIT、把每页压得更小，
 * 游标仍会前进并最终取全；`truncated` 为 true 时抛错，调用方应保留旧基线。
 */
export async function fetchDocSnapshot(
  query: DocSnapshotQueryFn,
  pageSize: number = DOC_SNAPSHOT_PAGE_SIZE,
): Promise<Map<string, DocSnapshotItem>> {
  const limit = Math.max(1, Math.trunc(pageSize))
  const snapshot = new Map<string, DocSnapshotItem>()
  let lastId = ""
  for (;;) {
    const page = await query(buildDocSnapshotPageSql(lastId, limit))
    if (page.truncated) {
      throw new Error("文档快照查询被服务端截断，拒绝用不完整结果做变更比对")
    }
    const rows = Array.isArray(page.rows) ? page.rows : []
    if (!rows.length) return snapshot

    for (const row of rows) {
      const item = toDocSnapshotItem(row)
      if (item) snapshot.set(item.id, item)
    }

    const nextLastId = String(rows[rows.length - 1]?.id ?? "").trim()
    if (!nextLastId || (lastId && nextLastId <= lastId)) {
      throw new Error("文档快照分页游标未前进，终止以避免死循环")
    }
    lastId = nextLastId
  }
}

/** 新增 + 消失超过 max(阈值, 快照量 * 20%) 时视为索引重建/笔记本开关等批量变化 */
export function isBulkDocChange(
  previousSize: number,
  nextSize: number,
  createdCount: number,
  deletedCount: number,
): boolean {
  const changed = createdCount + deletedCount
  if (changed <= ACTIVITY_BULK_CHANGE_MIN) return false
  return changed > Math.max(previousSize, nextSize) * 0.2
}

/**
 * 用下一次完整快照推进动态状态机。
 *
 * - `previous === null`：只建立基线，不产出事件；
 * - 标题变化 → 重命名（优先于同轮的路径变化与更新时间变化）；
 * - 路径变化 → 移动；仅 `updated` 变化 → 修改；
 * - 从上一份快照消失的文档先进 `pendingDeletions`，下一份完整快照仍缺席才产出删除事件；
 * - 批量变化直接静默重置基线并清空待确认删除。
 */
export function advanceDocSnapshot(
  previous: Map<string, DocSnapshotItem> | null,
  pendingDeletions: ReadonlyMap<string, DocSnapshotItem>,
  next: Map<string, DocSnapshotItem>,
  now: number = Date.now(),
): DocSnapshotAdvance {
  if (!previous) {
    return { events: [], previous: next, pendingDeletions: new Map() }
  }

  const created: DocActivity[] = []
  const changed: DocActivity[] = []
  for (const [id, current] of next) {
    const before = previous.get(id)
    if (!before) {
      // 上一轮缺席、等待确认删除的文档又出现了：视为短暂抖动恢复，不能报成「新增」
      if (pendingDeletions.has(id)) continue
      created.push({ docId: id, action: "created", title: current.content, at: now })
      continue
    }
    // 重命名优先于移动：标题变化时即使 path 同步变化也归为「重命名」
    if (current.content !== before.content) {
      changed.push({
        docId: id,
        action: "renamed",
        title: current.content,
        fromTitle: before.content,
        at: now,
      })
      continue
    }
    if (current.path !== before.path) {
      changed.push({
        docId: id,
        action: "moved",
        title: current.content,
        fromPath: before.hpath || before.path,
        toPath: current.hpath || current.path,
        at: now,
      })
      continue
    }
    if (current.updated !== before.updated) {
      changed.push({ docId: id, action: "modified", title: current.content, at: now })
    }
  }

  let missingCount = 0
  for (const id of previous.keys()) {
    if (!next.has(id)) missingCount++
  }

  const confirmedMissing: Array<[string, DocSnapshotItem]> = []
  for (const [id, before] of pendingDeletions) {
    if (!next.has(id)) confirmedMissing.push([id, before])
  }

  if (isBulkDocChange(previous.size, next.size, created.length, missingCount + confirmedMissing.length)) {
    return { events: [], previous: next, pendingDeletions: new Map() }
  }

  const deleted: DocActivity[] = confirmedMissing.map(([id, before]) => ({
    docId: id,
    action: "deleted",
    title: before.content,
    at: now,
  }))

  const nextPending = new Map<string, DocSnapshotItem>()
  for (const [id, before] of previous) {
    if (!next.has(id) && !pendingDeletions.has(id)) nextPending.set(id, before)
  }

  return {
    events: [...created, ...changed, ...deleted],
    previous: next,
    pendingDeletions: nextPending,
  }
}

/** 文档 ID 去重后按时间倒序合并，并裁剪到上限 */
export function mergeDocActivities(
  list: readonly DocActivity[],
  events: readonly DocActivity[],
  max: number,
): DocActivity[] {
  if (!events.length) return list.slice()
  const merged = [...list]
  for (const event of events) {
    const existing = merged.findIndex(item => item.docId === event.docId)
    if (existing >= 0) merged.splice(existing, 1)
    merged.unshift(event)
  }
  return merged.slice(0, Math.max(0, max))
}

/** 统计会弹 Toast 的结构性动作数量（普通修改不计） */
export function countStructuralActivities(
  events: readonly DocActivity[],
): Record<StructuralActivityAction, number> {
  const counts: Record<StructuralActivityAction, number> = {
    created: 0,
    deleted: 0,
    moved: 0,
    renamed: 0,
  }
  for (const event of events) {
    if (event.action !== "modified") counts[event.action]++
  }
  return counts
}

export function formatActivityTime(at: number): string {
  const date = new Date(at)
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
}
