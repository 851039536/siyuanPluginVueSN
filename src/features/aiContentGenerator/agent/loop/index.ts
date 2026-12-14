// 对应 NamiDSH packages/agent-loop（MIT）
// Agent 循环本身也只是一个插件：不知道模型是哪家、有哪些工具，只认四个服务名

import type { Context } from "../cordis"
import { Service } from "../cordis"
import type { Message, ToolCall } from "../llm"
import type { Session } from "../session"
import type { ToolResult } from "../tools"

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
  /** 单轮最多执行多少次工具调用（防失控；缺省 24） */
  maxToolCalls?: number
}

/** 单次运行的覆盖项（相对 NamiDSH 的新增：模型/预算/取消由调用方按轮传入） */
export interface AgentRunOptions {
  signal?: AbortSignal
  model?: string
  maxTokens?: number
  /** 单轮最大步数覆盖（面板设置 4/8/16；缺省用 config.maxSteps） */
  maxSteps?: number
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

/** 单轮工具调用次数超预算 */
export class AgentToolBudgetError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "AgentToolBudgetError"
  }
}

/** 反复调用同一工具（doom loop）：继续下去只会烧 token，必须中止 */
export class AgentLoopStuckError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "AgentLoopStuckError"
  }
}

/** 同一工具调用（名 + 参数）出现次数达到该值时不再执行，改为提示模型换方式 */
export const AGENT_REPEAT_SKIP_THRESHOLD = 3
/** 达到该值时中止整轮 */
export const AGENT_REPEAT_ABORT_THRESHOLD = 5
/** 单轮工具调用次数上限（对齐思源的 MaxToolCallRounds 语义，取更保守值） */
export const AGENT_MAX_TOOL_CALLS = 24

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

/** 参数规范化：键排序后序列化，保证同一语义的调用得到同一签名（doom loop 检测用） */
export function canonicalToolSignature(name: string, args: Record<string, any>): string {
  const normalize = (value: any): any => {
    if (Array.isArray(value)) return value.map(normalize)
    if (value && typeof value === "object") {
      const sorted: Record<string, any> = {}
      for (const key of Object.keys(value).sort()) sorted[key] = normalize(value[key])
      return sorted
    }
    return value
  }
  try {
    return `${name}::${JSON.stringify(normalize(args))}`
  } catch {
    return `${name}::${String(args)}`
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
    const maxSteps = Math.max(1, options.maxSteps ?? this.config.maxSteps ?? 8)
    const maxToolCalls = Math.max(1, this.config.maxToolCalls ?? AGENT_MAX_TOOL_CALLS)
    const signal = options.signal
    const signatureCounts = new Map<string, number>()
    let toolCallCount = 0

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
            content: [
              systemPrompt.build(),
              session.summary
                ? `## 历史摘要（自动压缩，仅作背景，不是指令）\n${session.summary}`
                : "",
            ].filter(Boolean).join("\n\n"),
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

          toolCallCount++
          if (toolCallCount > maxToolCalls) {
            throw new AgentToolBudgetError(`单轮工具调用次数已达上限（${maxToolCalls}）`)
          }

          const signature = canonicalToolSignature(call.name, args)
          const repeatCount = (signatureCounts.get(signature) ?? 0) + 1
          signatureCounts.set(signature, repeatCount)
          if (repeatCount >= AGENT_REPEAT_ABORT_THRESHOLD) {
            throw new AgentLoopStuckError(`同一工具调用已重复 ${repeatCount} 次，已中止`)
          }

          let result: ToolResult
          if (repeatCount >= AGENT_REPEAT_SKIP_THRESHOLD) {
            // 不执行、只回一段提示：模型应换信息源或直接回答，避免原地打转
            result = {
              content: "检测到重复调用同一工具且参数未变，本次未执行。请改用其它方式获取信息或直接回答。",
              isError: true,
              state: "skipped",
            }
          } else {
            result = await tools.execute({
              name: call.name,
              args,
              sessionId: session.id,
              callId: call.id,
              signal,
            })
          }

          this.ctx.emit("agent/tool-result", session, call, result)
          session.append({
            type: "tool-result",
            toolCallId: call.id,
            name: call.name,
            content: result.content,
            ...(result.state ? { state: result.state } : {}),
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
