/**
 * 状态栏「文档动态」：周期性全量文档快照 diff，产出新增/删除/移动/重命名/修改五类事件。
 *
 * 数据源选择 SQL 快照而非 ws-main：文件树通道（create/rename/removeDoc）不会转发给插件，
 * 且本窗口自己的 transactions 被 ExcludeSelf 排除，快照 diff 是唯一能覆盖本地操作的方式。
 *
 * 快照必须经 `fetchDocSnapshot` 全量分页获取：思源 SQL API 对未写 LIMIT 的查询默认截断
 * （search.limit，默认 64），截断结果参与 diff 会把缺席文档误报成「删除」。
 * 仅会话内存态；结构变更聚合为一条底部 Toast，普通修改只进动态列表。
 */
import type { ToastMessageOptionsPublic } from "@/components/Toast.vue"
import type { Plugin } from "siyuan"
import type {
  ActivityTagVariant,
  DocActivity,
  DocActivityAction,
} from "../types"
import type { DocSnapshotItem } from "../utils/activity"
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
} from "vue"
import { sqlWithMeta } from "@/api"
import { TimerRegistry } from "@/utils/timerRegistry"
import {
  ACTIVITY_INITIAL_DELAY_MS,
  ACTIVITY_INTERVAL_MS,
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
  const t = (key: string, fallback: string): string => i18n[key] || fallback

  const activities = ref<DocActivity[]>([])
  const toastMessages = ref<ToastMessageOptionsPublic[]>([])
  const timerRegistry = new TimerRegistry()

  /** null 表示尚未建立基线：首次快照只记录，不产出事件 */
  let previous: Map<string, DocSnapshotItem> | null = null
  /** 上一轮完整快照中缺席、等待下一轮确认的文档（避免索引瞬时抖动误报删除） */
  let pendingDeletions = new Map<string, DocSnapshotItem>()
  let polling = false
  let toastSeq = 0
  /** 笔记本开关会让整本文档从索引批量出现/消失，跳过随后两轮 diff 并重建基线 */
  let skipPolls = 0

  const handleNotebookToggle = (): void => {
    skipPolls = 2
  }

  function actionLabel(action: DocActivityAction): string {
    const meta = DOC_ACTIVITY_ACTION_META[action]
    return t(meta.labelKey, meta.labelFallback)
  }

  function describe(activity: DocActivity): string {
    switch (activity.action) {
      case "moved":
        return interpolate(t("activityPathArrow", "{from} → {to}"), {
          from: activity.fromPath || "?",
          to: activity.toPath || "?",
        })
      case "renamed":
        return interpolate(t("activityPathArrow", "{from} → {to}"), {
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
      if (!meta.count) continue
      parts.push(interpolate(t(meta.count.key, meta.count.fallback), { count: counts[action] }))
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
    if (polling) return
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return

    polling = true
    try {
      const next = await fetchDocSnapshot(stmt => sqlWithMeta(stmt))
      if (skipPolls > 0) {
        skipPolls--
        previous = next
        pendingDeletions = new Map()
        return
      }
      const advanced = advanceDocSnapshot(previous, pendingDeletions, next)
      previous = advanced.previous
      pendingDeletions = advanced.pendingDeletions
      applyEvents(advanced.events)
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
    timerRegistry.setTimeout(() => {
      void poll()
    }, ACTIVITY_INITIAL_DELAY_MS)
    timerRegistry.setInterval(() => {
      void poll()
    }, ACTIVITY_INTERVAL_MS)
  })

  onBeforeUnmount(() => {
    plugin.eventBus.off("opened-notebook", handleNotebookToggle)
    plugin.eventBus.off("closed-notebook", handleNotebookToggle)
    timerRegistry.clearAll()
  })

  return {
    rows,
    toastMessages,
    handleToastUpdate,
  }
}
