import { describe, expect, it } from "vitest"
import {
  clampSuccessAutoCloseSeconds,
  DEFAULT_SUCCESS_AUTO_CLOSE_SECONDS,
  MAX_SUCCESS_AUTO_CLOSE_SECONDS,
} from "./feedbackPrefs"

describe("clampSuccessAutoCloseSeconds", () => {
  it("缺省/非法值回落默认 5 秒", () => {
    expect(DEFAULT_SUCCESS_AUTO_CLOSE_SECONDS).toBe(5)
    for (const raw of [undefined, null, "", "abc", Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(clampSuccessAutoCloseSeconds(raw)).toBe(5)
    }
  })

  it("0 允许关闭自动收起，负数与超大值被钳位", () => {
    expect(clampSuccessAutoCloseSeconds(0)).toBe(0)
    expect(clampSuccessAutoCloseSeconds(-3)).toBe(0)
    expect(clampSuccessAutoCloseSeconds(999)).toBe(MAX_SUCCESS_AUTO_CLOSE_SECONDS)
  })

  it("数字字符串与小数四舍五入后仍不越界", () => {
    expect(clampSuccessAutoCloseSeconds("8")).toBe(8)
    expect(clampSuccessAutoCloseSeconds(4.6)).toBe(5)
    expect(clampSuccessAutoCloseSeconds(60.4)).toBe(60)
  })
})
