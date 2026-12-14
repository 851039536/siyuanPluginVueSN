// 确认策略（纯函数）：对齐思源 kernel/agent/agent.go needsConfirm 的判定口径。
// - 只读工具直接放行；
// - 本地写入 / 数据外发 / 外部计费 任一为真 → 必须确认；
// - 工具未声明副作用（declared=false）→ 按「可能写入」处理（对齐 ReadOnlyHint 语义）；
// - 会话级「总是允许」只放行该工具，不放行其它副作用工具。

import type { ToolEffects } from "@/types/ai"

/** ask = 每个副作用操作都问；allow-session = 已记入本会话白名单的工具不再问 */
export type PermissionMode = "ask" | "allow-session"

/** risk = 只对副作用操作确认；always = 连只读也确认（调试用） */
export type ConfirmMode = "risk" | "always"

export interface ConfirmContext {
  /** 模型函数名 */
  tool: string
  /** 工具是否显式声明了 effects */
  declared: boolean
  effects: ToolEffects
  permissionMode: PermissionMode
  /** 本会话是否已「总是允许」该工具 */
  isSessionAllowed: (tool: string) => boolean
  confirmMode: ConfirmMode
}

/** 需要用户确认的副作用键（顺序即 UI 展示顺序） */
export const APPROVAL_EFFECT_KEYS = ["localWrite", "dataEgress", "externalCost"] as const

/** 该副作用组合是否包含必须确认的项 */
export function hasApprovalEffect(effects: ToolEffects): boolean {
  return APPROVAL_EFFECT_KEYS.some((key) => effects[key] === true)
}

/**
 * 判断一次工具调用是否需要用户确认。
 * `always` 模式与「未声明副作用」都不受会话白名单影响之外的其它绕过：
 * 白名单只对同名工具生效，绝不放宽到其它工具。
 */
export function needsConfirm(context: ConfirmContext): boolean {
  if (context.confirmMode === "always") return true
  if (context.permissionMode === "allow-session" && context.isSessionAllowed(context.tool)) {
    return false
  }
  if (!context.declared) return true
  return hasApprovalEffect(context.effects)
}
