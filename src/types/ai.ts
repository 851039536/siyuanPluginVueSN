/**
 * AI 相关的统一类型定义
 * 消除项目中多处重复的接口定义
 */

/** API 供应商类型 */
export type AiProvider = "tongyi" | "deepseek" | "xiaomi" | "opencode" | "custom"

/** AI API 配置接口（统一） */
export interface AiApiConfig {
  provider: AiProvider
  model: string
  apiKey: string
  customEndpoint: string
  enableThinking?: boolean
  /** 联网搜索配置（RAG 模式） */
  searchConfig?: SearchApiConfig
}

/** DeepSeek 思考强度（官方取值：low/high/max，默认 high） */
export type DeepSeekReasoningEffort = "low" | "high" | "max"

/** 有界重试的进度信息（用于 UI 提示与日志，不包含密钥/请求体） */
export interface AiRetryInfo {
  /** 第几次尝试失败（1 = 首次请求） */
  attempt: number
  /** 允许的最大尝试次数（含首次） */
  maxAttempts: number
  /** 本次重试前等待的毫秒数 */
  delayMs: number
}

/** 多轮对话消息（真正参与 messages 组装的 role/content，不是扁平文本） */
export interface AiChatMessage {
  role: "user" | "assistant"
  content: string
}

/** AI API 调用选项 */
export interface AiCallOptions {
  systemPrompt?: string
  temperature?: number
  maxTokens?: number
  signal?: AbortSignal
  onChunk?: (chunk: string) => void
  onReasoningChunk?: (chunk: string) => void
  enableThinking?: boolean
  reasoningEffort?: DeepSeekReasoningEffort
  /** 联网搜索（RAG 模式：先搜后答，所有 provider 通用） */
  webSearch?: boolean
  /** 显式搜索关键词（优先级高于自动提取） */
  searchQuery?: string
  /** 搜索开始时回调 */
  onSearchStart?: () => void
  /** 搜索结果回调（成功时返回搜索结果列表，带来源链接） */
  onSearchResults?: (results: SearchResult[]) => void
  /** 搜索失败回调（错误信息） */
  onSearchError?: (error: string) => void
  /** 响应格式（仅 OpenAI/DeepSeek 等兼容 API 有效，强制 JSON 模式） */
  responseFormat?: { type: "json_object" } | { type: "text" }
  /** 多轮对话历史（按 system → history → user 的顺序组装 messages） */
  history?: AiChatMessage[]
  /** 有界重试前的回调（UI 提示 / 日志；取消与超时不触发） */
  onRetry?: (info: AiRetryInfo) => void
}

// ============ Agent 工具调用（OpenAI 兼容协议） ============

/**
 * 一次工具调用。
 * `arguments` 保持协议原样（JSON 字符串），由工具层负责容错解析，
 * 避免解析失败信息在传输层被吞掉。
 */
export interface AiToolCall {
  id: string
  name: string
  arguments: string
}

/** 告诉模型「有哪些工具可用」，`parameters` 为 JSON Schema */
export interface AiToolSchema {
  name: string
  description: string
  parameters: Record<string, unknown>
}

// ============ Agent 工具能力与审批 ============

/**
 * 工具可能产生的副作用（对齐思源 kernel/mcp/tools.ToolEffects 四维）。
 * `localWrite` / `dataEgress` / `externalCost` 任一为真都必须先经用户确认。
 */
export type ToolEffectKey = "localRead" | "localWrite" | "dataEgress" | "externalCost"

export type ToolEffects = Partial<Record<ToolEffectKey, boolean>>

/** 写操作影响范围：决定「写前快照」是否有回滚价值（对齐思源 EffectScope） */
export type ToolEffectScope = "local" | "external" | "mixed" | "unknown"

/** 工具来源（展示/统计用；未声明按 native 处理） */
export type ToolSource = "native" | "plugin" | "mcp"

/** 一次写操作的确认请求（宿主渲染确认弹窗） */
export interface AgentApprovalRequest {
  /** `${sessionId}::${callId}` */
  id: string
  /** 模型函数名（如 update_block） */
  tool: string
  /** 面向用户的中文标题（缺省显示 tool） */
  title?: string
  effects: ToolEffects
  effectScope?: ToolEffectScope
  args: Record<string, unknown>
  /** 供确认弹窗预览：replace 用 diff，append 只展示追加片段 */
  preview?: {
    kind: "replace" | "append"
    targetTitle?: string
    blockId?: string
    original?: string
    next?: string
  }
}

/** 用户对确认请求的决定 */
export interface AgentApprovalDecision {
  approved: boolean
  /** 本会话内总是允许该工具（仅内存，不落盘） */
  remember?: "session" | false
}

/** 一次成功写入的投影（宿主据此提供「撤回 Agent 写入」） */
export interface AgentWriteEvent {
  kind: "update" | "append"
  blockId: string
  docId: string
  insertedBlockId?: string
  chars: number
}

/** 工具流请求的 wire message（与 OpenAI Chat Completions 对齐） */
export type AiWireMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: AiToolCall[] }
  | { role: "tool"; content: string; toolCallId: string }

/** 工具选择策略：auto 由模型决定；function 指定首步必须调用的工具 */
export type AiToolChoice =
  | "auto"
  | { type: "function", function: { name: string } }

/** 工具流式事件 */
export type AiChatStreamEvent =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "tool-call"; call: AiToolCall }

/** 工具流调用选项（不复用 AiCallOptions，避免把 history/RAG 语义带进 Agent 循环） */
export interface AiToolCallOptions {
  temperature?: number
  maxTokens?: number
  signal?: AbortSignal
  tools?: AiToolSchema[]
  /** 工具选择策略（缺省 auto）；指定 function 时首步强制调用该工具 */
  toolChoice?: AiToolChoice
  /** 有界重试前的回调（与 callAI 同口径） */
  onRetry?: (info: AiRetryInfo) => void
}

/** Agent 运行时的事件（用于面板展示工具执行进度） */
export type AgentUiEvent =
  | { kind: "step"; step: number }
  | { kind: "tool-start"; id: string; name: string; args: string }
  | {
    kind: "tool-result"
    id: string
    name: string
    content: string
    isError: boolean
    /** skipped = 用户拒绝/超时未执行；unknown = 执行被中断、结果未知 */
    state?: "done" | "skipped" | "unknown"
    /** 引用/定位信息（UI 渲染可跳转的块/文档 id） */
    meta?: {
      blockIds?: string[]
    }
  }
  | { kind: "retry"; attempt: number; maxAttempts: number }

/**
 * Agent 运行上下文（由面板构造）。
 * `instruction` 刻意不含文档正文：正文由工具读取，避免长文重复进 prompt。
 */
export interface AgentRequestContext {
  enabled: boolean
  instruction: string
  target?: {
    id: string
    title: string
    isBlock: boolean
    /** 面板已加载的正文（只读工具直接复用，避免重复请求；为空时工具回退到 API 读取） */
    content?: string
  }
  /** 技能内容 + 默认文档约束，作为 persona 段 */
  baseSystemPrompt?: string
  /** 是否注册联网搜索工具（跟随面板「联网」开关） */
  webSearch?: boolean
  /** 显式搜索关键词（供 web_search 工具初始提示，不强制） */
  searchQuery?: string
  /**
   * 执行能力（默认关闭 = 只读）。
   * 开启后写工具才注册，且每次写入都要经宿主确认。
   */
  write?: {
    enabled: boolean
    /** 写前快照策略；auto = 每会话首次本地写入前创建一次 */
    snapshot: "auto" | "off"
  }
  /** 单轮最大步数覆盖（缺省用 AGENT_MAX_STEPS） */
  maxSteps?: number
}

/**
 * Agent 能力快照（供面板显示「就绪 / 不支持 / 已回退」）。
 * `fallbackReason` 只对当前 provider::model 有效，切换模型/供应商后应视为过期。
 */
export interface AgentCapability {
  provider: string
  model: string
  supportsTools: boolean
  /** 已确认的回退原因（null = 当前组合尚未回退） */
  fallbackReason: string | null
}

/** AI 生成选项接口（用于 AIContentGenerator） */
export interface GenerateOptions {
  userInput: string
  systemPrompt: string
  temperature: number
  maxTokens: number
  /** 多轮对话历史（真正的 role/content 消息；为空表示单轮） */
  history?: AiChatMessage[]
  signal?: AbortSignal
  onChunk?: (chunk: string) => void
  /** AI 模型名称（覆盖全局设置） */
  model?: string
  /** 启用思考模式（覆盖全局设置） */
  enableThinking?: boolean
  /** 思考强度（DeepSeek 思考模式：low/high/max，默认 high） */
  reasoningEffort?: DeepSeekReasoningEffort
  /** 思考过程回调（DeepSeek reasoning_content） */
  onReasoningChunk?: (chunk: string) => void
  /** 思考截断自动重试前回调（UI 层清空旧思考展示，避免新旧思考内容重复堆叠） */
  onTruncationRetry?: () => void
  /** 联网搜索（RAG 模式：先搜后答，所有 provider 通用） */
  webSearch?: boolean
  /** 显式搜索关键词（优先级高于自动提取） */
  searchQuery?: string
  /** 搜索开始时回调 */
  onSearchStart?: () => void
  /** 搜索结果回调（成功时返回搜索结果列表，带来源链接） */
  onSearchResults?: (results: SearchResult[]) => void
  /** 搜索失败回调（错误信息） */
  onSearchError?: (error: string) => void
  /** 有界重试前的回调（UI 提示；取消与超时不触发） */
  onRetry?: (info: AiRetryInfo) => void
  /** Agent 模式上下文（缺省或 enabled=false 时走原单次生成链路） */
  agent?: AgentRequestContext
  /** Agent 运行事件（步骤 / 工具开始与结束 / 重试） */
  onAgentEvent?: (event: AgentUiEvent) => void
  /** Agent 模式不可用 / 已回退时的回调，参数为可展示的原因 */
  onAgentUnsupported?: (reason?: string) => void
  /** 写操作确认（宿主弹窗并等待用户决定；缺省 = 拒绝所有副作用操作） */
  onAgentApproval?: (request: AgentApprovalRequest) => Promise<AgentApprovalDecision>
  /** 一次写入已落库（宿主用它显示「撤回 Agent 写入」） */
  onAgentWrite?: (event: AgentWriteEvent) => void
  /** 写前快照状态（宿主展示「正在创建快照…」/失败原因） */
  onAgentSnapshot?: (info: {
    status: "creating" | "created" | "failed"
    snapshotId?: string
    error?: string
  }) => void
}

/** 目标文档接口 */
export interface TargetDoc {
  id: string
  title: string
  content: string
  isBlock?: boolean
}

// ============ 技能相关类型 ============

/** 技能来源作用域：global = 用户目录，project = 项目根，workspace = 思源工作区 */
export type SkillScope = "global" | "project" | "workspace"

/** AI 技能来源信息 */
export interface SkillSource {
  id: string // 该来源的唯一ID（filePath）
  tool: string // 来源工具
  content: string // 该来源的内容
}

/** AI 技能展示类型（统一，消除多处重复定义） */
export interface SkillItem {
  id: string
  name: string
  description: string
  content: string
  tool: string
  /** 来源作用域（扫描结果携带；非扫描来源可能缺省） */
  scope?: SkillScope
  /** 同名技能存在内容不同的多个版本（去重时已取最长的一份，仅提示用） */
  hasConflict?: boolean
  /** 去重后的来源列表（同名技能来自多个工具时） */
  sources: SkillSource[]
}

// ============ 联网搜索相关类型 ============

/** 搜索引擎类型（DeepSeek 自研搜索引擎，文档 https://api-docs.deepseek.com/zh-cn/api/search/） */
export type SearchProvider = "deepseek"

/** 搜索结果条目 */
export interface SearchResult {
  title: string
  url: string
  content: string
  score?: number
}

/** 搜索 API 配置 */
export interface SearchApiConfig {
  /** 搜索引擎供应商（固定 deepseek） */
  searchProvider: SearchProvider
  /** DeepSeek API Key（复用 DeepSeek 供应商的密钥，deepseek 搜索必填） */
  deepseekApiKey: string
}

// ============ AI 配置档案相关类型 ============

/**
 * AI 配置档案（整套 AI 设置的命名快照）
 * 由超级面板 AI 设置弹窗维护，name 唯一（同名保存视为覆盖），应用时整组回填激活配置。
 * 激活态仍由 PluginSettings 的 aiApiProvider 等单组字段承载，档案仅作"可回填的仓库"。
 */
export interface AiProfileConfig {
  /** 档案名称（唯一标识） */
  name: string
  /** API 供应商 */
  provider: AiProvider
  /** 模型（内置供应商为模型列表选择值，"custom" 选项代表使用自定义模型名） */
  model: string
  /** 自定义模型名称（provider 为 custom 或模型选择"自定义模型"时使用） */
  customModel: string
  /** 当前供应商的 API Key */
  apiKey: string
  /** 自定义 API 端点（provider 为 custom 时使用） */
  customEndpoint: string
  /** DeepSeek 思考模式开关 */
  enableThinking: boolean
}

// ============ 审核相关类型 ============

/** 审核评级（AI 输出的中文业务枚举） */
export type ReviewRating = "优秀" | "良好" | "需改进"

/** 问题严重程度（AI 输出的中文业务枚举） */
export type IssueSeverity = "高" | "中" | "低"

/** 审核结果 */
export interface ReviewResult {
  /** 质量评级 */
  rating: ReviewRating
  /** 总体评价 */
  summary: string
  /** 问题清单 */
  issues: Array<{
    description: string
    severity: IssueSeverity
  }>
  /** 改进建议 */
  suggestions: string[]
  /** 审核模型 */
  reviewModel: string
  /** 审核时间 */
  reviewedAt: number
  /**
   * 审核错误信息：存在时表示未产出有效审核结果（解析失败/接口异常），
   * UI 应展示错误态而非评级、评分与问题清单
   */
  error?: string
  /** 审核覆盖范围（生成内容超长时仅抽样首尾片段，UI 据此提示未全量审核） */
  reviewCoverage?: {
    /** 实际送入审核的字符数 */
    reviewedChars: number
    /** 生成内容总字符数 */
    totalChars: number
    /** 截断策略 */
    strategy: "head-tail"
  }
  /** 分项评分（可选，由模型返回时填充） */
  detailedScore?: {
    accuracy: number // 内容准确性 1-10
    structure: number // 结构完整性 1-10
    quality: number // 语言质量 1-10
    format: number // 格式规范 1-10
    coverage: number // 覆盖完整性 1-10
    titleQuality?: number // 标题质量 1-10
  }
}
