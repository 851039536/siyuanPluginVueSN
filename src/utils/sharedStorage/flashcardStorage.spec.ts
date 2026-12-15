import type { Plugin } from "siyuan"
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import {
  ERR_TITLE_EXISTS,
  FlashcardStorage,
} from "./flashcardStorage"

class MemoryPlugin {
  data = new Map<string, unknown>()
  failLoad = false
  failSave = false
  loadCalls = 0

  async loadData(key: string): Promise<unknown> {
    this.loadCalls++
    await new Promise((resolve) => setTimeout(resolve, 1))
    if (this.failLoad) throw new Error("load failed")
    const value = this.data.get(key)
    return value === undefined ? "" : structuredClone(value)
  }

  async saveData(key: string, value: unknown): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 2))
    if (this.failSave) throw new Error("save failed")
    this.data.set(key, structuredClone(value))
  }
}

function createStorage(plugin: MemoryPlugin): FlashcardStorage {
  return new FlashcardStorage(plugin as unknown as Plugin)
}

describe("FlashcardStorage", () => {
  let plugin: MemoryPlugin
  let storage: FlashcardStorage

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    plugin = new MemoryPlugin()
    storage = createStorage(plugin)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("并发增加练习次数不会丢失更新", async () => {
    const card = await storage.createCard({
      title: "concurrent",
      content: "并发",
      category: "测试",
    })

    await Promise.all([
      storage.incrementPracticeCount(card.id),
      storage.incrementPracticeCount(card.id),
      storage.incrementPracticeCount(card.id),
    ])

    const cards = await storage.getAllCards()
    expect(cards[0].practiceCount).toBe(3)
  })

  it("标记与练习次数并发写入时两个字段都保留", async () => {
    const card = await storage.createCard({
      title: "mixed",
      content: "并发",
      category: "测试",
    })

    await Promise.all([
      storage.updateCard(card.id, { typingHidden: true }),
      storage.incrementPracticeCount(card.id),
    ])

    const cards = await storage.getAllCards()
    expect(cards[0].typingHidden).toBe(true)
    expect(cards[0].practiceCount).toBe(1)
  })

  it("标题重复时拒绝创建", async () => {
    await storage.createCard({
      title: "same",
      content: "a",
      category: "测试",
    })

    await expect(
      storage.createCard({
        title: "same",
        content: "b",
        category: "测试",
      }),
    ).rejects.toThrow(ERR_TITLE_EXISTS)
  })

  it("读取失败时抛错而不是返回空列表", async () => {
    plugin.failLoad = true
    await expect(storage.getAllCards()).rejects.toThrow("load failed")
  })

  it("保存失败时抛错而不是静默成功", async () => {
    const card = await storage.createCard({
      title: "save-fail",
      content: "a",
      category: "测试",
    })
    plugin.failSave = true

    await expect(
      storage.updateCard(card.id, { content: "b" }),
    ).rejects.toThrow("Failed to save flashcards")
    await expect(storage.deleteCard(card.id)).rejects.toThrow(
      "Failed to save flashcards",
    )
    await expect(storage.incrementPracticeCount(card.id)).rejects.toThrow(
      "Failed to save flashcards",
    )
  })
})
