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
