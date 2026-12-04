// 对应 NamiDSH packages/llm（MIT）
// 抽象的 LLM 服务：只定义「消息长什么样」与「怎么调用」，具体连哪家由适配器插件注册

import type { AiToolCall, AiToolChoice, AiToolSchema, AiWireMessage } from "@/types/ai"
import type { Context } from "../cordis"
import { Service } from "../cordis"

declare module "../cordis/context" {
  interface Context {
    llm: LlmRuntime
  }
}

export type Message = AiWireMessage
export type ToolCall = AiToolCall
export type ToolSchema = AiToolSchema

export type StreamChunk =
  | { type: "text", text: string }
  | { type: "tool-call", call: AiToolCall }

/** 一次模型请求（Agent 每步调用一次） */
export interface LlmRequest {
  messages: Message[]
  tools?: ToolSchema[]
  model?: string
  maxTokens?: number
  signal?: AbortSignal
  /** 首步强制调用的工具（缺省 auto） */
  toolChoice?: AiToolChoice
}

/** 适配器：把统一调用翻译成某一家模型的 API */
export interface LlmAdapter {
  stream(request: LlmRequest): AsyncIterable<StreamChunk>
}

export class LlmRuntime extends Service {
  private adapters = new Map<string, LlmAdapter>()

  constructor(ctx: Context) {
    super(ctx, "llm")
  }

  /** 适配器插件调用它注册自己。返回撤销函数，适配器插件卸载时自动注销 */
  registerAdapter(provider: string, adapter: LlmAdapter): () => void {
    if (this.adapters.has(provider)) {
      throw new Error(`llm provider "${provider}" already registered`)
    }
    this.adapters.set(provider, adapter)
    this.ctx.emit("llm/adapters-updated")
    return () => {
      this.adapters.delete(provider)
      this.ctx.emit("llm/adapters-updated")
    }
  }

  providers(): string[] {
    return [...this.adapters.keys()]
  }

  /**
   * 流式调用。外面包了一层 waterfall('llm/stream')：
   * 别的插件可以在这里加重试、日志、改写请求，不用改这里的代码。
   */
  stream(request: LlmRequest & { provider?: string }): AsyncIterable<StreamChunk> {
    const provider = request.provider ?? this.providers()[0]
    const adapter = provider ? this.adapters.get(provider) : undefined
    if (!adapter) throw new Error("no llm adapter registered")
    return this.ctx.waterfall("llm/stream", request, () => adapter.stream(request))
  }
}

export default LlmRuntime
