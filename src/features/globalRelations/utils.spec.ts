// src/features/globalRelations/utils.spec.ts — 纯函数行为断言（锚文本解析 / 文档对归一 / 截断）
import { describe, expect, it } from "vitest"
import {
  mapRelationRow,
  mapRelationStats,
  parseAnchorText,
  resolveRelationDisplay,
  sliceWithTruncation,
} from "./utils"

describe("parseAnchorText", () => {
  it("null / undefined 返回空串", () => {
    expect(parseAnchorText(null)).toBe("")
    expect(parseAnchorText(undefined)).toBe("")
  })

  it("空白字符串返回空串", () => {
    expect(parseAnchorText("")).toBe("")
    expect(parseAnchorText("   ")).toBe("")
    expect(parseAnchorText("\n\t")).toBe("")
  })

  it("非字符串输入取 String()", () => {
    expect(parseAnchorText(123)).toBe("123")
    expect(parseAnchorText(true)).toBe("true")
  })

  it("明文锚文本原样返回", () => {
    expect(parseAnchorText("普通锚文本")).toBe("普通锚文本")
    expect(parseAnchorText("  trimmed  ")).toBe("trimmed")
  })

  it("JSON 字符串字面量解出内层字符串", () => {
    expect(parseAnchorText('"引用文本"')).toBe("引用文本")
  })

  it("JSON 数组仅保留字符串项并以空格连接", () => {
    expect(parseAnchorText('["a","b"]')).toBe("a b")
    expect(parseAnchorText('["a",1,"b"]')).toBe("a b")
    expect(parseAnchorText("[1,2]")).toBe("")
  })

  it("JSON 对象按 text / content / name / anchor 优先序取字段", () => {
    expect(parseAnchorText('{"text":"T"}')).toBe("T")
    expect(parseAnchorText('{"content":"C"}')).toBe("C")
    expect(parseAnchorText('{"name":"N"}')).toBe("N")
    expect(parseAnchorText('{"anchor":"A"}')).toBe("A")
    // text 优先级最高
    expect(parseAnchorText('{"text":"T","content":"C"}')).toBe("T")
  })

  it("JSON 对象无可用文本字段时序列化返回", () => {
    expect(parseAnchorText('{"foo":"bar"}')).toBe('{"foo":"bar"}')
  })

  it("看起来像 JSON 但解析失败时按明文返回", () => {
    expect(parseAnchorText("{not json")).toBe("{not json")
    expect(parseAnchorText("[1,2")).toBe("[1,2")
  })

  it("JSON 标量兜底返回原文（数字/布尔/number 字面量）", () => {
    // JSON.parse("123") 得 number，非 string/array/object ⇒ 走 return trimmed
    expect(parseAnchorText("123")).toBe("123")
    expect(parseAnchorText("true")).toBe("true")
  })
})

describe("mapRelationRow", () => {
  /** 构造一条聚合行（默认 A→B 单向 2 条引用） */
  function raw(overrides: Record<string, unknown> = {}) {
    return {
      aId: "20240101000000-aaaaaaaa",
      aName: "文档 A",
      aHPath: "/A",
      bId: "20240202000000-bbbbbbbb",
      bName: "文档 B",
      bHPath: "/B",
      aToB: 2,
      bToA: 0,
      ...overrides,
    }
  }

  it("单向 A→B：refCount 取该方向计数，非双向", () => {
    const row = mapRelationRow(raw())
    expect(row.pairKey).toBe("20240101000000-aaaaaaaa-20240202000000-bbbbbbbb")
    expect(row.docA.name).toBe("文档 A")
    expect(row.docB.hPath).toBe("/B")
    expect(row.aToB).toBe(2)
    expect(row.bToA).toBe(0)
    expect(row.refCount).toBe(2)
    expect(row.bidirectional).toBe(false)
  })

  it("单向 B→A：结论仍是单向", () => {
    const row = mapRelationRow(raw({ aToB: 0, bToA: 3 }))
    expect(row.refCount).toBe(3)
    expect(row.bidirectional).toBe(false)
  })

  it("双向：两方向都 > 0 时 refCount 为两方向之和", () => {
    const row = mapRelationRow(raw({ aToB: 2, bToA: 5 }))
    expect(row.bidirectional).toBe(true)
    expect(row.refCount).toBe(7)
  })

  it("SQLite 松散类型归一：字符串/浮点计数按数字处理，非法值归零", () => {
    const row = mapRelationRow(raw({ aToB: "2", bToA: 1.9 }))
    expect(row.aToB).toBe(2)
    expect(row.bToA).toBe(1.9)
    expect(mapRelationRow(raw({ aToB: null, bToA: "oops" })).refCount).toBe(0)
    expect(mapRelationRow(raw({ aToB: -3 })).aToB).toBe(0)
  })

  it("文档字段缺失时归一为空串（是否回退 id 由模板决定）", () => {
    const row = mapRelationRow({ aId: "a", bId: "b" })
    expect(row.docA).toEqual({ id: "a", name: "", hPath: "" })
    expect(row.docB).toEqual({ id: "b", name: "", hPath: "" })
  })
})

describe("resolveRelationDisplay", () => {
  it("单向 A→B：左引用方为 docA", () => {
    const row = mapRelationRow({
      aId: "a", aName: "A", bId: "b", bName: "B", aToB: 1, bToA: 0,
    })
    expect(resolveRelationDisplay(row).source.id).toBe("a")
    expect(resolveRelationDisplay(row).target.id).toBe("b")
  })

  it("单向 B→A：左引用方翻转为 docB（真实方向优先于规范序）", () => {
    const row = mapRelationRow({
      aId: "a", aName: "A", bId: "b", bName: "B", aToB: 0, bToA: 4,
    })
    expect(resolveRelationDisplay(row).source.id).toBe("b")
    expect(resolveRelationDisplay(row).target.id).toBe("a")
  })

  it("双向：保持规范序（A 在左）", () => {
    const row = mapRelationRow({
      aId: "a", aName: "A", bId: "b", bName: "B", aToB: 2, bToA: 3,
    })
    expect(resolveRelationDisplay(row).source.id).toBe("a")
    expect(resolveRelationDisplay(row).target.id).toBe("b")
  })
})

describe("sliceWithTruncation", () => {
  it("未超限：原样返回且不标记截断", () => {
    expect(sliceWithTruncation([1, 2, 3], 5)).toEqual({ items: [1, 2, 3], truncated: false })
  })

  it("恰好等于上限：不算截断", () => {
    expect(sliceWithTruncation([1, 2, 3], 3)).toEqual({ items: [1, 2, 3], truncated: false })
  })

  it("超限：截前 max 项并标记截断", () => {
    expect(sliceWithTruncation([1, 2, 3, 4], 3)).toEqual({ items: [1, 2, 3], truncated: true })
  })

  it("max 为 0 或负数：返回空列表并正确标记截断", () => {
    expect(sliceWithTruncation([1], 0)).toEqual({ items: [], truncated: true })
    expect(sliceWithTruncation([1], -2)).toEqual({ items: [], truncated: true })
  })
})

describe("mapRelationStats", () => {
  it("取 SQL 聚合值", () => {
    expect(mapRelationStats({ total: 395, docs: 380, bidirectional: 2, unidirectional: 393 }))
      .toEqual({ total: 395, docs: 380, bidirectional: 2, unidirectional: 393 })
  })

  it("unidirectional 缺失时由 total - bidirectional 推导（保证两卡之和等于总数）", () => {
    expect(mapRelationStats({ total: 10, docs: 4, bidirectional: 3 }))
      .toEqual({ total: 10, docs: 4, bidirectional: 3, unidirectional: 7 })
  })

  it("null / 空对象归零（加载前或空库）", () => {
    expect(mapRelationStats(null)).toEqual({ total: 0, docs: 0, bidirectional: 0, unidirectional: 0 })
    expect(mapRelationStats({})).toEqual({ total: 0, docs: 0, bidirectional: 0, unidirectional: 0 })
  })

  it("计数为负或非数值时归零", () => {
    expect(mapRelationStats({ total: -1, docs: "x", bidirectional: null, unidirectional: -5 }))
      .toEqual({ total: 0, docs: 0, bidirectional: 0, unidirectional: 0 })
  })
})
