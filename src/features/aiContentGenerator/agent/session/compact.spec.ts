import {
  describe,
  expect,
  it,
} from "vitest"
import type { SessionLogEntry } from "./compact"
import { compactSessionLog } from "./compact"

function user(text: string, ts = 0): SessionLogEntry {
  return {
    type: "user",
    text,
    ts,
  }
}

function assistant(text: string, ts = 0): SessionLogEntry {
  return {
    type: "assistant",
    text,
    ts,
  }
}

function toolResult(ts = 0): SessionLogEntry {
  return {
    type: "tool-result",
    toolCallId: "c1",
    name: "get_time",
    content: "now",
    ts,
  }
}

describe("compactSessionLog", () => {
  it("未超上限时原样返回（同一引用）", () => {
    const log = [user("u1"), assistant("a1")]
    expect(compactSessionLog(log, 10)).toBe(log)
  })

  it("超上限时保留最近事件", () => {
    const log = [user("u1"), assistant("a1"), user("u2"), assistant("a2")]
    expect(compactSessionLog(log, 2)).toEqual([user("u2"), assistant("a2")])
  })

  it("裁剪后丢弃开头的孤立 assistant / tool-result", () => {
    const log = [user("u1"), assistant("a1"), user("u2"), assistant("a2"), toolResult()]
    const compacted = compactSessionLog(log, 3)

    expect(compacted[0]?.type).toBe("user")
    expect(compacted.map((entry) => entry.type)).toEqual(["user", "assistant", "tool-result"])
  })

  it("找不到 user 时返回空数组（不产出非法消息序列）", () => {
    const log = [assistant("a1"), assistant("a2")]
    expect(compactSessionLog(log, 1)).toEqual([])
  })

  it("maxEvents <= 0 视为不裁剪", () => {
    const log = [user("u1"), assistant("a1")]
    expect(compactSessionLog(log, 0)).toBe(log)
  })
})
