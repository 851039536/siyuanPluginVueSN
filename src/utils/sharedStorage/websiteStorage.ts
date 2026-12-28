/**
 * 网站条目数据模型与存储层（共享模块）
 * 供 websiteNavigation 与 minimalBrowser 共用同一份书签数据。
 *
 * 存储：`PluginStorage` + `TypedStorage`（思源 saveData JSON 槽）。
 * 不使用 SQLite：`plugin.db` 位于思源同步目录，Windows 下连接持有会让同步引擎的
 * rename 失败（表现为「读写文件或访问网络权限不足」）。
 *
 * 写操作串行化：load → 修改 → save 必须成组执行，否则并发创建/删除会互相覆盖。
 */
import type { Plugin } from "siyuan"
import { PluginStorage } from "@/utils/pluginStorage"
import { createSerialQueue } from "@/utils/serialQueue"
import { TypedStorage } from "@/utils/typedStorage"

// ========================================
// 数据模型
// ========================================

/** 网站条目 */
export interface WebsiteEntry {
  id: string
  name: string
  url: string
  category: string
  description: string
  createdAt: number
  updatedAt: number
}

/** 创建网站条目数据传输对象 */
export interface CreateWebsiteDTO {
  name: string
  url: string
  category: string
  description: string
}

/** 更新网站条目数据传输对象（所有字段可选） */
export interface UpdateWebsiteDTO {
  name?: string
  url?: string
  category?: string
  description?: string
}

/** 网站分类 */
export interface WebsiteCategory {
  id: string
  name: string
  color: string
}

/** 原子新增分类的结果（added=false 表示空名/重名，未写盘） */
export interface WebsiteCategoryAddResult {
  added: boolean
  /** 操作时存储中的最新分类列表（供调用方同步界面状态） */
  categories: WebsiteCategory[]
}

/** 原子删除分类的结果（removed=false 表示默认分类或仍被条目引用，未写盘） */
export interface WebsiteCategoryRemoveResult {
  removed: boolean
  /** 操作时存储中的最新分类列表（供调用方同步界面状态） */
  categories: WebsiteCategory[]
}

// ========================================
// 共享常量
// ========================================

/** 默认分类 ID（面板/弹窗/存储共用） */
export const DEFAULT_CATEGORY_ID = "default"
/** “全部”分类筛选 ID（面板/筛选栏共用） */
export const ALL_CATEGORY_ID = "all"
/** 默认分类颜色（FilterBar/WebsiteCard/Storage 共用） */
export const WEBSITE_DEFAULT_CATEGORY_COLOR = "#b0aea5"
/** 分类管理弹窗预设色（CategoryManager/Storage 共用） */
export const PRESET_CATEGORY_COLORS = [
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#ef4444",
  "#8b5cf6",
  "#ec4899",
  "#06b6d4",
  "#84cc16",
  "#b0aea5",
] as const

// ========================================
// 存储层（思源 saveData JSON 槽）
// ========================================

/** 存储键（与 src/config/storage/jsonSlots.ts 注册表一致） */
export const STORAGE_KEYS = {
  ENTRIES: "website-navigation-entries",
  CATEGORIES: "website-navigation-categories",
} as const

const DEFAULT_CATEGORIES: WebsiteCategory[] = [
  {
    id: DEFAULT_CATEGORY_ID,
    name: "默认",
    color: WEBSITE_DEFAULT_CATEGORY_COLOR,
  },
  {
    id: "dev",
    name: "开发",
    color: PRESET_CATEGORY_COLORS[0],
  },
  {
    id: "tools",
    name: "工具",
    color: PRESET_CATEGORY_COLORS[1],
  },
  {
    id: "social",
    name: "社交",
    color: PRESET_CATEGORY_COLORS[2],
  },
  {
    id: "media",
    name: "媒体",
    color: PRESET_CATEGORY_COLORS[3],
  },
]

export class WebsiteNavigationStorage {
  readonly entries: TypedStorage<WebsiteEntry[]>
  readonly categories: TypedStorage<WebsiteCategory[]>

  /** 写队列：保证「读-改-写」不被并发操作交错覆盖 */
  private readonly writeQueue = createSerialQueue()

  constructor(plugin: Plugin) {
    const storage = new PluginStorage(plugin)
    this.entries = new TypedStorage(storage, STORAGE_KEYS.ENTRIES, [] as WebsiteEntry[])
    this.categories = new TypedStorage(storage, STORAGE_KEYS.CATEGORIES, DEFAULT_CATEGORIES)
  }

  async getAllEntries(): Promise<WebsiteEntry[]> {
    return this.entries.loadOrDefault()
  }

  async getCategories(): Promise<WebsiteCategory[]> {
    return this.categories.loadOrDefault()
  }

  /**
   * 写路径读取分类：区分「键不存在」与「读取失败」。
   * 分类写操作会基于旧列表做重名校验，若读取失败回退到默认列表会被误判为「没有重名」
   * 并把默认列表写回覆盖真实数据，故读取失败必须抛错。
   * 既有条目 CRUD 的 loadOrDefault 语义保持不变，本次不扩大改动范围。
   */
  private async readCategoriesForWrite(): Promise<WebsiteCategory[]> {
    const result = await this.categories.loadSafe()
    if (!result.ok) throw result.error
    if (result.value === null || result.value === undefined) {
      return DEFAULT_CATEGORIES.map((c) => ({ ...c }))
    }
    if (!Array.isArray(result.value)) {
      console.warn("[WebsiteNavigationStorage] 分类数据不是数组，已回退到默认分类")
      return DEFAULT_CATEGORIES.map((c) => ({ ...c }))
    }
    return result.value
  }

  /**
   * 写路径读取条目：删除分类前核对引用时以存储为准而非界面状态。
   * 读取失败必须抛错——误判为「没有条目引用」会删掉仍在使用的分类。
   */
  private async readEntriesForWrite(): Promise<WebsiteEntry[]> {
    const result = await this.entries.loadSafe()
    if (!result.ok) throw result.error
    if (result.value === null || result.value === undefined) return []
    if (!Array.isArray(result.value)) {
      console.warn("[WebsiteNavigationStorage] 条目数据不是数组，已回退为空列表")
      return []
    }
    return result.value
  }

  /**
   * 生成不与现有分类冲突的 ID：沿用时间戳字符串风格；
   * 同一毫秒内连续新增（并发经队列串行后仍可能同毫秒）时追加顺序后缀。
   */
  private nextCategoryId(categories: WebsiteCategory[], now = Date.now()): string {
    const taken = new Set(categories.map((c) => c.id))
    const base = now.toString()
    if (!taken.has(base)) return base
    let suffix = 1
    while (taken.has(`${base}-${suffix}`)) suffix++
    return `${base}-${suffix}`
  }

  async createEntry(data: CreateWebsiteDTO): Promise<WebsiteEntry> {
    const now = Date.now()
    const entry: WebsiteEntry = {
      // 时间戳在同一 tick 内会重复（批量收藏/双击），用随机 ID 保证唯一
      id: `ws-${crypto.randomUUID()}`,
      name: data.name,
      url: data.url,
      category: data.category || DEFAULT_CATEGORY_ID,
      description: data.description,
      createdAt: now,
      updatedAt: now,
    }

    return this.writeQueue.runExclusive(async () => {
      const entries = await this.getAllEntries()
      entries.push(entry)
      await this.entries.saveOrThrow(entries, "Failed to save website entries")
      return entry
    })
  }

  async updateEntry(id: string, data: UpdateWebsiteDTO): Promise<WebsiteEntry | null> {
    return this.writeQueue.runExclusive(async () => {
      const entries = await this.getAllEntries()
      const index = entries.findIndex((e) => e.id === id)
      if (index === -1) return null

      const current = entries[index]
      // 逐字段取值：显式 undefined 回落到原值，避免把字段写成 undefined
      const updated: WebsiteEntry = {
        id: current.id,
        name: data.name ?? current.name,
        url: data.url ?? current.url,
        category: data.category ?? current.category,
        description: data.description ?? current.description,
        createdAt: current.createdAt,
        updatedAt: Date.now(),
      }
      entries[index] = updated

      await this.entries.saveOrThrow(entries, "Failed to save website entries")
      return updated
    })
  }

  async deleteEntry(id: string): Promise<boolean> {
    return this.writeQueue.runExclusive(async () => {
      const entries = await this.getAllEntries()
      const filtered = entries.filter((e) => e.id !== id)
      if (filtered.length === entries.length) return false

      await this.entries.saveOrThrow(filtered, "Failed to save website entries")
      return true
    })
  }

  /**
   * 原子新增分类：去空与重名校验基于队列内读取的存储列表（不依赖界面 ref）。
   * 空名/重名返回 added=false 且不写盘；写入失败抛错且不返回成功结果。
   */
  async addCategory(name: string, color: string): Promise<WebsiteCategoryAddResult> {
    return this.writeQueue.runExclusive(async () => {
      const categories = await this.readCategoriesForWrite()
      const trimmed = name.trim()
      if (!trimmed || categories.some((c) => c.name === trimmed)) {
        return {
          added: false,
          categories,
        }
      }

      const next: WebsiteCategory[] = [
        ...categories,
        {
          id: this.nextCategoryId(categories),
          name: trimmed,
          color,
        },
      ]
      await this.categories.saveOrThrow(next, "Failed to save categories")
      return {
        added: true,
        categories: next,
      }
    })
  }

  /**
   * 原子删除分类：默认分类与仍被条目引用的分类返回 removed=false 且不写盘；
   * 条目引用以存储内数据为准（不依赖界面已加载的 entries）。
   * 不存在的分类沿用既有语义：无操作但视为成功（不写盘）。
   */
  async removeCategory(id: string): Promise<WebsiteCategoryRemoveResult> {
    return this.writeQueue.runExclusive(async () => {
      const categories = await this.readCategoriesForWrite()
      if (id === DEFAULT_CATEGORY_ID) {
        return {
          removed: false,
          categories,
        }
      }
      if (!categories.some((c) => c.id === id)) {
        return {
          removed: true,
          categories,
        }
      }

      const entries = await this.readEntriesForWrite()
      if (entries.some((e) => e.category === id)) {
        return {
          removed: false,
          categories,
        }
      }

      const next = categories.filter((c) => c.id !== id)
      await this.categories.saveOrThrow(next, "Failed to save categories")
      return {
        removed: true,
        categories: next,
      }
    })
  }

  /** 整体覆盖分类（调用方总是传完整列表） */
  async saveCategories(categories: WebsiteCategory[]): Promise<boolean> {
    return this.writeQueue.runExclusive(() => this.categories.save(categories))
  }
}

/**
 * 模块级单例：与两个消费方（websiteNavigation / minimalBrowser）共用同一实例。
 * 两个功能各自懒加载时都调用本函数，只会构造一次。
 */
let sharedStorage: WebsiteNavigationStorage | null = null

/** 获取（必要时创建）共享存储实例 */
export function getSharedWebsiteStorage(plugin: Plugin): WebsiteNavigationStorage {
  if (!sharedStorage) {
    sharedStorage = new WebsiteNavigationStorage(plugin)
  }
  return sharedStorage
}

/** 释放共享实例（插件卸载 / 两个消费方全部关闭时调用） */
export function closeSharedWebsiteStorage(): void {
  sharedStorage = null
}
