import { describe, expect, it } from "vitest"
import {
  clickDiffLineSelection,
  extendDiffLineSelection,
  isDiffLineSelected,
  selectDiffLine,
} from "./diffLineSelection"

describe("diffLineSelection", () => {
  it("单击建立单选并可再次点击取消", () => {
    const selected = clickDiffLineSelection(null, "new", 12, false)
    expect(selected).toEqual({ side: "new", anchor: 12, start: 12, end: 12 })
    expect(clickDiffLineSelection(selected, "new", 12, false)).toBeNull()
    expect(clickDiffLineSelection(selected, "new", 13, false)).toEqual({
      side: "new",
      anchor: 13,
      start: 13,
      end: 13,
    })
  })

  it("Shift+点击在同一侧扩展前后范围并保留锚点", () => {
    const base = selectDiffLine("old", 10)
    expect(extendDiffLineSelection(base, "old", 14)).toEqual({
      side: "old",
      anchor: 10,
      start: 10,
      end: 14,
    })
    expect(extendDiffLineSelection({
      side: "old",
      anchor: 10,
      start: 10,
      end: 14,
    }, "old", 6)).toEqual({
      side: "old",
      anchor: 10,
      start: 6,
      end: 10,
    })
  })

  it("Shift+点击另一侧或没有锚点时重开选区", () => {
    const base = selectDiffLine("old", 10)
    expect(extendDiffLineSelection(base, "new", 4)).toEqual({
      side: "new",
      anchor: 4,
      start: 4,
      end: 4,
    })
  })

  it("选区成员判断只匹配当前侧且包含端点", () => {
    const selected = {
      side: "new" as const,
      anchor: 4,
      start: 4,
      end: 6,
    }
    expect(isDiffLineSelected(selected, "new", 4)).toBe(true)
    expect(isDiffLineSelected(selected, "new", 6)).toBe(true)
    expect(isDiffLineSelected(selected, "new", 7)).toBe(false)
    expect(isDiffLineSelected(selected, "old", 4)).toBe(false)
    expect(isDiffLineSelected(null, "new", 4)).toBe(false)
  })

  it("范围选区上单击某行会重新开始单选", () => {
    const selected = { side: "new" as const, anchor: 4, start: 4, end: 6 }
    expect(clickDiffLineSelection(selected, "new", 5, false)).toEqual({
      side: "new",
      anchor: 5,
      start: 5,
      end: 5,
    })
  })
})
