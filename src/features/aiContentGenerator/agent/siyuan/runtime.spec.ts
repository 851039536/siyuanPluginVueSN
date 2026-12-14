import type { AiChatStreamEvent } from "@/types/ai"
import { streamChatWithTools } from "@/utils/aiApi"
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { AgentRuntime } from "./runtime"
import type { AgentRunContext } from "./runContext"
import type { AgentSessionRepository, StoredAgentSession } from "../session/persistence"

vi.mock("@/utils/aiApi", () => ({
  streamChatWithTools: vi.fn(),
}))

vi.mock("@/api", () => ({
  createSnapshot: vi.fn().mockResolvedValue("snap-1"),
  deleteBlock: vi.fn(),
  updateBlock: vi.fn(),
  appendBlock: vi.fn(),
  exportMdContent: vi.fn().mockResolvedValue({ content: "正文" }),
  getBlockMarkdown: vi.fn().mockResolvedValue("正文"),
  getBlockByID: vi.fn(),
  sql: vi.fn(),
}))

const RUN: AgentRunContext = {
  target: {
    id: "doc-1",
    title: "测试文档",
    isBlock: false,
    content: "正文",
  },
  baseSystemPrompt: "技能人设",
  webSearch: false,
  searchConfig: null,
}

function scriptedStream(script: (messages: any[]) => AsyncGenerator<AiChatStreamEvent>): void {
  vi.mocked(streamChatWithTools).mockImplementation(((messages: any[]) => script(messages)) as any)
}

beforeEach(() => {
  vi.mocked(streamChatWithTools).mockReset()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("AgentRuntime", () => {
  it("模型调用工具后产出最终正文，并转发工具事件", async () => {
    scriptedStream(async function* (messages) {
      const last = messages[messages.length - 1]
      if (last?.role === "tool") {
        yield {
          type: "text",
          text: "最终正文",
        }
        return
      }
      yield {
        type: "tool-call",
        call: {
          id: "c1",
          name: "get_current_document",
          arguments: "{}",
        },
      }
    })

    const runtime = new AgentRuntime({} as any)
    const hooks = {
      onTextDelta: vi.fn(),
      onStep: vi.fn(),
      onToolStart: vi.fn(),
      onToolResult: vi.fn(),
    }

    const answer = await runtime.run("润色当前文档", RUN, hooks, {})

    expect(answer).toBe("最终正文")
    expect(hooks.onStep).toHaveBeenCalledWith(1)
    expect(hooks.onToolStart).toHaveBeenCalledWith(expect.objectContaining({
      name: "get_current_document",
    }))
    expect(hooks.onToolResult).toHaveBeenCalledWith(
      expect.objectContaining({ name: "get_current_document" }),
      expect.objectContaining({ content: expect.stringContaining("正文") }),
    )
    expect(hooks.onTextDelta).toHaveBeenCalledWith("最终正文")

    await runtime.dispose()
  })

  it("跨轮复用同一会话：第二轮 messages 含上一轮 assistant/user", async () => {
    const captured: any[][] = []
    scriptedStream(async function* (messages) {
      captured.push(messages)
      yield {
        type: "text",
        text: `第 ${captured.length} 次`,
      }
    })

    const runtime = new AgentRuntime({} as any)
    await runtime.run("第一问", RUN, {})
    await runtime.run("第二问", RUN, {})

    expect(captured[0]).toHaveLength(2)
    expect(captured[1].map((message) => message.role)).toEqual([
      "system",
      "user",
      "assistant",
      "user",
    ])

    await runtime.dispose()
  })

  it("resetSession 后从新会话开始", async () => {
    const captured: any[][] = []
    scriptedStream(async function* (messages) {
      captured.push(messages)
      yield {
        type: "text",
        text: "ok",
      }
    })

    const runtime = new AgentRuntime({} as any)
    await runtime.run("第一问", RUN, {})
    runtime.resetSession()
    await runtime.run("第二问", RUN, {})

    expect(captured[1]).toHaveLength(2)
    await runtime.dispose()
  })

  it("运行失败回滚本轮会话，不留「有 user 无 assistant」", async () => {
    scriptedStream(async function* () {
      throw new Error("boom")
    })
    const runtime = new AgentRuntime({} as any)
    await expect(runtime.run("失败的一轮", RUN, {})).rejects.toThrow("boom")

    const captured: any[][] = []
    scriptedStream(async function* (messages) {
      captured.push(messages)
      yield {
        type: "text",
        text: "ok",
      }
    })
    await runtime.run("下一轮", RUN, {})

    // 若上一轮未回滚，这里会是 system + user(失败) + user(下一轮)
    expect(captured[0]).toHaveLength(2)
    await runtime.dispose()
  })

  it("已取消 signal：抛 AbortError 且不调用模型", async () => {
    scriptedStream(async function* () {
      yield {
        type: "text",
        text: "不应到达",
      }
    })

    const runtime = new AgentRuntime({} as any)
    const controller = new AbortController()
    controller.abort()

    await expect(runtime.run("x", RUN, {}, {
      signal: controller.signal,
    })).rejects.toMatchObject({ name: "AbortError" })
    expect(streamChatWithTools).not.toHaveBeenCalled()

    await runtime.dispose()
  })

  it("dispose 可重复调用，卸载后可重新组装运行", async () => {
    scriptedStream(async function* () {
      yield {
        type: "text",
        text: "ok",
      }
    })

    const runtime = new AgentRuntime({} as any)
    await runtime.run("x", RUN, {})
    await runtime.dispose()
    await runtime.dispose()

    await expect(runtime.run("y", RUN, {})).resolves.toBe("ok")
    await runtime.dispose()
  })

  it("运行结束后把会话落盘（user + assistant，标题取首条用户消息）", async () => {
    const saved: StoredAgentSession[] = []
    const repo: AgentSessionRepository = {
      async list() {
        return saved
      },
      async get(id) {
        return saved.find((item) => item.id === id) ?? null
      },
      async save(session) {
        const index = saved.findIndex((item) => item.id === session.id)
        if (index >= 0) saved[index] = session
        else saved.push(session)
      },
      async remove(id) {
        const index = saved.findIndex((item) => item.id === id)
        if (index >= 0) saved.splice(index, 1)
      },
      async clear() {
        saved.length = 0
      },
    }
    scriptedStream(async function* () {
      yield {
        type: "text",
        text: "最终正文",
      }
    })

    const runtime = new AgentRuntime({} as any, { sessionStorage: repo })
    await runtime.run("这次的问题", RUN, {})

    expect(saved).toHaveLength(1)
    expect(saved[0].title).toContain("这次的问题")
    expect(saved[0].entries.map((entry) => entry.type)).toEqual(["user", "assistant"])
    await runtime.dispose()
  })

  it("restoreSession 把历史消息带进下一轮请求", async () => {
    const stored: StoredAgentSession = {
      id: "s-old",
      title: "旧会话",
      createdAt: 1,
      updatedAt: 2,
      entries: [
        {
          type: "user",
          text: "旧问题",
          ts: 1,
        },
        {
          type: "assistant",
          text: "旧回答",
          ts: 2,
        },
      ],
    }
    const repo: AgentSessionRepository = {
      async list() {
        return [stored]
      },
      async get(id) {
        return id === stored.id ? stored : null
      },
      async save() {},
      async remove() {},
      async clear() {},
    }

    const captured: any[][] = []
    scriptedStream(async function* (messages) {
      captured.push(messages)
      yield {
        type: "text",
        text: "ok",
      }
    })

    const runtime = new AgentRuntime({} as any, { sessionStorage: repo })
    await expect(runtime.restoreSession("s-old")).resolves.not.toBeNull()
    await runtime.run("新问题", RUN, {})

    expect(captured[0].map((message) => message.role)).toEqual([
      "system",
      "user",
      "assistant",
      "user",
    ])
    expect(captured[0][1].content).toBe("旧问题")
    expect(captured[0][2].content).toBe("旧回答")
    await runtime.dispose()
  })
})
