/**
 * aiApi 工具调用层单测（mock fetch，覆盖请求组装 / 工具分片 / 重试边界 / 回退信号）
 */
import type { AiApiConfig, AiChatStreamEvent, AiWireMessage } from "@/types/ai"
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import {
  AiToolUnsupportedError,
  callAIStream,
  streamChatWithTools,
  supportsToolCalling,
} from "./aiApi"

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

/** 构造 SSE 响应；failAfterFirst=true 时先送达全部事件再断流 */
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

/** 先送达一条数据、随后断流（验证已有输出后不得重试） */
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

function requestBodyOf(fetchMock: ReturnType<typeof vi.fn>): any {
  const init = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined
  return JSON.parse(String(init?.body))
}

async function collect(events: AsyncIterable<AiChatStreamEvent>): Promise<AiChatStreamEvent[]> {
  const result: AiChatStreamEvent[] = []
  for await (const event of events) {
    result.push(event)
  }
  return result
}

const TEXT_EVENT = JSON.stringify({ choices: [{ delta: { content: "你好" } }] })
const TOOL_EVENT_1 = JSON.stringify({
  choices: [{
    delta: {
      tool_calls: [{
        index: 0,
        id: "call_1",
        function: {
          name: "read_document",
          arguments: "{\"id\":",
        },
      }],
    },
  }],
})
const TOOL_EVENT_2 = JSON.stringify({
  choices: [{
    delta: {
      tool_calls: [{
        index: 0,
        function: {
          arguments: "\"abc\"}",
        },
      }],
    },
  }],
})

const USER_MESSAGES: AiWireMessage[] = [
  { role: "user", content: "润色当前文档" },
]

const TOOL_SCHEMA = {
  name: "read_document",
  description: "读取文档",
  parameters: {
    type: "object",
    properties: { id: { type: "string" } },
    required: ["id"],
  },
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("supportsToolCalling", () => {
  it("通义以外均视为支持", () => {
    expect(supportsToolCalling("tongyi")).toBe(false)
    expect(supportsToolCalling("deepseek")).toBe(true)
    expect(supportsToolCalling("xiaomi")).toBe(true)
    expect(supportsToolCalling("opencode")).toBe(true)
    expect(supportsToolCalling("custom")).toBe(true)
  })
})

describe("streamChatWithTools 请求组装", () => {
  it("工具流文本：tools / tool_choice / stream 均符合协议，DeepSeek V4 强制关闭思考", async () => {
    const fetchMock = stubFetch()
    fetchMock.mockResolvedValueOnce(sseResponse([TEXT_EVENT]))

    const events = await collect(streamChatWithTools(USER_MESSAGES, CONFIG, {
      tools: [TOOL_SCHEMA],
      temperature: 0.3,
      maxTokens: 1234,
    }))

    expect(events).toEqual([{ type: "text", text: "你好" }])

    const body = requestBodyOf(fetchMock)
    expect(body.stream).toBe(true)
    expect(body.max_tokens).toBe(1234)
    expect(body.tools).toEqual([{ type: "function", function: TOOL_SCHEMA }])
    expect(body.tool_choice).toBe("auto")
    expect(body.thinking).toEqual({ type: "disabled" })
    expect(body.temperature).toBeUndefined()
    expect(body.messages).toEqual([{ role: "user", content: "润色当前文档" }])
  })

  it("toolChoice 指定 function 时写入 tool_choice", async () => {
    const fetchMock = stubFetch()
    fetchMock.mockResolvedValueOnce(sseResponse([TEXT_EVENT]))

    await collect(streamChatWithTools(USER_MESSAGES, CONFIG, {
      tools: [TOOL_SCHEMA],
      toolChoice: {
        type: "function",
        function: { name: "read_document" },
      },
    }))

    expect(requestBodyOf(fetchMock).tool_choice).toEqual({
      type: "function",
      function: { name: "read_document" },
    })
  })

  it("接口拒绝强制 tool_choice 时降级 auto 重试一次", async () => {
    const fetchMock = stubFetch()
    fetchMock
      .mockResolvedValueOnce(jsonResponse({
        error: "tool_choice is not supported",
      }, { status: 400 }))
      .mockResolvedValueOnce(sseResponse([TEXT_EVENT]))

    const events = await collect(streamChatWithTools(USER_MESSAGES, CONFIG, {
      tools: [TOOL_SCHEMA],
      toolChoice: {
        type: "function",
        function: { name: "read_document" },
      },
    }))

    expect(events).toEqual([{ type: "text", text: "你好" }])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(requestBodyOf(fetchMock)).toBeTruthy()
    const secondBody = JSON.parse(String((fetchMock.mock.calls[1]?.[1] as RequestInit | undefined)?.body))
    expect(secondBody.tool_choice).toBe("auto")
  })

  it("强制 tool_choice + auto 均被拒绝 → AiToolUnsupportedError", async () => {
    const fetchMock = stubFetch()
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ error: "tool_choice unsupported" }, { status: 400 }))
      .mockResolvedValueOnce(jsonResponse({ error: "tools unsupported" }, { status: 400 }))

    await expect(collect(streamChatWithTools(USER_MESSAGES, CONFIG, {
      tools: [TOOL_SCHEMA],
      toolChoice: {
        type: "function",
        function: { name: "read_document" },
      },
    }))).rejects.toBeInstanceOf(AiToolUnsupportedError)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("非 V4 模型保留 temperature、不带 thinking", async () => {
    const fetchMock = stubFetch()
    fetchMock.mockResolvedValueOnce(sseResponse([TEXT_EVENT]))

    await collect(streamChatWithTools(USER_MESSAGES, {
      ...CONFIG,
      provider: "custom",
      model: "my-model",
      customEndpoint: "https://example.com/v1",
    }, { temperature: 0.9 }))

    const body = requestBodyOf(fetchMock)
    expect(body.temperature).toBe(0.9)
    expect(body.thinking).toBeUndefined()
  })

  it("assistant.toolCalls 与 tool 结果按协议映射", async () => {
    const fetchMock = stubFetch()
    fetchMock.mockResolvedValueOnce(sseResponse([TEXT_EVENT]))

    await collect(streamChatWithTools([
      { role: "system", content: "sys" },
      { role: "user", content: "q" },
      {
        role: "assistant",
        content: "",
        toolCalls: [{
          id: "c1",
          name: "read_document",
          arguments: "{\"id\":\"a\"}",
        }],
      },
      {
        role: "tool",
        content: "正文",
        toolCallId: "c1",
      },
    ], CONFIG, { tools: [TOOL_SCHEMA] }))

    expect(requestBodyOf(fetchMock).messages).toEqual([
      { role: "system", content: "sys" },
      { role: "user", content: "q" },
      {
        role: "assistant",
        content: null,
        tool_calls: [{
          id: "c1",
          type: "function",
          function: {
            name: "read_document",
            arguments: "{\"id\":\"a\"}",
          },
        }],
      },
      {
        role: "tool",
        content: "正文",
        tool_call_id: "c1",
      },
    ])
  })
})

describe("streamChatWithTools 工具分片", () => {
  it("按 index 拼接 name/arguments，流结束后一次性产出 tool-call", async () => {
    const fetchMock = stubFetch()
    fetchMock.mockResolvedValueOnce(sseResponse([TOOL_EVENT_1, TOOL_EVENT_2]))

    const events = await collect(streamChatWithTools(USER_MESSAGES, CONFIG, {
      tools: [TOOL_SCHEMA],
    }))

    expect(events).toEqual([{
      type: "tool-call",
      call: {
        id: "call_1",
        name: "read_document",
        arguments: "{\"id\":\"abc\"}",
      },
    }])
  })

  it("缺失 id 时回退为 call_<index>", async () => {
    const fetchMock = stubFetch()
    fetchMock.mockResolvedValueOnce(sseResponse([
      JSON.stringify({
        choices: [{
          delta: {
            tool_calls: [{
              index: 0,
              function: {
                name: "get_time",
                arguments: "{}",
              },
            }],
          },
        }],
      }),
    ]))

    const events = await collect(streamChatWithTools(USER_MESSAGES, CONFIG))
    expect(events).toEqual([{
      type: "tool-call",
      call: {
        id: "call_0",
        name: "get_time",
        arguments: "{}",
      },
    }])
  })
})

describe("streamChatWithTools 回退信号", () => {
  it("通义不发起请求，直接抛 AiToolUnsupportedError", async () => {
    const fetchMock = stubFetch()

    await expect(collect(streamChatWithTools(USER_MESSAGES, {
      ...CONFIG,
      provider: "tongyi",
    }))).rejects.toBeInstanceOf(AiToolUnsupportedError)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("400 + 不支持 tools 的错误体 → AiToolUnsupportedError", async () => {
    const fetchMock = stubFetch()
    fetchMock.mockResolvedValueOnce(jsonResponse({
      error: "tools are not supported by this model",
    }, { status: 400 }))

    await expect(collect(streamChatWithTools(USER_MESSAGES, CONFIG, {
      tools: [TOOL_SCHEMA],
    }))).rejects.toBeInstanceOf(AiToolUnsupportedError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("首个 400 一律按「接口不接受 tools」处理（交由上层回退）", async () => {
    const fetchMock = stubFetch()
    fetchMock.mockResolvedValueOnce(jsonResponse({
      error: "invalid request",
    }, { status: 400 }))

    await expect(collect(streamChatWithTools(USER_MESSAGES, CONFIG))).rejects.toBeInstanceOf(AiToolUnsupportedError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("401 不触发回退，原样抛 HTTP 错误", async () => {
    const fetchMock = stubFetch()
    fetchMock.mockResolvedValueOnce(jsonResponse({
      error: "unauthorized",
    }, { status: 401 }))

    await expect(collect(streamChatWithTools(USER_MESSAGES, CONFIG))).rejects.toThrow("API请求失败: 401")
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe("streamChatWithTools 重试边界", () => {
  it("尚未产出事件时允许重试（Retry-After: 0）", async () => {
    const fetchMock = stubFetch()
    const onRetry = vi.fn()
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ msg: "boom" }, {
        status: 503,
        headers: { "Retry-After": "0" },
      }))
      .mockResolvedValueOnce(sseResponse([TEXT_EVENT]))

    const events = await collect(streamChatWithTools(USER_MESSAGES, CONFIG, { onRetry }))

    expect(events).toEqual([{ type: "text", text: "你好" }])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(onRetry).toHaveBeenCalledWith(expect.objectContaining({ attempt: 1, maxAttempts: 3 }))
  })

  it("已产出文本后断流：不重试，抛出原错误", async () => {
    const fetchMock = stubFetch()
    fetchMock.mockResolvedValueOnce(sseResponseThenError([TEXT_EVENT]))

    await expect(collect(streamChatWithTools(USER_MESSAGES, CONFIG))).rejects.toThrow("Failed to fetch")
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("已取消的 signal：不重试，抛 AbortError", async () => {
    const fetchMock = stubFetch()
    fetchMock.mockResolvedValueOnce(sseResponse([TEXT_EVENT]))
    const controller = new AbortController()
    controller.abort()

    await expect(collect(streamChatWithTools(USER_MESSAGES, CONFIG, {
      signal: controller.signal,
    }))).rejects.toMatchObject({ name: "AbortError" })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe("旧入口不受工具层影响", () => {
  it("callAIStream 请求体不含 tools / tool_choice", async () => {
    const fetchMock = stubFetch()
    fetchMock.mockResolvedValueOnce(sseResponse([TEXT_EVENT]))

    await callAIStream("hi", CONFIG, () => {})

    const body = requestBodyOf(fetchMock)
    expect(body.tools).toBeUndefined()
    expect(body.tool_choice).toBeUndefined()
    expect(body.stream).toBe(true)
  })
})
