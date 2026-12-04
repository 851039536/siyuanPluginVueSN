// 对应 NamiDSH packages/session（MIT）
// 会话 = 一条只追加的事件日志。发给模型的消息列表，是从日志「推导」出来的

import type { Context } from "../cordis"
import { Service } from "../cordis"
import type { Message } from "../llm"
import type { SessionEvent, SessionLogEntry } from "./compact"
import { compactSessionLog } from "./compact"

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

  get length(): number {
    return this.log.length
  }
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
