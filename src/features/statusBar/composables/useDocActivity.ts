/**
 * 状态栏「文档动态」：30 秒全量文档快照 diff，产出新增/删除/移动/重命名/修改五类事件。
 *
 * 数据源选择 SQL 快照而非 ws-main：文件树通道（create/rename/removeDoc）不会转发给插件，
 * 且本窗口自己的 transactions 被 ExcludeSelf 排除，快照 diff 是唯一能覆盖本地操作的方式。
 * 仅会话内存态；结构变更聚合为一条底部 Toast，普通修改只进动态列表。
 */
import type { ToastMessageOptionsPublic } from "@/components/Toast.vue"
import type { Plugin } from "siyuan"
import type { DocActivity, DocActivityAction } from "../types"
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
} from "vue"
import { sqlOrThrow } from "@/api"
import { TimerRegistry } from "@/utils/timerRegistry"
import {
  ACTIVITY_BULK_CHANGE_MIN,
  ACTIVITY_INITIAL_DELAY_MS,
  ACTIVITY_INTERVAL_MS,
  MAX_ACTIVITY_ITEMS,
} from "../types"
import { interpolate, type StatusBarI18n } from "./useStatusBar"

interface DocSnapshotItem {
  id: string
  content: string
  path: string
  hpath: string
  updated: string
}

export type ActivityTagVariant = "default" | "success" | "danger" | "info" | "warning"

export interface ActivityRow {
  key: string
  action: DocActivityAction
  time: string
  label: string
  description: string
  tagVariant: ActivityTagVariant
}

const DOC_SNAPSHOT_SQL = "SELECT id, content, path, hpath, updated FROM blocks WHERE type = 'd'"

const ACTION_VARIANT: Record<DocActivityAction, ActivityTagVariant> = {
  created: "success",
  deleted: "danger",
  moved: "info",
  renamed: "warning",
  modified: "default",
}

function formatTime(at: number): string {
  const date = new Date(at)
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
}

function toSnapshot(rows: any[]): Map<string, DocSnapshotItem> {
  const snapshot = new Map<string, DocSnapshotItem>()
  for (const row of rows) {
    const id = String(row?.id ?? "")
    if (!id) continue
    snapshot.set(id, {
      id,
      content: String(row.content ?? ""),
      path: String(row.path ?? ""),
      hpath: String(row.hpath ?? ""),
      updated: String(row.updated ?? ""),
    })
  }
  return snapshot
}

export function useDocActivity(plugin: Plugin, i18n: StatusBarI18n = {}) {
  const t = (key: string, fallback: string): string => i18n[key] || fallback

  const activities = ref<DocActivity[]>([])
  const toastMessages = ref<ToastMessageOptionsPublic[]>([])
  const timerRegistry = new TimerRegistry()

  /** null 表示尚未建立基线：首次快照只记录，不产出事件 */
  let previous: Map<string, DocSnapshotItem> | null = null
  let polling = false
  let toastSeq = 0
  /** 笔记本开关会让整本文档从索引批量出现/消失，跳过随后两轮 diff 并重建基线 */
  let skipPolls = 0

  const handleNotebookToggle = (): void => {
    skipPolls = 2
  }

  function actionLabel(action: DocActivityAction): string {
    switch (action) {
      case "created":
        return t("activityCreated", "Created")
      case "deleted":
        return t("activityDeleted", "Deleted")
      case "moved":
        return t("activityMoved", "Moved")
      case "renamed":
        return t("activityRenamed", "Renamed")
      default:
        return t("activityModified", "Modified")
    }
  }

  /** 状态栏 chip 用的紧凑标签：与其它监控项的纯文本数值风格保持一致 */
  function actionShortLabel(action: DocActivityAction): string {
    switch (action) {
      case "created":
        return t("activityShortCreated", "New")
      case "deleted":
        return t("activityShortDeleted", "Del")
      case "moved":
        return t("activityShortMoved", "Move")
      case "renamed":
        return t("activityShortRenamed", "Rename")
      default:
        return t("activityShortModified", "Edit")
    }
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
      time: formatTime(activity.at),
      label: actionLabel(activity.action),
      description: describe(activity),
      tagVariant: ACTION_VARIANT[activity.action],
    })),
  )

  const latestLabel = computed(() =>
    activities.value[0] ? actionShortLabel(activities.value[0].action) : "—",
  )

  const activityTip = computed(() => {
    if (!activities.value.length) return t("activityTipEmpty", "No document changes yet")
    const items = rows.value
      .slice(0, 3)
      .map(row => `${row.time} ${row.label} ${row.description}`)
      .join("\n")
    return interpolate(t("activityTip", "Recent changes:\n{items}"), { items })
  })

  function diffSnapshot(next: Map<string, DocSnapshotItem>): DocActivity[] {
    const prev = previous
    if (!prev) return []

    let createdCount = 0
    let deletedCount = 0
    for (const id of next.keys()) {
      if (!prev.has(id)) createdCount++
    }
    for (const id of prev.keys()) {
      if (!next.has(id)) deletedCount++
    }
    // 索引重建、笔记本开关、批量导入都会造成大规模增删，静默重置基线
    const baseline = Math.max(prev.size, next.size)
    if (createdCount + deletedCount > ACTIVITY_BULK_CHANGE_MIN
      && createdCount + deletedCount > baseline * 0.2) {
      return []
    }

    const events: DocActivity[] = []
    const now = Date.now()
    for (const [id, current] of next) {
      const before = prev.get(id)
      if (!before) {
        events.push({
          docId: id,
          action: "created",
          title: current.content,
          at: now,
        })
        continue
      }
      // 重命名优先于移动：标题变化时即使 path 同步变化也归为「重命名」
      if (current.content !== before.content) {
        events.push({
          docId: id,
          action: "renamed",
          title: current.content,
          fromTitle: before.content,
          at: now,
        })
        continue
      }
      if (current.path !== before.path) {
        events.push({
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
        events.push({
          docId: id,
          action: "modified",
          title: current.content,
          at: now,
        })
      }
    }
    for (const id of prev.keys()) {
      if (next.has(id)) continue
      const before = prev.get(id)
      if (!before) continue
      events.push({
        docId: id,
        action: "deleted",
        title: before.content,
        at: now,
      })
    }
    return events
  }

  function applyEvents(events: DocActivity[]): void {
    if (!events.length) return

    const list = [...activities.value]
    for (const event of events) {
      const existing = list.findIndex(item => item.docId === event.docId)
      if (existing >= 0) list.splice(existing, 1)
      list.unshift(event)
    }
    activities.value = list.slice(0, MAX_ACTIVITY_ITEMS)
    pushStructuralToast(events)
  }

  /** 仅结构变更（新增/删除/移动/重命名）弹 Toast；修改持续发生时不打扰 */
  function pushStructuralToast(events: DocActivity[]): void {
    const counts: Record<Exclude<DocActivityAction, "modified">, number> = {
      created: 0,
      deleted: 0,
      moved: 0,
      renamed: 0,
    }
    for (const event of events) {
      if (event.action !== "modified") counts[event.action]++
    }

    const parts: string[] = []
    if (counts.created) {
      parts.push(interpolate(t("activityCountCreated", "Created {count}"), { count: counts.created }))
    }
    if (counts.deleted) {
      parts.push(interpolate(t("activityCountDeleted", "Deleted {count}"), { count: counts.deleted }))
    }
    if (counts.moved) {
      parts.push(interpolate(t("activityCountMoved", "Moved {count}"), { count: counts.moved }))
    }
    if (counts.renamed) {
      parts.push(interpolate(t("activityCountRenamed", "Renamed {count}"), { count: counts.renamed }))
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
      const next = toSnapshot(await sqlOrThrow(DOC_SNAPSHOT_SQL))
      const skip = skipPolls > 0
      if (skip) skipPolls--
      const events = skip ? [] : diffSnapshot(next)
      previous = next
      applyEvents(events)
    } catch (error) {
      // 查询失败时保持旧基线，绝不能把失败当成「全部删除」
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
    activities,
    rows,
    latestLabel,
    activityTip,
    toastMessages,
    handleToastUpdate,
  }
}
