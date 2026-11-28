/**
 * 文档分析功能 - i18n 文案解析单测
 *
 * 重点护栏：漏配键时**不能**把键名回显给用户（历史行为是 `?? key`），
 * 只允许返回空串并输出一次告警。
 */
import type { DocI18n } from "../types/index"
import {
  afterEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import {
  formatI18n,
  resolveI18n,
} from "./docI18n"

/** 构造只含指定键的 i18n 字典（模拟漏配场景） */
function makeI18n(entries: Record<string, string>): DocI18n {
  return entries as unknown as DocI18n
}

describe("resolveI18n", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("命中键时返回文案", () => {
    const i18n = makeI18n({ tabStats: "统计" })
    expect(resolveI18n(i18n, "tabStats")).toBe("统计")
  })

  it("漏配键时返回空串而非键名", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const i18n = makeI18n({})
    const key = "missingKeyForCaseA"
    expect(resolveI18n(i18n, key)).toBe("")
    expect(resolveI18n(i18n, key)).not.toBe(key)
  })

  it("同一缺失键只告警一次", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const i18n = makeI18n({})
    resolveI18n(i18n, "missingKeyForCaseB")
    resolveI18n(i18n, "missingKeyForCaseB")
    resolveI18n(i18n, "missingKeyForCaseB")
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0][0])).toContain("missingKeyForCaseB")
  })

  it("允许传入动态键", () => {
    const i18n = makeI18n({ wcBin0to500: "0~500字" })
    const id = "0to500"
    expect(resolveI18n(i18n, `wcBin${id}`)).toBe("0~500字")
  })
})

describe("formatI18n", () => {
  it("替换全部占位符", () => {
    const i18n = makeI18n({ loadMore: "滚动加载更多 ({shown}/{total})" })
    expect(formatI18n(i18n, "loadMore", { shown: 50, total: 128 })).toBe("滚动加载更多 (50/128)")
  })

  it("同一占位符出现多次时全部替换", () => {
    const i18n = makeI18n({ tpl: "{count} / {count}" })
    expect(formatI18n(i18n, "tpl", { count: 3 })).toBe("3 / 3")
  })

  it("键缺失时返回空串（不暴露键名与占位符）", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const i18n = makeI18n({})
    expect(formatI18n(i18n, "missingKeyForCaseC", { count: 1 })).toBe("")
    vi.restoreAllMocks()
  })
})
