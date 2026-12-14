// Agent 单轮运行上下文：由面板构造，作为工具/提示词插件的 config 传入（不引入全局可变状态）

import type { AgentRequestContext, SearchApiConfig } from "@/types/ai"

export interface AgentRunContext {
  /** 目标文档/块（含面板已加载的正文，工具优先复用） */
  target?: AgentRequestContext["target"]
  /** 技能内容 + 默认文档约束，作为 persona 段 */
  baseSystemPrompt?: string
  /** 是否注册联网搜索工具 */
  webSearch: boolean
  /** 联网搜索配置（缺 Key 时即使开关打开也不注册） */
  searchConfig: SearchApiConfig | null
  /**
   * 执行能力。缺省 / enabled=false = 只读模式：
   * 不注册写工具，也不改变既有只读工具的行为。
   */
  write?: {
    enabled: boolean
    /** auto = 每会话首次本地写入前创建一次快照；off = 不创建 */
    snapshot: "auto" | "off"
    /** risk = 只对副作用操作确认；always = 连只读也确认（调试用） */
    confirmMode?: "risk" | "always"
  }
  /** 单轮最大步数覆盖（缺省用 AGENT_MAX_STEPS） */
  maxSteps?: number
  /** 工作区 AGENTS.md 指令（已读取并截断；空串 = 无指令） */
  instructions?: string
}
