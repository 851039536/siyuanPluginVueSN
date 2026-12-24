/**
 * 状态栏「文档动态」：周期快照 diff，产出新增/删除/移动/重命名/修改五类事件。
 *
 * 事实源仍是 SQL 快照；ws-main 的结构类命令（rename/removeDoc/moveDoc 等）只作为
 * 即时全量对账触发器，不依赖其载荷。本窗口自己的 transactions 可能被 ExcludeSelf
 * 排除，因此保留 30 秒轮询兜底，不做纯事件驱动。
 *
 * 快照必须经 `fetchDocSnapshot` 全量分页获取：思源 SQL API 对未写 LIMIT 的查询默认截断
 * （search.limit，默认 64），截断结果参与 diff 会把缺席文档误报成「删除」。
 * 轮询用「探针（COUNT + MAX(updated)）+ 增量/全量回退」降开销，删除仍需两轮缺席确认
 * 并用 `checkBlockExist` 二次复核。今日事件日志持久化到 StatusBarStorage，跨日清空。
 */
import type { ToastMessageOptionsPublic } from "@/components/Toast.vue"
import type { IWebSocketData, Plugin } from "siyuan"
import type {
  ActivityChangeDetail,
  ActivityRecord,
  ActivityTagVariant,
  ActivityTextVersion,
  ActivityVersionSide,
  DocActivity,
  DocActivityAction,
  StatusBarActivityLog,
  StatusBarActivityVersionStore,
} from "../types"
import type { DocSnapshotItem } from "../utils/activity"
import type { StatusBarStorage } from "../types/storage"
import type { TimerHandle } from "@/utils/timerRegistry"
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
} from "vue"
import { checkBlockExist, sqlWithMeta } from "@/api"
import { reportOperation } from "@/utils/operationLog"
import { TimerRegistry } from "@/utils/timerRegistry"
import {
  ACTIVITY_INITIAL_DELAY_MS,
  ACTIVITY_INTERVAL_MS,
  ACTIVITY_RECONCILE_INTERVAL_MS,
  ACTIVITY_REFRESH_DEBOUNCE_MS,
  ACTIVITY_TOAST_DETAIL_LIMIT,
  ACTIVITY_VERSIONS_TOTAL_BYTES,
  DOC_ACTIVITY_ACTION_META,
  MAX_ACTIVITY_ITEMS,
  STRUCTURAL_ACTIVITY_ACTIONS,
} from "../types"
import {
  advanceDocSnapshot,
  assignActivityEventIds,
  countStructuralActivities,
  fetchChangedDocs,
  fetchDocSnapshot,
  fetchDocSnapshotProbe,
  formatActivityTime,
  isActivityDayKey,
  localDayKey,
  maxUpdatedOfSnapshot,
  mergeActivityLog,
  mergeChangedDocs,
  normalizeActivityHistory,
  normalizeActivityLog,
  planDocSnapshotRefresh,
  shouldRefreshActivityForMessage,
  upsertActivityHistoryDay,
  verifyDocDeletions,
} from "../utils/activity"
import { readActivityMarkdown } from "../utils/activityContent"
import { readHistoricalActivityText } from "../utils/activityHistory"
import {
  carryForwardActivityDetail,
  createPendingActivityDetail,
  deriveActivityDetailState,
  emptyActivityVersionStore,
  findActivityDetail,
  findObservedActivityBefore,
  makeActivityTextVersion,
  normalizeActivityVersionHistory,
  normalizeActivityVersionStore,
  pruneActivityVersionStore,
  upsertActivityDetail,
  upsertActivityVersion,
  upsertActivityVersionHistoryDay,
} from "../utils/activityVersions"
import { interpolate, type StatusBarI18n } from "./useStatusBar"

export interface ActivityRow {
  key: string
  /** 连续修改合并后仍稳定的详情键 */
  detailId: string
  action: DocActivityAction
  time: string
  label: string
  description: string
  /** 重命名/移动时独立保留旧值与新值，详情不靠解析箭头来拆分 */
  fromText?: string
  toText?: string
  hpath?: string
  tagVariant: ActivityTagVariant
}

/** 可按日期查看的历史活动：已衍生的行 + 该日期的正文版本引用 */
export interface ActivityHistoryDay {
  day: string
  rows: ActivityRow[]
  versionStore: StatusBarActivityVersionStore
}

interface NextSnapshot {
  snapshot: Map<string, DocSnapshotItem>
  full: boolean
}

interface ActivityCaptureContext {
  windowFrom: number
  beforeSnapshot: Map<string, DocSnapshotItem> | null
  afterSnapshot: Map<string, DocSnapshotItem>
}

export function useDocActivity(
  plugin: Plugin,
  i18n: StatusBarI18n = {},
  storage?: StatusBarStorage,
) {
  const t = (key: string): string => i18n[key] ?? ""

  const activities = ref<ActivityRecord[]>([])
  const versionStore = ref<StatusBarActivityVersionStore>(emptyActivityVersionStore())
  const activityHistory = ref<StatusBarActivityLog[]>([])
  const versionHistory = ref<StatusBarActivityVersionStore[]>([])
  const toastMessages = ref<ToastMessageOptionsPublic[]>([])
  const queryFailed = ref(false)
  const timerRegistry = new TimerRegistry()

  /** null 表示尚未建立基线：首次快照只记录，不产出事件 */
  let previous: Map<string, DocSnapshotItem> | null = null
  /** 上一轮完整快照中缺席、等待下一轮确认的文档（避免索引瞬时抖动误报删除） */
  let pendingDeletions = new Map<string, DocSnapshotItem>()
  let polling = false
  let disposed = false
  let refreshTimer: TimerHandle | null = null
  let refreshQueued = false
  let skipPolls = 0
  let forceFull = true
  let lastFullAt = 0
  let toastSeq = 0
  let eventSeq = 0
  let activeDay = ""
  let storageReady: Promise<void> | null = null
  let persistChain: Promise<void> = Promise.resolve()
  let historyPersistChain: Promise<void> = Promise.resolve()
  let versionStoreDirty = false
  let versionStoreWriting = false
  let detailCaptureSeq = 0
  let lastObservedAt = 0
  const detailGenerations = new Map<string, number>()

  function handleNotebookToggle(): void {
    skipPolls = 2
    forceFull = true
  }

  function persistActivityLog(log: StatusBarActivityLog): void {
    const target = storage
    if (!target) return
    const snapshot: StatusBarActivityLog = { day: log.day, events: log.events.slice() }
    persistChain = persistChain
      .then(async () => {
        const ok = await target.activity.save(snapshot)
        if (!ok) console.warn("[statusBar] 保存今日活动日志失败")
      })
      .catch((error) => {
        console.warn("[statusBar] 保存今日活动日志异常:", error)
      })
  }

  function snapshotVersionStore(value: StatusBarActivityVersionStore): StatusBarActivityVersionStore {
    return {
      day: value.day,
      versions: value.versions.map(version => ({ ...version })),
      details: value.details.map(detail => ({
        ...detail,
        before: { ...detail.before },
        after: { ...detail.after },
      })),
    }
  }

  function snapshotActivityLog(log: StatusBarActivityLog): StatusBarActivityLog {
    return { day: log.day, events: log.events.map(event => ({ ...event })) }
  }

  /**
   * 历史归档只在跨日归档/按日期删除时写入，不与当天事件的热路径互相覆盖。
   * 两个历史槽共用一条串行链，保证快照顺序与内存态一致。
   */
  function persistActivityHistory(): Promise<void> {
    const target = storage
    if (!target) return Promise.resolve()
    const logs = activityHistory.value.map(snapshotActivityLog)
    const versions = versionHistory.value.map(snapshotVersionStore)
    historyPersistChain = historyPersistChain
      .then(async () => {
        const logsSaved = await target.activityHistory.save(logs)
        const versionsSaved = await target.activityVersionsHistory.save(versions)
        if (!logsSaved) console.warn("[statusBar] 保存历史活动日志失败")
        if (!versionsSaved) console.warn("[statusBar] 保存历史活动正文版本失败")
      })
      .catch((error) => {
        console.warn("[statusBar] 保存历史活动记录异常:", error)
      })
    return historyPersistChain
  }

  async function archiveActivityDay(
    day: string,
    log: StatusBarActivityLog,
    versions: StatusBarActivityVersionStore,
  ): Promise<void> {
    let changed = false
    if (log.events.length) {
      activityHistory.value = upsertActivityHistoryDay(activityHistory.value, { day, events: log.events })
      changed = true
    }
    if (versions.versions.length || versions.details.length) {
      versionHistory.value = upsertActivityVersionHistoryDay(versionHistory.value, {
        ...versions,
        day,
      })
      changed = true
    }
    if (changed) await persistActivityHistory()
  }

  /**
   * 正文块较大，合并短时间内的多次更新；真正写盘仍串行。
   * 写盘失败不回滚内存态，下一次更新会再次尝试保存最新快照。
   */
  function persistActivityVersions(): void {
    const target = storage
    versionStoreDirty = true
    if (!target || versionStoreWriting) return
    versionStoreWriting = true
    void (async () => {
      try {
        while (versionStoreDirty) {
          versionStoreDirty = false
          const ok = await target.activityVersions.save(snapshotVersionStore(versionStore.value))
          if (!ok) console.warn("[statusBar] 保存改动正文版本失败")
        }
      } catch (error) {
        console.warn("[statusBar] 保存改动正文版本异常:", error)
      } finally {
        versionStoreWriting = false
      }
    })()
  }

  function commitVersionStore(next: StatusBarActivityVersionStore): void {
    versionStore.value = next
    persistActivityVersions()
  }

  function ensureStorageLoaded(): Promise<void> {
    if (storageReady) return storageReady
    storageReady = (async () => {
      const today = localDayKey(Date.now())
      activeDay = today
      if (!storage) return
      try {
        const storedHistory = await storage.activityHistory.loadOrDefault()
        activityHistory.value = normalizeActivityHistory(storedHistory)
      } catch (error) {
        console.warn("[statusBar] 读取历史活动日志失败:", error)
        activityHistory.value = []
      }
      try {
        const storedVersionHistory = await storage.activityVersionsHistory.loadOrDefault()
        versionHistory.value = normalizeActivityVersionHistory(storedVersionHistory)
      } catch (error) {
        console.warn("[statusBar] 读取历史活动正文版本失败:", error)
        versionHistory.value = []
      }

      let storedLog: StatusBarActivityLog = { day: "", events: [] }
      let storedVersions: StatusBarActivityVersionStore = emptyActivityVersionStore("")
      try {
        storedLog = await storage.activity.loadOrDefault()
      } catch (error) {
        console.warn("[statusBar] 读取今日活动日志失败:", error)
      }
      try {
        storedVersions = await storage.activityVersions.loadOrDefault()
      } catch (error) {
        console.warn("[statusBar] 读取改动正文版本失败:", error)
      }

      const logDay = isActivityDayKey(storedLog.day) ? storedLog.day : ""
      const versionDay = isActivityDayKey(storedVersions.day) ? storedVersions.day : ""
      const previousDay = logDay && logDay !== today
        ? logDay
        : versionDay && versionDay !== today
          ? versionDay
          : ""
      if (previousDay) {
        const oldLog = logDay === previousDay
          ? normalizeActivityLog(storedLog, previousDay)
          : { day: previousDay, events: [] }
        const oldVersions = versionDay === previousDay
          ? normalizeActivityVersionStore(storedVersions, previousDay)
          : emptyActivityVersionStore(previousDay)
        await archiveActivityDay(previousDay, oldLog, oldVersions)
      }

      activities.value = logDay === today ? normalizeActivityLog(storedLog, today).events : []
      versionStore.value = versionDay === today
        ? normalizeActivityVersionStore(storedVersions, today)
        : emptyActivityVersionStore(today)
      if (storedLog.day !== today) persistActivityLog({ day: today, events: [] })
      if (storedVersions.day !== today) persistActivityVersions()
    })()
    return storageReady
  }

  /** 跨本地自然日：先归档上一日的日志与正文版本，再清空当天活动槽 */
  async function ensureCurrentLogDay(): Promise<void> {
    const today = localDayKey(Date.now())
    if (!activeDay) activeDay = today
    if (activeDay === today) return
    const previousDay = activeDay
    await archiveActivityDay(
      previousDay,
      { day: previousDay, events: activities.value },
      snapshotVersionStore(versionStore.value),
    )
    activeDay = today
    activities.value = []
    persistActivityLog({ day: today, events: [] })
    commitVersionStore(emptyActivityVersionStore(today))
  }

  function scheduleRefresh(requireFull = false): void {
    // 笔记本开关后的两轮基线重建期间不接受事件触发，避免快速触发把跳过的轮数提前耗尽
    if (disposed || skipPolls > 0) return
    if (requireFull) forceFull = true
    if (refreshTimer !== null) return
    refreshTimer = timerRegistry.setTimeout(() => {
      refreshTimer = null
      if (polling) {
        refreshQueued = true
        return
      }
      void poll()
    }, ACTIVITY_REFRESH_DEBOUNCE_MS)
  }

  function handleKernelMessage(event: CustomEvent<IWebSocketData>): void {
    if (shouldRefreshActivityForMessage(event.detail)) scheduleRefresh(true)
  }

  function handleSyncEnd(): void {
    scheduleRefresh(true)
  }

  function handleVisibilityChange(): void {
    if (typeof document !== "undefined" && document.visibilityState === "visible") {
      scheduleRefresh(true)
    }
  }

  function actionLabel(action: DocActivityAction): string {
    const meta = DOC_ACTIVITY_ACTION_META[action]
    return t(meta.labelKey)
  }

  function describe(activity: DocActivity): string {
    switch (activity.action) {
      case "moved":
        return interpolate(t("activityPathArrow"), {
          from: activity.fromPath || "?",
          to: activity.toPath || "?",
        })
      case "renamed":
        return interpolate(t("activityPathArrow"), {
          from: activity.fromTitle || "?",
          to: activity.title || "?",
        })
      default:
        return activity.title || "?"
    }
  }

  function buildActivityRows(records: readonly ActivityRecord[]): ActivityRow[] {
    return records.map(activity => ({
      key: activity.eventId,
      detailId: activity.detailId || activity.eventId,
      action: activity.action,
      time: formatActivityTime(activity.at),
      label: actionLabel(activity.action),
      description: describe(activity),
      ...(activity.action === "moved"
        ? { fromText: activity.fromPath || "?", toText: activity.toPath || "?" }
        : {}),
      ...(activity.action === "renamed"
        ? { fromText: activity.fromTitle || "?", toText: activity.title || "?" }
        : {}),
      hpath: activity.hpath,
      tagVariant: DOC_ACTIVITY_ACTION_META[activity.action].tagVariant,
    }))
  }

  const rows = computed<ActivityRow[]>(() => buildActivityRows(activities.value))

  const historyDays = computed<ActivityHistoryDay[]>(() => {
    const stores = new Map(versionHistory.value.map(store => [store.day, store]))
    return activityHistory.value.map(log => ({
      day: log.day,
      rows: buildActivityRows(log.events),
      versionStore: stores.get(log.day) ?? emptyActivityVersionStore(log.day),
    }))
  })

  function captureIsCurrent(detailId: string, token: number): boolean {
    return !disposed && detailGenerations.get(detailId) === token
  }

  function missingSide(reason: NonNullable<ActivityVersionSide["reason"]>): ActivityVersionSide {
    return { kind: "missing", reason }
  }

  function commitCapturedSides(
    detailId: string,
    token: number,
    before: ActivityVersionSide,
    after: ActivityVersionSide,
    versions: ActivityTextVersion[],
    afterRevision?: string,
  ): void {
    if (!captureIsCurrent(detailId, token)) return
    let store = versionStore.value
    for (const version of versions) store = upsertActivityVersion(store, version)
    const existing = findActivityDetail(store, detailId)
    if (!existing) return
    const usable = (side: ActivityVersionSide): ActivityVersionSide => {
      if (side.kind !== "version") return side
      return store.versions.some(version => version.id === side.versionId)
        ? side
        : missingSide("expired")
    }
    const resolvedBefore = usable(existing.before.kind === "version" ? existing.before : before)
    const resolvedAfter = usable(existing.after.kind === "version" ? existing.after : after)
    const detail: ActivityChangeDetail = {
      ...existing,
      before: resolvedBefore,
      after: resolvedAfter,
      ...(afterRevision ? { afterRevision } : {}),
    }
    detail.state = deriveActivityDetailState(detail)
    store = upsertActivityDetail(store, detail)
    store = pruneActivityVersionStore(store, ACTIVITY_VERSIONS_TOTAL_BYTES, detailId)
    commitVersionStore(store)
  }

  async function captureActivityDetail(record: ActivityRecord, detailId: string, token: number): Promise<void> {
    const initial = findActivityDetail(versionStore.value, detailId)
    if (!initial || initial.state === "expired") return
    try {
      const versions: ActivityTextVersion[] = []
      let before: ActivityVersionSide = initial.before.kind !== "missing"
        ? initial.before
        : missingSide("pending")
      let after: ActivityVersionSide = initial.after.kind !== "missing"
        ? initial.after
        : missingSide("pending")
      let capturedRevision = initial.afterRevision

      if (initial.action === "created") before = { kind: "empty" }
      if (initial.action === "deleted") after = { kind: "empty" }

      if (after.kind === "missing" && initial.action !== "deleted") {
        const captured = await readActivityMarkdown(initial.docId)
        if (!captureIsCurrent(detailId, token)) return
        if (captured === null) {
          after = missingSide("fetch-failed")
        } else {
          const revision = captured.revision || initial.afterRevision
          capturedRevision = revision
          const version = makeActivityTextVersion({
            docId: initial.docId,
            text: captured.text,
            capturedAt: Date.now(),
            source: "observed",
            revision,
          })
          versions.push(version)
          after = { kind: "version", versionId: version.id }
        }
      }

      if (before.kind === "missing" && initial.action !== "created") {
        const cached = findObservedActivityBefore(
          versionStore.value,
          initial.docId,
          initial.beforeRevision,
        )
        if (cached) {
          before = { kind: "version", versionId: cached.id }
        } else {
          const historical = await readHistoricalActivityText(
            initial.docId,
            initial.windowFrom ?? record.at,
          )
          if (!captureIsCurrent(detailId, token)) return
          if (historical) {
            const version = makeActivityTextVersion({
              docId: initial.docId,
              text: historical.text,
              capturedAt: historical.capturedAt,
              source: "history",
            })
            versions.push(version)
            before = { kind: "version", versionId: version.id }
          } else {
            before = missingSide("history-unavailable")
          }
        }
      }

      commitCapturedSides(detailId, token, before, after, versions, capturedRevision)
    } catch (error) {
      console.warn("[statusBar] 抓取改动正文失败:", error)
      if (!captureIsCurrent(detailId, token)) return
      const current = findActivityDetail(versionStore.value, detailId)
      if (!current || current.state === "expired") return
      const failedBefore = current.before.kind === "missing"
        ? missingSide("fetch-failed")
        : current.before
      const failedAfter = current.after.kind === "missing"
        ? missingSide("fetch-failed")
        : current.after
      const failed: ActivityChangeDetail = {
        ...current,
        before: failedBefore,
        after: failedAfter,
      }
      failed.state = deriveActivityDetailState(failed)
      commitVersionStore(upsertActivityDetail(versionStore.value, failed))
    }
  }

  function startActivityCapture(record: ActivityRecord, detailId: string): void {
    const token = ++detailCaptureSeq
    detailGenerations.set(detailId, token)
    void captureActivityDetail(record, detailId, token)
  }

  function retryActivityDetail(detailId: string): void {
    const detail = findActivityDetail(versionStore.value, detailId)
    const record = activities.value.find(item => (item.detailId || item.eventId) === detailId)
    if (!detail || !record || detail.state === "pending" || detail.state === "expired") return
    const reset: ActivityChangeDetail = {
      ...detail,
      before: detail.before.kind === "missing" ? missingSide("pending") : { ...detail.before },
      after: detail.after.kind === "missing" ? missingSide("pending") : { ...detail.after },
      state: "pending",
    }
    commitVersionStore(upsertActivityDetail(versionStore.value, reset))
    startActivityCapture(record, detailId)
  }

  /** 永久历史由用户按日期主动删除：只清该日期的活动与正文版本引用 */
  function deleteActivityDay(day?: string | null): void {
    const target = day || activeDay
    if (!target) return
    // 显式清除操作按日期记一条；自动采集/轮询写入不在此处，也不记录任何文档标题或正文
    const logSpec = {
      module: "statusBar" as const,
      action: "activity.deleteDay",
      title: t("logActivityDelete") || "清除活动记录",
      target,
    }
    if (target === activeDay) {
      const removedEvents = activities.value.length
      const removedVersions = versionStore.value.versions.length
      activities.value = []
      detailGenerations.clear()
      persistActivityLog({ day: activeDay, events: [] })
      commitVersionStore(emptyActivityVersionStore(activeDay))
      if (removedEvents > 0 || removedVersions > 0) {
        reportOperation(logSpec, {
          outcome: "success",
          facts: [
            {
              label: t("logFactEventCount") || "记录数",
              value: String(removedEvents),
            },
            {
              label: t("logFactVersionCount") || "正文版本",
              value: String(removedVersions),
            },
          ],
        })
      }
      return
    }
    const removedLog = activityHistory.value.find(item => item.day === target)
    const removedVersionDay = versionHistory.value.find(item => item.day === target)
    const logs = activityHistory.value.filter(item => item.day !== target)
    const versions = versionHistory.value.filter(item => item.day !== target)
    if (logs.length === activityHistory.value.length && versions.length === versionHistory.value.length) return
    activityHistory.value = logs
    versionHistory.value = versions
    // 等历史槽的串行写入链落定后再记结果（失败仍按原逻辑告警，不阻断流程）
    void persistActivityHistory().then(() => {
      reportOperation(logSpec, {
        outcome: "success",
        facts: [
          {
            label: t("logFactEventCount") || "记录数",
            value: String(removedLog?.events.length ?? 0),
          },
          {
            label: t("logFactVersionCount") || "正文版本",
            value: String(removedVersionDay?.versions.length ?? 0),
          },
        ],
      })
    })
  }

  async function applyEvents(events: DocActivity[], context?: ActivityCaptureContext): Promise<void> {
    if (!events.length) return
    await ensureCurrentLogDay()
    const { records, nextSeq } = assignActivityEventIds(events, eventSeq)
    eventSeq = nextSeq
    const head = activities.value[0]
    for (const record of records) {
      if (record.action === "modified" && head?.action === "modified" && head.docId === record.docId) {
        // 与列表合并口径一致：连续修改沿用同一详情键，详情不会在下一轮“消失”
        record.detailId = head.detailId || head.eventId
      } else {
        record.detailId = record.eventId
      }
    }
    let store = versionStore.value
    for (const record of records) {
      const detailId = record.detailId || record.eventId
      let detail = createPendingActivityDetail({
        detailId,
        day: activeDay,
        docId: record.docId,
        action: record.action,
        windowFrom: context?.windowFrom,
        beforeRevision: context?.beforeSnapshot?.get(record.docId)?.updated,
        afterRevision: context?.afterSnapshot.get(record.docId)?.updated,
      })
      detail = carryForwardActivityDetail(findActivityDetail(store, detailId), detail)
      store = upsertActivityDetail(store, detail)
    }
    commitVersionStore(store)
    activities.value = mergeActivityLog(activities.value, records, MAX_ACTIVITY_ITEMS)
    persistActivityLog({ day: activeDay, events: activities.value })
    pushStructuralToast(events)
    for (const record of records) {
      startActivityCapture(record, record.detailId || record.eventId)
    }
  }

  /** 仅结构变更（新增/删除/移动/重命名）弹 Toast；修改持续发生时不打扰 */
  function pushStructuralToast(events: DocActivity[]): void {
    const counts = countStructuralActivities(events)
    const parts: string[] = []
    for (const action of STRUCTURAL_ACTIVITY_ACTIONS) {
      if (!counts[action]) continue
      const meta = DOC_ACTIVITY_ACTION_META[action]
      if (!meta.countKey) continue
      parts.push(interpolate(t(meta.countKey), { count: counts[action] }))
    }
    if (!parts.length) return

    const structural = STRUCTURAL_ACTIVITY_ACTIONS.flatMap(action =>
      events.filter(event => event.action === action))
    const shown = structural.slice(0, ACTIVITY_TOAST_DETAIL_LIMIT)
    const items = shown.map(event => interpolate(t("activityToastItem"), {
      action: actionLabel(event.action),
      title: event.title || "?",
    }))
    let detail = items.join(" · ")
    if (structural.length > shown.length) {
      detail += ` · ${interpolate(t("activityToastMore"), { count: structural.length - shown.length })}`
    }

    toastMessages.value = [{
      id: ++toastSeq,
      severity: "info",
      summary: parts.join(" · "),
      ...(detail ? { detail } : {}),
      life: 4000,
      closable: true,
    }]
  }

  /**
   * 取下一份文档状态：
   * - 跳过轮/全量条件 → 完整分页快照；
   * - 探针显示数量/最大更新时间未变 → null（不抓文档行）；
   * - 仅 updated 水位前进 → 只取变更文档；结果不完整或出现未知 ID 时退回全量。
   */
  async function fetchNextSnapshot(): Promise<NextSnapshot | null> {
    const query = (stmt: string) => sqlWithMeta(stmt)
    if (skipPolls > 0) {
      const snapshot = await fetchDocSnapshot(query)
      skipPolls--
      return { snapshot, full: true }
    }
    if (!previous) {
      return { snapshot: await fetchDocSnapshot(query), full: true }
    }

    const needsFull = forceFull
      || pendingDeletions.size > 0
      || Date.now() - lastFullAt >= ACTIVITY_RECONCILE_INTERVAL_MS
    if (needsFull) {
      return { snapshot: await fetchDocSnapshot(query), full: true }
    }

    const probe = await fetchDocSnapshotProbe(query)
    const mode = planDocSnapshotRefresh({
      forceFull,
      previous,
      probe,
      pendingDeletions: pendingDeletions.size,
      lastFullAt,
      now: Date.now(),
      reconcileIntervalMs: ACTIVITY_RECONCILE_INTERVAL_MS,
    })
    if (mode === "full") {
      return { snapshot: await fetchDocSnapshot(query), full: true }
    }
    if (mode === "skip") return null

    const watermark = maxUpdatedOfSnapshot(previous)
    const changed = await fetchChangedDocs(query, watermark)
    if (changed.reachedLimit) {
      return { snapshot: await fetchDocSnapshot(query), full: true }
    }
    const merged = mergeChangedDocs(previous, changed.rows, changed.pageSize)
    if (merged.fallback) {
      return { snapshot: await fetchDocSnapshot(query), full: true }
    }
    return { snapshot: merged.snapshot, full: false }
  }

  async function poll(): Promise<void> {
    if (polling || disposed) return
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return

    polling = true
    try {
      await ensureStorageLoaded()
      if (disposed) return
      await ensureCurrentLogDay()

      const wasSkipPoll = skipPolls > 0
      const next = await fetchNextSnapshot()
      queryFailed.value = false
      if (disposed || !next) return

      if (wasSkipPoll) {
        previous = next.snapshot
        pendingDeletions = new Map()
        forceFull = false
        lastFullAt = Date.now()
        lastObservedAt = Date.now()
        return
      }

      const pendingBefore = pendingDeletions
      const beforeSnapshot = previous
      const windowFrom = lastObservedAt || Date.now()
      const advanced = advanceDocSnapshot(previous, pendingBefore, next.snapshot)
      // SQL 索引滞后时，确认删除前再用文件树/块存在性复核；仍存在或无法确认则不提示
      const verified = await verifyDocDeletions(
        advanced.events,
        pendingBefore,
        id => checkBlockExist(id),
        (id, error) => console.warn("[statusBar] 删除确认失败，暂不提示:", id, error),
      )
      if (disposed) return
      for (const [id, item] of verified.restored) advanced.pendingDeletions.set(id, item)
      previous = advanced.previous
      pendingDeletions = advanced.pendingDeletions
      if (next.full) {
        forceFull = false
        lastFullAt = Date.now()
      }
      await applyEvents(verified.events, {
        windowFrom,
        beforeSnapshot,
        afterSnapshot: next.snapshot,
      })
      lastObservedAt = Date.now()
    } catch (error) {
      // 查询失败/结果被截断时保持旧基线与待确认队列，绝不能把不完整结果当成「全部删除」
      queryFailed.value = true
      console.warn("[statusBar] 文档动态查询失败:", error)
    } finally {
      polling = false
      if (refreshQueued && !disposed) {
        refreshQueued = false
        scheduleRefresh(true)
      }
    }
  }

  function handleToastUpdate(next: ToastMessageOptionsPublic[]): void {
    toastMessages.value = next
  }

  onMounted(() => {
    plugin.eventBus.on("opened-notebook", handleNotebookToggle)
    plugin.eventBus.on("closed-notebook", handleNotebookToggle)
    plugin.eventBus.on("ws-main", handleKernelMessage)
    plugin.eventBus.on("sync-end", handleSyncEnd)
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange)
    }
    timerRegistry.setTimeout(() => {
      void poll()
    }, ACTIVITY_INITIAL_DELAY_MS)
    timerRegistry.setInterval(() => {
      void poll()
    }, ACTIVITY_INTERVAL_MS)
  })

  onBeforeUnmount(() => {
    disposed = true
    plugin.eventBus.off("opened-notebook", handleNotebookToggle)
    plugin.eventBus.off("closed-notebook", handleNotebookToggle)
    plugin.eventBus.off("ws-main", handleKernelMessage)
    plugin.eventBus.off("sync-end", handleSyncEnd)
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", handleVisibilityChange)
    }
    timerRegistry.clear(refreshTimer)
    refreshTimer = null
    timerRegistry.clearAll()
  })

  return {
    rows,
    historyDays,
    versionStore,
    toastMessages,
    queryFailed,
    handleToastUpdate,
    retryDetail: retryActivityDetail,
    deleteActivityDay,
  }
}
