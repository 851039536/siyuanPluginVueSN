/**
 * AI内容生成器数据存储管理
 */
import { Plugin } from "siyuan"
import type { DeepSeekReasoningEffort } from "@/types/ai"
import { PluginStorage } from "@/utils/pluginStorage"
import { TypedStorage } from "@/utils/typedStorage"

export interface AISettings {
  model: string
  customModel: string
  enableThinking: boolean
  /** 思考强度（仅 DeepSeek 思考模式生效：low/high/max） */
  reasoningEffort: DeepSeekReasoningEffort
  webSearch: boolean
  /** Agent 执行能力：允许修改笔记（默认关闭；开启后每次写入需确认） */
  agentWriteEnabled: boolean
  /**
   * 写前快照策略：auto = 每会话首次写入前创建一次；off = 不创建。
   * 内部默认值，不再暴露到界面（面板固定按 auto 传入，保留字段避免旧数据丢失语义）。
   */
  agentSnapshotMode: "auto" | "off"
  /** Agent 单轮最大步数（内部默认 8；不暴露到界面） */
  agentMaxSteps: number
  /** 上次选中的技能 id（空串 = 明确选择"无技能"） */
  skillId: string
}

export const DEFAULT_AI_SETTINGS: AISettings = {
  model: "",
  customModel: "",
  enableThinking: false,
  reasoningEffort: "high",
  webSearch: false,
  agentWriteEnabled: false,
  agentSnapshotMode: "auto",
  agentMaxSteps: 8,
  skillId: "",
}

/**
 * AI内容生成器存储管理器
 * 默认值由 TypedStorage 兜底，无需 init 预写入
 */
export class AIGeneratorStorage {
  readonly settings: TypedStorage<AISettings>

  constructor(plugin: Plugin) {
    const storage = new PluginStorage(plugin)
    this.settings = new TypedStorage(storage, "ai-content-generator-settings", DEFAULT_AI_SETTINGS)
  }
}
