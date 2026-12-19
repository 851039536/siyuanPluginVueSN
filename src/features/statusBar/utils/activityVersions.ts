/**
 * 「今日活动」改动正文的纯函数层。
 *
 * 关键约束：空文档与“没有抓到”是两种状态；详情只引用按文档、版本校验过的正文。
 * 正文总量有上限，淘汰正文时保留活动行并把对应详情标为已清理。
 */
import type {
  ActivityChangeDetail,
  ActivityDetailState,
  ActivityTextVersion,
  ActivityVersionSource,
  ActivityVersionSide,
  StatusBarActivityVersionStore,
} from "../types"
import {
  ACTIVITY_VERSION_MAX_BYTES,
  ACTIVITY_VERSIONS_TOTAL_BYTES,
} from "../types"
import { isActivityDayKey } from "./activity"

export function emptyActivityVersionStore(day = ""): StatusBarActivityVersionStore {
  return { day, versions: [], details: [] }
}

export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length
}

/** 截到不超过 maxBytes 的完整 UTF-8 前缀；不会把代理对或中文字符切成半个 */
export function fitActivityVersionText(
  text: string,
  maxBytes: number = ACTIVITY_VERSION_MAX_BYTES,
): { text: string; complete: boolean } {
  const limit = Math.max(0, Math.trunc(maxBytes))
  const bytes = new TextEncoder().encode(text)
  if (bytes.length <= limit) return { text, complete: true }
  if (limit === 0) return { text: "", complete: false }
  const decoder = new TextDecoder("utf-8")
  const prefix = decoder.decode(bytes.slice(0, limit), { stream: true })
  return { text: prefix, complete: false }
}

export function activityVersionId(
  docId: string,
  source: ActivityVersionSource,
  revisionOrTime: string | number,
): string {
  return `${source}:${docId}:${String(revisionOrTime)}`
}

export function makeActivityTextVersion(input: {
  docId: string
  text: string
  capturedAt: number
  source: ActivityVersionSource
  revision?: string
}): ActivityTextVersion {
  const fitted = fitActivityVersionText(input.text)
  return {
    id: activityVersionId(
      input.docId,
      input.source,
      input.revision || input.capturedAt,
    ),
    docId: input.docId,
    text: fitted.text,
    capturedAt: input.capturedAt,
    source: input.source,
    complete: fitted.complete,
    ...(input.revision ? { revision: input.revision } : {}),
  }
}

const ACTIONS = new Set(["created", "deleted", "moved", "renamed", "modified"])
const SOURCES = new Set(["observed", "history"])
const MISSING_REASONS = new Set([
  "pending",
  "before-unavailable",
  "history-unavailable",
  "after-unavailable",
  "fetch-failed",
  "not-captured",
  "unsupported",
  "expired",
])
const STATES = new Set(["pending", "ready", "partial", "unavailable", "expired"])

function asFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

function parseVersion(value: unknown): ActivityTextVersion | null {
  if (!value || typeof value !== "object") return null
  const raw = value as Record<string, unknown>
  const id = typeof raw.id === "string" ? raw.id : ""
  const docId = typeof raw.docId === "string" ? raw.docId : ""
  const capturedAt = asFiniteNumber(raw.capturedAt)
  const source = typeof raw.source === "string" && SOURCES.has(raw.source) ? raw.source : null
  if (!id || !docId || capturedAt === null || !source || typeof raw.text !== "string") return null
  return {
    id,
    docId,
    capturedAt,
    source: source as ActivityVersionSource,
    text: raw.text,
    complete: raw.complete !== false,
    ...(typeof raw.revision === "string" && raw.revision ? { revision: raw.revision } : {}),
  }
}

function parseSide(value: unknown): ActivityVersionSide | null {
  if (!value || typeof value !== "object") return null
  const raw = value as Record<string, unknown>
  if (raw.kind === "empty") return { kind: "empty" }
  if (raw.kind === "version" && typeof raw.versionId === "string" && raw.versionId) {
    return { kind: "version", versionId: raw.versionId }
  }
  if (raw.kind === "missing") {
    const reason = typeof raw.reason === "string" && MISSING_REASONS.has(raw.reason)
      ? raw.reason
      : "not-captured"
    return { kind: "missing", reason: reason as NonNullable<ActivityVersionSide["reason"]> }
  }
  return null
}

function parseDetail(value: unknown): ActivityChangeDetail | null {
  if (!value || typeof value !== "object") return null
  const raw = value as Record<string, unknown>
  const detailId = typeof raw.detailId === "string" ? raw.detailId : ""
  const day = typeof raw.day === "string" ? raw.day : ""
  const docId = typeof raw.docId === "string" ? raw.docId : ""
  const action = typeof raw.action === "string" && ACTIONS.has(raw.action) ? raw.action : null
  const state = typeof raw.state === "string" && STATES.has(raw.state) ? raw.state : null
  const before = parseSide(raw.before)
  const after = parseSide(raw.after)
  if (!detailId || !day || !docId || !action || !state || !before || !after) return null
  const windowFrom = asFiniteNumber(raw.windowFrom)
  return {
    detailId,
    day,
    docId,
    action: action as ActivityChangeDetail["action"],
    state: state as ActivityDetailState,
    before,
    after,
    ...(windowFrom !== null ? { windowFrom } : {}),
    ...(typeof raw.beforeRevision === "string" && raw.beforeRevision
      ? { beforeRevision: raw.beforeRevision }
      : {}),
    ...(typeof raw.afterRevision === "string" && raw.afterRevision
      ? { afterRevision: raw.afterRevision }
      : {}),
  }
}

/** 恢复当天的详情；损坏项单独丢弃，不让一条坏记录拖垮整份活动 */
export function normalizeActivityVersionStore(
  raw: unknown,
  today: string,
): StatusBarActivityVersionStore {
  if (!raw || typeof raw !== "object") return emptyActivityVersionStore(today)
  const value = raw as { day?: unknown; versions?: unknown; details?: unknown }
  if (value.day !== today || !Array.isArray(value.versions) || !Array.isArray(value.details)) {
    return emptyActivityVersionStore(today)
  }
  const versions: ActivityTextVersion[] = []
  const versionIds = new Set<string>()
  for (const candidate of value.versions) {
    const version = parseVersion(candidate)
    if (!version || versionIds.has(version.id)) continue
    versionIds.add(version.id)
    versions.push(version)
  }
  const details: ActivityChangeDetail[] = []
  const detailIds = new Set<string>()
  for (const candidate of value.details) {
    const detail = parseDetail(candidate)
    if (!detail || detailIds.has(detail.detailId) || detail.day !== today) continue
    // 引用了被截坏/不存在的正文就明确降级，不能显示成空内容
    for (const key of ["before", "after"] as const) {
      const side = detail[key]
      if (side.kind === "version" && (!side.versionId || !versionIds.has(side.versionId))) {
        detail[key] = { kind: "missing", reason: "expired" }
      }
      if (detail[key].kind === "missing" && detail[key].reason === "pending") {
        // 重载后不存在原来的抓取任务：明确失败，不能永久停在加载中
        detail[key] = { kind: "missing", reason: "fetch-failed" }
      }
    }
    detail.state = deriveActivityDetailState(detail, detail.state === "expired")
    detailIds.add(detail.detailId)
    details.push(detail)
  }
  return pruneActivityVersionStore({ day: today, versions, details })
}

/** 校验历史正文归档：逐日归一并丢弃损坏/空日，返回按日期倒序的列表 */
export function normalizeActivityVersionHistory(
  raw: unknown,
): StatusBarActivityVersionStore[] {
  if (!Array.isArray(raw)) return []
  const byDay = new Map<string, StatusBarActivityVersionStore>()
  for (const candidate of raw) {
    if (!candidate || typeof candidate !== "object") continue
    const day = (candidate as { day?: unknown }).day
    if (!isActivityDayKey(day)) continue
    const normalized = normalizeActivityVersionStore(candidate, day)
    if (!normalized.versions.length && !normalized.details.length) continue
    byDay.set(day, normalized)
  }
  return [...byDay.values()].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0))
}

/** 归档某一天的正文版本与详情；同一日期已有归档时以新快照为准 */
export function upsertActivityVersionHistoryDay(
  days: readonly StatusBarActivityVersionStore[],
  store: StatusBarActivityVersionStore,
): StatusBarActivityVersionStore[] {
  if (!isActivityDayKey(store.day)) return days.slice()
  const normalized = normalizeActivityVersionStore(store, store.day)
  const rest = days.filter(item => item.day !== store.day)
  if (!normalized.versions.length && !normalized.details.length) return rest
  return [...rest, normalized].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0))
}

export function deriveActivityDetailState(
  detail: Pick<ActivityChangeDetail, "action" | "before" | "after">,
  expired = false,
): ActivityDetailState {
  if (expired) return "expired"
  const hasBefore = detail.before.kind === "version"
  const hasAfter = detail.after.kind === "version"
  if (detail.action === "created") return hasAfter ? "ready" : "unavailable"
  if (detail.action === "deleted") return hasBefore ? "ready" : "unavailable"
  if (detail.action === "modified") {
    if (hasBefore && hasAfter) return "ready"
    return hasBefore || hasAfter ? "partial" : "unavailable"
  }
  if (hasBefore && hasAfter) return "ready"
  return hasBefore || hasAfter ? "partial" : "unavailable"
}

export function createPendingActivityDetail(input: {
  detailId: string
  day: string
  docId: string
  action: ActivityChangeDetail["action"]
  windowFrom?: number
  beforeRevision?: string
  afterRevision?: string
}): ActivityChangeDetail {
  return {
    detailId: input.detailId,
    day: input.day,
    docId: input.docId,
    action: input.action,
    state: "pending",
    before: { kind: "missing", reason: "pending" },
    after: { kind: "missing", reason: "pending" },
    ...(input.windowFrom !== undefined ? { windowFrom: input.windowFrom } : {}),
    ...(input.beforeRevision ? { beforeRevision: input.beforeRevision } : {}),
    ...(input.afterRevision ? { afterRevision: input.afterRevision } : {}),
  }
}

/** 连续修改合并时沿用原段的起点与已确认的旧版本，不能把基线推进到最新 */
export function carryForwardActivityDetail(
  previous: ActivityChangeDetail | undefined,
  next: ActivityChangeDetail,
): ActivityChangeDetail {
  if (!previous || previous.action !== "modified" || next.action !== "modified") return next
  if (previous.state === "expired") return next
  return {
    ...next,
    before: previous.before.kind === "missing"
      ? next.before
      : { ...previous.before },
    windowFrom: previous.windowFrom ?? next.windowFrom,
    ...(previous.beforeRevision ? { beforeRevision: previous.beforeRevision } : {}),
  }
}

export function upsertActivityVersion(
  store: StatusBarActivityVersionStore,
  version: ActivityTextVersion,
): StatusBarActivityVersionStore {
  const versions = store.versions.filter(item => item.id !== version.id)
  versions.push(version)
  return { ...store, versions }
}

export function upsertActivityDetail(
  store: StatusBarActivityVersionStore,
  detail: ActivityChangeDetail,
): StatusBarActivityVersionStore {
  const details = store.details.filter(item => item.detailId !== detail.detailId)
  details.push(detail)
  return { ...store, details }
}

export function findActivityVersion(
  store: StatusBarActivityVersionStore,
  id: string | undefined,
): ActivityTextVersion | undefined {
  if (!id) return undefined
  return store.versions.find(version => version.id === id)
}

export function findActivityDetail(
  store: StatusBarActivityVersionStore,
  detailId: string,
): ActivityChangeDetail | undefined {
  return store.details.find(detail => detail.detailId === detailId)
}

/** 只认上一轮实际观察到的同一文档、同一 updated；没有就不猜 */
export function findObservedActivityBefore(
  store: StatusBarActivityVersionStore,
  docId: string,
  beforeRevision: string | undefined,
): ActivityTextVersion | undefined {
  if (!beforeRevision) return undefined
  return store.versions
    .filter(version => version.source === "observed"
      && version.docId === docId
      && version.revision === beforeRevision)
    .sort((a, b) => b.capturedAt - a.capturedAt)[0]
}

/**
 * 优先清理最旧条目的正文。引用了同一正文的新条目仍可用时保留正文本身；
 * 只有没有任何保留条目再引用它时才真正删除。
 */
export function pruneActivityVersionStore(
  store: StatusBarActivityVersionStore,
  maxBytes: number = ACTIVITY_VERSIONS_TOTAL_BYTES,
  protectDetailId?: string,
): StatusBarActivityVersionStore {
  const limit = Math.max(0, Math.trunc(maxBytes))
  const details = store.details.map(detail => ({ ...detail, before: { ...detail.before }, after: { ...detail.after } }))
  const referenced = new Map<string, number>()
  const referenceVersion = (versionId: string): void => {
    referenced.set(versionId, (referenced.get(versionId) ?? 0) + 1)
  }
  for (const detail of details) {
    if (detail.before.kind === "version" && detail.before.versionId) referenceVersion(detail.before.versionId)
    if (detail.after.kind === "version" && detail.after.versionId) referenceVersion(detail.after.versionId)
  }
  // 没有任何详情引用的历史正文已无用，直接回收，不计入预算也不能留着占空间
  const retained = (): ActivityTextVersion[] => store.versions.filter(version => referenced.has(version.id))
  const totalBytes = (): number => retained().reduce(
    (sum, version) => sum + utf8ByteLength(version.text),
    0,
  )
  if (totalBytes() <= limit) return { ...store, versions: retained(), details }

  const ordered = details
    .filter(detail => detail.before.kind === "version" || detail.after.kind === "version")
    .sort((a, b) => {
      if (a.detailId === protectDetailId) return 1
      if (b.detailId === protectDetailId) return -1
      return (a.windowFrom ?? 0) - (b.windowFrom ?? 0)
    })
  for (const detail of ordered) {
    if (totalBytes() <= limit) break
    for (const key of ["before", "after"] as const) {
      const side = detail[key]
      if (side.kind !== "version" || !side.versionId) continue
      const count = (referenced.get(side.versionId) ?? 1) - 1
      if (count <= 0) referenced.delete(side.versionId)
      else referenced.set(side.versionId, count)
      detail[key] = { kind: "missing", reason: "expired" }
    }
    detail.state = "expired"
  }
  const kept = retained()
  const stillOver = kept.some(version => utf8ByteLength(version.text) > limit && referenced.has(version.id))
  const versions = stillOver ? kept.filter(version => !referenced.has(version.id)) : kept
  if (stillOver) {
    for (const detail of details) {
      if (detail.state !== "expired") {
        detail.before = detail.before.kind === "version" ? { kind: "missing", reason: "expired" } : detail.before
        detail.after = detail.after.kind === "version" ? { kind: "missing", reason: "expired" } : detail.after
        detail.state = "expired"
      }
    }
  }
  return { ...store, versions, details }
}
