// 对应 NamiDSH packages/agent-loop（MIT）
// Agent 循环本身也只是一个插件：不知道模型是哪家、有哪些工具，只认四个服务名

import type { Context } from "../cordis"
import { Service } from "../cordis"
import type { Message, ToolCall } from "../llm"
import type { Session } from "../session"

declare module "../cordis/context" {
  interface Context {
    agentLoop: AgentLoop
  }
}

export interface Config {
  /** 用哪个适配器，默认第一个注册的 */
  provider?: string
  model?: string
  /** 一次提问最多来回几轮（防止无限调工具） */
  maxSteps?: number
}

/** 单次运行的覆盖项（相对 NamiDSH 的新增：模型/预算/取消由调用方按轮传入） */
export interface AgentRunOptions {
  signal?: AbortSignal
  model?: string
  maxTokens?: number
  /** 首步强制调用的工具名（有目标文档时用 get_current_document，保证先读文档） */
  requireFirstTool?: string
}

/** 达到最大步数仍未得到最终回答 */
export class AgentMaxStepsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "AgentMaxStepsError"
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError")
}

/** 模型返回的工具参数是 JSON 字符串：解析失败按空对象执行，错误留给工具层表达 */
export function parseToolArguments(raw: string): Record<string, any> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

export class AgentLoop extends Service {
  static inject = ["llm", "tools", "sessions", "systemPrompt"]

  config: Config

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, "agentLoop")
    this.config = {
      maxSteps: 8,
      ...config,
    }
  }

  /**
   * 跑一次：用户输入 → [调模型 → 有工具调用就执行 → 结果写回会话 → 再调模型] → 最终回答。
   * 过程中发出 agent/* 事件，面板靠它们拿流式输出与工具进度。
   */
  async run(session: Session, input: string, options: AgentRunOptions = {}): Promise<string> {
    const { llm, tools, systemPrompt } = this.ctx
    const maxSteps = Math.max(1, this.config.maxSteps ?? 8)
    const signal = options.signal

    throwIfAborted(signal)
    session.append({
      type: "user",
      text: input,
    })
    this.ctx.emit("agent/status", session, "busy")

    try {
      for (let step = 1; step <= maxSteps; step++) {
        throwIfAborted(signal)
        this.ctx.emit("agent/step", session, step)

        const messages: Message[] = [
          {
            role: "system",
            content: systemPrompt.build(),
          },
          ...session.deriveMessages(),
        ]

        let text = ""
        const calls: ToolCall[] = []
        // 首步强制读取目标文档：让 Agent 至少真的读一次，避免「开了但和普通生成没区别」。
        // 接口不支持强制 tool_choice 时由 aiApi 降级 auto，再失败才回退普通生成。
        const requiredTool = step === 1 ? options.requireFirstTool : undefined
        const toolChoice = requiredTool && tools.has(requiredTool)
          ? {
              type: "function" as const,
              function: { name: requiredTool },
            }
          : undefined

        for await (const chunk of llm.stream({
          messages,
          tools: tools.list(),
          toolChoice,
          provider: this.config.provider,
          model: options.model ?? this.config.model,
          maxTokens: options.maxTokens,
          signal,
        })) {
          if (chunk.type === "text") {
            text += chunk.text
            this.ctx.emit("agent/text-delta", session, chunk.text)
          } else {
            calls.push(chunk.call)
          }
        }

        session.append({
          type: "assistant",
          text,
          toolCalls: calls.length ? calls : undefined,
        })
        if (!calls.length) return text

        for (const call of calls) {
          throwIfAborted(signal)
          const args = parseToolArguments(call.arguments)
          this.ctx.emit("agent/tool-call", session, call)
          const result = await tools.execute({
            name: call.name,
            args,
            sessionId: session.id,
            signal,
          })
          this.ctx.emit("agent/tool-result", session, call, result)
          session.append({
            type: "tool-result",
            toolCallId: call.id,
            name: call.name,
            content: result.content,
          })
        }
      }

      // 与上游的差异：不把「达到最大步数」的提示当作回答写进文档，交由上层展示为错误
      throw new AgentMaxStepsError(`已达到最大步数（${maxSteps}），未得到最终回答`)
    } finally {
      this.ctx.emit("agent/status", session, "idle")
    }
  }
}

export default AgentLoop
