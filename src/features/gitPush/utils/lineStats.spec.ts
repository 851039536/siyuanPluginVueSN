import { describe, expect, it } from "vitest"
import { countTextLines, summarizeLineEntries } from "./lineStats"

describe("countTextLines", () => {
  it("与 split(\"\\n\") 去掉末尾空项同口径", () => {
    expect(countTextLines("")).toBe(0)
    expect(countTextLines("a")).toBe(1)
    expect(countTextLines("a\n")).toBe(1)
    expect(countTextLines("a\nb")).toBe(2)
    expect(countTextLines("a\nb\n")).toBe(2)
    expect(countTextLines("\n")).toBe(1)
    expect(countTextLines("\n\n")).toBe(2)
  })

  it("CRLF 只按换行计一次，孤立 CR 不拆行", () => {
    expect(countTextLines("a\r\nb\r\n")).toBe(2)
    expect(countTextLines("a\rb")).toBe(1)
  })
})

describe("summarizeLineEntries", () => {
  it("过滤只影响合计和文件数，Map 保留 null 与被过滤项", () => {
    const summary = summarizeLineEntries([
      { path: "a.ts", lines: 3 },
      { path: "b.ts", lines: null },
      { path: "c.md", lines: 5 },
      { path: "d.ts", lines: 0 },
    ], (p) => !p.endsWith(".md"))
    expect(summary.totalLines).toBe(3)
    expect(summary.fileCount).toBe(2)
    expect([...summary.fileLines]).toEqual([
      ["a.ts", 3],
      ["b.ts", null],
      ["c.md", 5],
      ["d.ts", 0],
    ])
  })
})
