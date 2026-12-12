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

/** 文档动态条目（会话内存态，不持久化） */
export interface DocActivity {
  /** 文档 ID（同时作为列表去重键） */
  docId: string
  action: DocActivityAction
  /** 当前标题；删除类事件保留删除前标题 */
  title: string
  /** 重命名前的标题 */
  fromTitle?: string
  /** 移动前的可读路径（优先 hpath） */
  fromPath?: string
  /** 移动后的可读路径（优先 hpath） */
  toPath?: string
  /** 事件时间戳（毫秒） */
  at: number
}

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
/** 首次建立基线前的延迟，避免与状态栏初始化查询叠加 */
export const ACTIVITY_INITIAL_DELAY_MS = 3000
/** 会话内动态列表上限（只保留最近 N 条文档级变更） */
export const MAX_ACTIVITY_ITEMS = 50
/** 批量变化忽略阈值：超过 max(该值, 快照量 * 20%) 视为索引重建/笔记本开关，不产出动态 */
export const ACTIVITY_BULK_CHANGE_MIN = 20
