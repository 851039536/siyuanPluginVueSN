/**
 * 请求层「深度思考」判定与 provider 绑定的回归测试。
 *
 * 与 Dock 面板共用 `supportsDeepThinking(provider, model)`：只有 provider === "deepseek"
 * 且模型以 deepseek-v4- 开头才按思考模式发送。本文件锁住真实请求体字段（mock fetch，
 * 不产生网络请求）：非 DeepSeek 供应商即使模型名带 deepseek-v4- 也不得带 thinking 字段。
 */
import type { AiApiConfig, AiWireMessage } from "@/types/ai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { callAI, streamChatWithTools } from "./aiApi"

function config(
  provider: AiApiConfig["provider"],
  model: string,
  enableThinking?: boolean,
): AiApiConfig {
  return {
    provider,
    model,
    apiKey: "sk-test",
    customEndpoint: provider === "custom" ? "https://example.com/v1" : "",
    ...(enableThinking === undefined ? {} : { enableThinking }),
  }
}

function stubFetch(response: Response): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn()
  fetchMock.mockResolvedValueOnce(response)
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

function requestBodyOf(fetchMock: ReturnType<typeof vi.fn>, callIndex = 0): any {
  const init = fetchMock.mock.calls[callIndex]?.[1] as RequestInit | undefined
  return JSON.parse(String(init?.body))
}

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  })
}

function sseResponse(): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "ok" } }] })}\n`))
      controller.enqueue(encoder.encode("data: [DONE]\n"))
      controller.close()
    },
  })
  return new Response(stream, { status: 200 })
}

async function drain(iterable: AsyncIterable<unknown>): Promise<void> {
  for await (const event of iterable) {
    void event
  }
}

const SUCCESS = { choices: [{ message: { content: "ok" } }] }

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("callAI 请求体：思考判定绑定 provider", () => {
  it("deepseek + V4：默认开启思考，携带 reasoning_effort 且不传 temperature", async () => {
    const fetchMock = stubFetch(jsonResponse(SUCCESS))

    await callAI("hi", config("deepseek", "deepseek-v4-pro"), { reasoningEffort: "max" })

    const body = requestBodyOf(fetchMock)
    expect(body.thinking).toEqual({ type: "enabled", reasoning_effort: "max" })
    expect(body.temperature).toBeUndefined()
    expect(body.model).toBe("deepseek-v4-pro")
  })

  it("deepseek + V4 + 显式关闭思考：thinking disabled 并保留 temperature", async () => {
    const fetchMock = stubFetch(jsonResponse(SUCCESS))

    await callAI("hi", config("deepseek", "deepseek-v4-pro"), {
      enableThinking: false,
      temperature: 0.3,
    })

    const body = requestBodyOf(fetchMock)
    expect(body.thinking).toEqual({ type: "disabled" })
    expect(body.temperature).toBe(0.3)
  })

  it("deepseek + 非 V4：不带 thinking，保留 temperature", async () => {
    const fetchMock = stubFetch(jsonResponse(SUCCESS))

    await callAI("hi", config("deepseek", "deepseek-chat"), {
      enableThinking: true,
      temperature: 0.4,
    })

    const body = requestBodyOf(fetchMock)
    expect("thinking" in body).toBe(false)
    expect(body.temperature).toBe(0.4)
  })

  it.each([
    { name: "custom", provider: "custom" as const },
    { name: "opencode", provider: "opencode" as const },
    { name: "xiaomi", provider: "xiaomi" as const },
  ])("$name + deepseek-v4-*：不按思考模型发送（无 thinking 字段）", async ({ provider }) => {
    const fetchMock = stubFetch(jsonResponse(SUCCESS))

    await callAI("hi", config(provider, "deepseek-v4-pro"), {
      enableThinking: true,
      temperature: 0.4,
    })

    const body = requestBodyOf(fetchMock)
    expect("thinking" in body).toBe(false)
    expect(body.temperature).toBe(0.4)
  })

  it("tongyi + deepseek-v4-*：走通义请求格式，无 OpenAI thinking 字段", async () => {
    const fetchMock = stubFetch(jsonResponse(SUCCESS))

    await callAI("hi", config("tongyi", "deepseek-v4-pro"), { enableThinking: true })

    const body = requestBodyOf(fetchMock)
    expect(body.input.messages).toBeTruthy()
    expect(body.parameters.max_tokens).toBe(800)
    expect("thinking" in body).toBe(false)
  })
})

describe("streamChatWithTools 请求体：思考判定绑定 provider", () => {
  const messages: AiWireMessage[] = [{ role: "user", content: "hi" }]

  it("deepseek + V4：工具流强制 thinking disabled 且不传 temperature", async () => {
    const fetchMock = stubFetch(sseResponse())

    await drain(streamChatWithTools(messages, config("deepseek", "deepseek-v4-pro")))

    const body = requestBodyOf(fetchMock)
    expect(body.thinking).toEqual({ type: "disabled" })
    expect(body.temperature).toBeUndefined()
    expect(body.stream).toBe(true)
  })

  it("deepseek + 非 V4：保留 temperature、不带 thinking", async () => {
    const fetchMock = stubFetch(sseResponse())

    await drain(streamChatWithTools(messages, config("deepseek", "deepseek-chat"), {
      temperature: 0.9,
    }))

    const body = requestBodyOf(fetchMock)
    expect("thinking" in body).toBe(false)
    expect(body.temperature).toBe(0.9)
  })

  it.each([
    { name: "custom", provider: "custom" as const },
    { name: "opencode", provider: "opencode" as const },
  ])("$name + deepseek-v4-*：工具流不传 thinking、保留 temperature", async ({ provider }) => {
    const fetchMock = stubFetch(sseResponse())

    await drain(streamChatWithTools(messages, config(provider, "deepseek-v4-pro"), {
      temperature: 0.6,
    }))

    const body = requestBodyOf(fetchMock)
    expect("thinking" in body).toBe(false)
    expect(body.temperature).toBe(0.6)
  })
})
