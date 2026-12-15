import type { Flashcard } from "./types"
import { describe, expect, it } from "vitest"
import {
  buildCategoryOptions,
  buildWeightedQueue,
  calculatePercent,
  computeStatistics,
  computeWeights,
  filterCards,
  formatDuration,
  pickRandomIndex,
} from "./utils"

function createCard(overrides: Partial<Flashcard> & { title: string }): Flashcard {
  return {
    id: overrides.id || `id-${overrides.title}`,
    content: overrides.content || "",
    category: overrides.category || "默认",
    createdAt: 0,
    updatedAt: 0,
    practiceCount: 0,
    ...overrides,
  }
}

describe("buildCategoryOptions", () => {
  it("固定首项为全部，并保留分类顺序", () => {
    expect(buildCategoryOptions(["Rust", "Vue"], "全部")).toEqual([
      { value: "all", label: "全部" },
      { value: "Rust", label: "Rust" },
      { value: "Vue", label: "Vue" },
    ])
  })
})

describe("filterCards", () => {
  const cards = [
    createCard({ title: "goroutine", content: "Go 并发", category: "Go" }),
    createCard({ title: "Vue", content: "响应式框架", category: "前端" }),
    createCard({ title: "Rust", content: "所有权与借用", category: "Rust" }),
  ]

  it("分类与关键词组合过滤，关键词大小写不敏感且忽略首尾空格", () => {
    expect(filterCards(cards, "前端", "  VUE ").map((card) => card.title)).toEqual(["Vue"])
    expect(filterCards(cards, "Go", "").map((card) => card.title)).toEqual(["goroutine"])
  })

  it("关键词同时匹配标题与内容", () => {
    expect(filterCards(cards, "all", "所有权").map((card) => card.title)).toEqual(["Rust"])
  })

  it("无匹配返回空数组且不修改原数组", () => {
    const result = filterCards(cards, "all", "不存在")
    expect(result).toEqual([])
    expect(cards).toHaveLength(3)
  })
})

describe("computeStatistics", () => {
  it("聚合练习次数并按降序排列", () => {
    const cards = [
      createCard({ title: "a", category: "Go", practiceCount: 3 }),
      createCard({ title: "b", category: "Go", practiceCount: 1 }),
      createCard({ title: "c", category: "Rust", practiceCount: 0 }),
      createCard({ title: "d", category: "Vue", practiceCount: 2 }),
    ]
    const stats = computeStatistics(cards)

    expect(stats.totalCards).toBe(4)
    expect(stats.practicedCards).toBe(3)
    expect(stats.totalPractice).toBe(6)
    expect(stats.categoryStats).toEqual([
      { category: "Go", count: 4 },
      { category: "Vue", count: 2 },
      { category: "Rust", count: 0 },
    ])
    expect(stats.cardStats.map((item) => item.title)).toEqual(["a", "d", "b"])
  })

  it("排行榜最多保留 20 条", () => {
    const cards = Array.from({ length: 25 }, (_, i) =>
      createCard({ title: `word-${i}`, practiceCount: i + 1 }),
    )
    const stats = computeStatistics(cards)

    expect(stats.cardStats).toHaveLength(20)
    expect(stats.cardStats[0].count).toBe(25)
    expect(stats.cardStats[19].count).toBe(6)
  })

  it("空卡片列表返回全零结果", () => {
    expect(computeStatistics([])).toEqual({
      totalPractice: 0,
      practicedCards: 0,
      totalCards: 0,
      categoryStats: [],
      cardStats: [],
    })
  })
})

describe("加权队列", () => {
  const cards = [
    createCard({ title: "a", practiceCount: 0 }),
    createCard({ title: "b", practiceCount: 2 }),
    createCard({ title: "c", practiceCount: 1 }),
  ]

  it("练习次数越少权重越高", () => {
    expect(computeWeights(cards)).toEqual([3, 1, 2])
    expect(computeWeights([createCard({ title: "x" })])).toEqual([1])
  })

  it("无放回地输出全部卡片且不修改输入顺序", () => {
    const source = cards.map((card) => card.title)
    const queue = buildWeightedQueue(cards)
    expect(queue).toHaveLength(cards.length)
    expect(new Set(queue.map((card) => card.title))).toEqual(new Set(source))
    expect(cards.map((card) => card.title)).toEqual(source)
  })

  it("空列表与单卡直接返回副本", () => {
    const single = [createCard({ title: "only" })]
    const queue = buildWeightedQueue(single)
    expect(queue).toEqual(single)
    expect(queue).not.toBe(single)
    expect(buildWeightedQueue([])).toEqual([])
  })

  it("随机数由 0 起步时按权重取首项并交换删除", () => {
    const queue = buildWeightedQueue(cards, () => 0)
    expect(queue.map((card) => card.title)).toEqual(["a", "c", "b"])
  })
})

describe("pickRandomIndex", () => {
  it("长度不足 2 时保持当前索引", () => {
    expect(pickRandomIndex(0, 3)).toBe(3)
    expect(pickRandomIndex(1, 0)).toBe(0)
  })

  it("保证结果不同于当前索引", () => {
    for (const random of [0, 0.2, 0.5, 0.999999]) {
      for (const current of [0, 1, 2, 3]) {
        const next = pickRandomIndex(4, current, () => random)
        expect(next).not.toBe(current)
        expect(next).toBeGreaterThanOrEqual(0)
        expect(next).toBeLessThan(4)
      }
    }
  })

  it("当前索引越界时从首项开始选取", () => {
    expect(pickRandomIndex(3, 9, () => 0)).toBe(1)
    expect(pickRandomIndex(3, -1, () => 0)).toBe(1)
  })
})

describe("百分比与时间格式", () => {
  it("分母为 0 时返回 0", () => {
    expect(calculatePercent(0, 0)).toBe(0)
    expect(calculatePercent(3, 0)).toBe(0)
    expect(calculatePercent(1, 3)).toBe(33)
    expect(calculatePercent(3, 2)).toBe(150)
  })

  it("格式化为 mm:ss", () => {
    expect(formatDuration(0)).toBe("00:00")
    expect(formatDuration(65)).toBe("01:05")
    expect(formatDuration(3600)).toBe("60:00")
  })
})
