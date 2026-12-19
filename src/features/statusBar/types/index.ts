/**
 * 状态栏类型定义和常量
 */
import type { IconKey } from "@/components/kit/icons"

// ============================================================
// 类型定义
// ============================================================

export type ResourceLevel = "normal" | "medium" | "high"

/** 用户自定义分类（功能抽屉 Tab） */
export interface StatusBarCategory {
  id: string
  name: string
}

/** 功能抽屉条目（FeatureDrawer / DrawerFeatureItem 共用；元数据来自 config.ts + icons.ts） */
export interface FeatureDrawerItem {
  id: string
  icon: IconKey
  color: string
  title: string
  pinnable: boolean
  /** 监控项标志：进入「监控」Tab，不参与自定义分类 */
  monitor?: boolean
  /** 当前归属分类 id（未分类为空），供分类角标高亮 */
  categoryId?: string | null
  enabled?: boolean
  toggleable?: boolean
}

/** 功能注册表条目：抽屉展示 + 状态栏快捷 + 点击动作 */
export interface FeatureRegistryEntry extends FeatureDrawerItem {
  /** 状态栏快捷项，缺省则不在状态栏显示 */
  shortcut?: { icon: IconKey, itemClass: string }
  /** 点击（抽屉选中或快捷点击）触发的动作（监控项无动作） */
  action?: () => void
}

export interface StatusBarState {
  cpuPercent: number
  memPercent: number
  uptimeSeconds: number
  showMonitor: boolean
  totalNotes: number
  totalWords: number
  todayCreated: number
  todayModified: number
  yesterdayCreated: number
  yesterdayModified: number
}

/** 文档动态动作：快照 diff 得出的五类文档级变更 */
export type DocActivityAction = "created" | "deleted" | "moved" | "renamed" | "modified"

/** 文档动态事件（状态机产出的原始条目；日志记录另带 eventId） */
export interface DocActivity {
  /** 文档 ID */
  docId: string
  action: DocActivityAction
  /** 当前标题；删除类事件保留删除前标题 */
  title: string
  /** 文档人类可读路径（用于区分同名文档/提示定位） */
  hpath?: string
  /** 重命名前的标题 */
  fromTitle?: string
  /** 移动前的可读路径（优先 hpath） */
  fromPath?: string
  /** 移动后的可读路径（优先 hpath） */
  toPath?: string
  /** 事件时间戳（毫秒） */
  at: number
}

/** 进入动态日志的事件记录：eventId 是唯一键（列表 v-for 用） */
export interface ActivityRecord extends DocActivity {
  eventId: string
  /** 连续修改合并后仍保持不变的详情键；旧记录缺省时回退到 eventId */
  detailId?: string
}

/** 单日动态持久化结构：当天槽保存今天，历史槽以数组按日期保存各日 */
export interface StatusBarActivityLog {
  day: string
  events: ActivityRecord[]
}

/** 改动正文版本的来源：插件抓到的观察版本，或思源只读数据历史 */
export type ActivityVersionSource = "observed" | "history"

/** 保存下来的一份文档 Markdown 正文 */
export interface ActivityTextVersion {
  id: string
  docId: string
  text: string
  capturedAt: number
  source: ActivityVersionSource
  /** false 表示因体积上限只保留了完整前缀，不能当作全文 */
  complete: boolean
  /** 插件观察到的文档更新时间，用于确认它确实是该次变更的旧版本 */
  revision?: string
}

/** 详情某一边的状态；empty 是“确实是空文档”，与 missing 严格区分 */
export type ActivityVersionSideKind = "version" | "empty" | "missing"

export type ActivityVersionMissingReason =
  | "pending"
  | "before-unavailable"
  | "history-unavailable"
  | "after-unavailable"
  | "fetch-failed"
  | "not-captured"
  | "unsupported"
  | "expired"

export type ActivityDetailState = "pending" | "ready" | "partial" | "unavailable" | "expired"

export interface ActivityVersionSide {
  kind: ActivityVersionSideKind
  versionId?: string
  reason?: ActivityVersionMissingReason
}

/** 一条活动记录背后的版本关系；不把正文本身塞进事件日志 */
export interface ActivityChangeDetail {
  detailId: string
  day: string
  docId: string
  action: DocActivityAction
  state: ActivityDetailState
  before: ActivityVersionSide
  after: ActivityVersionSide
  /** 该修改段开始观察的时间（毫秒） */
  windowFrom?: number
  /** 上一轮快照的 updated；据此拒绝拿别的版本充当“改动前” */
  beforeRevision?: string
  /** 本次确认的文档 updated；抓到的正文会成为下一轮的旧版本基线 */
  afterRevision?: string
}

/** 单日正文版本与详情引用：当天槽保存今天，历史槽按日期归档；单日容量受限 */
export interface StatusBarActivityVersionStore {
  day: string
  versions: ActivityTextVersion[]
  details: ActivityChangeDetail[]
}

/** 动态标签配色（与共享 Tag 的 variant 对齐） */
export type ActivityTagVariant = "default" | "success" | "danger" | "info" | "warning"

/** 文档动态动作的展示元数据（标签 / 配色 / Toast 文案的单一数据源） */
export interface DocActivityActionMeta {
  /** 列表标签的 i18n 键 */
  labelKey: string
  tagVariant: ActivityTagVariant
  /** Toast 聚合文案模板；仅结构性动作需要（修改不弹 Toast） */
  countKey?: string
}

export const DOC_ACTIVITY_ACTION_META: Record<DocActivityAction, DocActivityActionMeta> = {
  created: {
    labelKey: "activityCreated",
    tagVariant: "success",
    countKey: "activityCountCreated",
  },
  deleted: {
    labelKey: "activityDeleted",
    tagVariant: "danger",
    countKey: "activityCountDeleted",
  },
  moved: {
    labelKey: "activityMoved",
    tagVariant: "info",
    countKey: "activityCountMoved",
  },
  renamed: {
    labelKey: "activityRenamed",
    tagVariant: "warning",
    countKey: "activityCountRenamed",
  },
  modified: {
    labelKey: "activityModified",
    tagVariant: "default",
  },
}

/** 会聚合进 Toast 的结构性动作（普通修改只进抽屉，避免连续编辑刷屏）；顺序即 Toast 中的展示顺序 */
export const STRUCTURAL_ACTIVITY_ACTIONS = ["created", "deleted", "moved", "renamed"] as const
export type StructuralActivityAction = (typeof STRUCTURAL_ACTIVITY_ACTIONS)[number]

// ============================================================
// 常量
// ============================================================

export const THRESHOLDS = {
  CPU: {
    HIGH: 80,
    MEDIUM: 60,
  },
  MEM: {
    HIGH: 85,
    MEDIUM: 70,
  },
} as const

export const MONITOR_INTERVAL_MS = 3000
export const STATISTICS_INTERVAL_MS = 60000
export const INITIAL_DELAY_MS = 2000
export const DEFAULT_TOTAL_MEMORY_GB = 8

/** 文档动态快照比对间隔（全量 doc 快照，30 秒兼顾实时性与查询开销） */
export const ACTIVITY_INTERVAL_MS = 30000
/** 全量快照周期对账间隔：探针/事件漏掉的变更（如不刷新 updated 的移动）最迟此间隔补齐 */
export const ACTIVITY_RECONCILE_INTERVAL_MS = 300000
/** ws-main 结构变更消息触发刷新的防抖时间（毫秒） */
export const ACTIVITY_REFRESH_DEBOUNCE_MS = 1000
/** 首次建立基线前的延迟，避免与状态栏初始化查询叠加 */
export const ACTIVITY_INITIAL_DELAY_MS = 3000
/** 当天动态事件日志上限（只保留最近 N 条文档级事件） */
export const MAX_ACTIVITY_ITEMS = 50
/** 今日活动详情列表每页条数（仅渲染当前页，避免一次性铺满列表 DOM） */
export const ACTIVITY_PAGE_SIZE = 10
/** Toast 详情中最多列出的受影响文档数 */
export const ACTIVITY_TOAST_DETAIL_LIMIT = 3
/** 批量变化忽略阈值：超过 max(该值, 快照量 * 20%) 视为索引重建/笔记本开关，不产出动态 */
export const ACTIVITY_BULK_CHANGE_MIN = 20
/** 文档快照分页抓取每页行数（SQL 必须显式 LIMIT，否则会被服务端默认上限截断） */
export const DOC_SNAPSHOT_PAGE_SIZE = 1000

/** 单份正文保留上限（UTF-8 字节）；超出只保留完整前缀并显式标记 */
export const ACTIVITY_VERSION_MAX_BYTES = 256 * 1024
/** 单个自然日全部正文版本的存储上限（UTF-8 字节；当天与每个历史日各用一份预算） */
export const ACTIVITY_VERSIONS_TOTAL_BYTES = 4 * 1024 * 1024
