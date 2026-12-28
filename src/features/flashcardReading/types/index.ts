/**
 * 单词阅读功能 - 类型定义
 */
import type { Plugin } from "siyuan"
import {
  createVueTabApp,
  type TabAppHandle,
} from "@/utils/vueAppHelper"
import zhCN from "@/i18n/zh_CN/flashcardReading.json"
import { DEFAULT_I18N } from "../composables/useI18n"
import FlashcardReadingPanel from "../index.vue"

// 共享类型从公共模块重导出
export type {
  Flashcard,
  CreateFlashcardDTO,
  UpdateFlashcardDTO,
  TypingSettings,
} from "@/utils/sharedStorage/flashcardStorage"

/**
 * 视图模式类型
 */
export type ViewMode = "list" | "statistics" | "typing"

/**
 * 统计数据类型
 */
export interface StatisticsData {
  totalPractice: number
  practicedCards: number
  totalCards: number
  categoryStats: Array<{ category: string, count: number }>
  cardStats: Array<{ title: string, category: string, count: number }>
}

/**
 * 表单错误类型
 */
export type FormErrors = Record<string, string>

/**
 * 卡片列表/表单共享配置（分页大小与预设类别）
 */
export const CARD_CONFIG = {
  PAGE_SIZE: 10,
  PRESET_CATEGORIES: [
    "C#",
    "编程单词",
    "JavaScript",
    "TypeScript",
    "Vue",
    "Rust",
  ] as string[],
}

/**
 * 国际化文本类型：键集合来自中文分片，避免与 JSON 分片双维护
 */
export type FlashcardI18nKey = keyof typeof zhCN.flashcardReading
export type I18n = Partial<Record<FlashcardI18nKey, string>>

// ========================================
// 独立窗口承载（addTab + openTab + openWindow 双形态）
// ========================================

/** 单词阅读自定义页签类型 */
export const FLASHCARD_READING_TAB_TYPE = "flashcard-reading-tab"

/**
 * Manager：管理单词阅读自定义页签与独立窗口生命周期。
 * 打开独立窗口：先创建/聚焦主窗口页签（openTab），再移入浮动窗口（openWindow），
 * 关闭浮动窗口时思源会自动把页签移回主窗口，无需反向操作。
 */
export class FlashcardTabManager {
  private tab: TabAppHandle

  constructor(plugin: Plugin) {
    this.tab = createVueTabApp(plugin, FlashcardReadingPanel, {
      type: FLASHCARD_READING_TAB_TYPE,
      icon: "iconBookmark",
      title: plugin =>
        (plugin.i18n as any)?.flashcardReading?.panelTitle
        || DEFAULT_I18N.panelTitle,
      props: plugin => ({
        plugin,
        mode: "tab",
        i18n: (plugin.i18n?.flashcardReading as I18n) || {},
      }),
      floatingWidth: 480,
      floatingHeight: 680,
      onOpenTabError: (error) => {
        console.error("[FlashcardReading] openTab failed:", error)
      },
      onOpenWindowError: (error) => {
        console.error("[FlashcardReading] openWindow failed, tab stays in main window:", error)
      },
    })
  }

  /** 打开独立浮动窗口：先创建/聚焦主窗口页签，再移入浮动窗口；失败时页签留在主窗口 */
  public async openFloating() {
    await this.tab.openFloating()
  }

  public destroy() {
    this.tab.unmount()
  }
}
