/**
 * 操作日志 Dock 页面 - 页面级类型与共享常量
 *
 * 日志数据模型、查询与清空语义统一由 `@/utils/operationLog` 提供；这里只放
 * 页面筛选枚举、展示元数据与文案接口，不重复定义记录结构。
 */
import type { IconKey } from "@/components/kit/icons"
import type {
  OperationLogOutcome,
  OperationLogTrigger,
} from "@/utils/operationLog"

/** 时间范围：按本地自然日边界计算，`all` 不附加起止时间。 */
export type TimeRangeKey = "today" | "7d" | "30d" | "all"

/** 结果筛选项（`all` 表示不限制）。 */
export type OutcomeFilter = "all" | OperationLogOutcome

/** 触发方式筛选项（`all` 表示不限制）。 */
export type TriggerFilter = "all" | OperationLogTrigger

export const ALL_FILTER = "all" as const
/** 清空动作的稳定动作代码（清空本身也会留下一条记录）。 */
export const CLEAR_LOG_ACTION = "log.clear" as const

export const TIME_RANGE_KEYS: readonly TimeRangeKey[] = ["today", "7d", "30d", "all"]
export const OUTCOME_KEYS: readonly OperationLogOutcome[] = ["success", "partial", "failed", "cancelled"]
export const TRIGGER_KEYS: readonly OperationLogTrigger[] = ["user", "background", "system"]

/** 每页条数候选；默认 20 条。 */
export const PAGE_SIZE_OPTIONS: readonly number[] = [20, 50, 100]
export const DEFAULT_PAGE_SIZE = 20

/** 关键词输入去抖时长（毫秒）。 */
export const SEARCH_DEBOUNCE_MS = 250

/**
 * 页面只需要 FEATURE_CONFIG 条目的这三个只读字段。
 * 独立声明为最小结构类型，避免 `FEATURE_CONFIG as const` 的只读数组与
 * `FeatureMeta` 的可变数组属性不兼容。
 */
export interface ModuleFeatureMeta {
  readonly id: string
  readonly defaultTitle: string
  readonly titleI18nKey?: string
}

/** 结果徽标元数据：颜色轴 + 图标；文字标签始终随 i18n 渲染，颜色只是辅助。 */
export type OutcomeTagVariant = "success" | "warning" | "danger" | "default"

export interface OutcomeDisplayMeta {
  variant: OutcomeTagVariant
  icon: IconKey
}

export const OUTCOME_DISPLAY: Record<OperationLogOutcome, OutcomeDisplayMeta> = {
  success: { variant: "success", icon: "checkCircle" },
  partial: { variant: "warning", icon: "warning" },
  failed: { variant: "danger", icon: "alertCircle" },
  cancelled: { variant: "default", icon: "cancel" },
}

/** 清空后的提示（成功或失败，均由实际结果决定）。 */
export interface OperationLogNotice {
  severity: "success" | "error"
  text: string
}

/**
 * 页面文案接口（`operationLog` i18n 分片）。
 * 所有 `{name}` 占位符由 `fillTemplate` 在展示时替换，JSON 中不写模板字面量。
 */
export interface OperationLogI18n {
  title: string
  description: string
  moduleNames: Record<string, string>
  refresh: string
  retry: string
  refreshFailed: string
  loading: string
  serviceUnavailable: string
  storageUnavailable: string
  storageUnavailableNoDetail: string
  disabled: string
  unsaved: string
  corruptLines: string
  dropped: string
  summary: string
  targetLabel: string
  closeNotice: string
  listLabel: string
  expand: string
  collapse: string
  allModules: string
  allOutcomes: string
  allTriggers: string
  filters: {
    time: string
    module: string
    outcome: string
    trigger: string
    keyword: string
    keywordPlaceholder: string
    moduleFilterPlaceholder: string
    moduleEmpty: string
    reset: string
  }
  timeRanges: Record<TimeRangeKey, string>
  outcomes: Record<OperationLogOutcome, string>
  triggers: Record<OperationLogTrigger, string>
  empty: {
    noRecordsTitle: string
    noRecordsDesc: string
    noMatchTitle: string
    noMatchDesc: string
  }
  detail: {
    action: string
    scope: string
    duration: string
    trigger: string
    facts: string
    error: string
    id: string
    none: string
  }
  clear: {
    button: string
    title: string
    message: string
    confirm: string
    cancel: string
    clearedLabel: string
    clearedValue: string
    success: string
    failed: string
    failedNoDetail: string
  }
  pagination: {
    first: string
    prev: string
    next: string
    last: string
    jump: string
    rowsPerPage: string
    pageLink: string
    report: string
  }
}
