/**
 * 多轮对话历史的截断与组装（纯函数，便于单测）
 *
 * 目标（见 docs/superPanel-ai-integration-plan.md §P1-4）：
 * - 历史以真正的 role/content 消息参与请求，不再压成一段扁平文本
 * - 截断采用「条数 + 单条字符 + 总字符」三重上限，替代原先 500/300 字的粗粒度切尾，
 *   避免把「用户需求」或「助手结论」直接切掉
 * - 发送时优先保留最近的对话（从新到旧累计预算），并保证消息序列不以 assistant 开头
 */
import type { AiChatMessage } from "@/types/ai"

/** 截断策略 */
export interface HistoryLimits {
  /** 最多保留多少轮完整对话（1 轮 = user + assistant） */
  maxTurns: number
  /** 单条消息最大字符数（超出按 head+tail 采样） */
  maxMessageChars: number
  /** 历史消息总字符预算（超出丢弃最旧的整条消息） */
  maxTotalChars: number
}

export const DEFAULT_HISTORY_LIMITS: HistoryLimits = {
  maxTurns: 20,
  maxMessageChars: 2000,
  maxTotalChars: 16000,
}

/** 截断标记（语言中立，仅用于提示模型此处有省略） */
const TRUNCATE_MARKER = "\n…\n"

/**
 * 按字符上限截断单条历史消息：保留开头（需求/背景）与结尾（结论），中间以省略标记收起。
 * 未超限时原样返回（不做 trim，避免破坏 Markdown 缩进）。
 */
export function sliceHistoryText(text: string, maxChars: number): string {
  if (maxChars <= 0) return ""
  if (text.length <= maxChars) return text

  const budget = maxChars - TRUNCATE_MARKER.length
  if (budget <= 0) return TRUNCATE_MARKER.slice(0, maxChars)

  const headChars = Math.floor(budget * 0.7)
  const tailChars = budget - headChars
  return `${text.slice(0, headChars)}${TRUNCATE_MARKER}${text.slice(-tailChars)}`
}

/**
 * 组装发送用的历史消息列表。
 *
 * 步骤：
 * 1. 只接受 user / assistant 的非空消息（脏数据防御）
 * 2. 按单条上限截断
 * 3. 从最新往回保留消息，直到总字符预算耗尽（丢弃更旧的整条消息，保证前缀连续）
 * 4. 若首条不是 user（说明配对的前半已被裁掉），丢掉开头的 assistant
 */
export function buildChatHistory(
  turns: ReadonlyArray<Pick<AiChatMessage, "role" | "content">>,
  limits: HistoryLimits = DEFAULT_HISTORY_LIMITS,
): AiChatMessage[] {
  const maxMessages = Math.max(0, limits.maxTurns * 2)
  if (maxMessages === 0) return []
  const valid = turns
    .filter((turn): turn is AiChatMessage =>
      (turn.role === "user" || turn.role === "assistant")
      && typeof turn.content === "string"
      && turn.content.trim().length > 0)
    .map((turn) => ({
      role: turn.role,
      content: sliceHistoryText(turn.content, limits.maxMessageChars),
    }))
    // 只保留最近 maxTurns 轮
    .slice(-maxMessages)

  const kept: AiChatMessage[] = []
  let totalChars = 0
  for (let i = valid.length - 1; i >= 0; i--) {
    const message = valid[i]
    if (totalChars + message.content.length > limits.maxTotalChars) break
    kept.push(message)
    totalChars += message.content.length
  }
  kept.reverse()

  // 裁剪后开头可能落在 assistant 上：去掉没有对应 user 的前导助手消息
  while (kept.length > 0 && kept[0].role !== "user") {
    kept.shift()
  }
  return kept
}
