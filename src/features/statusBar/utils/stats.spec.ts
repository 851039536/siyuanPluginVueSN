import { describe, expect, it } from "vitest"
import { buildStatusBarStatisticsSql, toDateBound } from "./stats"

describe("状态栏文档统计 SQL", () => {
  it("日期边界使用可命中索引的范围串", () => {
    const date = new Date(2026, 11, 16, 12, 30, 0)
    expect(toDateBound(date, "000000")).toBe("20261216000000")
    expect(toDateBound(date, "235959")).toBe("20261216235959")
  })

  it("今日/昨日修改排除当天新建，只把新建计为新增", () => {
    const sql = buildStatusBarStatisticsSql(new Date(2026, 11, 16, 12, 0, 0))
    expect(sql).toContain("created >= '20261216000000' AND created <= '20261216235959') as todayCreated")
    expect(sql).toContain(
      "updated >= '20261216000000' AND updated <= '20261216235959' AND created < '20261216000000') as todayModified",
    )
    expect(sql).toContain("created >= '20261215000000' AND created <= '20261215235959') as yesterdayCreated")
    expect(sql).toContain(
      "updated >= '20261215000000' AND updated <= '20261215235959' AND created < '20261215000000') as yesterdayModified",
    )
  })

  it("跨月/跨年时昨日日期正确回退", () => {
    const sql = buildStatusBarStatisticsSql(new Date(2026, 0, 1, 8, 0, 0))
    expect(sql).toContain("created >= '20260101000000'")
    expect(sql).toContain("created >= '20251231000000'")
    expect(sql).toContain("created <= '20251231235959'")
  })
})
