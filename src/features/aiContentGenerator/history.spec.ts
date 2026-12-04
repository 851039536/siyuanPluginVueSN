import { describe, expect, it } from "vitest"
import {
  buildChatHistory,
  DEFAULT_HISTORY_LIMITS,
  sliceHistoryText,
} from "./history"

describe("sliceHistoryText", () => {
  it("未超限时原样返回", () => {
    expect(sliceHistoryText("短文本", 10)).toBe("短文本")
  })

  it("超限时保留开头与结尾，并带省略标记", () => {
    const text = `${"A".repeat(100)}${"B".repeat(100)}`
    const result = sliceHistoryText(text, 51)
    expect(result.length).toBeLessThanOrEqual(51)
    expect(result.startsWith("AAAA")).toBe(true)
    expect(result.endsWith("BBBB")).toBe(true)
    expect(result).toContain("…")
  })

  it("上限为 0 或负数时返回截断标记或空", () => {
    expect(sliceHistoryText("abc", 0)).toBe("")
  })
})

describe("buildChatHistory", () => {
  const limits = {
    maxTurns: 2,
    maxMessageChars: 10,
    maxTotalChars: 1000,
  }

  it("空历史返回空数组", () => {
    expect(buildChatHistory([], limits)).toEqual([])
  })

  it("保留顺序与角色", () => {
    const result = buildChatHistory([
      { role: "user", content: "u1" },
      { role: "assistant", content: "a1" },
      { role: "user", content: "u2" },
      { role: "assistant", content: "a2" },
    ], limits)
    expect(result).toEqual([
      { role: "user", content: "u1" },
      { role: "assistant", content: "a1" },
      { role: "user", content: "u2" },
      { role: "assistant", content: "a2" },
    ])
  })

  it("只保留最近 maxTurns 轮", () => {
    const result = buildChatHistory([
      { role: "user", content: "u1" },
      { role: "assistant", content: "a1" },
      { role: "user", content: "u2" },
      { role: "assistant", content: "a2" },
      { role: "user", content: "u3" },
      { role: "assistant", content: "a3" },
    ], limits)
    expect(result).toEqual([
      { role: "user", content: "u2" },
      { role: "assistant", content: "a2" },
      { role: "user", content: "u3" },
      { role: "assistant", content: "a3" },
    ])
  })

  it("单条消息超限时截断", () => {
    const result = buildChatHistory([
      { role: "user", content: "x".repeat(100) },
    ], limits)
    expect(result).toHaveLength(1)
    expect(result[0].content.length).toBeLessThanOrEqual(10)
    expect(result[0].content).toContain("…")
  })

  it("总预算不足时丢弃最旧的整条消息", () => {
    const result = buildChatHistory([
      { role: "user", content: "A".repeat(10) },
      { role: "assistant", content: "B".repeat(10) },
      { role: "user", content: "C".repeat(10) },
      { role: "assistant", content: "D".repeat(10) },
    ], { maxTurns: 5, maxMessageChars: 100, maxTotalChars: 20 })
    expect(result).toEqual([
      { role: "user", content: "C".repeat(10) },
      { role: "assistant", content: "D".repeat(10) },
    ])
  })

  it("裁剪后不会出现无配对的前导 assistant", () => {
    const result = buildChatHistory([
      { role: "user", content: "A".repeat(10) },
      { role: "assistant", content: "B".repeat(10) },
    ], { maxTurns: 5, maxMessageChars: 100, maxTotalChars: 10 })
    // 预算只装得下最新一条 assistant：无配对 user，整体丢弃
    expect(result).toEqual([])
  })

  it("过滤空消息与非法角色", () => {
    const result = buildChatHistory([
      { role: "user", content: "  " },
      { role: "assistant", content: "" },
      { role: "user", content: "有效" },
    ], limits)
    expect(result).toEqual([{ role: "user", content: "有效" }])
  })

  it("maxTurns 为 0 时返回空数组", () => {
    expect(buildChatHistory([
      { role: "user", content: "u" },
      { role: "assistant", content: "a" },
    ], { maxTurns: 0, maxMessageChars: 10, maxTotalChars: 100 })).toEqual([])
  })

  it("默认上限按 20 轮 / 2000 字 / 16000 字执行", () => {
    expect(DEFAULT_HISTORY_LIMITS.maxTurns).toBe(20)
    expect(DEFAULT_HISTORY_LIMITS.maxMessageChars).toBe(2000)
    expect(DEFAULT_HISTORY_LIMITS.maxTotalChars).toBe(16000)
  })
})
