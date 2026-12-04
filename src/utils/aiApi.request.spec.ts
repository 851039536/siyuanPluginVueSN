/**
 * aiApi 请求组装 / 重试的集成测试（mock fetch，不产生真实网络请求）
 */
import type { AiApiConfig } from "@/types/ai"
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { callAI, callAIStream } from "./aiApi"

const CONFIG: AiApiConfig = {
  provider: "deepseek",
  model: "deepseek-v4-flash",
  apiKey: "sk-test",
  customEndpoint: "",
  enableThinking: false,
}

function jsonResponse(payload: unknown, init: { status?: number, headers?: Record<string, string> } = {}): Response {
  return new Response(JSON.stringify(payload), {
    status: init.status ?? 200,
    headers: {
      "Content-Type": "application/json",
      ...init.headers,
    },
  })
}

function successBody(content = "ok"): unknown {
  return { choices: [{ message: { content } }] }
}

/** 构造 SSE 响应；events 为逐条 data 负载（JSON 字符串） */
function sseResponse(events: string[], failAfterFirst = false): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      events.forEach((event) => controller.enqueue(encoder.encode(`data: ${event}\n`)))
      if (failAfterFirst) {
        controller.error(new TypeError("Failed to fetch"))
      } else {
        controller.close()
      }
    },
  })
  return new Response(stream, { status: 200 })
}

function deltaEvent(content: string): string {
  return JSON.stringify({ choices: [{ delta: { content } }] })
}

/** 构造「先送达一条数据、随后断流」的 SSE 响应（用于验证有内容后不得重试） */
function sseResponseThenError(events: string[]): Response {
  const encoder = new TextEncoder()
  let pullCount = 0
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pullCount === 0) {
        events.forEach((event) => controller.enqueue(encoder.encode(`data: ${event}\n`)))
        pullCount++
        return
      }
      controller.error(new TypeError("Failed to fetch"))
    },
  })
  return new Response(stream, { status: 200 })
}

function stubFetch(): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn()
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

function requestBodyOf(fetchMock: ReturnType<typeof vi.fn>, callIndex = 0): any {
  const init = fetchMock.mock.calls[callIndex]?.[1] as RequestInit | undefined
  return JSON.parse(String(init?.body))
}

beforeEach(() => {
  // runWithRetry 会打印重试日志：测试里静音，避免干扰输出
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("callAI 消息组装", () => {
  it("按 system → history → user 顺序组装", async () => {
    const fetchMock = stubFetch()
    fetchMock.mockResolvedValueOnce(jsonResponse(successBody()))

    await callAI("当前问题", CONFIG, {
      systemPrompt: "系统提示",
      history: [
        { role: "user", content: "上一问" },
        { role: "assistant", content: "上一答" },
      ],
      temperature: 0.5,
      maxTokens: 100,
    })

    expect(requestBodyOf(fetchMock).messages).toEqual([
      { role: "system", content: "系统提示" },
      { role: "user", content: "上一问" },
      { role: "assistant", content: "上一答" },
      { role: "user", content: "当前问题" },
    ])
  })

  it("过滤空消息与非 user/assistant 角色，并丢弃孤立的前导 assistant", async () => {
    const fetchMock = stubFetch()
    fetchMock.mockResolvedValueOnce(jsonResponse(successBody()))

    await callAI("当前问题", CONFIG, {
      systemPrompt: "系统提示",
      history: [
        { role: "assistant", content: "孤立回答" },
        { role: "user", content: "   " },
        { role: "user", content: "有效提问" },
      ] as any,
    })

    expect(requestBodyOf(fetchMock).messages).toEqual([
      { role: "system", content: "系统提示" },
      { role: "user", content: "有效提问" },
      { role: "user", content: "当前问题" },
    ])
  })
})

describe("callAI 重试", () => {
  it("5xx 后重试并成功（Retry-After: 0 避免等待）", async () => {
    const fetchMock = stubFetch()
    const onRetry = vi.fn()
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ msg: "boom" }, {
        status: 503,
        headers: { "Retry-After": "0" },
      }))
      .mockResolvedValueOnce(jsonResponse(successBody("重试成功")))

    const result = await callAI("hi", CONFIG, { onRetry, maxTokens: 10 })

    expect(result).toBe("重试成功")
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(onRetry).toHaveBeenCalledWith(expect.objectContaining({ attempt: 1, maxAttempts: 3 }))
  })

  it("401 不重试", async () => {
    const fetchMock = stubFetch()
    const onRetry = vi.fn()
    fetchMock.mockResolvedValueOnce(jsonResponse({ msg: "unauthorized" }, { status: 401 }))

    await expect(callAI("hi", CONFIG, { onRetry })).rejects.toThrow("API请求失败: 401")
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(onRetry).not.toHaveBeenCalled()
  })
})

describe("callAIStream 重试边界", () => {
  it("已收到 chunk 后失败：不重试、不重复输出", async () => {
    const fetchMock = stubFetch()
    fetchMock.mockResolvedValueOnce(sseResponseThenError([deltaEvent("he")]))
    const onChunk = vi.fn()

    await expect(callAIStream("hi", CONFIG, onChunk)).rejects.toThrow("Failed to fetch")

    expect(onChunk).toHaveBeenCalledTimes(1)
    expect(onChunk).toHaveBeenCalledWith("he")
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("未收到任何 chunk 时允许重试", async () => {
    const fetchMock = stubFetch()
    // 第一次连接后立刻断流（无任何 data），第二次返回完整流
    fetchMock
      .mockResolvedValueOnce(sseResponse([], true))
      .mockResolvedValueOnce(sseResponse([deltaEvent("hello")]))
    const onChunk = vi.fn()

    const result = await callAIStream("hi", CONFIG, onChunk)

    expect(result).toBe("hello")
    expect(onChunk).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
