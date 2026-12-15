/**
 * Flashcard 数据模型与存储层（共享模块）
 * 从 flashcardReading 提取，供 flashcardReading 和 floatingToolbar 共用
 */
import type { Plugin } from "siyuan"
import { PluginStorage } from "@/utils/pluginStorage"

// ========================================
// 数据模型
// ========================================

/** Flashcard 数据模型 */
export interface Flashcard {
  id: string
  title: string
  content: string
  category: string
  createdAt: number
  updatedAt: number
  practiceCount: number
  /** 边学边写中隐藏（标记后练习队列不再出现） */
  typingHidden?: boolean
}

/** 创建卡片数据传输对象 */
export interface CreateFlashcardDTO {
  title: string
  content: string
  category: string
}

/** 更新卡片数据传输对象（所有字段可选） */
export interface UpdateFlashcardDTO {
  title?: string
  content?: string
  category?: string
  typingHidden?: boolean
}

/** 打字练习设置 */
export interface TypingSettings {
  sessionSize: number
  timerEnabled: boolean
  /** 隐藏已标记（typingHidden）的单词 */
  hideMarked: boolean
}

// ========================================
// Flashcard 存储类
// ========================================

/** 存储键 */
export const STORAGE_KEY = "flashcard-cards"

/** 卡片标题重复错误（调用方按此常量判断，避免与错误文案硬耦合） */
export const ERR_TITLE_EXISTS = "Title already exists"

export class FlashcardStorage {
  private storage: PluginStorage
  private readonly SETTINGS_KEY = "flashcard-typing-settings"
  /** 读-改-写串行队列：并发自增/标记/删除会互相覆盖整份数组，必须依次执行 */
  private writeQueue: Promise<unknown> = Promise.resolve()

  static readonly DEFAULT_SETTINGS: TypingSettings = {
    sessionSize: 10,
    timerEnabled: true,
    // 默认过滤已标记单词：标记即从边学边写隐藏，开关仅用于临时放回
    hideMarked: true,
  }

  constructor(plugin: Plugin) {
    this.storage = new PluginStorage(plugin)
  }

  private runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.writeQueue.then(task, task)
    this.writeQueue = run.catch(() => undefined)
    return run
  }

  /** 读取原始卡片列表（读取失败时抛错，不把异常伪装成空列表） */
  private async readRaw(): Promise<Flashcard[]> {
    const result = await this.storage.loadSafe<Flashcard[]>(STORAGE_KEY)
    if (!result.ok) throw result.error
    return (result.value || []).map((card: Flashcard) => ({
      ...card,
      practiceCount: card.practiceCount ?? 0,
      typingHidden: card.typingHidden ?? false,
    }))
  }

  /** 写入卡片列表（保存失败时抛错） */
  private async writeRaw(cards: Flashcard[]): Promise<void> {
    const ok = await this.storage.save(STORAGE_KEY, cards)
    if (!ok) throw new Error("Failed to save flashcards")
  }

  /** 初始化存储（首次使用时创建示例数据） */
  async init(): Promise<void> {
    const cards = await this.getAllCards()
    if (cards.length === 0) {
      await this.createCard({
        title: "示例卡片",
        content: "这是一个示例卡片的内容",
        category: "示例",
      })
    }
  }

  /** 获取所有卡片 */
  async getAllCards(): Promise<Flashcard[]> {
    return this.readRaw()
  }

  /** 获取所有唯一的类别列表 */
  async getCategories(): Promise<string[]> {
    const cards = await this.getAllCards()
    const categories = new Set(cards.map((card) => card.category))
    return Array.from(categories).sort()
  }

  /** 检查标题是否唯一（排除指定ID用于更新时的检查） */
  async isTitleUnique(title: string, excludeId?: string): Promise<boolean> {
    const cards = await this.getAllCards()
    return !cards.some((card) => card.title === title && card.id !== excludeId)
  }

  /** 创建新卡片 */
  async createCard(data: CreateFlashcardDTO): Promise<Flashcard> {
    return this.runExclusive(async () => {
      const cards = await this.readRaw()
      if (cards.some((card) => card.title === data.title)) {
        throw new Error(ERR_TITLE_EXISTS)
      }

      const now = Date.now()
      const newCard: Flashcard = {
        id: `flashcard-${now}`,
        title: data.title,
        content: data.content,
        category: data.category || "默认",
        createdAt: now,
        updatedAt: now,
        practiceCount: 0,
      }

      cards.push(newCard)
      await this.writeRaw(cards)

      return newCard
    })
  }

  /** 更新现有卡片 */
  async updateCard(id: string, data: UpdateFlashcardDTO): Promise<boolean> {
    return this.runExclusive(async () => {
      const cards = await this.readRaw()
      const index = cards.findIndex((card) => card.id === id)

      if (index === -1) {
        return false
      }

      if (
        data.title
        && data.title !== cards[index].title
        && cards.some((card) => card.id !== id && card.title === data.title)
      ) {
        throw new Error(ERR_TITLE_EXISTS)
      }

      cards[index] = {
        ...cards[index],
        ...data,
        updatedAt: Date.now(),
      }

      await this.writeRaw(cards)
      return true
    })
  }

  /** 删除卡片 */
  async deleteCard(id: string): Promise<boolean> {
    return this.runExclusive(async () => {
      const cards = await this.readRaw()
      const filteredCards = cards.filter((card) => card.id !== id)

      if (filteredCards.length === cards.length) {
        return false
      }

      await this.writeRaw(filteredCards)
      return true
    })
  }

  /** 读取打字练习设置 */
  async getTypingSettings(): Promise<TypingSettings> {
    try {
      const data = await this.storage.load<TypingSettings>(this.SETTINGS_KEY)
      return {
        ...FlashcardStorage.DEFAULT_SETTINGS,
        ...data,
      }
    } catch {
      return { ...FlashcardStorage.DEFAULT_SETTINGS }
    }
  }

  /** 保存打字练习设置 */
  async saveTypingSettings(settings: TypingSettings): Promise<boolean> {
    return this.storage.save(this.SETTINGS_KEY, settings)
  }

  /** 增加卡片练习次数 */
  async incrementPracticeCount(id: string): Promise<boolean> {
    return this.runExclusive(async () => {
      const cards = await this.readRaw()
      const index = cards.findIndex((card) => card.id === id)

      if (index === -1) {
        return false
      }

      cards[index].practiceCount = (cards[index].practiceCount || 0) + 1
      cards[index].updatedAt = Date.now()

      await this.writeRaw(cards)
      return true
    })
  }
}
