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
  ActivityRecord,
  ActivityTagVariant,
  DocActivity,
  DocActivityAction,
  StatusBarActivityLog,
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
import { TimerRegistry } from "@/utils/timerRegistry"
import {
  ACTIVITY_INITIAL_DELAY_MS,
  ACTIVITY_INTERVAL_MS,
  ACTIVITY_RECONCILE_INTERVAL_MS,
  ACTIVITY_REFRESH_DEBOUNCE_MS,
  ACTIVITY_TOAST_DETAIL_LIMIT,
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
  localDayKey,
  maxUpdatedOfSnapshot,
  mergeActivityLog,
  mergeChangedDocs,
  normalizeActivityLog,
  planDocSnapshotRefresh,
  shouldRefreshActivityForMessage,
  verifyDocDeletions,
} from "../utils/activity"
import { interpolate, type StatusBarI18n } from "./useStatusBar"

export interface ActivityRow {
  key: string
  action: DocActivityAction
  time: string
  label: string
  description: string
  hpath?: string
  tagVariant: ActivityTagVariant
}

interface NextSnapshot {
  snapshot: Map<string, DocSnapshotItem>
  full: boolean
}

export function useDocActivity(
  plugin: Plugin,
  i18n: StatusBarI18n = {},
  storage?: StatusBarStorage,
) {
  const t = (key: string): string => i18n[key] ?? ""

  const activities = ref<ActivityRecord[]>([])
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

  function ensureStorageLoaded(): Promise<void> {
    if (storageReady) return storageReady
    storageReady = (async () => {
      const today = localDayKey(Date.now())
      activeDay = today
      if (!storage) return
      try {
        const stored = await storage.activity.loadOrDefault()
        const normalized = normalizeActivityLog(stored, today)
        activities.value = normalized.events
        if (stored.day !== today) persistActivityLog(normalized)
      } catch (error) {
        console.warn("[statusBar] 读取今日活动日志失败:", error)
      }
    })()
    return storageReady
  }

  /** 跨本地自然日清空已加载的日志与持久化文件 */
  function ensureCurrentLogDay(): void {
    const today = localDayKey(Date.now())
    if (!activeDay) activeDay = today
    if (activeDay === today) return
    activeDay = today
    if (activities.value.length > 0) activities.value = []
    persistActivityLog({ day: today, events: [] })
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

  const rows = computed<ActivityRow[]>(() =>
    activities.value.map(activity => ({
      key: activity.eventId,
      action: activity.action,
      time: formatActivityTime(activity.at),
      label: actionLabel(activity.action),
      description: describe(activity),
      hpath: activity.hpath,
      tagVariant: DOC_ACTIVITY_ACTION_META[activity.action].tagVariant,
    })),
  )

  function applyEvents(events: DocActivity[]): void {
    if (!events.length) return
    ensureCurrentLogDay()
    const { records, nextSeq } = assignActivityEventIds(events, eventSeq)
    eventSeq = nextSeq
    activities.value = mergeActivityLog(activities.value, records, MAX_ACTIVITY_ITEMS)
    persistActivityLog({ day: activeDay, events: activities.value })
    pushStructuralToast(events)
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
      ensureCurrentLogDay()

      const wasSkipPoll = skipPolls > 0
      const next = await fetchNextSnapshot()
      queryFailed.value = false
      if (disposed || !next) return

      if (wasSkipPoll) {
        previous = next.snapshot
        pendingDeletions = new Map()
        forceFull = false
        lastFullAt = Date.now()
        return
      }

      const pendingBefore = pendingDeletions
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
      applyEvents(verified.events)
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
    toastMessages,
    queryFailed,
    handleToastUpdate,
  }
}
