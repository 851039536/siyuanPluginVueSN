import {
  describe,
  expect,
  it,
} from "vitest"
import {
  MAX_HISTORY_DAYS,
  percentChange,
  pruneHistory,
  snapshotDelta,
} from "./history"

describe("percentChange", () => {
  it("当前值缺失时返回 null", () => {
    expect(percentChange(undefined, 10)).toBeNull()
    expect(percentChange(undefined, null)).toBeNull()
  })

  it("无上一周期数据：今天有量记 100%，否则 null", () => {
    expect(percentChange(5, null)).toBe(100)
    expect(percentChange(0, null)).toBeNull()
  })

  it("上一周期为 0：今天有量记 100%，否则 0", () => {
    expect(percentChange(5, 0)).toBe(100)
    expect(percentChange(0, 0)).toBe(0)
  })

  it("正常环比：增长为正、下降为负", () => {
    expect(percentChange(150, 100)).toBe(50)
    expect(percentChange(50, 100)).toBe(-50)
    expect(percentChange(100, 100)).toBe(0)
  })
})

describe("snapshotDelta", () => {
  it("当前值缺失时返回 null", () => {
    expect(snapshotDelta(undefined, 100)).toBeNull()
  })

  it("无历史快照：今天有量返回当前总量，否则 null", () => {
    expect(snapshotDelta(100, null)).toBe(100)
    expect(snapshotDelta(0, null)).toBeNull()
  })

  it("有历史快照：返回差值，删除数据时为负", () => {
    expect(snapshotDelta(130, 100)).toBe(30)
    expect(snapshotDelta(80, 100)).toBe(-20)
  })
})

describe("pruneHistory", () => {
  it("丢弃明显早于保留期的日期键，保留近期键且不修改入参", () => {
    const data = {
      "2020-01-01": 1,
      "2026-01-01": 2,
      "2026-06-15": 3,
    }
    const pruned = pruneHistory(data, new Date(2026, 5, 15))
    expect(pruned).toEqual({
      "2026-01-01": 2,
      "2026-06-15": 3,
    })
    expect(Object.keys(data)).toHaveLength(3)
  })

  it("恰好保留 MAX_HISTORY_DAYS 天（含今天与最旧边界）", () => {
    const now = new Date(2026, 5, 15)
    const data: Record<string, number> = {}
    // 从今天往前写 731 个日期键
    for (let i = 0; i < MAX_HISTORY_DAYS + 1; i++) {
      const day = new Date(now)
      day.setDate(now.getDate() - i)
      data[`${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`] = i
    }
    const pruned = pruneHistory(data, now)
    expect(Object.keys(pruned)).toHaveLength(MAX_HISTORY_DAYS)
    expect(pruned["2026-06-15"]).toBe(0)
    // 第 730 天（2024-06-16）保留，第 731 天（2024-06-15）被裁掉
    expect(pruned["2024-06-16"]).toBe(MAX_HISTORY_DAYS - 1)
    expect(pruned["2024-06-15"]).toBeUndefined()
  })

  it("丢弃非法日期键，避免损坏数据放大遍历范围", () => {
    const pruned = pruneHistory({
      "bad-key": 1,
      "2026-1-1": 2,
      "2026-06-15": 3,
    }, new Date(2026, 5, 15))
    expect(pruned).toEqual({ "2026-06-15": 3 })
  })
})
