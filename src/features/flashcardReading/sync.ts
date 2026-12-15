// 单词阅读功能 - 跨窗口数据变更通知（BroadcastChannel 可用时启用）
const SYNC_MESSAGE_TYPE = "flashcard-data-changed"

/** 跨窗口同步通道名：同一工作空间内各渲染进程共用 */
export const FLASHCARD_SYNC_CHANNEL = "siyuan-plugin-flashcard-reading-sync"

interface FlashcardSyncMessage {
  type: typeof SYNC_MESSAGE_TYPE
  sourceId: string
}

export interface FlashcardSyncBridge {
  /** 本窗口数据已变更：通知其它窗口刷新 */
  notifyChange: () => void
  /** 关闭通道并释放监听（幂等） */
  close: () => void
}

function createSourceId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

function createNoopBridge(): FlashcardSyncBridge {
  return {
    notifyChange: () => {},
    close: () => {},
  }
}

/**
 * 创建当前窗口的跨窗口同步桥。
 * - 只转发「数据已变更」信号，不传业务数据；接收方重新从存储加载。
 * - BroadcastChannel 不可用或构造失败时退化为无操作，由窗口聚焦刷新兜底。
 * - 同一窗口内自己的广播不会回环到自身。
 */
export function createFlashcardSyncBridge(
  onRemoteChange: () => void,
  channelName: string = FLASHCARD_SYNC_CHANNEL,
): FlashcardSyncBridge {
  if (typeof BroadcastChannel === "undefined") return createNoopBridge()

  let channel: BroadcastChannel
  try {
    channel = new BroadcastChannel(channelName)
  } catch {
    return createNoopBridge()
  }

  const sourceId = createSourceId()
  let closed = false

  channel.onmessage = (event: MessageEvent) => {
    if (closed) return
    const message = event.data as Partial<FlashcardSyncMessage> | null
    if (!message || message.type !== SYNC_MESSAGE_TYPE) return
    if (message.sourceId === sourceId) return
    try {
      onRemoteChange()
    } catch (error) {
      console.error("Failed to sync flashcards from another window:", error)
    }
  }

  const notifyChange = () => {
    if (closed) return
    try {
      const message: FlashcardSyncMessage = {
        type: SYNC_MESSAGE_TYPE,
        sourceId,
      }
      channel.postMessage(message)
    } catch {
      // 通道已关闭或结构化克隆失败：忽略本次通知，聚焦刷新仍可兜底
    }
  }

  const close = () => {
    if (closed) return
    closed = true
    channel.onmessage = null
    channel.close()
  }

  return {
    notifyChange,
    close,
  }
}
