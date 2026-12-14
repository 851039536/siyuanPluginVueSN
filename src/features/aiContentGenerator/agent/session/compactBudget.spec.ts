import {
  describe,
  expect,
  it,
} from "vitest"
import type { SessionLogEntry } from "./compact"
import {
  compactSessionLogWithBudget,
  estimateEventChars,
  summarizeDroppedEvents,
} from "./compact"
import { Context } from "../cordis"
import SessionStore, { Session } from "./index"

function user(text: string, ts = 1): SessionLogEntry {
  return {
    type: "user",
    text,
    ts,
  }
}

function assistant(text: string, ts = 1): SessionLogEntry {
  return {
    type: "assistant",
    text,
    ts,
  }
}

function toolResult(name: string, content: string, ts = 1): SessionLogEntry {
  return {
    type: "tool-result",
    toolCallId: "c1",
    name,
    content,
    state: "done",
    ts,
  }
}

describe("compactSessionLogWithBudget", () => {
  it("未超预算时原样保留、不生成摘要", () => {
    const log = [user("你好"), assistant("你好，有什么可以帮你？")]
    const result = compactSessionLogWithBudget(log, {
      budgetChars: 1_000,
      maxEvents: 60,
      minRecentEvents: 2,
    })
    expect(result.kept).toEqual(log)
    expect(result.summary).toBe("")
    expect(result.dropped).toBe(0)
  })

  it("超预算时保留最近事件并生成确定性摘要", () => {
    const log = [
      user("很早的问题"),
      toolResult("search_documents", "很长的检索结果".repeat(50)),
      assistant("很早的回答"),
      user("最近的问题"),
      assistant("最近的回答"),
    ]
    const result = compactSessionLogWithBudget(log, {
      budgetChars: 20,
      maxEvents: 60,
      minRecentEvents: 2,
    })

    expect(result.dropped).toBeGreaterThan(0)
    expect(result.summary).toContain("用户：")
    expect(result.kept.length).toBeGreaterThan(0)
    expect(result.kept[0].type).toBe("user")
  })

  it("至少保留 minRecentEvents 条（即使预算为 0）", () => {
    const log = [
      user("1"),
      assistant("2"),
      user("3"),
      assistant("4"),
    ]
    const result = compactSessionLogWithBudget(log, {
      budgetChars: 0,
      maxEvents: 60,
      minRecentEvents: 3,
    })
    // 保留最近 3 条后开头是 assistant，按「kept 必须以 user 开头」再丢一条
    expect(result.kept.length).toBe(2)
    expect(result.kept[0].type).toBe("user")
  })

  it("maxEvents 先截断并计入摘要", () => {
    const log = Array.from({ length: 10 }, (_, i) => user(`消息${i}`))
    const result = compactSessionLogWithBudget(log, {
      budgetChars: 10_000,
      maxEvents: 3,
      minRecentEvents: 1,
    })
    expect(result.kept).toHaveLength(3)
    expect(result.dropped).toBe(7)
    expect(result.summary).toContain("消息6")
  })

  it("estimateEventChars 对 tool-result 取 content 长度", () => {
    expect(estimateEventChars(user("abc"))).toBe(3)
    expect(estimateEventChars(toolResult("t", "abcdef"))).toBe(6)
  })

  it("summarizeDroppedEvents 在字符上限内截断并标注剩余条数", () => {
    const summary = summarizeDroppedEvents([
      user("a".repeat(200)),
      assistant("b".repeat(200)),
      toolResult("t", "c".repeat(200)),
    ], 300)
    expect(summary.length).toBeLessThanOrEqual(320)
    expect(summary).toContain("未列入摘要")
  })
})

describe("Session.applyBudgetCompaction", () => {
  it("压缩后把摘要写入会话并跨轮合并", async () => {
    const app = new Context()
    await app.plugin(SessionStore)
    const session: Session = app.sessions.create()
    session.replaceLog([
      user("旧问题"),
      assistant("旧回答".repeat(100)),
      user("新问题"),
      assistant("新回答"),
    ])

    const first = session.applyBudgetCompaction({
      budgetChars: 10,
      maxEvents: 60,
      minRecentEvents: 1,
      summaryMaxChars: 200,
    })
    expect(first.dropped).toBeGreaterThan(0)
    expect(session.summary.length).toBeGreaterThan(0)

    session.applyBudgetCompaction({
      budgetChars: 10,
      maxEvents: 60,
      minRecentEvents: 1,
      summaryMaxChars: 200,
    })
    expect(session.summary.length).toBeLessThanOrEqual(201)
  })

  it("replaceLog/reset 可恢复与清空", async () => {
    const app = new Context()
    await app.plugin(SessionStore)
    const session = app.sessions.create()
    session.replaceLog([user("历史")], "摘要")
    expect(session.log).toHaveLength(1)
    expect(session.summary).toBe("摘要")
    session.reset()
    expect(session.log).toHaveLength(0)
    expect(session.summary).toBe("")
  })
})
