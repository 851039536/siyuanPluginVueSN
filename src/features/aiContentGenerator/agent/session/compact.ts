// 会话日志裁剪（相对 NamiDSH 的新增能力）：内存会话必须有上限，否则长对话无限增长

import type { ToolCall } from "../llm"

export type SessionEvent =
  | { type: "user", text: string }
  | { type: "assistant", text: string, toolCalls?: ToolCall[] }
  | {
    type: "tool-result"
    toolCallId: string
    name: string
    content: string
    /** done = 正常结束；skipped = 用户拒绝/超时未执行；unknown = 执行被中断、结果未知 */
    state?: "done" | "skipped" | "unknown"
  }

export type SessionLogEntry = SessionEvent & { ts: number }

/**
 * 只保留最近 maxEvents 条，并丢弃开头的孤立 assistant / tool-result：
 * deriveMessages 产出的消息序列必须以 user 开头，否则部分供应商会 400。
 */
export function compactSessionLog(log: SessionLogEntry[], maxEvents: number): SessionLogEntry[] {
  if (maxEvents <= 0 || log.length <= maxEvents) return log

  const kept = log.slice(-maxEvents)
  while (kept.length > 0 && kept[0].type !== "user") {
    kept.shift()
  }
  return kept
}

// ============ 预算压缩（进入模型请求前） ============

export interface BudgetCompactionOptions {
  /** 会话日志字符预算（user/assistant 文本 + tool 结果长度） */
  budgetChars: number
  /** 最多保留多少条事件（防碎消息过多） */
  maxEvents: number
  /** 至少保留最近多少条事件（即使已超预算） */
  minRecentEvents: number
  /** 摘要文本上限 */
  summaryMaxChars?: number
}

export interface BudgetCompactionResult {
  kept: SessionLogEntry[]
  /** 被压缩掉的事件摘要（确定性生成，不额外调用模型） */
  summary: string
  dropped: number
}

const SUMMARY_MARKER = "\n…（更早的对话已省略）"
const SUMMARY_LINE_MAX = 120

/** 单条事件的字符估算（tool-result 取 content，其余取 text） */
export function estimateEventChars(entry: SessionLogEntry): number {
  if (entry.type === "tool-result") return entry.content.length
  return entry.text.length
}

function truncateLine(text: string, max = SUMMARY_LINE_MAX): string {
  const compact = text.replace(/\s+/g, " ").trim()
  return compact.length > max ? `${compact.slice(0, max)}…` : compact
}

/** 把被丢弃的事件压成确定性摘要（角色 + 截断文本，不做推断） */
export function summarizeDroppedEvents(entries: SessionLogEntry[], maxChars: number): string {
  const lines: string[] = []
  let used = 0
  for (const entry of entries) {
    let line = ""
    if (entry.type === "user") {
      line = `用户：${truncateLine(entry.text)}`
    } else if (entry.type === "assistant") {
      const calls = entry.toolCalls?.length
        ? `（调用工具：${entry.toolCalls.map((call) => call.name).join("、")}）`
        : ""
      line = `助手：${truncateLine(entry.text)}${calls}`
    } else {
      const state = entry.state && entry.state !== "done" ? `，${entry.state}` : ""
      line = `工具 ${entry.name}${state}：${truncateLine(entry.content)}`
    }
    if (used + line.length + 1 > maxChars) break
    lines.push(line)
    used += line.length + 1
  }
  if (lines.length === 0) return ""
  const omitted = entries.length - lines.length
  return `${lines.join("\n")}${omitted > 0 ? `\n…（另有 ${omitted} 条未列入摘要）` : ""}`
}

/**
 * 按字符预算压缩会话日志：
 * 1. 先按 maxEvents 截断；
 * 2. 从最新往回累计字符，直到预算耗尽（但至少保留 minRecentEvents 条）；
 * 3. 被丢掉的前缀生成确定性摘要，且 kept 必须以 user 开头（多余的前导条目并入摘要）。
 */
export function compactSessionLogWithBudget(
  log: SessionLogEntry[],
  options: BudgetCompactionOptions,
): BudgetCompactionResult {
  if (log.length === 0) return {
    kept: [],
    summary: "",
    dropped: 0,
  }

  const maxEvents = Math.max(1, options.maxEvents)
  const minRecent = Math.min(Math.max(1, options.minRecentEvents), maxEvents)
  const capped = log.length > maxEvents ? log.slice(-maxEvents) : log
  const cappedDropped = log.length - capped.length

  let keptCount = 0
  let used = 0
  for (let i = capped.length - 1; i >= 0; i--) {
    const chars = estimateEventChars(capped[i])
    const mustKeep = capped.length - i <= minRecent
    if (!mustKeep && used + chars > options.budgetChars) break
    used += chars
    keptCount++
  }

  let start = capped.length - keptCount
  // deriveMessages 必须以 user 开头：多余的前导 assistant/tool-result 一并压缩
  while (start < capped.length && capped[start].type !== "user") start++

  const droppedEntries = [...(cappedDropped > 0 ? log.slice(0, cappedDropped) : []), ...capped.slice(0, start)]
  const kept = capped.slice(start)
  const summaryMax = options.summaryMaxChars ?? 2_000
  const digest = summarizeDroppedEvents(droppedEntries, summaryMax)
  const summary = digest
    ? `${digest.slice(0, Math.max(0, summaryMax - SUMMARY_MARKER.length))}${SUMMARY_MARKER}`
    : ""

  return {
    kept,
    summary,
    dropped: droppedEntries.length,
  }
}
