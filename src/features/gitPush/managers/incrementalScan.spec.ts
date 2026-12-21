import { describe, expect, it } from "vitest"
import { INCREMENTAL_MAX_COMMITS, parseIncrementalScanOutput } from "./incrementalScan"

function record(hash: string): string {
  return `\x1e${hash}\x1fauthor\x1f2025-01-01T00:00:00Z\x1fsubject\n1\t0\tfile.ts\n`
}

describe("parseIncrementalScanOutput", () => {
  it("命中已索引提交即停，返回命中之前的提交并反转成旧→新", () => {
    const raw = ["h4", "h3", "h2", "h1"].map(record).join("")
    const atMiddle = parseIncrementalScanOutput(raw, { has: (hash) => hash === "h2" })
    expect(atMiddle.commits.map((c) => c.hash)).toEqual(["h3", "h4"])
    const atFirst = parseIncrementalScanOutput(raw, { has: (hash) => hash === "h4" })
    expect(atFirst.commits).toEqual([])
    const atLast = parseIncrementalScanOutput(raw, { has: (hash) => hash === "h1" })
    expect(atLast.commits.map((c) => c.hash)).toEqual(["h2", "h3", "h4"])
  })

  it("坏块与尾换行不改变已解析提交，也不影响 stop", () => {
    const raw = `${record("h3")}\x1e坏块\n${record("h2")}\x1e`
    const result = parseIncrementalScanOutput(raw, { has: (hash) => hash === "h2" })
    expect(result.commits.map((c) => c.hash)).toEqual(["h3"])
  })

  it("complete 严格按分隔符条数判断上限边界（19999/20000/20001）", () => {
    for (const [count, complete] of [
      [0, true],
      [1, true],
      [INCREMENTAL_MAX_COMMITS - 1, true],
      [INCREMENTAL_MAX_COMMITS, false],
      [INCREMENTAL_MAX_COMMITS + 1, false],
    ] as const) {
      const raw = "\x1e".repeat(count)
      expect(parseIncrementalScanOutput(raw, null).complete, String(count)).toBe(complete)
    }
  })
})
