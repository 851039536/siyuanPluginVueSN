/**
 * AI 内容生成器类型定义与共享常量
 */
import type { IconKey } from "@/config/icons"
import type { SkillInfo } from "../skills/SkillsManager"
import type { IssueSeverity, ReviewRating, SkillItem, SkillScope } from "@/types/ai"

/** AI 快捷编辑动作类型（BottomInputArea 快捷操作键 / index.vue aiEditAction 共用） */
export type EditActionKey = "polish" | "expand" | "condense" | "fix" | "rewrite" | "summary"

// ============ Agent 运行参数（首版固定值，不暴露到 UI） ============

/** Agent 单轮最大步数（模型 ↔ 工具往返） */
export const AGENT_MAX_STEPS = 8
/** 单次工具结果字符上限（防止一次工具调用撑爆下一步上下文） */
export const AGENT_TOOL_RESULT_MAX_CHARS = 12_000
/** 目标文档正文送入模型的字符上限 */
export const AGENT_DOC_MAX_CHARS = 20_000
/** 内存会话事件上限（超出按最近优先裁剪） */
export const AGENT_SESSION_MAX_EVENTS = 60
/** 会话进入模型请求前的字符预算（超出压缩为摘要） */
export const AGENT_SESSION_BUDGET_CHARS = 24_000
/** 预算压缩时至少保留的最近事件条数 */
export const AGENT_SESSION_MIN_RECENT_EVENTS = 12

/** Agent 当前阶段（ToolActivitySection / AgentStatusBar 状态文案） */
export type AgentPhase = "idle" | "thinking" | "tool" | "writing" | "confirm" | "snapshot"

/** Agent 状态条状态（AgentStatusBar） */
export type AgentRunStatus =
  | "off"
  | "ready"
  | "running"
  | "done"
  | "no-tools"
  | "fallback"
  | "unsupported"

/** 一次工具调用的展示态（useGeneration 维护，ToolActivitySection 渲染） */
export interface AgentToolStep {
  id: string
  name: string
  /** 原始 JSON 参数字符串（展示时截断） */
  args: string
  /** skipped = 用户拒绝/超时未执行；unknown = 执行中断、结果未知 */
  status: "pending" | "done" | "error" | "skipped" | "unknown"
  content: string
  isError: boolean
  /** 工具返回的可跳转块/文档 id（引用展示） */
  blockIds?: string[]
}

/** 工具名 → i18n 键（ToolActivitySection 展示用） */
export const AGENT_TOOL_LABELS: Record<string, string> = {
  get_current_document: "toolGetCurrentDoc",
  read_document: "toolReadDoc",
  read_block: "toolReadBlock",
  list_blocks: "toolListBlocks",
  search_documents: "toolSearchDocs",
  web_search: "toolWebSearch",
  get_time: "toolGetTime",
  update_block: "toolUpdateBlock",
  append_block: "toolAppendBlock",
  siyuan_context: "toolSiYuanContext",
  get_document_outline: "toolOutline",
  search_blocks: "toolSearchBlocks",
  get_backlinks: "toolBacklinks",
  get_block_attrs: "toolBlockAttrs",
  web_fetch: "toolWebFetch",
}

/** 副作用 key → i18n 键（确认弹窗与工具卡片徽章共用） */
export const AGENT_TOOL_EFFECT_LABELS = {
  localWrite: "agentEffectLocalWrite",
  dataEgress: "agentEffectDataEgress",
  externalCost: "agentEffectExternalCost",
} as const

/** 审核评级：需改进（与 @/types/ai ReviewRating 对应，消除两处硬编码） */
export const RATING_NEEDS_FIX: ReviewRating = "需改进"

/** 审核评级全枚举（validateRating 校验与审核 prompt 输出格式共用，消除多处硬编码） */
export const RATING_VALUES: readonly ReviewRating[] = ["优秀", "良好", "需改进"]

/** 问题严重程度级别列表（供 ReviewPanel 过滤选项与计数遍历，与 @/types/ai IssueSeverity 对应） */
export const SEVERITY_LEVELS: readonly IssueSeverity[] = ["高", "中", "低"]

/** AI 快捷编辑动作元数据（BottomInputArea 快捷按钮与 index.vue 动作执行/审核共用单一数据源） */
export interface EditActionMeta {
  /** 快捷按钮文案的 i18n 键名（扁平无前缀，见 src/i18n/{zh_CN,en_US}/aiContentGenerator.json） */
  labelKey: string
  /** 已注册的图标键（src/config/icons.ts 的 IconKey） */
  icon: IconKey
  /** 发送给 AI 的编辑指令 */
  prompt: string
  /** 审核阶段理解"用户需求"的指令描述 */
  reviewLabel: string
}

/**
 * 快捷动作/自定义编辑 prompt 的统一输出约束后缀
 *
 * 6 条 ACTION_META[].prompt 与 index.vue 的自定义编辑指令均以此收尾，
 * 抽为常量避免 7 处重复维护同一句约束（改一处即全局生效）。
 */
export const MD_OUTPUT_SUFFIX = "保持Markdown格式，直接输出"

/** 拼接「动作描述 + 统一输出约束」，生成完整 prompt */
export function buildActionPrompt(instruction: string, output = "完整文档内容"): string {
  return `${instruction}。${MD_OUTPUT_SUFFIX}${output}：`
}

/** 六个快捷编辑动作的完整元数据表（键顺序即按钮展示顺序） */
export const ACTION_META: Record<EditActionKey, EditActionMeta> = {
  polish: {
    labelKey: "actionPolish",
    icon: "edit",
    prompt: buildActionPrompt("请对以下文档进行润色优化，保持原有结构，提升语言质量和可读性，使表达更加专业、流畅", "优化后的完整文档内容"),
    reviewLabel: "对文档进行润色优化",
  },
  expand: {
    labelKey: "actionExpand",
    icon: "plus",
    prompt: buildActionPrompt("请对以下文档进行扩写，增加更详细的说明、例子和补充信息，使内容更加丰富和全面", "扩写后的完整文档内容"),
    reviewLabel: "对文档进行扩写",
  },
  condense: {
    labelKey: "actionCondense",
    icon: "minus",
    prompt: buildActionPrompt("请对以下文档进行精简，去除冗余内容，保留核心要点，使表达更加简洁有力", "精简后的完整文档内容"),
    reviewLabel: "对文档进行精简",
  },
  fix: {
    labelKey: "actionFix",
    icon: "check",
    prompt: buildActionPrompt("请对以下文档进行错误检查和修正，包括拼写错误、语法错误、逻辑错误等", "修正后的完整文档内容"),
    reviewLabel: "对文档进行错误修正",
  },
  rewrite: {
    labelKey: "actionRewrite",
    icon: "refresh",
    prompt: buildActionPrompt("请用不同的表达方式重写以下文档，保持核心意思不变，但使用全新的语言风格和句式结构", "改写后的完整文档内容"),
    reviewLabel: "对文档进行改写",
  },
  summary: {
    labelKey: "actionSummary",
    icon: "list",
    prompt: buildActionPrompt("请为以下文档生成一个简洁的总结，包括主要内容和关键要点。总结应该清晰明了，突出文档的核心信息", "总结内容"),
    reviewLabel: "为文档生成总结",
  },
}

/** 默认系统提示词（文档编辑助手系列，统一"直接输出完整文档 + 无解释性文字"模板，消除 4 处相似文案） */
export const DEFAULT_SYSTEM_PROMPTS = {
  /** 通用优化（快捷操作 polish / 无技能自定义编辑兜底共用） */
  polish: "你是一个专业的文档编辑助手，擅长优化Markdown文档。请直接输出优化后的完整文档，不要添加任何解释性文字。",
  /** 按用户指令编辑 */
  editByInstruction: "你是一个专业的文档编辑助手，擅长根据用户指令优化Markdown文档。请直接输出编辑后的完整文档，不要添加任何解释性文字。",
  /** 按审核反馈自动修正 */
  fixByReview: "你是一个专业的文档编辑助手，擅长根据审核反馈修正Markdown文档。请直接输出修正后的完整文档，不要添加任何解释性文字。",
  /** 定向修复单个问题 */
  fixIssue: "你是一个专业的文档编辑助手。请根据描述的问题定向修改，仅修正相关问题部分，保持其他内容不变。直接输出修改后的完整文档。",
} as const

/** 作用域 → i18n 键（skillsViewer 与 aiContentGenerator 两个分片使用同名键） */
export const SKILL_SCOPE_LABEL_KEYS: Record<SkillScope, string> = {
  global: "scopeGlobal",
  project: "scopeProject",
  workspace: "scopeWorkspace",
}

/** SkillInfo（skills/ 扫描原始条目，含 fileSize）→ SkillItem（展示/去重模型）转换 */
export function toSkillItem(entry: SkillInfo): SkillItem {
  return {
    id: entry.filePath,
    name: entry.name,
    description: entry.description,
    content: entry.content,
    tool: entry.tool,
    scope: entry.scope,
    sources: [{
      id: entry.filePath,
      tool: entry.tool,
      content: entry.content,
    }],
  }
}
