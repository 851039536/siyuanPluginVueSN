/**
 * 状态栏「文档动态」：周期性全量文档快照 diff，产出新增/删除/移动/重命名/修改五类事件。
 *
 * 事实源仍为 SQL 全量快照；ws-main 的结构类命令（rename/removeDoc/moveDoc 等）
 * 只作为即时刷新触发器，不依赖其载荷。本窗口自己的 transactions 可能被 ExcludeSelf
 * 排除，因此保留 30 秒轮询兜底，不做纯事件驱动。
 *
 * 快照必须经 `fetchDocSnapshot` 全量分页获取：思源 SQL API 对未写 LIMIT 的查询默认截断
 * （search.limit，默认 64），截断结果参与 diff 会把缺席文档误报成「删除」。
 * 仅会话内存态；结构变更聚合为一条底部 Toast，普通修改只进动态列表。
 */
import type { ToastMessageOptionsPublic } from "@/components/Toast.vue"
import type { IWebSocketData, Plugin } from "siyuan"
import type {
  ActivityTagVariant,
  DocActivity,
  DocActivityAction,
} from "../types"
import type { DocSnapshotItem } from "../utils/activity"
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
  ACTIVITY_REFRESH_DEBOUNCE_MS,
  DOC_ACTIVITY_ACTION_META,
  MAX_ACTIVITY_ITEMS,
  STRUCTURAL_ACTIVITY_ACTIONS,
} from "../types"
import {
  advanceDocSnapshot,
  countStructuralActivities,
  fetchDocSnapshot,
  formatActivityTime,
  mergeDocActivities,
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
  tagVariant: ActivityTagVariant
}

export function useDocActivity(plugin: Plugin, i18n: StatusBarI18n = {}) {
  const t = (key: string): string => i18n[key] ?? ""

  const activities = ref<DocActivity[]>([])
  const toastMessages = ref<ToastMessageOptionsPublic[]>([])
  const timerRegistry = new TimerRegistry()

  /** null 表示尚未建立基线：首次快照只记录，不产出事件 */
  let previous: Map<string, DocSnapshotItem> | null = null
  /** 上一轮完整快照中缺席、等待下一轮确认的文档（避免索引瞬时抖动误报删除） */
  let pendingDeletions = new Map<string, DocSnapshotItem>()
  let polling = false
  let toastSeq = 0
  let disposed = false
  let refreshTimer: TimerHandle | null = null
  /** 笔记本开关会让整本文档从索引批量出现/消失，跳过随后两轮 diff 并重建基线 */
  let skipPolls = 0

  const handleNotebookToggle = (): void => {
    skipPolls = 2
  }

  function scheduleRefresh(): void {
    // 笔记本开关后的两轮基线重建期间不接受事件触发，避免快速触发把跳过的轮数提前耗尽
    if (disposed || refreshTimer !== null || skipPolls > 0) return
    refreshTimer = timerRegistry.setTimeout(() => {
      refreshTimer = null
      void poll()
    }, ACTIVITY_REFRESH_DEBOUNCE_MS)
  }

  function handleKernelMessage(event: CustomEvent<IWebSocketData>): void {
    if (shouldRefreshActivityForMessage(event.detail)) scheduleRefresh()
  }

  function handleSyncEnd(): void {
    scheduleRefresh()
  }

  function handleVisibilityChange(): void {
    if (typeof document !== "undefined" && document.visibilityState === "visible") {
      scheduleRefresh()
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
      key: activity.docId,
      action: activity.action,
      time: formatActivityTime(activity.at),
      label: actionLabel(activity.action),
      description: describe(activity),
      tagVariant: DOC_ACTIVITY_ACTION_META[activity.action].tagVariant,
    })),
  )

  function applyEvents(events: DocActivity[]): void {
    if (!events.length) return
    activities.value = mergeDocActivities(activities.value, events, MAX_ACTIVITY_ITEMS)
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

    toastMessages.value = [{
      id: ++toastSeq,
      severity: "info",
      summary: parts.join(" · "),
      life: 4000,
      closable: true,
    }]
  }

  async function poll(): Promise<void> {
    if (polling || disposed) return
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return

    polling = true
    try {
      const next = await fetchDocSnapshot(stmt => sqlWithMeta(stmt))
      if (disposed) return
      if (skipPolls > 0) {
        skipPolls--
        previous = next
        pendingDeletions = new Map()
        return
      }
      const pendingBefore = pendingDeletions
      const advanced = advanceDocSnapshot(previous, pendingBefore, next)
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
      applyEvents(verified.events)
    } catch (error) {
      // 查询失败/结果被截断时保持旧基线与待确认队列，绝不能把不完整结果当成「全部删除」
      console.warn("[statusBar] 文档动态查询失败:", error)
    } finally {
      polling = false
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
    handleToastUpdate,
  }
}
