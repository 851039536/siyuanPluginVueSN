import type { StatusBarStorage } from "../types/storage"
import {
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { useFeatureCategories } from "./useFeatureCategories"

interface FakeOptions {
  categories?: { id: string, name: string }[]
  map?: Record<string, string>
  /** 返回 false 的槽位名（"categories" / "featureCategory"），模拟写盘失败 */
  failSlots?: string[]
}

interface FakeStorageResult {
  storage: StatusBarStorage
  saved: Record<string, unknown>
  saveCategories: ReturnType<typeof vi.fn>
  saveAssignment: ReturnType<typeof vi.fn>
}

function createStorage(options: FakeOptions = {}): FakeStorageResult {
  const {
    categories = [],
    map = {},
    failSlots = [],
  } = options
  const saved: Record<string, unknown> = {}
  const saveCategories = vi.fn(async (data: unknown) => {
    if (failSlots.includes("categories")) return false
    saved.categories = data
    return true
  })
  const saveAssignment = vi.fn(async (data: unknown) => {
    if (failSlots.includes("featureCategory")) return false
    saved.featureCategory = data
    return true
  })
  const storage = {
    categories: {
      loadOrDefault: vi.fn(async () => categories),
      save: saveCategories,
    },
    featureCategory: {
      loadOrDefault: vi.fn(async () => map),
      save: saveAssignment,
    },
  } as unknown as StatusBarStorage
  return {
    storage,
    saved,
    saveCategories,
    saveAssignment,
  }
}

describe("useFeatureCategories 校验与加载", () => {
  it("空名与重名返回对应 i18n 键，不触发保存", async () => {
    const {
      storage,
      saveCategories,
    } = createStorage({
      categories: [{
        id: "c1",
        name: "工具",
      }],
    })
    const manager = useFeatureCategories(storage)

    expect(await manager.addCategory("  ")).toBe("categoryNameEmpty")
    expect(await manager.addCategory("工具")).toBe("categoryNameExists")
    expect(await manager.renameCategory("c1", "工具")).toBe("")
    expect(saveCategories).toHaveBeenCalledTimes(1)
  })

  it("加载时过滤指向不存在分类的悬挂归属", async () => {
    const { storage } = createStorage({
      categories: [{
        id: "c1",
        name: "工具",
      }],
      map: {
        a: "c1",
        b: "c-gone",
      },
    })
    const manager = useFeatureCategories(storage)

    await manager.addCategory("")
    expect(manager.assignment.value).toEqual({ a: "c1" })
    expect(manager.categoryOf("a")).toBe("c1")
    expect(manager.categoryOf("b")).toBeNull()
  })
})

describe("useFeatureCategories 写操作", () => {
  it("新建分类去除首尾空格并整份保存", async () => {
    const {
      storage,
      saved,
    } = createStorage()
    const manager = useFeatureCategories(storage)

    expect(await manager.addCategory(" 工具 ")).toBe("")
    expect(manager.categories.value).toHaveLength(1)
    expect(manager.categories.value[0].name).toBe("工具")
    expect(saved.categories).toEqual(manager.categories.value)
  })

  it("保存失败时新建回滚并记录 saveFailed", async () => {
    const { storage } = createStorage({ failSlots: ["categories"] })
    const manager = useFeatureCategories(storage)

    expect(await manager.addCategory("工具")).toBe("saveFailed")
    expect(manager.categories.value).toEqual([])
    expect(manager.lastError.value).toBe("saveFailed")
  })

  it("重命名保存失败时回滚旧名称", async () => {
    const { storage } = createStorage({
      categories: [{
        id: "c1",
        name: "工具",
      }],
      failSlots: ["categories"],
    })
    const manager = useFeatureCategories(storage)

    expect(await manager.renameCategory("c1", "新名字")).toBe("saveFailed")
    expect(manager.categories.value).toEqual([{
      id: "c1",
      name: "工具",
    }])
  })

  it("删除分类时任一槽位保存失败都恢复分类与归属", async () => {
    const { storage } = createStorage({
      categories: [{
        id: "c1",
        name: "工具",
      }],
      map: { a: "c1" },
      failSlots: ["featureCategory"],
    })
    const manager = useFeatureCategories(storage)

    expect(await manager.removeCategory("c1")).toBe("saveFailed")
    expect(manager.categories.value).toEqual([{
      id: "c1",
      name: "工具",
    }])
    expect(manager.assignment.value).toEqual({ a: "c1" })
  })

  it("分配归属保存失败时回滚原归属", async () => {
    const { storage } = createStorage({
      categories: [{
        id: "c1",
        name: "工具",
      }],
      map: { a: "c1" },
      failSlots: ["featureCategory"],
    })
    const manager = useFeatureCategories(storage)

    expect(await manager.assignFeature("b", "c1")).toBe("saveFailed")
    expect(manager.assignment.value).toEqual({ a: "c1" })
  })

  it("写操作串行执行，后一次保存包含前一次的结果", async () => {
    const {
      storage,
      saveCategories,
    } = createStorage()
    const manager = useFeatureCategories(storage)

    await Promise.all([manager.addCategory("工具"), manager.addCategory("笔记")])
    expect(manager.categories.value.map((c) => c.name)).toEqual(["工具", "笔记"])
    expect(saveCategories.mock.calls[1][0]).toEqual(manager.categories.value)
  })
})
