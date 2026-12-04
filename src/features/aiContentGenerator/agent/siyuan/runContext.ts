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
}
