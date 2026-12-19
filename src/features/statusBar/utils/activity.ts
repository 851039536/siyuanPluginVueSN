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
import type {
  ActivityRecord,
  DocActivity,
  DocActivityAction,
  StatusBarActivityLog,
  StructuralActivityAction,
} from "../types"
import {
  ACTIVITY_BULK_CHANGE_MIN,
  DOC_SNAPSHOT_PAGE_SIZE,
  MAX_ACTIVITY_ITEMS,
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

export interface DocSnapshotProbe {
  count: number
  maxUpdated: string
}

/** 轻量探针：不返回文档行，只判断“数量或最大更新时间是否可能变化” */
export const DOC_SNAPSHOT_PROBE_SQL = "SELECT COUNT(*) AS count, COALESCE(MAX(updated), '') AS maxUpdated FROM blocks WHERE type = 'd'"

export function buildDocSnapshotProbeSql(): string {
  return DOC_SNAPSHOT_PROBE_SQL
}

export function parseDocSnapshotProbe(rows: readonly any[]): DocSnapshotProbe {
  const row = rows[0]
  if (!row || typeof row !== "object") {
    throw new Error("文档快照探针没有返回数据")
  }
  const count = Number((row as { count?: unknown }).count)
  if (!Number.isFinite(count) || count < 0) {
    throw new Error("文档快照探针 count 非法")
  }
  return {
    count: Math.trunc(count),
    maxUpdated: String((row as { maxUpdated?: unknown }).maxUpdated ?? ""),
  }
}

export async function fetchDocSnapshotProbe(query: DocSnapshotQueryFn): Promise<DocSnapshotProbe> {
  const page = await query(buildDocSnapshotProbeSql())
  if (page.truncated) throw new Error("文档快照探针结果被截断")
  return parseDocSnapshotProbe(Array.isArray(page.rows) ? page.rows : [])
}

/** 增量查询：只取 updated 晚于水位线的文档（必须显式 LIMIT 绕开默认截断） */
export function buildChangedDocsSql(
  watermark: string,
  pageSize: number = DOC_SNAPSHOT_PAGE_SIZE,
): string {
  const limit = Math.max(1, Math.trunc(pageSize))
  return "SELECT id, content, path, hpath, updated FROM blocks"
    + " WHERE type = 'd'"
    + ` AND updated > '${escapeSqlString(watermark)}'`
    + ` ORDER BY id LIMIT ${limit}`
}

export interface ChangedDocsFetch {
  rows: any[]
  reachedLimit: boolean
  pageSize: number
}

export async function fetchChangedDocs(
  query: DocSnapshotQueryFn,
  watermark: string,
  pageSize: number = DOC_SNAPSHOT_PAGE_SIZE,
): Promise<ChangedDocsFetch> {
  const limit = Math.max(1, Math.trunc(pageSize))
  const page = await query(buildChangedDocsSql(watermark, limit))
  const rows = Array.isArray(page.rows) ? page.rows : []
  // 被标记截断时与触达 LIMIT 同样处理：调用方退回全量快照，不冒险拼接增量
  return {
    rows,
    reachedLimit: page.truncated === true || rows.length >= limit,
    pageSize: limit,
  }
}

export interface ChangedDocsMerge {
  snapshot: Map<string, DocSnapshotItem>
  /** true 表示增量信息不足以还原状态，调用方应退回全量快照 */
  fallback: boolean
}

export function mergeChangedDocs(
  previous: ReadonlyMap<string, DocSnapshotItem>,
  rows: readonly any[],
  pageLimit: number = DOC_SNAPSHOT_PAGE_SIZE,
): ChangedDocsMerge {
  if (rows.length >= Math.max(1, Math.trunc(pageLimit))) {
    return { snapshot: new Map(), fallback: true }
  }
  const snapshot = new Map(previous)
  for (const row of rows) {
    const item = toDocSnapshotItem(row)
    // 数量未变时出现未知文档 ID，可能是“同轮新建 + 删除”，必须退回全量
    if (!item || !previous.has(item.id)) {
      return { snapshot: new Map(), fallback: true }
    }
    snapshot.set(item.id, item)
  }
  return { snapshot, fallback: false }
}

export function maxUpdatedOfSnapshot(snapshot: ReadonlyMap<string, DocSnapshotItem>): string {
  let max = ""
  for (const item of snapshot.values()) {
    if (item.updated > max) max = item.updated
  }
  return max
}

export type DocSnapshotRefreshMode = "full" | "incremental" | "skip"

export interface DocSnapshotRefreshInput {
  forceFull: boolean
  previous: ReadonlyMap<string, DocSnapshotItem> | null
  probe: DocSnapshotProbe
  pendingDeletions: number
  lastFullAt: number
  now: number
  reconcileIntervalMs: number
}

/** 依据探针与状态决定本轮轮询：全量 / 增量 / 跳过 */
export function planDocSnapshotRefresh(input: DocSnapshotRefreshInput): DocSnapshotRefreshMode {
  if (input.forceFull || !input.previous || input.pendingDeletions > 0) return "full"
  if (input.now - input.lastFullAt >= input.reconcileIntervalMs) return "full"
  if (input.probe.count !== input.previous.size) return "full"
  const previousMax = maxUpdatedOfSnapshot(input.previous)
  if (input.probe.maxUpdated < previousMax) return "full"
  if (input.probe.maxUpdated === previousMax) return "skip"
  return "incremental"
}

/** 总变更（新增/修改/重命名/移动/删除）超过 max(阈值, 快照量 * 20%) 时视为批量变化 */
export function isBulkDocChange(
  previousSize: number,
  nextSize: number,
  changedCount: number,
): boolean {
  if (changedCount <= ACTIVITY_BULK_CHANGE_MIN) return false
  return changedCount > Math.max(previousSize, nextSize) * 0.2
}

/**
 * 解析思源 `created` / `updated` 的本地时间串（`YYYYMMDDHHmmss`）。
 * 解析失败返回 null，由调用方回落到检测时刻。
 */
export function parseSiyuanTime(value: string): number | null {
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(value)
  if (!match) return null
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number)
  const date = new Date(year, month - 1, day, hour, minute, second)
  if (
    date.getFullYear() !== year
    || date.getMonth() !== month - 1
    || date.getDate() !== day
    || date.getHours() !== hour
    || date.getMinutes() !== minute
    || date.getSeconds() !== second
  ) {
    return null
  }
  return date.getTime()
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
      created.push({
        docId: id,
        action: "created",
        title: current.content,
        hpath: current.hpath || current.path,
        at: parseSiyuanTime(current.updated) ?? now,
      })
      continue
    }
    // 重命名优先于移动：标题变化时即使 path 同步变化也归为「重命名」
    if (current.content !== before.content) {
      changed.push({
        docId: id,
        action: "renamed",
        title: current.content,
        hpath: current.hpath || current.path,
        fromTitle: before.content,
        // 标题/路径操作若同步刷新了 updated 就用文档时间，否则回落到检测时刻
        at: current.updated !== before.updated
          ? parseSiyuanTime(current.updated) ?? now
          : now,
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
        at: current.updated !== before.updated
          ? parseSiyuanTime(current.updated) ?? now
          : now,
      })
      continue
    }
    if (current.updated !== before.updated) {
      changed.push({
        docId: id,
        action: "modified",
        title: current.content,
        hpath: current.hpath || current.path,
        at: parseSiyuanTime(current.updated) ?? now,
      })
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

  const totalChanged = created.length + changed.length + missingCount + confirmedMissing.length
  if (isBulkDocChange(previous.size, next.size, totalChanged)) {
    return { events: [], previous: next, pendingDeletions: new Map() }
  }

  const deleted: DocActivity[] = confirmedMissing.map(([id, before]) => ({
    docId: id,
    action: "deleted",
    title: before.content,
    hpath: before.hpath || before.path,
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

/** 本地自然日键（`YYYY-MM-DD`），用于跨日清空动态日志 */
export function localDayKey(at: number): string {
  const date = new Date(at)
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${date.getFullYear()}-${month}-${day}`
}

/** 为状态机事件分配唯一 eventId，供列表 key 与持久化使用 */
export function assignActivityEventIds(
  events: readonly DocActivity[],
  startSeq: number,
  stamp: number = Date.now(),
): { records: ActivityRecord[]; nextSeq: number } {
  let seq = Number.isFinite(startSeq) ? Math.max(0, Math.trunc(startSeq)) : 0
  const records = events.map(event => ({
    ...event,
    eventId: `evt-${stamp.toString(36)}-${(++seq).toString(36)}`,
  }))
  return { records, nextSeq: seq }
}

const ACTIVITY_ACTIONS: ReadonlySet<string> = new Set([
  "created",
  "deleted",
  "moved",
  "renamed",
  "modified",
])

function sortActivityNewestFirst(records: readonly ActivityRecord[]): ActivityRecord[] {
  return [...records].sort((a, b) => b.at - a.at)
}

/** 活动日志与归档使用的本地日期键格式（YYYY-MM-DD） */
export function isActivityDayKey(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
}

function compareActivityDaysDesc(a: string, b: string): number {
  return a < b ? 1 : a > b ? -1 : 0
}

function toActivityRecord(value: unknown): ActivityRecord | null {
  if (!value || typeof value !== "object") return null
  const raw = value as Record<string, unknown>
  const eventId = typeof raw.eventId === "string" ? raw.eventId : ""
  const docId = typeof raw.docId === "string" ? raw.docId : ""
  const action = raw.action
  const at = typeof raw.at === "number" && Number.isFinite(raw.at) ? raw.at : null
  if (!eventId || !docId || typeof action !== "string" || !ACTIVITY_ACTIONS.has(action) || at === null) {
    return null
  }
  const record: ActivityRecord = {
    eventId,
    docId,
    action: action as DocActivityAction,
    title: typeof raw.title === "string" ? raw.title : "",
    at,
  }
  if (typeof raw.hpath === "string" && raw.hpath) record.hpath = raw.hpath
  if (typeof raw.fromTitle === "string") record.fromTitle = raw.fromTitle
  if (typeof raw.fromPath === "string") record.fromPath = raw.fromPath
  if (typeof raw.toPath === "string") record.toPath = raw.toPath
  if (typeof raw.detailId === "string" && raw.detailId) record.detailId = raw.detailId
  return record
}

/** 校验持久化日志：仅接受当天、结构合法的记录，按时间倒序后最多保留最新 max 条 */
export function normalizeActivityLog(
  raw: unknown,
  todayKey: string,
  max: number = MAX_ACTIVITY_ITEMS,
): StatusBarActivityLog {
  if (!raw || typeof raw !== "object") return { day: todayKey, events: [] }
  const value = raw as { day?: unknown; events?: unknown }
  if (value.day !== todayKey || !Array.isArray(value.events)) {
    return { day: todayKey, events: [] }
  }
  const limit = Math.max(0, Math.trunc(max))
  if (limit === 0) return { day: todayKey, events: [] }
  const seen = new Set<string>()
  const events: ActivityRecord[] = []
  for (const candidate of value.events) {
    const record = toActivityRecord(candidate)
    if (!record || seen.has(record.eventId)) continue
    seen.add(record.eventId)
    events.push(record)
  }
  return { day: todayKey, events: sortActivityNewestFirst(events).slice(0, limit) }
}

/**
 * 事件日志合并：新事件按时间倒序插入，保留同文档的不同动作；
 * 仅将紧邻的同一文档 `modified` 合并为最新一条，避免连续编辑刷屏。
 */
export function mergeActivityLog(
  list: readonly ActivityRecord[],
  incoming: readonly ActivityRecord[],
  max: number = MAX_ACTIVITY_ITEMS,
): ActivityRecord[] {
  const limit = Math.max(0, Math.trunc(max))
  if (limit === 0) return []
  const deduped = new Map<string, ActivityRecord>()
  for (const record of list) deduped.set(record.eventId, record)
  for (const record of incoming) deduped.set(record.eventId, record)
  const sorted = sortActivityNewestFirst([...deduped.values()])
  const merged: ActivityRecord[] = []
  for (const record of sorted) {
    const newer = merged[merged.length - 1]
    if (
      newer
      && record.action === "modified"
      && newer.action === "modified"
      && newer.docId === record.docId
    ) {
      // 相邻的同一文档 modified 只保留较新一条（排序后 newer.at >= record.at）
      continue
    }
    merged.push(record)
    if (merged.length >= limit) break
  }
  return merged
}

/** 校验历史活动日志：逐日归一、合并重复日期，返回按日期倒序的归档列表 */
export function normalizeActivityHistory(
  raw: unknown,
  max: number = MAX_ACTIVITY_ITEMS,
): StatusBarActivityLog[] {
  if (!Array.isArray(raw)) return []
  const limit = Math.max(0, Math.trunc(max))
  if (limit === 0) return []
  const byDay = new Map<string, ActivityRecord[]>()
  for (const candidate of raw) {
    if (!candidate || typeof candidate !== "object") continue
    const { day, events } = candidate as { day?: unknown, events?: unknown }
    if (!isActivityDayKey(day) || !Array.isArray(events)) continue
    const normalized = normalizeActivityLog({ day, events }, day, limit)
    if (!normalized.events.length) continue
    const existing = byDay.get(day)
    byDay.set(day, existing ? mergeActivityLog(existing, normalized.events, limit) : normalized.events)
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => compareActivityDaysDesc(a, b))
    .map(([day, events]) => ({ day, events }))
}

/** 归档某一天的活动日志：同日已有归档时按事件 ID 合并，不覆盖历史事件 */
export function upsertActivityHistoryDay(
  history: readonly StatusBarActivityLog[],
  log: StatusBarActivityLog,
  max: number = MAX_ACTIVITY_ITEMS,
): StatusBarActivityLog[] {
  if (!isActivityDayKey(log.day)) return history.slice()
  const normalized = normalizeActivityLog(log, log.day, max)
  const rest = history.filter(item => item.day !== log.day)
  if (!normalized.events.length) return rest
  const existing = history.find(item => item.day === log.day)
  const events = existing
    ? mergeActivityLog(existing.events, normalized.events, max)
    : normalized.events
  return [...rest, { day: log.day, events }]
    .sort((a, b) => compareActivityDaysDesc(a.day, b.day))
}

export interface DocDeletionVerification {
  events: DocActivity[]
  /** 复核发现仍存在（或无法确认）的文档，交回待确认队列避免下次误报「新增」 */
  restored: Map<string, DocSnapshotItem>
}

/**
 * 删除事件二次复核：SQL 索引可能滞后，确认「快照缺席」后再问一次文件树。
 * `exists` 返回 true 或抛错时都不提示删除（宁可不提示也不误报），并把旧条目放回待确认队列。
 */
export async function verifyDocDeletions(
  events: readonly DocActivity[],
  pendingBefore: ReadonlyMap<string, DocSnapshotItem>,
  exists: (id: string) => Promise<boolean>,
  onError?: (id: string, error: unknown) => void,
): Promise<DocDeletionVerification> {
  const deletions = events.filter(event => event.action === "deleted")
  if (!deletions.length) return { events: events.slice(), restored: new Map() }

  const suppressed = new Set<string>()
  const restored = new Map<string, DocSnapshotItem>()
  await Promise.all(deletions.map(async (event) => {
    let stillExists = true
    try {
      stillExists = await exists(event.docId)
    } catch (error) {
      onError?.(event.docId, error)
      stillExists = true
    }
    if (!stillExists) return
    suppressed.add(event.docId)
    const item = pendingBefore.get(event.docId)
    if (item) restored.set(event.docId, item)
  }))

  if (!suppressed.size) return { events: events.slice(), restored }
  return {
    events: events.filter(event => !(event.action === "deleted" && suppressed.has(event.docId))),
    restored,
  }
}

/** ws-main 里可能代表文档树结构变化的命令；只作为触发信号，不直接信任其数据 */
export const ACTIVITY_REFRESH_COMMANDS: ReadonlySet<string> = new Set([
  "rename",
  "removeDoc",
  "moveDoc",
  "create",
  "syncMergeResult",
  "reloaddoc",
])

export function shouldRefreshActivityForMessage(message: unknown): boolean {
  if (!message || typeof message !== "object") return false
  const cmd = (message as { cmd?: unknown }).cmd
  return typeof cmd === "string" && ACTIVITY_REFRESH_COMMANDS.has(cmd)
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

export function formatActivityTime(at: number, now: number = Date.now()): string {
  const date = new Date(at)
  const current = new Date(now)
  const hours = String(date.getHours()).padStart(2, "0")
  const minutes = String(date.getMinutes()).padStart(2, "0")
  const time = `${hours}:${minutes}`
  const sameDay = date.getFullYear() === current.getFullYear()
    && date.getMonth() === current.getMonth()
    && date.getDate() === current.getDate()
  if (sameDay) return time
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  if (date.getFullYear() !== current.getFullYear()) {
    return `${date.getFullYear()}-${month}-${day} ${time}`
  }
  return `${month}-${day} ${time}`
}
