import { describe, expect, it } from "vitest"
import { REPORT_CHART_COLORS } from "../types/report"
import {
  candleBodyRange,
  candleColor,
  candleTrend,
  MIN_BODY_HOURS,
  WORK_END_HOUR,
  WORK_START_HOUR,
} from "./candles"

function stat(open: number, close: number, count = 1) {
  return {
    date: "2026-01-01",
    open,
    close,
    high: Math.max(open, close) + 0.5,
    low: Math.min(open, close) - 0.5,
    count,
  }
}

describe("candleTrend", () => {
  const list = [stat(9, 10, 1), stat(9, 10, 2), stat(9, 10, 2), stat(9, 10, 0)]

  it("treats the first candle as flat", () => {
    expect(candleTrend(list, 0)).toBe("flat")
  })

  it("compares against the previous active day", () => {
    expect(candleTrend(list, 1)).toBe("up")
    expect(candleTrend(list, 2)).toBe("flat")
    expect(candleTrend(list, 3)).toBe("down")
  })

  it("is safe for out-of-range indexes", () => {
    expect(candleTrend(list, -1)).toBe("flat")
    expect(candleTrend(list, 99)).toBe("flat")
    expect(candleTrend([], 1)).toBe("flat")
  })
})

describe("candleColor", () => {
  it("maps trend to the shared chart colors", () => {
    const list = [stat(9, 10, 1), stat(9, 10, 2), stat(9, 10, 1)]
    expect(candleColor(list, 0)).toBe(REPORT_CHART_COLORS.flat)
    expect(candleColor(list, 1)).toBe(REPORT_CHART_COLORS.up)
    expect(candleColor(list, 2)).toBe(REPORT_CHART_COLORS.down)
  })
})

describe("candleBodyRange", () => {
  it("uses open/close bounds for a normal span", () => {
    expect(candleBodyRange(stat(9, 10))).toEqual([9, 10])
    expect(candleBodyRange(stat(11, 8))).toEqual([8, 11])
  })

  it("expands a single-point candle to the minimum body height", () => {
    const [lo, hi] = candleBodyRange(stat(9, 9))
    expect(hi - lo).toBeCloseTo(MIN_BODY_HOURS * 2)
    expect(lo).toBeCloseTo(9 - MIN_BODY_HOURS)
    expect(hi).toBeCloseTo(9 + MIN_BODY_HOURS)
  })

  it("clamps the expansion to the 0~24 hour axis", () => {
    const [lo, hi] = candleBodyRange(stat(0, 0))
    expect(lo).toBe(0)
    expect(hi).toBeCloseTo(MIN_BODY_HOURS)

    const [lo24, hi24] = candleBodyRange(stat(24, 24))
    expect(hi24).toBe(24)
    expect(lo24).toBeCloseTo(24 - MIN_BODY_HOURS)
  })
})

describe("work hours", () => {
  it("keeps the report work band at 08:00-18:00", () => {
    expect(WORK_START_HOUR).toBe(8)
    expect(WORK_END_HOUR).toBe(18)
  })
})