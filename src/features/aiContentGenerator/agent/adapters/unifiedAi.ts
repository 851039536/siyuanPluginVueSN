// 对应 NamiDSH packages/llm-deepseek（MIT），但替换为统一 AI 层适配器：
// 不直连任何供应商，全部走 @/utils/aiApi 的 streamChatWithTools（统一入口 / 超时 / 重试 / 密钥）

import type { AiApiConfig, AiRetryInfo } from "@/types/ai"
import { streamChatWithTools } from "@/utils/aiApi"
import type { Context } from "../cordis"
import type { LlmAdapter, LlmRequest, StreamChunk } from "../llm"

type StreamFn = typeof streamChatWithTools

export interface UnifiedAiAdapterConfig {
  /** 读取当前生效的 AI 配置（每次请求调用，支持运行中切换供应商/模型） */
  resolveConfig: () => AiApiConfig
  /** 工具流重试提示（透传给面板） */
  onRetry?: (info: AiRetryInfo) => void
  /** 每步输出预算（缺省走 aiApi 默认） */
  maxTokens?: number
  temperature?: number
  /** 测试注入：替换底层工具流实现 */
  stream?: StreamFn
}

export class UnifiedAiAdapter implements LlmAdapter {
  private readonly config: UnifiedAiAdapterConfig

  constructor(config: UnifiedAiAdapterConfig) {
    this.config = config
  }

  async *stream(request: LlmRequest): AsyncIterable<StreamChunk> {
    // 复制一份：aiApi 不会改配置，但 model 覆盖只作用于本次请求
    const apiConfig: AiApiConfig = { ...this.config.resolveConfig() }
    if (request.model) apiConfig.model = request.model

    const streamFn = this.config.stream ?? streamChatWithTools
    for await (const event of streamFn(request.messages, apiConfig, {
      tools: request.tools,
      toolChoice: request.toolChoice,
      signal: request.signal,
      maxTokens: request.maxTokens ?? this.config.maxTokens,
      temperature: this.config.temperature,
      onRetry: this.config.onRetry,
    })) {
      if (event.type === "text") {
        yield {
          type: "text",
          text: event.text,
        }
      } else if (event.type === "tool-call") {
        yield {
          type: "tool-call",
          call: event.call,
        }
      }
      // reasoning 事件当前不消费（工具流强制关闭思考）
    }
  }
}

export const name = "llm-unified"
export const inject = ["llm"]

export function apply(ctx: Context, config: UnifiedAiAdapterConfig): void {
  ctx.effect(() => ctx.llm.registerAdapter("unified", new UnifiedAiAdapter(config)))
}

export default UnifiedAiAdapter
