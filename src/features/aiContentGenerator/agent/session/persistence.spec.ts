import {
  describe,
  expect,
  it,
} from "vitest"
import type { SessionLogEntry } from "./compact"
import type { AgentSessionSlot, StoredAgentSession } from "./persistence"
import {
  AGENT_SESSION_MAX_ENTRIES,
  AGENT_SESSION_MAX_ENTRY_CHARS,
  AgentSessionStorage,
  buildStoredSession,
  capStoredSessions,
  estimateSessionChars,
  sanitizeStoredSession,
  sessionTitleFromEntries,
  trimEntriesToBudget,
  trimSessionEntries,
  trimSessionEntry,
} from "./persistence"

function user(text: string, ts = 1): SessionLogEntry {
  return {
    type: "user",
    text,
    ts,
  }
}

function toolResult(content: string, ts = 2): SessionLogEntry {
  return {
    type: "tool-result",
    toolCallId: "c1",
    name: "search_blocks",
    content,
    ts,
  }
}

function stored(id: string, updatedAt: number, entries: SessionLogEntry[] = [user("hi")]): StoredAgentSession {
  return {
    id,
    title: id,
    createdAt: updatedAt,
    updatedAt,
    entries,
  }
}

class FakeSlot implements AgentSessionSlot {
  data: StoredAgentSession[] = []

  async loadOrDefault(): Promise<StoredAgentSession[]> {
    return JSON.parse(JSON.stringify(this.data)) as StoredAgentSession[]
  }

  async save(value: StoredAgentSession[]): Promise<boolean> {
    this.data = JSON.parse(JSON.stringify(value)) as StoredAgentSession[]
    return true
  }
}

describe("session persistence 纯函数", () => {
  it("trimSessionEntry 截断超长正文并保留类型", () => {
    const trimmed = trimSessionEntry(toolResult("x".repeat(100)), 10)
    expect(trimmed.type).toBe("tool-result")
    if (trimmed.type === "tool-result") {
      expect(trimmed.content).toContain("已截断")
      expect(trimmed.content.length).toBeGreaterThan(10)
    }
  })

  it("trimSessionEntries 保留最近 N 条并丢弃开头孤立项", () => {
    const entries = [
      { type: "assistant", text: "孤立助手", ts: 1 } as SessionLogEntry,
      user("u1", 2),
      user("u2", 3),
      user("u3", 4),
    ]
    const trimmed = trimSessionEntries(entries, 2)
    expect(trimmed).toHaveLength(2)
    expect(trimmed[0].type).toBe("user")
    expect(trimmed.map((entry) => entry.type)).toEqual(["user", "user"])
  })

  it("capStoredSessions 去重、倒序并限制个数", () => {
    const capped = capStoredSessions([
      stored("a", 1),
      stored("b", 3),
      stored("a", 2),
      stored("c", 4),
    ], 2)
    expect(capped.map((session) => session.id)).toEqual(["c", "b"])
  })

  it("capStoredSessions 按总字符淘汰最旧会话但至少保留一个", () => {
    const bigEntries = [user("x".repeat(1_000))]
    const capped = capStoredSessions([
      stored("new", 3, bigEntries),
      stored("old", 1, bigEntries),
    ], 10, 1_100)
    expect(capped.map((session) => session.id)).toEqual(["new"])
  })

  it("sessionTitleFromEntries 取首条用户消息并截断", () => {
    expect(sessionTitleFromEntries([user("  你好  世界 "), user("x")])).toBe("你好 世界")
    expect(sessionTitleFromEntries([user("a".repeat(80))])).toHaveLength(41)
    expect(sessionTitleFromEntries([user("   ")])).toBe("未命名会话")
  })

  it("buildStoredSession 自动裁剪并补标题", () => {
    const session = buildStoredSession({
      id: "s1",
      title: "",
      entries: [
        user("问题"),
        toolResult("x".repeat(AGENT_SESSION_MAX_ENTRY_CHARS + 1)),
      ],
      summary: "摘要",
    })
    expect(session.entries).toHaveLength(2)
    expect(session.title).toBe("问题")
    expect(session.summary).toBe("摘要")
    expect(estimateSessionChars(session)).toBeGreaterThan(0)
  })

  it("trimEntriesToBudget 从最旧开始丢弃并保证以 user 开头", () => {
    const entries: SessionLogEntry[] = [
      user("u1", 1),
      { type: "assistant", text: "a".repeat(100), ts: 2 },
      user("u2", 3),
      { type: "assistant", text: "b".repeat(100), ts: 4 },
    ]
    const kept = trimEntriesToBudget(entries, 150, 1)
    expect(kept.length).toBe(2)
    expect(kept[0].type).toBe("user")
  })

  it("sanitizeStoredSession 丢弃损坏/无用户消息的数据并补标题", () => {
    expect(sanitizeStoredSession(null)).toBeNull()
    expect(sanitizeStoredSession({ id: "x" })).toBeNull()
    expect(sanitizeStoredSession({
      id: "s",
      entries: [toolResult("孤立结果")],
      updatedAt: 1,
    })).toBeNull()

    const good = sanitizeStoredSession({
      id: "s",
      entries: [user("你好")],
      updatedAt: 2,
    })
    expect(good).toMatchObject({
      id: "s",
      title: "你好",
      updatedAt: 2,
    })
  })
})

describe("AgentSessionStorage", () => {
  it("save 会 upsert、裁剪并串行写盘（并发不互相覆盖）", async () => {
    const slot = new FakeSlot()
    const storage = new AgentSessionStorage({} as any, slot)

    await Promise.all([
      storage.save(stored("a", 1)),
      storage.save(stored("b", 2)),
    ])

    const list = await storage.list()
    expect(list.map((session) => session.id).sort()).toEqual(["a", "b"])
    expect(slot.data).toHaveLength(2)
  })

  it("remove/clear/get 行为正确", async () => {
    const slot = new FakeSlot()
    slot.data = [stored("a", 1), stored("b", 2)]
    const storage = new AgentSessionStorage({} as any, slot)

    expect((await storage.get("a"))?.id).toBe("a")
    expect(await storage.get("missing")).toBeNull()

    await storage.remove("a")
    expect((await storage.list()).map((session) => session.id)).toEqual(["b"])

    await storage.clear()
    expect(await storage.list()).toEqual([])
  })

  it("save 失败抛出（由运行时捕获，不阻断生成）", async () => {
    const slot: AgentSessionSlot = {
      async loadOrDefault() {
        return []
      },
      async save() {
        return false
      },
    }
    const storage = new AgentSessionStorage({} as any, slot)
    await expect(storage.save(stored("a", 1))).rejects.toThrow()
  })

  it("默认上限常量与注册表口径一致", () => {
    expect(AGENT_SESSION_MAX_ENTRIES).toBe(200)
    expect(AGENT_SESSION_MAX_ENTRY_CHARS).toBe(8_000)
  })
})
