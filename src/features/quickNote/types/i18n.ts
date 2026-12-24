/**
 * 速记功能 — i18n 键清单与类型化取值
 *
 * 沿用 `docAnalysis/types/i18n.ts` 的既有范式：常量键数组是唯一清单，
 * 键字面量类型与「缺键补空串」的兜底都由它派生。拼错键即编译失败；
 * 清单与分片的一致性由 `i18n.spec.ts` 锁定。
 */
import type { Plugin } from "siyuan"

/** 命名空间内全部 i18n 键（与 src/i18n/{zh_CN,en_US}/quickNote.json 一一对应） */
export const QUICK_NOTE_I18N_KEYS = [
  "title",
  "description",
  "autoOpen",
  "position",
  "positionCenter",
  "positionTop",
  "positionBottom",
  "positionLeft",
  "positionRight",
  "minimize",
  "restore",
  "close",
  "resize",
  "markDone",
  "markPending",
  "deleteConfirm",
  "delete",
  "edit",
  "save",
  "saveFailed",
  "cancel",
  "add",
  "polish",
  "polishFailed",
  "polishNoApiKey",
  "todayFocus",
  "todayFocusEmpty",
  "focusMore",
  "formExpand",
  "formCollapse",
  "showMore",
  "showLess",
  "todoEmpty",
  "inspEmptyTag",
  "clearFilter",
  "filterByTag",
  "loading",
  "loadFailed",
  "retry",
  "tabTodo",
  "tabInspiration",
  "tabProject",
  "tabReview",
  "todoPlaceholder",
  "dueDate",
  "priority",
  "priorityUrgent",
  "priorityHigh",
  "priorityMedium",
  "priorityLow",
  "status",
  "statusActive",
  "statusCompleted",
  "statusBlocked",
  "linkProject",
  "noProject",
  "rolloverToTomorrow",
  "rolloverCount",
  "groupToday",
  "groupTomorrow",
  "groupWeek",
  "groupFuture",
  "done",
  "createdAt",
  "inspPlaceholder",
  "inspContentPlaceholder",
  "inspEmpty",
  "tagsPlaceholder",
  "allTags",
  "projNamePlaceholder",
  "currentStep",
  "nextStep",
  "blockerLabel",
  "blockerPlaceholder",
  "addProject",
  "projectEmpty",
  "currentStepPlaceholder",
  "nextStepPlaceholder",
  "showTodos",
  "hideTodos",
  "reviewThisWeek",
  "reviewLastWeek",
  "reviewWeeksAgo",
  "reviewPrevWeek",
  "reviewNextWeek",
  "statCompleted",
  "statVsLast",
  "statAvgDaily",
  "trendFlat",
  "blockersCurrent",
  "priorityChartTitle",
  "effortChartTitle",
  "blockSummaryTitle",
  "blockEmpty",
  "noData",
  "logTodoAdd",
  "logTodoUpdate",
  "logInspirationAdd",
  "logInspirationUpdate",
  "logProjectAdd",
  "logProjectUpdate",
] as const

/** i18n 键字面量类型 */
export type QuickNoteI18nKey = (typeof QUICK_NOTE_I18N_KEYS)[number]

/** 速记文案：值恒为 string（键缺失时为空串，UI 自然降级而非渲染 undefined/键名） */
export type QuickNoteI18n = Record<QuickNoteI18nKey, string>

/**
 * 从插件实例读取本模块文案：仅取白名单键，缺失键补空串。
 * i18n 是文案唯一数据源，不回退硬编码中文（见 AGENTS_I18N.md 强制规则）。
 */
export function getQuickNoteI18n(plugin: Plugin): QuickNoteI18n {
  const shard = (plugin.i18n as Record<string, unknown> | undefined)?.quickNote as
    | Partial<QuickNoteI18n>
    | undefined
  const result = {} as QuickNoteI18n
  for (const key of QUICK_NOTE_I18N_KEYS) {
    result[key] = shard?.[key] ?? ""
  }
  return result
}
