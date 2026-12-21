import { describe, expect, it } from "vitest"
import { aggregateFileStats, compileFileFilter, shouldIncludeFile, sumLineDeltas } from "./aggregateFile"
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

describe("aggregateFileStats", () => {
  it("按真实时间戳取最后修改，并按作者/文件累计", () => {
    const older: NumstatCommit = {
      author: "a",
      date: "2024-01-15T23:00:00+01:00",
      files: [{ path: "same.ts", added: 3, deleted: 1 }],
    }
    const newer: NumstatCommit = {
      author: "b",
      date: "2024-01-15T22:30:00Z",
      files: [{ path: "same.ts", added: 2, deleted: 0 }],
    }
    const agg = aggregateFileStats([older, newer]).get("same.ts")!
    expect(agg.modCount).toBe(2)
    expect(agg.added).toBe(5)
    expect(agg.deleted).toBe(1)
    expect([...agg.authors]).toEqual(["a", "b"])
    expect(agg.lastIso).toBe(newer.date)
    expect(agg.lastMs).toBe(Date.parse(newer.date))
  })
})
