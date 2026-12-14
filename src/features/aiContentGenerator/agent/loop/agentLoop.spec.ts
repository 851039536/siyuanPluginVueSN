import {
  describe,
  expect,
  it,
} from "vitest"
import { Context } from "../cordis"
import LlmRuntime from "../llm"
import SessionStore from "../session"
import ToolRuntime from "../tools"
import SystemPrompt from "../systemPrompt"
import AgentLoop, {
  AgentLoopStuckError,
  AgentMaxStepsError,
  AgentToolBudgetError,
  canonicalToolSignature,
} from "./index"
import * as mockAdapter from "../adapters/mockAdapter"

/** 注册一个最小时间工具，用于验证「模型 → 工具 → 模型」往返 */
const timeTool = {
  name: "tool-time",
  inject: ["tools"],
  apply(ctx: any) {
    ctx.effect(() => ctx.tools.register({
      name: "get_time",
      description: "获取当前时间",
      parameters: {
        type: "object",
        properties: {},
      },
      execute: () => "2026-01-01 00:00:00",
    }))
  },
}

async function createApp(options: {
  maxSteps?: number
  maxToolCalls?: number
  adapter?: any
  provider?: string
} = {}) {
  const app = new Context()
  await app.plugin(LlmRuntime)
  await app.plugin(SessionStore)
  await app.plugin(ToolRuntime)
  await app.plugin(SystemPrompt, { persona: "测试人设" })
  await app.plugin(options.adapter ?? mockAdapter)
  await app.plugin(AgentLoop, {
    provider: options.provider ?? "mock",
    maxSteps: options.maxSteps ?? 4,
    ...(options.maxToolCalls ? { maxToolCalls: options.maxToolCalls } : {}),
  })
  await app.plugin(timeTool)
  return app
}

describe("AgentLoop", () => {
  it("模型调用工具后，会话日志与最终回答正确", async () => {
    const app = await createApp()
    const session = app.sessions.create()

    const answer = await app.agentLoop.run(session, "现在几点？")

    expect(answer).toContain("工具返回了结果")
    expect(answer).toContain("2026-01-01 00:00:00")
    expect(session.log.map((entry) => entry.type)).toEqual([
      "user",
      "assistant",
      "tool-result",
      "assistant",
    ])
  })

  it("system 提示词与工具清单进入请求，消息按 system → 会话顺序组装", async () => {
    const requests: any[] = []
    const capture = {
      name: "llm-capture",
      inject: ["llm"],
      apply(ctx: any) {
        ctx.effect(() => ctx.llm.registerAdapter("capture", {
          async *stream(request: any) {
            requests.push(request)
            yield {
              type: "text",
              text: "done",
            }
          },
        }))
      },
    }
    const app = await createApp({
      adapter: capture,
      provider: "capture",
    })
    const session = app.sessions.create()

    await app.agentLoop.run(session, "你好")

    expect(requests).toHaveLength(1)
    expect(requests[0].messages[0]).toEqual({
      role: "system",
      content: expect.stringContaining("测试人设"),
    })
    expect(requests[0].messages[1]).toEqual({
      role: "user",
      content: "你好",
    })
    expect(requests[0].tools.map((tool: any) => tool.name)).toContain("get_time")
  })

  it("requireFirstTool：首步强制指定工具，后续步恢复 auto", async () => {
    const requests: any[] = []
    const scripted = {
      name: "llm-force-first",
      inject: ["llm"],
      apply(ctx: any) {
        ctx.effect(() => ctx.llm.registerAdapter("force-first", {
          async *stream(request: any) {
            requests.push(request)
            const last = request.messages[request.messages.length - 1]
            if (last.role === "tool") {
              yield {
                type: "text",
                text: "完成",
              }
              return
            }
            yield {
              type: "tool-call",
              call: {
                id: "force-1",
                name: "get_time",
                arguments: "{}",
              },
            }
          },
        }))
      },
    }
    const app = await createApp({
      adapter: scripted,
      provider: "force-first",
    })
    const session = app.sessions.create()

    const answer = await app.agentLoop.run(session, "读取后回答", {
      requireFirstTool: "get_time",
    })

    expect(answer).toBe("完成")
    expect(requests[0].toolChoice).toEqual({
      type: "function",
      function: { name: "get_time" },
    })
    expect(requests[1].toolChoice).toBeUndefined()
  })

  it("达到最大步数抛 AgentMaxStepsError，不把提示语当回答", async () => {
    const alwaysTool = {
      name: "llm-always-tool",
      inject: ["llm"],
      apply(ctx: any) {
        ctx.effect(() => ctx.llm.registerAdapter("always-tool", {
          async *stream() {
            yield {
              type: "tool-call",
              call: {
                id: "c1",
                name: "get_time",
                arguments: "{}",
              },
            }
          },
        }))
      },
    }
    const app = await createApp({
      adapter: alwaysTool,
      provider: "always-tool",
      maxSteps: 2,
    })
    const session = app.sessions.create()

    await expect(app.agentLoop.run(session, "循环")).rejects.toBeInstanceOf(AgentMaxStepsError)
    // user + 2 轮（assistant + tool-result）
    expect(session.log).toHaveLength(5)
  })

  it("已取消的 signal：不写会话、不调用模型", async () => {
    const app = await createApp()
    const session = app.sessions.create()
    const controller = new AbortController()
    controller.abort()

    await expect(app.agentLoop.run(session, "hi", {
      signal: controller.signal,
    })).rejects.toMatchObject({ name: "AbortError" })
    expect(session.log).toHaveLength(0)
  })

  it("工具抛错：错误文本作为 tool-result 回给模型", async () => {
    const boomTool = {
      name: "tool-boom",
      inject: ["tools"],
      apply(ctx: any) {
        ctx.effect(() => ctx.tools.register({
          name: "boom",
          description: "always throws",
          parameters: {
            type: "object",
            properties: {},
          },
          execute: () => {
            throw new Error("炸了")
          },
        }))
      },
    }
    const scripted = {
      name: "llm-scripted",
      inject: ["llm"],
      apply(ctx: any) {
        ctx.effect(() => ctx.llm.registerAdapter("scripted", {
          async *stream(request: any) {
            const last = request.messages[request.messages.length - 1]
            if (last.role === "tool") {
              yield {
                type: "text",
                text: `收到：${last.content}`,
              }
              return
            }
            yield {
              type: "tool-call",
              call: {
                id: "boom-1",
                name: "boom",
                arguments: "{}",
              },
            }
          },
        }))
      },
    }
    const app = await createApp({
      adapter: scripted,
      provider: "scripted",
    })
    await app.plugin(boomTool)
    const session = app.sessions.create()

    const answer = await app.agentLoop.run(session, "调用 boom")

    expect(answer).toContain("工具出错：炸了")
  })

  it("工具参数非法 JSON 时按空对象执行", async () => {
    const scripted = {
      name: "llm-bad-args",
      inject: ["llm"],
      apply(ctx: any) {
        ctx.effect(() => ctx.llm.registerAdapter("bad-args", {
          async *stream(request: any) {
            const last = request.messages[request.messages.length - 1]
            if (last.role === "tool") {
              yield {
                type: "text",
                text: "ok",
              }
              return
            }
            yield {
              type: "tool-call",
              call: {
                id: "bad-1",
                name: "get_time",
                arguments: "{not json",
              },
            }
          },
        }))
      },
    }
    const app = await createApp({
      adapter: scripted,
      provider: "bad-args",
    })
    const session = app.sessions.create()

    await expect(app.agentLoop.run(session, "x")).resolves.toBe("ok")
  })

  it("同一工具重复调用：第三次跳过、第五次中止整轮", async () => {
    const alwaysSame = {
      name: "llm-repeat",
      inject: ["llm"],
      apply(ctx: any) {
        ctx.effect(() => ctx.llm.registerAdapter("repeat", {
          async *stream() {
            yield {
              type: "tool-call",
              call: {
                id: `repeat-${Date.now()}-${Math.random()}`,
                name: "get_time",
                arguments: "{\"x\":1,\"y\":2}",
              },
            }
          },
        }))
      },
    }
    const app = await createApp({
      adapter: alwaysSame,
      provider: "repeat",
      maxSteps: 10,
    })
    const session = app.sessions.create()

    await expect(app.agentLoop.run(session, "循环")).rejects.toBeInstanceOf(AgentLoopStuckError)

    const toolResults = session.log.filter((entry) => entry.type === "tool-result")
    // 第 1、2 次执行，第 3、4 次跳过，第 5 次直接抛错
    expect(toolResults).toHaveLength(4)
    expect(toolResults[2].type === "tool-result" ? toolResults[2].state : "").toBe("skipped")
    expect(toolResults[3].type === "tool-result" ? toolResults[3].state : "").toBe("skipped")
  })

  it("工具调用次数超预算时中止", async () => {
    const alwaysTool = {
      name: "llm-budget",
      inject: ["llm"],
      apply(ctx: any) {
        let call = 0
        ctx.effect(() => ctx.llm.registerAdapter("budget", {
          async *stream() {
            call++
            yield {
              type: "tool-call",
              call: {
                id: `budget-${call}`,
                name: "get_time",
                arguments: `{"n":${call}}`,
              },
            }
          },
        }))
      },
    }
    const app = await createApp({
      adapter: alwaysTool,
      provider: "budget",
      maxSteps: 10,
      maxToolCalls: 2,
    })
    const session = app.sessions.create()

    await expect(app.agentLoop.run(session, "预算")).rejects.toBeInstanceOf(AgentToolBudgetError)
  })

  it("canonicalToolSignature 忽略对象键顺序", () => {
    expect(canonicalToolSignature("t", { a: 1, b: 2 }))
      .toBe(canonicalToolSignature("t", { b: 2, a: 1 }))
    expect(canonicalToolSignature("t", { a: 1 })).not.toBe(canonicalToolSignature("u", { a: 1 }))
  })
})
