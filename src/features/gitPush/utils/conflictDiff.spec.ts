import { describe, expect, it } from "vitest"
import { buildConflictHunkDiff } from "./conflictDiff"

/** 过滤掉词级 segments，只保留行类型与文本，避免断言依赖高亮实现 */
function shape(lines: { type: string, text: string }[]) {
  return lines.map((line) => [line.type, line.text])
}

describe("buildConflictHunkDiff", () => {
  it("相同内容全部为上下文的 ctx 行", () => {
    const result = buildConflictHunkDiff(["a", "b"], ["a", "b"])
    expect(result.truncated).toBe(false)
    expect(shape(result.lines)).toEqual([
      ["ctx", "a"],
      ["ctx", "b"],
    ])
  })

  it("替换行分别标记删除与添加", () => {
    const result = buildConflictHunkDiff(["a", "old", "c"], ["a", "new", "c"])
    expect(shape(result.lines)).toEqual([
      ["ctx", "a"],
      ["del", "old"],
      ["add", "new"],
      ["ctx", "c"],
    ])
  })

  it("支持单侧为空（纯增 / 纯删）", () => {
    expect(shape(buildConflictHunkDiff([], ["x", "y"]).lines)).toEqual([
      ["add", "x"],
      ["add", "y"],
    ])
    expect(shape(buildConflictHunkDiff(["x", "y"], []).lines)).toEqual([
      ["del", "x"],
      ["del", "y"],
    ])
  })

  it("两侧都为空时没有正文行", () => {
    const result = buildConflictHunkDiff([], [])
    expect(result.lines).toEqual([])
    expect(result.truncated).toBe(false)
  })

  it("超过预览上限时截断并标记，写回侧仍由调用方保留完整内容", () => {
    const result = buildConflictHunkDiff(["a", "b", "c"], ["a", "X", "c"], 2)
    expect(result.truncated).toBe(true)
    expect(shape(result.lines)).toEqual([
      ["ctx", "a"],
      ["del", "b"],
      ["add", "X"],
    ])
  })

  it("空字符串行也保持为正文行", () => {
    const result = buildConflictHunkDiff([""], ["x"])
    expect(shape(result.lines)).toEqual([
      ["del", ""],
      ["add", "x"],
    ])
  })
})
