// src/features/docAnalysis/utils/categoryResolver.spec.ts — 统计分类下钻计划解析（纯函数）
import { describe, expect, it } from "vitest"
import { resolveCategoryPlan } from "./categoryResolver"
import type { CategoryResolveContext } from "./categoryResolver"

function makeContext(overrides: Partial<CategoryResolveContext> = {}): CategoryResolveContext {
  return {
    duplicateTitles: [],
    idSets: {
      fullPublish: new Set<string>(),
      noPublish: new Set<string>(),
      tagged: new Set<string>(),
      incomingRef: new Set<string>(),
      orphan: new Set<string>(),
    },
    ...overrides,
  }
}

describe("resolveCategoryPlan", () => {
  it("重名：无标题返回空计划，有标题按 IN 过滤", () => {
    expect(resolveCategoryPlan("duplicate", makeContext()).config).toBeNull()

    const plan = resolveCategoryPlan(
      "duplicate",
      makeContext({ duplicateTitles: ["A", "B"] }),
    )
    expect(plan.config?.extraWhere).toContain("AND b.content IN (")
    expect(plan.config?.extraWhere).toContain("'A'")
    expect(plan.config?.orderBy).toBe("b.content ASC, content_size ASC")
    expect(plan.requiresFreshAnalysis).toBeUndefined()
  })

  it("大小分档：命中 SIZE_CONDITIONS 并按时长升序", () => {
    const plan = resolveCategoryPlan("0B", makeContext())
    expect(plan.config?.extraWhere).toContain("sw.total_size")
    expect(plan.config?.orderBy).toBe("word_count ASC")
  })

  it("时间分档：条件含 b.updated 比较，不依赖分析产物", () => {
    for (const category of ["7days", "30days", "1to2month", "2to3month", "halfYear"]) {
      const plan = resolveCategoryPlan(category, makeContext())
      expect(plan.config?.extraWhere).toContain("AND b.updated")
      expect(plan.requiresFreshAnalysis).toBeUndefined()
    }
  })

  it("深度：deep 为 >=5，depth_N 为精确匹配，非法后缀返回空计划", () => {
    expect(resolveCategoryPlan("deep", makeContext()).config?.extraWhere).toContain(">= 5")
    expect(resolveCategoryPlan("depth_3", makeContext()).config?.extraWhere).toContain("= 3")
    expect(resolveCategoryPlan("depth_x", makeContext()).config).toBeNull()
  })

  it("引用 / 图片：共用默认计数 JOIN，只追加过滤与排序", () => {
    const ref = resolveCategoryPlan("hasRef", makeContext())
    expect(ref.config?.extraWhere).toContain("r.ref_count")
    expect(ref.config?.orderBy).toBe("r.ref_count DESC")

    const image = resolveCategoryPlan("hasImage", makeContext())
    expect(image.config?.extraWhere).toContain("img.image_count")
    expect(image.config?.orderBy).toBe("img.image_count DESC")
  })

  it("ID 集分类：空集退化为 AND 1 = 0，并标记需要最新分析", () => {
    const plan = resolveCategoryPlan("fullPublish", makeContext())
    expect(plan.config?.extraWhere).toBe("AND 1 = 0")
    expect(plan.requiresFreshAnalysis).toBe(true)

    const withIds = resolveCategoryPlan(
      "fullPublish",
      makeContext({
        idSets: {
          fullPublish: new Set(["a", "b"]),
          noPublish: new Set(),
          tagged: new Set(),
          incomingRef: new Set(),
          orphan: new Set(),
        },
      }),
    )
    expect(withIds.config?.extraWhere).toContain("AND b.id IN (")
  })

  it("部分发布：两集合皆空时无匹配，否则排除已完整/未发布", () => {
    expect(resolveCategoryPlan("partialPublish", makeContext()).config?.extraWhere).toBe("AND 1 = 0")

    const plan = resolveCategoryPlan(
      "partialPublish",
      makeContext({
        idSets: {
          fullPublish: new Set(["a"]),
          noPublish: new Set(["b"]),
          tagged: new Set(),
          incomingRef: new Set(),
          orphan: new Set(),
        },
      }),
    )
    expect(plan.config?.extraWhere).toContain("AND b.id NOT IN (")
    expect(plan.requiresFreshAnalysis).toBe(true)
  })

  it("无标签：有标签集合非空时用 NOT IN，空集不附加条件", () => {
    expect(resolveCategoryPlan("noTag", makeContext()).config?.extraWhere).toBe("")

    const plan = resolveCategoryPlan(
      "noTag",
      makeContext({
        idSets: {
          fullPublish: new Set(),
          noPublish: new Set(),
          tagged: new Set(["t"]),
          incomingRef: new Set(),
          orphan: new Set(),
        },
      }),
    )
    expect(plan.config?.extraWhere).toContain("AND b.id NOT IN (")
  })

  it("EXISTS 模式：有书签用 INNER JOIN 并按书签排序，有别名走 EXISTS", () => {
    const bookmark = resolveCategoryPlan("hasBookmark", makeContext())
    expect(bookmark.config?.bookmarkInner).toBe(true)
    expect(bookmark.config?.orderBy).toBe("bm.bookmark ASC")

    const alias = resolveCategoryPlan("hasAlias", makeContext())
    expect(alias.config?.extraWhere).toContain("EXISTS")
  })

  it("未知分类返回空计划", () => {
    expect(resolveCategoryPlan("unknown-category", makeContext()).config).toBeNull()
  })
})
