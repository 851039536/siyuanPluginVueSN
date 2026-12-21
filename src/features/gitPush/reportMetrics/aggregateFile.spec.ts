import { describe, expect, it } from "vitest"
import { compileFileFilter, shouldIncludeFile, sumLineDeltas } from "./aggregateFile"
import type { NumstatCommit } from "./types"

const commit: NumstatCommit = {
  author: "a",
  date: "2025-01-01T00:00:00Z",
  files: [
    { path: "src/a.TS", added: 3, deleted: 1 },
    { path: "README.MD", added: 2, deleted: 0 },
    { path: "notes.tsx", added: 4, deleted: 2 },
  ],
}

describe("compileFileFilter", () => {
  it("保留大小写不敏感的任意后缀黑名单语义，空列表全通过", () => {
    expect(shouldIncludeFile("src/a.ts", ["TS"])).toBe(false)
    expect(shouldIncludeFile("notes.tsx", [".ts"])).toBe(true)
    expect(shouldIncludeFile("notes.d.ts", ["ts"])).toBe(false)
    expect(shouldIncludeFile("a.ts", [".md"])).toBe(true)
    expect(compileFileFilter()("a.md")).toBe(true)
    expect(compileFileFilter([])("a.md")).toBe(true)
  })

  it("sumLineDeltas 一次编译过滤规则，单遍统计项目与作者", () => {
    expect(sumLineDeltas([commit], ["md"])).toEqual({
      project: { added: 7, deleted: 3 },
      authors: new Map([["a", { added: 7, deleted: 3 }]]),
    })
  })
})
