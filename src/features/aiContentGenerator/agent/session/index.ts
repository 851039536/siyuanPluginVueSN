// 对应 NamiDSH packages/session（MIT）
// 会话 = 一条只追加的事件日志。发给模型的消息列表，是从日志「推导」出来的

import type { Context } from "../cordis"
import { Service } from "../cordis"
import type { Message } from "../llm"
import type { SessionEvent, SessionLogEntry } from "./compact"
import type { BudgetCompactionOptions, BudgetCompactionResult } from "./compact"
import { compactSessionLog, compactSessionLogWithBudget } from "./compact"

declare module "../cordis/context" {
  interface Context {
    sessions: SessionStore
  }
}

export type { SessionEvent, SessionLogEntry } from "./compact"

/** 会话 id：非安全上下文无 randomUUID 时退化为时间戳 + 随机数 */
function createSessionId(): string {
  const randomUUID = globalThis.crypto?.randomUUID
  if (typeof randomUUID === "function") return randomUUID.call(globalThis.crypto)
  return `session-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

export class Session {
  id: string
  log: SessionLogEntry[] = []
  /** 被预算压缩的历史摘要（作为 system 段注入，标注为不可信背景） */
  summary = ""
  private ctx: Context

  constructor(ctx: Context, id: string) {
    this.ctx = ctx
    this.id = id
  }

  /** 追加一条事件，并广播 session/event */
  append(event: SessionEvent): void {
    const entry = {
      ...event,
      ts: Date.now(),
    } as SessionLogEntry
    this.log.push(entry)
    this.ctx.emit("session/event", this, entry)
  }

  /** 从日志推导出发给模型的消息 */
  deriveMessages(): Message[] {
    return this.log.map((entry): Message => {
      if (entry.type === "user") return {
        role: "user",
        content: entry.text,
      }
      if (entry.type === "assistant") return {
        role: "assistant",
        content: entry.text,
        toolCalls: entry.toolCalls,
      }
      return {
        role: "tool",
        content: entry.content,
        toolCallId: entry.toolCallId,
      }
    })
  }

  /** 裁剪到最近 maxEvents 条（长对话的内存上限） */
  compact(maxEvents: number): void {
    this.log = compactSessionLog(this.log, maxEvents)
  }

  /** 按字符预算压缩并合并摘要（进入模型请求前调用） */
  applyBudgetCompaction(options: BudgetCompactionOptions): BudgetCompactionResult {
    const result = compactSessionLogWithBudget(this.log, options)
    if (result.dropped > 0) {
      this.log = result.kept
      this.summary = mergeSummary(this.summary, result.summary, options.summaryMaxChars ?? 2_000)
    }
    return result
  }

  /** 恢复历史会话：替换日志与摘要（不清空上下文服务） */
  replaceLog(entries: SessionLogEntry[], summary = ""): void {
    this.log = entries.map((entry) => ({
      ...entry,
    }))
    this.summary = summary
  }

  /** 清空日志与摘要（新会话） */
  reset(): void {
    this.log = []
    this.summary = ""
  }

  get length(): number {
    return this.log.length
  }
}

/** 合并旧摘要与新压缩摘要，超上限时保留开头（更早的关键事实）+ 省略标记 */
function mergeSummary(existing: string, next: string, maxChars: number): string {
  const parts = [existing.trim(), next.trim()].filter(Boolean)
  if (parts.length === 0) return ""
  const merged = parts.join("\n")
  if (merged.length <= maxChars) return merged
  return `${merged.slice(0, Math.max(0, maxChars - 1))}…`
}

export class SessionStore extends Service {
  private sessions = new Map<string, Session>()

  constructor(ctx: Context) {
    super(ctx, "sessions")
    // 服务卸载时，清掉所有会话
    ctx.effect(() => () => this.sessions.clear())
  }

  create(id: string = createSessionId()): Session {
    const session = new Session(this.ctx, id)
    this.sessions.set(id, session)
    this.ctx.emit("session/created", session)
    return session
  }

  get(id: string): Session | undefined {
    return this.sessions.get(id)
  }

  clear(): void {
    this.sessions.clear()
  }

  get size(): number {
    return this.sessions.size
  }
}

export default SessionStore
