// 单词阅读功能 - 卡片存储状态管理与监听（模块级共享单例，Dock/弹窗复用同一份状态）
import type { Plugin } from "siyuan"
import type { Flashcard } from "../types"
import {
  onMounted,
  onUnmounted,
  ref,
} from "vue"
import type { FlashcardSyncBridge } from "../sync"
import { createFlashcardSyncBridge } from "../sync"
import { FlashcardStorage } from "../types/storage"

// 模块级共享状态：storage 单例 + 响应式卡片/类别，多组件共享避免重复 IO 与数据不同步
let sharedStorage: FlashcardStorage | null = null
const cards = ref<Flashcard[]>([])
const categories = ref<string[]>([])

// flashcardDataChanged 监听采用引用计数：首个组件挂载时注册，最后一个卸载时移除
let listenerCount = 0
let dataChangeHandler: (() => void) | null = null
let focusHandler: (() => void) | null = null
let syncBridge: FlashcardSyncBridge | null = null

// 进行中的加载请求：并发调用（事件广播 + 显式 reload 等）复用同一 Promise，避免重复 IO
let loadInFlight: Promise<void> | null = null
// 加载期间又收到刷新请求：本轮结束后补跑一轮，避免新状态被旧请求吞掉
let reloadRequested = false
// 卸载时递增；旧加载在卸载后返回时不再写共享状态
let loadGeneration = 0

const loadCards = async (): Promise<void> => {
  if (!sharedStorage) return
  if (loadInFlight) {
    reloadRequested = true
    return loadInFlight
  }
  const storage = sharedStorage
  const generation = loadGeneration
  const run = (async () => {
    try {
      do {
        reloadRequested = false
        const loadedCards = await storage.getAllCards()
        if (generation !== loadGeneration) return
        cards.value = loadedCards
        categories.value = Array.from(
          new Set(loadedCards.map((card) => card.category)),
        ).sort()
      } while (reloadRequested && generation === loadGeneration)
    } finally {
      if (generation === loadGeneration) loadInFlight = null
    }
  })()
  loadInFlight = run
  return run
}

const reportLoadError = (error: unknown) => {
  console.error("Failed to load cards:", error)
}

/** 从存储重新加载（事件/焦点/其它窗口通知共用；失败只记录，不打断调用方） */
const refreshCards = () => {
  void loadCards().catch(reportLoadError)
}

/** 停止跨组件/跨窗口监听（最后一个使用方卸载或插件卸载时调用） */
const stopListening = () => {
  if (dataChangeHandler) {
    window.removeEventListener("flashcardDataChanged", dataChangeHandler)
    dataChangeHandler = null
  }
  if (focusHandler) {
    window.removeEventListener("focus", focusHandler)
    focusHandler = null
  }
  syncBridge?.close()
  syncBridge = null
}

/** 获取（或创建）模块级共享 storage 实例，供 FlashcardReading 类与组件复用 */
export function getSharedFlashcardStorage(plugin: Plugin): FlashcardStorage {
  if (!sharedStorage) {
    sharedStorage = new FlashcardStorage(plugin)
  }
  return sharedStorage
}

/** 插件卸载时重置模块级状态，避免残留旧 plugin 实例引用 */
export function resetFlashcardStorage() {
  stopListening()
  listenerCount = 0
  loadGeneration++
  loadInFlight = null
  reloadRequested = false
  sharedStorage = null
  cards.value = []
  categories.value = []
}

export function useFlashcardStorage(plugin: Plugin) {
  const storage = getSharedFlashcardStorage(plugin)

  onMounted(() => {
    refreshCards()
    listenerCount++
    if (!dataChangeHandler) {
      const bridge = createFlashcardSyncBridge(refreshCards)
      syncBridge = bridge
      dataChangeHandler = () => {
        bridge.notifyChange()
        refreshCards()
      }
      window.addEventListener("flashcardDataChanged", dataChangeHandler)
      // 跨窗口通知可能因窗口挂起/消息丢失而未达，聚焦时兜底刷新一次
      focusHandler = refreshCards
      window.addEventListener("focus", focusHandler)
    }
  })

  onUnmounted(() => {
    listenerCount = Math.max(0, listenerCount - 1)
    if (listenerCount === 0) {
      stopListening()
      listenerCount = 0
    }
  })

  return {
    storage,
    cards,
    categories,
    loadCards,
  }
}
