import { describe, expect, it } from "vitest"
import type { DebtFileRow } from "./types/report"
import { createCoupledIndex } from "./debtInsights"

function row(path: string, date: string, modCount: number): DebtFileRow {
  return {
    path,
    modCount,
    authorCount: 1,
    lastModified: date,
    loc: null,
    added: 1,
    deleted: 0,
    severity: "medium",
    riskScore: modCount,
  }
}

describe("createCoupledIndex", () => {
  it("同日期按修改次数降序、同次数保留建索引时的原顺序，并排除自身", () => {
    const index = createCoupledIndex([
      row("a.ts", "2025-01-02T10:00:00Z", 2),
      row("b.ts", "2025-01-02T11:00:00Z", 5),
      row("c.ts", "2025-01-02T12:00:00Z", 5),
      row("d.ts", "2025-01-03T12:00:00Z", 9),
    ])
    expect(index.get("a.ts").map((p) => p.path)).toEqual(["b.ts", "c.ts"])
    expect(index.get("b.ts").map((p) => p.path)).toEqual(["c.ts", "a.ts"])
    expect(index.get("d.ts")).toEqual([])
    expect(index.get("missing.ts")).toEqual([])
  })
})
