// 智能体会话持久化（JSON 槽，有界）：
// - 只存事件日志（user/assistant/tool-result）与压缩摘要，不存模型/密钥；
// - 每会话按条数与单条字符裁剪；全局按会话数与总字符裁剪（最旧的整会话淘汰）；
// - 读-改-写串行，避免并发覆盖；写失败抛出，由调用方忽略（不阻断生成）。

import type { Plugin } from "siyuan"
import type { SessionLogEntry } from "./compact"
import { PluginStorage } from "@/utils/pluginStorage"
import { TypedStorage } from "@/utils/typedStorage"

/** 存储槽 key（与 src/config/storage/jsonSlots.ts 登记一致） */
export const AGENT_SESSION_SLOT_KEY = "ai-content-generator-agent-sessions"
/** 最多保留多少个会话 */
export const AGENT_SESSION_MAX_COUNT = 20
/** 单会话最多保留多少条事件 */
export const AGENT_SESSION_MAX_ENTRIES = 200
/** 单条事件正文最大字符数 */
export const AGENT_SESSION_MAX_ENTRY_CHARS = 8_000
/** 单会话总字符预算（超出时从最旧事件开始丢弃） */
export const AGENT_SESSION_MAX_CHARS = 120_000
/** 全部会话总字符预算（估算） */
export const AGENT_SESSION_MAX_TOTAL_CHARS = 300_000

export interface StoredAgentSession {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  entries: SessionLogEntry[]
  /** 预算压缩后的历史摘要（确定性生成） */
  summary?: string
}

export interface AgentSessionRepository {
  list(): Promise<StoredAgentSession[]>
  get(id: string): Promise<StoredAgentSession | null>
  save(session: StoredAgentSession): Promise<void>
  remove(id: string): Promise<void>
  clear(): Promise<void>
}

/** 测试可注入的最小槽位接口（生产由 TypedStorage 实现） */
export interface AgentSessionSlot {
  loadOrDefault(): Promise<StoredAgentSession[]>
  save(value: StoredAgentSession[]): Promise<boolean>
}

function clampText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars)}\n…（已截断，原长 ${text.length} 字符）`
}

/** 单条事件裁剪（tool 参数与正文都设上限；保持可序列化） */
export function trimSessionEntry(
  entry: SessionLogEntry,
  maxChars = AGENT_SESSION_MAX_ENTRY_CHARS,
): SessionLogEntry {
  if (entry.type === "user") {
    return {
      ...entry,
      text: clampText(entry.text, maxChars),
    }
  }
  if (entry.type === "assistant") {
    return {
      ...entry,
      text: clampText(entry.text, maxChars),
      ...(entry.toolCalls
        ? {
            toolCalls: entry.toolCalls.map((call) => ({
              ...call,
              arguments: clampText(call.arguments, 2_000),
            })),
          }
        : {}),
    }
  }
  return {
    ...entry,
    content: clampText(entry.content, maxChars),
  }
}

/** 日志裁剪：每条截断、保留最近 maxEntries 条，并丢弃开头孤立的 assistant/tool-result */
export function trimSessionEntries(
  entries: SessionLogEntry[],
  maxEntries: number = AGENT_SESSION_MAX_ENTRIES,
  maxCharsPerEntry: number = AGENT_SESSION_MAX_ENTRY_CHARS,
): SessionLogEntry[] {
  if (!Array.isArray(entries) || entries.length === 0) return []
  const valid = entries.filter((entry): entry is SessionLogEntry =>
    !!entry
    && typeof entry === "object"
    && (entry.type === "user" || entry.type === "assistant" || entry.type === "tool-result")
    && typeof entry.ts === "number")
  const cappedEntries = maxEntries > 0 ? valid.slice(-maxEntries) : valid
  const trimmed = cappedEntries.map((entry) => trimSessionEntry(entry, maxCharsPerEntry))
  while (trimmed.length > 0 && trimmed[0].type !== "user") {
    trimmed.shift()
  }
  return trimmed
}

/** 会话总字符估算（标题 + 事件正文/参数） */
export function estimateSessionChars(session: StoredAgentSession): number {
  let total = session.title.length + (session.summary?.length ?? 0)
  for (const entry of session.entries) {
    total += entry.type === "tool-result" ? entry.content.length : entry.text.length
    if (entry.type === "assistant" && entry.toolCalls) {
      for (const call of entry.toolCalls) total += call.arguments.length
    }
  }
  return total
}

/** 单会话按字符预算裁剪（从最旧事件丢弃，至少保留 minEntries 条且以 user 开头） */
export function trimEntriesToBudget(
  entries: SessionLogEntry[],
  maxChars: number = AGENT_SESSION_MAX_CHARS,
  minEntries = 2,
): SessionLogEntry[] {
  if (entries.length === 0) return []
  let start = 0
  const charsOf = (entry: SessionLogEntry): number => {
    if (entry.type === "tool-result") return entry.content.length
    const toolArgs = entry.type === "assistant" && entry.toolCalls
      ? entry.toolCalls.reduce((sum, call) => sum + call.arguments.length, 0)
      : 0
    return entry.text.length + toolArgs
  }
  let total = entries.reduce((sum, entry) => sum + charsOf(entry), 0)
  while (start < entries.length - minEntries && total > maxChars) {
    total -= charsOf(entries[start])
    start++
  }
  const kept = entries.slice(start)
  while (kept.length > 0 && kept[0].type !== "user") kept.shift()
  return kept
}

/** 会话列表裁剪：去重（保留 updatedAt 更新者）、按时间倒序、限个数与总字符 */
export function capStoredSessions(
  sessions: StoredAgentSession[],
  maxCount: number = AGENT_SESSION_MAX_COUNT,
  maxTotalChars: number = AGENT_SESSION_MAX_TOTAL_CHARS,
): StoredAgentSession[] {
  if (!Array.isArray(sessions) || sessions.length === 0) return []

  const byId = new Map<string, StoredAgentSession>()
  for (const session of sessions) {
    if (!session || typeof session.id !== "string" || !session.id) continue
    const previous = byId.get(session.id)
    if (!previous || session.updatedAt > previous.updatedAt) byId.set(session.id, session)
  }

  const sorted = [...byId.values()]
    .filter((session) => Array.isArray(session.entries) && session.entries.length > 0)
    .sort((a, b) => b.updatedAt - a.updatedAt)

  const capped = maxCount > 0 ? sorted.slice(0, maxCount) : sorted

  // 总字符超预算：从最旧的整会话开始淘汰，但至少保留一个
  let total = capped.reduce((sum, session) => sum + estimateSessionChars(session), 0)
  while (capped.length > 1 && total > maxTotalChars) {
    const removed = capped.pop()
    if (!removed) break
    total -= estimateSessionChars(removed)
  }
  return capped
}

/** 从首条用户消息生成会话标题 */
export function sessionTitleFromEntries(
  entries: SessionLogEntry[],
  fallback = "未命名会话",
): string {
  const firstUser = entries.find((entry) => entry.type === "user" && entry.text.trim())
  if (!firstUser || firstUser.type !== "user") return fallback
  const text = firstUser.text.replace(/\s+/g, " ").trim()
  return text.length > 40 ? `${text.slice(0, 40)}…` : text || fallback
}

/** 由运行时状态构造存储条目（自动裁剪） */
export function buildStoredSession(input: {
  id: string
  title: string
  entries: SessionLogEntry[]
  summary?: string
  createdAt?: number
  updatedAt?: number
}): StoredAgentSession {
  const entries = trimSessionEntries(input.entries)
  const budgeted = trimEntriesToBudget(entries)
  return {
    id: input.id,
    title: input.title || sessionTitleFromEntries(budgeted),
    createdAt: input.createdAt ?? Date.now(),
    updatedAt: input.updatedAt ?? Date.now(),
    entries: budgeted,
    ...(input.summary ? { summary: input.summary } : {}),
  }
}

/** 读取时净化：丢弃结构损坏的会话，并对事件重新套用条数/字符预算 */
export function sanitizeStoredSession(session: unknown): StoredAgentSession | null {
  if (!session || typeof session !== "object") return null
  const raw = session as Partial<StoredAgentSession>
  if (typeof raw.id !== "string" || !raw.id || !Array.isArray(raw.entries)) return null
  const entries = trimEntriesToBudget(trimSessionEntries(raw.entries))
  if (entries.length === 0) return null
  const updatedAt = typeof raw.updatedAt === "number" ? raw.updatedAt : Date.now()
  const createdAt = typeof raw.createdAt === "number" ? raw.createdAt : updatedAt
  return {
    id: raw.id,
    title: typeof raw.title === "string" && raw.title ? raw.title : sessionTitleFromEntries(entries),
    createdAt,
    updatedAt,
    entries,
    ...(typeof raw.summary === "string" && raw.summary ? { summary: raw.summary } : {}),
  }
}

export class AgentSessionStorage implements AgentSessionRepository {
  private readonly slot: AgentSessionSlot
  private writeQueue: Promise<unknown> = Promise.resolve()

  constructor(plugin: Plugin, slot?: AgentSessionSlot) {
    this.slot = slot ?? new TypedStorage<StoredAgentSession[]>(
      new PluginStorage(plugin),
      AGENT_SESSION_SLOT_KEY,
      [],
    )
  }

  /** 读-改-写串行：并发保存/删除不会互相覆盖 */
  private runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.writeQueue.then(task, task)
    this.writeQueue = run.catch(() => undefined)
    return run
  }

  async list(): Promise<StoredAgentSession[]> {
    try {
      const raw = await this.slot.loadOrDefault()
      const sanitized = (Array.isArray(raw) ? raw : [])
        .map(sanitizeStoredSession)
        .filter((session): session is StoredAgentSession => session !== null)
      return capStoredSessions(sanitized)
    } catch (error) {
      console.warn("[AI Agent] 读取会话失败:", error)
      return []
    }
  }

  async get(id: string): Promise<StoredAgentSession | null> {
    const sessions = await this.list()
    return sessions.find((session) => session.id === id) ?? null
  }

  async save(session: StoredAgentSession): Promise<void> {
    await this.runExclusive(async () => {
      const sessions = await this.list()
      const next = capStoredSessions([
        ...sessions.filter((item) => item.id !== session.id),
        session,
      ])
      const ok = await this.slot.save(next)
      if (!ok) throw new Error("save agent sessions failed")
    })
  }

  async remove(id: string): Promise<void> {
    await this.runExclusive(async () => {
      const sessions = await this.list()
      const ok = await this.slot.save(sessions.filter((session) => session.id !== id))
      if (!ok) throw new Error("remove agent session failed")
    })
  }

  async clear(): Promise<void> {
    await this.runExclusive(async () => {
      const ok = await this.slot.save([])
      if (!ok) throw new Error("clear agent sessions failed")
    })
  }
}
