// 网站分类原子写操作单测
//
// 背景：分类的「读 → 校验 → 写」原在 composable 内基于界面 ref 完成，队列外并发新增
// 会互相覆盖；且条目引用检查读的是界面 entries，界面未刷新时可能误删被引用的分类。
// 本文件验证分类写操作已收敛到存储的串行队列内，且校验以存储数据为准。
import type { Plugin } from "siyuan"
import type { WebsiteCategory } from "./websiteStorage"
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import {
  DEFAULT_CATEGORY_ID,
  STORAGE_KEYS,
  WebsiteNavigationStorage,
} from "./websiteStorage"

class MemoryPlugin {
  data = new Map<string, unknown>()
  failLoad = false
  failLoadKeys = new Set<string>()
  failSave = false
  loadCalls = 0
  saveCalls = 0

  async loadData(key: string): Promise<unknown> {
    this.loadCalls++
    // 让出事件循环，模拟真实落盘的异步间隙，使并发读-改-写窗口真正重叠
    await new Promise((resolve) => setTimeout(resolve, 2))
    if (this.failLoad || this.failLoadKeys.has(key)) throw new Error("load failed")
    const value = this.data.get(key)
    return value === undefined ? "" : structuredClone(value)
  }

  async saveData(key: string, value: unknown): Promise<void> {
    this.saveCalls++
    await new Promise((resolve) => setTimeout(resolve, 2))
    if (this.failSave) throw new Error("save failed")
    this.data.set(key, structuredClone(value))
  }
}

function createStorage(plugin: MemoryPlugin): WebsiteNavigationStorage {
  return new WebsiteNavigationStorage(plugin as unknown as Plugin)
}

function storedCategories(plugin: MemoryPlugin): WebsiteCategory[] {
  return (plugin.data.get(STORAGE_KEYS.CATEGORIES) as WebsiteCategory[] | undefined) ?? []
}

describe("WebsiteNavigationStorage 分类原子操作", () => {
  let plugin: MemoryPlugin
  let storage: WebsiteNavigationStorage

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.spyOn(console, "warn").mockImplementation(() => {})
    plugin = new MemoryPlugin()
    storage = createStorage(plugin)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("并发新增两个不同分类：都落盘，且同毫秒下 ID 也不碰撞", async () => {
    // 固定时间戳强制「同毫秒」条件，验证 ID 生成不依赖时间戳天然不同
    vi.spyOn(Date, "now").mockReturnValue(1700000000000)

    const [first, second] = await Promise.all([
      storage.addCategory("前端", "#111111"),
      storage.addCategory("后端", "#222222"),
    ])

    expect(first.added).toBe(true)
    expect(second.added).toBe(true)
    expect(plugin.saveCalls).toBe(2)

    const saved = storedCategories(plugin)
    expect(saved.map((c) => c.name)).toEqual(expect.arrayContaining(["前端", "后端"]))
    const ids = saved.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
    // 后完成的返回值应包含两次新增的完整结果
    expect(second.categories.map((c) => c.name)).toEqual(
      expect.arrayContaining(["前端", "后端"]),
    )
    expect(first.categories.filter((c) => c.name === "前端")).toHaveLength(1)
    expect(first.categories.filter((c) => c.name === "后端")).toHaveLength(0)
  })

  it("并发新增同名分类：只成功一次、只保存一次，不产生重复项", async () => {
    const [a, b] = await Promise.all([
      storage.addCategory("重复", "#111111"),
      storage.addCategory("重复", "#222222"),
    ])

    expect([a.added, b.added].filter(Boolean)).toHaveLength(1)
    expect(plugin.saveCalls).toBe(1)
    const saved = storedCategories(plugin)
    expect(saved.filter((c) => c.name === "重复")).toHaveLength(1)
  })

  it("空名/纯空白名称不写盘", async () => {
    const empty = await storage.addCategory("", "#111111")
    const blank = await storage.addCategory("   ", "#222222")

    expect(empty.added).toBe(false)
    expect(blank.added).toBe(false)
    expect(plugin.saveCalls).toBe(0)
    expect(plugin.data.has(STORAGE_KEYS.CATEGORIES)).toBe(false)
  })

  it("删除默认分类：返回不可删且不写盘", async () => {
    const result = await storage.removeCategory(DEFAULT_CATEGORY_ID)

    expect(result.removed).toBe(false)
    expect(plugin.saveCalls).toBe(0)
    expect(plugin.data.has(STORAGE_KEYS.CATEGORIES)).toBe(false)
    expect(result.categories.some((c) => c.id === DEFAULT_CATEGORY_ID)).toBe(true)
  })

  it("被条目引用的分类：以存储条目为准，界面未刷新时也不可删且不写盘", async () => {
    const added = await storage.addCategory("临时", "#333333")
    const custom = added.categories.find((c) => c.name === "临时")
    expect(custom).toBeDefined()

    // 直接经存储新增引用该分类的条目，模拟界面 entries 尚未刷新
    await storage.createEntry({
      name: "示例站点",
      url: "https://example.com",
      category: custom!.id,
      description: "",
    })
    const savesBefore = plugin.saveCalls

    const result = await storage.removeCategory(custom!.id)

    expect(result.removed).toBe(false)
    expect(plugin.saveCalls).toBe(savesBefore)
    expect(storedCategories(plugin)).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: custom!.id })]),
    )
  })

  it("删除未被引用的自定义分类：成功落盘并从列表移除", async () => {
    const added = await storage.addCategory("可删除", "#555555")
    const custom = added.categories.find((c) => c.name === "可删除")!

    const result = await storage.removeCategory(custom.id)

    expect(result.removed).toBe(true)
    expect(result.categories.some((c) => c.id === custom.id)).toBe(false)
    expect(storedCategories(plugin).some((c) => c.id === custom.id)).toBe(false)
  })

  it("删除不存在的分类：沿用既有语义，无操作仍视为成功且不写盘", async () => {
    const result = await storage.removeCategory("missing-id")

    expect(result.removed).toBe(true)
    expect(plugin.saveCalls).toBe(0)
    expect(plugin.data.has(STORAGE_KEYS.CATEGORIES)).toBe(false)
  })

  it("保存失败时 add 抛错且不产生半成功结果，队列恢复后可重试", async () => {
    plugin.failSave = true
    await expect(storage.addCategory("失败", "#000000")).rejects.toThrow("Failed to save categories")
    expect(plugin.data.has(STORAGE_KEYS.CATEGORIES)).toBe(false)

    plugin.failSave = false
    const retry = await storage.addCategory("失败", "#000000")
    expect(retry.added).toBe(true)
    expect(storedCategories(plugin).filter((c) => c.name === "失败")).toHaveLength(1)
  })

  it("保存失败时 remove 抛错且分类仍保留", async () => {
    const added = await storage.addCategory("待删", "#444444")
    const target = added.categories.find((c) => c.name === "待删")!
    const before = storedCategories(plugin)

    plugin.failSave = true
    await expect(storage.removeCategory(target.id)).rejects.toThrow("Failed to save categories")
    expect(storedCategories(plugin)).toEqual(before)

    plugin.failSave = false
    const retry = await storage.removeCategory(target.id)
    expect(retry.removed).toBe(true)
    expect(storedCategories(plugin).some((c) => c.id === target.id)).toBe(false)
  })

  it("读取分类失败时 add/remove 抛错且不写盘（不把失败当成无重名）", async () => {
    plugin.failLoadKeys.add(STORAGE_KEYS.CATEGORIES)

    await expect(storage.addCategory("x", "#000000")).rejects.toThrow("load failed")
    await expect(storage.removeCategory("dev")).rejects.toThrow("load failed")

    expect(plugin.saveCalls).toBe(0)
    expect(plugin.data.has(STORAGE_KEYS.CATEGORIES)).toBe(false)
  })

  it("读取条目失败时 remove 抛错且不写盘（不把失败当成无引用）", async () => {
    const added = await storage.addCategory("待删", "#444444")
    const target = added.categories.find((c) => c.name === "待删")!
    const savesBefore = plugin.saveCalls

    plugin.failLoadKeys.add(STORAGE_KEYS.ENTRIES)
    await expect(storage.removeCategory(target.id)).rejects.toThrow("load failed")

    expect(plugin.saveCalls).toBe(savesBefore)
    expect(storedCategories(plugin).some((c) => c.id === target.id)).toBe(true)
  })
})
