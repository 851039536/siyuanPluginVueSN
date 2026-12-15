// 单词阅读功能 - 共享纯工具函数
import type { Ref } from "vue"
import type { SelectOption } from "@/components/Select.vue"
import type {
  Flashcard,
  StatisticsData,
} from "./types"
import type { FlashcardStorage } from "./types/storage"
import { showMessage } from "siyuan"
import { copyToClipboard } from "@/utils/domUtils"

/** 生成分类下拉选项：固定首项「全部」+ 存储中的分类 */
export function buildCategoryOptions(
  categories: readonly string[],
  allLabel: string,
): SelectOption[] {
  return [
    {
      value: "all",
      label: allLabel,
    },
    ...categories.map((cat) => ({
      value: cat,
      label: cat,
    })),
  ]
}

/** 按分类与关键词过滤卡片（关键词大小写不敏感、忽略首尾空格） */
export function filterCards(
  cards: readonly Flashcard[],
  category: string,
  query: string,
): Flashcard[] {
  let result = [...cards]

  if (category !== "all") {
    result = result.filter((card) => card.category === category)
  }

  const normalizedQuery = query.toLowerCase().trim()
  if (normalizedQuery) {
    result = result.filter(
      (card) =>
        card.title.toLowerCase().includes(normalizedQuery)
        || card.content.toLowerCase().includes(normalizedQuery),
    )
  }

  return result
}

/** 聚合统计视图数据（类别/卡片按练习次数降序，卡片榜只取前 20） */
export function computeStatistics(cards: readonly Flashcard[]): StatisticsData {
  const categoryStats = new Map<string, number>()
  const cardStats: Array<{ title: string, category: string, count: number }> = []
  let totalPractice = 0
  let practicedCards = 0

  for (const card of cards) {
    const count = card.practiceCount || 0
    totalPractice += count
    if (count > 0) practicedCards++

    categoryStats.set(
      card.category,
      (categoryStats.get(card.category) || 0) + count,
    )

    if (count > 0) {
      cardStats.push({
        title: card.title,
        category: card.category,
        count,
      })
    }
  }

  cardStats.sort((a, b) => b.count - a.count)
  const categoryArray = Array.from(categoryStats.entries())
    .map(([category, count]) => ({
      category,
      count,
    }))
    .sort((a, b) => b.count - a.count)

  return {
    totalPractice,
    practicedCards,
    totalCards: cards.length,
    categoryStats: categoryArray,
    cardStats: cardStats.slice(0, 20),
  }
}

/** 计算每张卡片的权重（练习次数越少权重越高） */
export function computeWeights(cards: readonly Flashcard[]): number[] {
  const maxCount = Math.max(...cards.map((card) => card.practiceCount || 0), 0)
  return cards.map((card) =>
    maxCount > 0 ? 1 + maxCount - (card.practiceCount || 0) : 1,
  )
}

/**
 * 生成无放回加权随机队列（权重高的卡片先出现的概率更大）
 * @param rng 随机数来源，默认 Math.random，便于测试注入
 */
export function buildWeightedQueue(
  cards: readonly Flashcard[],
  rng: () => number = Math.random,
): Flashcard[] {
  if (cards.length <= 1) return [...cards]

  const weights = computeWeights(cards)
  const entries = cards.map((card, i) => ({
    card,
    weight: weights[i],
  }))
  let totalWeight = weights.reduce((sum, weight) => sum + weight, 0)

  const result: Flashcard[] = []
  let remaining = entries.length

  while (remaining > 0) {
    let rand = rng() * totalWeight
    let pickedIdx = remaining - 1

    for (let i = 0; i < remaining; i++) {
      rand -= entries[i].weight
      if (rand <= 0) {
        pickedIdx = i
        break
      }
    }

    result.push(entries[pickedIdx].card)
    totalWeight -= entries[pickedIdx].weight
    remaining--

    // 交换到末尾 + 减少长度 = O(1) 删除，替代 splice O(n)
    if (pickedIdx < remaining) {
      entries[pickedIdx] = entries[remaining]
    }
  }

  return result
}

/**
 * 随机选一个不同于当前项的索引（长度 <= 1 时原样返回当前索引）
 * 用「在其余项中取偏移」一次完成，避免 do/while 在极端随机值下反复碰撞。
 */
export function pickRandomIndex(
  length: number,
  current: number,
  rng: () => number = Math.random,
): number {
  if (length <= 1) return current

  const base = current >= 0 && current < length ? current : 0
  const random = Math.min(Math.max(rng(), 0), 0.999999999)
  const offset = 1 + Math.floor(random * (length - 1))
  return (base + offset) % length
}

/** 计算百分比（四舍五入；分母 <= 0 时返回 0） */
export function calculatePercent(part: number, total: number): number {
  return total > 0 ? Math.round(part / total * 100) : 0
}

/** 将秒数格式化为 mm:ss */
export function formatDuration(totalSec: number): string {
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
}

/**
 * 同步增加卡片练习次数（存储 + 本地响应式数组），消除 usePlayWord / onTypingCorrect 中的重复逻辑
 */
export async function syncIncrementPractice(
  storage: FlashcardStorage,
  cards: Ref<Flashcard[]>,
  cardId: string,
): Promise<void> {
  await storage.incrementPracticeCount(cardId)
  const index = cards.value.findIndex((c) => c.id === cardId)
  if (index !== -1) {
    cards.value[index].practiceCount = (cards.value[index].practiceCount || 0) + 1
  }
}

/**
 * 复制文本到剪贴板并显示通知消息（文案由调用方从 i18n 传入，禁止硬编码兜底）
 */
export async function copyAndNotify(
  text: string,
  successMsg: string,
  errorMsg: string,
): Promise<void> {
  if (!text) return
  const ok = await copyToClipboard(text)
  showMessage(ok ? successMsg : errorMsg, 2000, ok ? "info" : "error")
}
