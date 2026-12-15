// 单词阅读功能 - 打字练习加权队列
import type { Ref } from "vue"
import type { Flashcard } from "../types"
import {
  computed,
  ref,
} from "vue"
import {
  buildWeightedQueue,
  pickRandomIndex,
} from "../utils"

export function useTypingQueue(cards: Ref<Flashcard[]>) {
  const currentIndex = ref(0)

  const queue = ref<Flashcard[]>(buildWeightedQueue(cards.value))

  const rebuild = () => {
    queue.value = buildWeightedQueue(cards.value)
    if (currentIndex.value >= queue.value.length) {
      currentIndex.value = 0
    }
  }

  // 队列为空或索引越界时显式归一为 null，避免下游拿到 undefined
  const currentCard = computed<Flashcard | null>(
    () => queue.value[currentIndex.value] ?? null,
  )

  const previous = () => {
    if (currentIndex.value > 0) {
      currentIndex.value--
    }
  }

  const next = () => {
    if (currentIndex.value < queue.value.length - 1) {
      currentIndex.value++
    }
  }

  const random = () => {
    if (queue.value.length <= 1) return
    currentIndex.value = pickRandomIndex(
      queue.value.length,
      currentIndex.value,
    )
  }

  /**
   * 从队列原位移除一张卡并保持当前进度（练习中标记当前词时使用）
   * 若移除的是当前项之前的卡，索引前移；若当前项已越界，回退到末项
   */
  const remove = (cardId: string) => {
    const list = queue.value
    const index = list.findIndex((card) => card.id === cardId)
    if (index === -1) return

    list.splice(index, 1)
    if (index < currentIndex.value) {
      currentIndex.value--
    } else if (currentIndex.value >= list.length) {
      currentIndex.value = Math.max(0, list.length - 1)
    }
  }

  return {
    queue,
    currentIndex,
    currentCard,
    previous,
    next,
    random,
    rebuild,
    remove,
  }
}
