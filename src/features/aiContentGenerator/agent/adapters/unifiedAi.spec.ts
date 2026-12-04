import type { AiApiConfig, AiChatStreamEvent } from "@/types/ai"
import {
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { UnifiedAiAdapter } from "./unifiedAi"

const CONFIG: AiApiConfig = {
  provider: "deepseek",
  model: "deepseek-v4-flash",
  apiKey: "sk-test",
  customEndpoint: "",
}

describe("UnifiedAiAdapter", () => {
  it("只映射 text / tool-call，忽略 reasoning；model 覆盖不污染原配置", async () => {
    const stream = vi.fn(async function* (): AsyncGenerator<AiChatStreamEvent> {
      yield {
        type: "reasoning",
        text: "思考",
      }
      yield {
        type: "text",
        text: "正文",
      }
      yield {
        type: "tool-call",
        call: {
          id: "c1",
          name: "get_time",
          arguments: "{}",
        },
      }
    })
    const adapter = new UnifiedAiAdapter({
      resolveConfig: () => CONFIG,
      stream: stream as any,
    })

    const chunks: any[] = []
    for await (const chunk of adapter.stream({
      messages: [{ role: "user", content: "hi" }],
      model: "deepseek-v4-pro",
      maxTokens: 100,
      tools: [{
        name: "get_time",
        description: "time",
        parameters: { type: "object", properties: {} },
      }],
    })) {
      chunks.push(chunk)
    }

    expect(chunks).toEqual([
      {
        type: "text",
        text: "正文",
      },
      {
        type: "tool-call",
        call: {
          id: "c1",
          name: "get_time",
          arguments: "{}",
        },
      },
    ])
    expect(stream).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ model: "deepseek-v4-pro" }),
      expect.objectContaining({ maxTokens: 100 }),
    )
    expect(CONFIG.model).toBe("deepseek-v4-flash")
  })

  it("透传 toolChoice（首步强制工具）", async () => {
    const stream = vi.fn(async function* (): AsyncGenerator<AiChatStreamEvent> {
      yield {
        type: "text",
        text: "ok",
      }
    })
    const adapter = new UnifiedAiAdapter({
      resolveConfig: () => CONFIG,
      stream: stream as any,
    })
    const toolChoice = {
      type: "function" as const,
      function: { name: "get_current_document" },
    }

    for await (const _chunk of adapter.stream({
      messages: [{ role: "user", content: "hi" }],
      toolChoice,
    })) {
      // drain
    }

    expect(stream).toHaveBeenCalledWith(
      expect.any(Array),
      expect.anything(),
      expect.objectContaining({ toolChoice }),
    )
  })

  it("透传 onRetry", async () => {
    const onRetry = vi.fn()
    const stream = vi.fn(async function* (): AsyncGenerator<AiChatStreamEvent> {
      yield {
        type: "text",
        text: "ok",
      }
    })
    const adapter = new UnifiedAiAdapter({
      resolveConfig: () => CONFIG,
      stream: stream as any,
      onRetry,
    })

    for await (const _chunk of adapter.stream({ messages: [{ role: "user", content: "hi" }] })) {
      // drain
    }

    expect(stream).toHaveBeenCalledWith(
      expect.any(Array),
      expect.anything(),
      expect.objectContaining({ onRetry }),
    )
  })
})
