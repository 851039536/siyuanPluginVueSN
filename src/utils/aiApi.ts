/**
 * 统一 AI API 模块
 * 基于 wordQuery/utils/apiBase.ts 扩展，增加流式输出支持
 * 所有功能模块统一调用此模块，消除重复的 API 调用逻辑
 *
 * 联网搜索采用 RAG 模式：先搜后答
 * 用户开启 webSearch → 调用搜索 API 获取真实数据 → 注入 system prompt → LLM 基于真实数据回答
 */
import type {
  AiApiConfig,
  AiCallOptions,
  AiChatMessage,
  AiChatStreamEvent,
  AiProvider,
  AiRetryInfo,
  AiToolCall,
  AiToolCallOptions,
  AiToolChoice,
  AiToolSchema,
  AiWireMessage,
  DeepSeekReasoningEffort,
} from "@/types/ai"
import {
  createTimeoutError,
  createTimeoutSignal,
  isAbortError,
} from "@/utils/abortSignal"
import { resolveAiConfig } from "@/utils/aiConfigSource"
import {
  computeRetryDelayMs,
  DEFAULT_AI_RETRY_POLICY,
  getRetryAfterMs,
  isRetryableAiError,
  parseRetryAfterMs,
  runWithRetry,
  sleepWithAbort,
} from "@/utils/aiRetry"
import {
  formatSearchResults,
  searchWeb,
} from "@/utils/webSearch"

// 重新导出类型，方便外部直接从本模块导入
export type {
  AiApiConfig,
  AiCallOptions,
  DeepSeekReasoningEffort,
  SearchApiConfig,
} from "@/types/ai"

// ============ Provider 配置 ============

/** 非流式请求总超时 */
const AI_REQUEST_TIMEOUT_MS = 60_000
/** 流式响应空闲超时：连续该时长未收到任何数据即视为超时 */
const AI_STREAM_IDLE_TIMEOUT_MS = 30_000

interface ProviderConfig {
  url: string
  defaultModel: string
}

const API_PROVIDERS: Record<AiProvider, ProviderConfig> = {
  tongyi: {
    url: "https://dashscope.aliyuncs.com/api/v1/services/aigc/text-generation/generation",
    defaultModel: "qwen-plus",
  },
  deepseek: {
    url: "https://api.deepseek.com/v1/chat/completions",
    defaultModel: "deepseek-v4-flash",
  },
  xiaomi: {
    url: "https://api.xiaomimimo.com/v1/chat/completions",
    defaultModel: "mimo-v2-flash",
  },
  // OpenCode Go：OpenAI Chat Completions 兼容网关（官方文档 https://opencode.ai/docs/go/）
  opencode: {
    url: "https://opencode.ai/inference/go/openai/v1/chat/completions",
    defaultModel: "deepseek-v4.1-flash",
  },
  custom: {
    url: "",
    defaultModel: "default",
  },
}

/**
 * OpenCode Go 会话 ID
 * 官方 2026-09 起要求每个请求携带 x-opencode-session（值建议 UUID v4，会话内保持不变），
 * 用于会话路由与 prompt cache 复用，缺失会被 400 拒绝；与鉴权无关。
 * 插件运行期生成一次即等价于进程级会话。
 *
 * 注：官方另建议自定义 User-Agent，但浏览器 fetch 的 User-Agent 属禁止修改的请求头，
 * 无法在此处设置，硬性要求仅 x-opencode-session 一项。
 */
const OPENCODE_SESSION_ID = createUuidV4()

/** 生成 UUID v4（非安全上下文无 crypto.randomUUID 时退化为 getRandomValues 手工构造） */
function createUuidV4(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID()
  }
  const bytes = new Uint8Array(16)
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256)
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

// ============ 工具函数 ============

/**
 * 从 API 响应中提取文本内容（统一响应解析）
 */
export function extractResponseText(data: any): string {
  const possiblePaths = [
    () => data.output?.text,
    () => data.output?.choices?.[0]?.message?.content,
    () => data.choices?.[0]?.message?.content,
    () => data.text,
    () => data.content,
    // DeepSeek 思考模式：content 可能为空，此时取 reasoning_content
    () => data.choices?.[0]?.message?.reasoning_content,
  ]

  for (const getText of possiblePaths) {
    const text = getText()
    if (text) return text
  }

  throw new Error("API返回数据格式错误")
}

/**
 * 判断模型是否支持思考模式（V4 系列均支持）
 */
function supportsThinkingMode(model: string): boolean {
  return model.startsWith("deepseek-v4-")
}

/**
 * 规范化自定义 API 端点：兼容 OpenAI Chat Completions 协议的基地址写法
 *
 * 规则（保守，向后兼容，仅请求时规范化、不改存储值）：
 * 1. trim + 去尾部斜杠
 * 2. 已以 /chat/completions 或 /completions 结尾 → 原样返回（旧配置零影响）
 * 3. 纯域名（路径为空）或以 /v数字 结尾（/v1、/api/v1 等）→ 自动追加 /chat/completions
 * 4. 其他自定义路径 → 原样返回（用户明确指定的完整端点不动）
 */
export function normalizeCustomEndpoint(endpoint: string): string {
  const trimmed = endpoint.trim().replace(/\/+$/, "")
  if (!trimmed) {
    return trimmed
  }

  // 完整端点（已含 completions 路径）：原样使用
  if (/\/(chat\/)?completions$/.test(trimmed)) {
    return trimmed
  }

  // 非法 URL 交给 fetch 阶段报错，此处不拦截
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return trimmed
  }

  // OpenAI 兼容基地址：纯域名或 /v1 风格版本号结尾 → 自动补全 chat completions 路径
  const path = parsed.pathname.replace(/\/+$/, "")
  if (path === "" || /\/v\d+$/.test(path)) {
    parsed.pathname = `${path}/chat/completions`
    return parsed.toString()
  }

  return trimmed
}

/**
 * 获取 API URL
 */
function getApiUrl(config: AiApiConfig, providerConfig: ProviderConfig): string {
  const url =
    config.provider === "custom"
      ? normalizeCustomEndpoint(config.customEndpoint)
      : providerConfig.url
  if (!url) {
    throw new Error("API端点未设置")
  }
  return url
}

/**
 * 构建请求体（区分通义和 OpenAI 格式）
 */
function buildRequestBody(
  provider: AiProvider,
  model: string,
  messages: Array<{ role: string, content: string }>,
  temperature: number,
  maxTokens: number,
  stream: boolean = false,
  options?: AiCallOptions,
): any {
  if (provider === "tongyi") {
    return {
      model,
      input: { messages },
      parameters: {
        temperature,
        top_p: 0.8,
        max_tokens: maxTokens,
        ...(stream
          ? {
              incremental_output: true,
              result_format: "message",
            }
          : {}),
      },
    }
  }

  // DeepSeek 思考模式处理
  const isDeepSeek = provider === "deepseek" && supportsThinkingMode(model)

  // OpenAI / DeepSeek / Custom 共用字段
  const common: any = {
    model,
    messages,
    max_tokens: maxTokens,
    ...(options?.responseFormat ? { response_format: options.responseFormat } : {}),
    ...(stream ? { stream: true } : {}),
  }

  if (isDeepSeek) {
    if (options?.enableThinking !== false) {
      const reasoningEffort: DeepSeekReasoningEffort =
        options?.reasoningEffort || "high"
      // 思考模式下 DeepSeek 不接受 temperature，故不传
      // reasoning_effort 必须放在 thinking 对象内（ref: api-docs.deepseek.com）
      return {
        ...common,
        thinking: {
          type: "enabled",
          reasoning_effort: reasoningEffort,
        },
      }
    }
    // 思考模式已显式禁用 → 必须传 thinking: disabled，
    // 否则 DeepSeek API 仍默认开启思考（ref: api-docs.deepseek.com）
    return {
      ...common,
      temperature,
      thinking: { type: "disabled" },
    }
  }

  // OpenAI / DeepSeek（非思考模型）/ Custom 格式
  return {
    ...common,
    temperature,
  }
}

/**
 * 构建请求头
 */
function buildHeaders(
  apiKey: string,
  provider: AiProvider,
  stream: boolean = false,
): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "Authorization": `Bearer ${apiKey}`,
  }

  // 通义千问流式需要 SSE header
  if (stream && provider === "tongyi") {
    headers["X-DashScope-SSE"] = "enable"
  }

  // OpenCode Go 硬性要求：缺失会话头会被 400 拒绝（见 OPENCODE_SESSION_ID 注释）
  if (provider === "opencode") {
    headers["x-opencode-session"] = OPENCODE_SESSION_ID
  }

  return headers
}

// ============ 流式解析 ============

/** 单行 SSE 数据解析后提取出的内容片段 */
interface StreamDelta {
  content?: string
  reasoning?: string
}

/**
 * 通义千问 SSE delta 提取
 */
function extractTongyiDelta(json: any): StreamDelta {
  if (json.output?.choices?.[0]?.message?.content) {
    return { content: json.output.choices[0].message.content }
  }
  if (json.output?.text) {
    return { content: json.output.text }
  }
  return {}
}

/**
 * OpenAI/DeepSeek SSE delta 提取
 */
function extractOpenAIDelta(json: any): StreamDelta {
  const delta = json.choices?.[0]?.delta
  return {
    content: delta?.content,
    reasoning: delta?.reasoning_content,
  }
}

/**
 * 通用 SSE 流解析：逐行迭代脚手架 + provider 特定的 delta 提取
 * - try 仅包住 JSON.parse，解析失败的行忽略；onChunk/onReasoningChunk 回调异常
 *   照常向上抛出，避免正文 chunk 被当作"解析失败"静默丢弃
 * - 提前退出/异常路径先 cancel 底层流，避免未消费的响应体保持连接与缓冲
 */
async function parseSSEStream(
  response: Response,
  extract: (json: any) => StreamDelta,
  onChunk: (chunk: string) => void,
  signal?: AbortSignal,
  onReasoningChunk?: (chunk: string) => void,
  onActivity?: () => void,
): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) throw new Error("无法读取响应流")

  const decoder = new TextDecoder("utf-8")
  let fullContent = ""
  let buffer = ""

  const handleLine = (line: string) => {
    if (!line.trim()) return

    let dataStr = line
    if (line.startsWith("data:")) {
      dataStr = line.slice(5).trim()
    }
    if (dataStr === "[DONE]") return

    // try 仅包住 JSON 解析：非 JSON 行（如通义的 event:/id: 行）忽略
    let json: any
    try {
      json = JSON.parse(dataStr)
    } catch {
      return
    }

    const {
      content,
      reasoning,
    } = extract(json)
    if (reasoning) {
      onReasoningChunk?.(reasoning)
    }
    if (content) {
      onChunk(content)
      fullContent += content
    }
  }

  try {
    while (true) {
      if (signal?.aborted) break

      const {
        done,
        value,
      } = await reader.read()
      if (done) break
      // 收到任意数据即视为连接仍活跃，重置流式空闲超时
      onActivity?.()

      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split("\n")
      buffer = lines.pop() || ""

      for (const line of lines) {
        handleLine(line)
      }
    }
    // flush 尾部残留：服务端最后一个事件可能不以换行收尾
    buffer += decoder.decode()
    if (buffer) {
      handleLine(buffer)
    }
  } finally {
    try {
      await reader.cancel()
    } catch {
      // 忽略 cancel 异常
    }
    reader.releaseLock()
  }

  return fullContent
}

/**
 * 按 provider 选择 delta 提取器并解析流（消除多处重复的分支选择）
 */
function parseStreamByProvider(
  provider: AiProvider,
  response: Response,
  onChunk: (chunk: string) => void,
  signal?: AbortSignal,
  onReasoningChunk?: (chunk: string) => void,
  onActivity?: () => void,
): Promise<string> {
  const extract =
    provider === "tongyi"
      ? extractTongyiDelta
      : extractOpenAIDelta
  return parseSSEStream(response, extract, onChunk, signal, onReasoningChunk, onActivity)
}

/**
 * HTTP 层错误：携带状态码与 Retry-After，供重试策略判断是否值得重试。
 * `message` 保持原有用户可见文案（含状态码与服务端错误体）。
 */
export class AiHttpError extends Error {
  public readonly status: number
  public readonly retryAfterMs: number | null

  constructor(message: string, status: number, retryAfterMs: number | null) {
    super(message)
    this.name = "AiHttpError"
    this.status = status
    this.retryAfterMs = retryAfterMs
  }
}

/**
 * 统一 POST JSON 请求并校验响应状态
 */
async function postJson(
  apiUrl: string,
  headers: Record<string, string>,
  requestBody: any,
  signal?: AbortSignal,
): Promise<Response> {
  const response = await fetch(apiUrl, {
    method: "POST",
    headers,
    body: JSON.stringify(requestBody),
    signal,
  })

  if (!response.ok) {
    const errorText = await response.text()
    throw new AiHttpError(
      `API请求失败: ${response.status} ${errorText}`,
      response.status,
      parseRetryAfterMs(response.headers.get("retry-after")),
    )
  }

  return response
}

// ============ 核心调用函数 ============

/**
 * 合并 config 和 options 中的 enableThinking
 * 优先级：单次调用的 options.enableThinking > 全局 config.enableThinking
 * （符合 GenerateOptions “覆盖全局设置”的契约）
 */
function mergeOptions(
  config: AiApiConfig,
  options?: AiCallOptions,
): AiCallOptions | undefined {
  if (options === undefined && config.enableThinking === undefined) {
    return options
  }
  return {
    ...options,
    enableThinking: options?.enableThinking ?? config.enableThinking,
  }
}

/** prepareRequest 返回值 */
interface PreparedRequest {
  apiUrl: string
  model: string
  messages: Array<{ role: string, content: string }>
  temperature: number
  maxTokens: number
  merged: AiCallOptions | undefined
}

/** 基础参数（provider 校验、URL、model、温度、maxTokens） */
interface BaseParams {
  apiUrl: string
  model: string
  temperature: number
  maxTokens: number
}

/**
 * 解析基础调用参数：provider 校验 + apiKey 校验 + 默认值
 * 被 prepareRequest 共用，消除重复的前置逻辑
 */
function resolveBaseParams(
  config: AiApiConfig,
  options?: Pick<AiCallOptions, "temperature" | "maxTokens">,
): BaseParams {
  const providerConfig = API_PROVIDERS[config.provider]
  if (!providerConfig) {
    throw new Error(`不支持的API供应商: ${config.provider}`)
  }

  const apiUrl = getApiUrl(config, providerConfig)

  // 自定义API供应商：模型名必须显式设置（OpenAI 协议 model 必填），不做静默兜底
  if (config.provider === "custom" && !config.model) {
    throw new Error("请先在超级面板中设置自定义API的模型名称")
  }

  if (!config.apiKey) {
    throw new Error("请先在超级面板中配置API密钥")
  }

  return {
    apiUrl,
    model: config.model || providerConfig.defaultModel,
    temperature: options?.temperature ?? 0.7,
    maxTokens: options?.maxTokens ?? 800,
  }
}

/**
 * 公共前置逻辑：校验、参数构建、options 合并
 * 当 options.webSearch 为 true 时，先调用搜索 API 获取真实数据（RAG），
 * 再将搜索结果注入 system prompt，让 LLM 基于真实数据回答
 */
async function prepareRequest(
  prompt: string,
  config: AiApiConfig,
  options?: AiCallOptions,
): Promise<PreparedRequest> {
  const {
    apiUrl,
    model,
    temperature,
    maxTokens,
  } = resolveBaseParams(config, options)

  // ============ RAG 联网搜索：先搜后答 ============
  let searchContext = ""
  if (options?.webSearch && config.searchConfig) {
    options?.onSearchStart?.()
    try {
      const rawQuery = options?.searchQuery || extractSearchQuery(prompt)
      const searchQuery = rawQuery.length <= 50
        ? `"${rawQuery.replace(/"/g, "")}"`
        : rawQuery
      // 搜索超时由 searchWeb 内部统一处理（TimeoutError 与主动取消的 AbortError 区分）
      const rawResults = await searchWeb(searchQuery, config.searchConfig, options?.signal)
      // 通知 UI 原始搜索结果
      options?.onSearchResults?.(rawResults)
      // DeepSeek 搜索结果自带 rerank_score 语义排序，无需额外重排序
      searchContext = formatSearchResults(rawResults)
    } catch (error) {
      // 用户取消：直接向上抛出，终止整个生成流程
      if (options?.signal?.aborted) throw error
      const errorMsg = (error as Error).message
      console.warn("联网搜索失败，将不带搜索结果继续生成:", error)
      options?.onSearchError?.(errorMsg)
      searchContext = `\n[注意：联网搜索失败 - ${errorMsg}，以下回答可能不包含最新信息]`
    }
  }

  // 构建系统提示词
  let systemContent = options?.systemPrompt || "你是一个专业的AI助手。"
  if (searchContext) {
    systemContent += `\n\n${searchContext}`
  }

  // 多轮历史：只接受 user/assistant 的非空消息（脏数据防御），并保持 system → history → user 顺序
  const history = (options?.history ?? [])
    .filter((message): message is AiChatMessage =>
      (message.role === "user" || message.role === "assistant")
      && typeof message.content === "string"
      && message.content.trim().length > 0)
    .map((message) => ({
      role: message.role,
      content: message.content,
    }))
  // 首条必须是 user：配对的前半被裁掉时，孤立 assistant 会破坏多轮结构
  while (history.length > 0 && history[0].role !== "user") {
    history.shift()
  }

  const messages = [
    {
      role: "system",
      content: systemContent,
    },
    ...history,
    {
      role: "user",
      content: prompt,
    },
  ]

  const merged = mergeOptions(config, options)

  return {
    apiUrl,
    model,
    messages,
    temperature,
    maxTokens,
    merged,
  }
}

/**
 * 从用户提示词中提取搜索关键词
 * 如果提示词过长，截取关键部分以获得更好的搜索效果
 */
function extractSearchQuery(prompt: string): string {
  // 去掉 markdown 格式内容和过长文本，保留核心意图
  const cleaned = prompt
    .replace(/```[\s\S]*?```/g, "") // 去掉代码块
    .replace(/^#{1,6}\s/gm, "") // 去掉标题标记（仅行首 #，避免误删 C#、F# 等）
    .replace(/\*\*|__/g, "") // 去掉加粗标记
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // 链接只保留文本
    .trim()

  // 搜索 query 上限 128 字（DeepSeek Search API 官方限制，webSearch 侧另有兜底截断）
  return cleaned.length > 128 ? cleaned.slice(0, 128) : cleaned
}

/**
 * 统一 AI API 调用（非流式）
 */
export async function callAI(
  prompt: string,
  config: AiApiConfig,
  options?: AiCallOptions,
): Promise<string> {
  const {
    apiUrl,
    model,
    messages,
    temperature,
    maxTokens,
    merged,
  } =
    await prepareRequest(prompt, config, options)

  const requestBody = buildRequestBody(
    config.provider,
    model,
    messages,
    temperature,
    maxTokens,
    false,
    merged,
  )

  const headers = buildHeaders(config.apiKey, config.provider)

  // 只重试 HTTP 请求本身：prepareRequest 里的联网搜索只执行一次，避免重试重复搜索/重复回调
  const executeRequest = async (): Promise<string> => {
    const timeout = createTimeoutSignal(merged?.signal, AI_REQUEST_TIMEOUT_MS)
    try {
      const response = await postJson(apiUrl, headers, requestBody, timeout.signal)
      const data = await response.json()
      return extractResponseText(data)
    } catch (error) {
      if (timeout.timedOut()) {
        throw createTimeoutError("AI 请求超时，请检查网络或稍后重试")
      }
      throw error
    } finally {
      timeout.cleanup()
    }
  }

  return runWithRetry(executeRequest, {
    signal: merged?.signal,
    onRetry: merged?.onRetry,
  })
}

/**
 * 统一 AI API 调用（流式输出）
 */
export async function callAIStream(
  prompt: string,
  config: AiApiConfig,
  onChunk: (chunk: string) => void,
  options?: Omit<AiCallOptions, "onChunk">,
): Promise<string> {
  const {
    apiUrl,
    model,
    messages,
    temperature,
    maxTokens,
    merged,
  } =
    await prepareRequest(prompt, config, options)

  const requestBody = buildRequestBody(
    config.provider,
    model,
    messages,
    temperature,
    maxTokens,
    true, // stream
    merged,
  )

  const headers = buildHeaders(config.apiKey, config.provider, true)

  // 流式请求的重试前提：本轮尚未产出任何 chunk / reasoning。
  // 一旦有内容送达，重试会造成重复输出，因此只允许「连接阶段」失败时重试。
  let progressed = false
  const executeStream = async (): Promise<string> => {
    const timeout = createTimeoutSignal(merged?.signal, AI_STREAM_IDLE_TIMEOUT_MS)
    try {
      const response = await postJson(apiUrl, headers, requestBody, timeout.signal)
      const content = await parseStreamByProvider(
        config.provider,
        response,
        (chunk) => {
          progressed = true
          onChunk(chunk)
        },
        timeout.signal,
        (chunk) => {
          progressed = true
          merged?.onReasoningChunk?.(chunk)
        },
        timeout.reset,
      )
      // 超时中止时流读取会提前结束并返回残缺内容，此处明确报超时
      if (timeout.timedOut()) {
        throw createTimeoutError("AI 流式响应超时，请稍后重试")
      }
      return content
    } catch (error) {
      if (timeout.timedOut()) {
        throw createTimeoutError("AI 流式响应超时，请稍后重试")
      }
      throw error
    } finally {
      timeout.cleanup()
    }
  }

  return runWithRetry(executeStream, {
    signal: merged?.signal,
    shouldRetry: (error) => !progressed && isRetryableAiError(error),
    onRetry: merged?.onRetry,
  })
}

/**
 * 智能调用 AI API：有 onChunk 回调时使用流式，否则使用非流式
 */
export async function callAISmart(
  prompt: string,
  config: AiApiConfig,
  options?: AiCallOptions,
): Promise<string> {
  if (options?.onChunk) {
    const {
      onChunk,
      ...streamOptions
    } = options
    return callAIStream(prompt, config, onChunk, streamOptions)
  }
  return callAI(prompt, config, options)
}

/**
 * 从插件实例获取 AI API 配置（兼容壳，内部转调配置适配层）
 *
 * 新代码若需要按用途派生（如审核强制强模型），直接用 `resolveAiConfig(plugin, { purpose })`；
 * 存量调用点保持原签名即可，无需改动。
 */
export function getApiConfigFromPlugin(plugin: any): AiApiConfig {
  return resolveAiConfig(plugin)
}

// 模型名回落规则与配置适配层同源，从本模块导入的存量代码不受影响
export { resolveAiModelName } from "@/utils/aiConfigSource"

// ============ 工具调用（Agent 模式） ============

/**
 * 工具请求的首个 400/404/422 视为「接口不接受 tools」：交给上层回退单次生成一次。
 * 兼容端点对 tools 的报错文案不可枚举（有的只说 Invalid request），因此按状态码判定；
 * 401/403/429/5xx 仍按普通错误处理。
 */
const TOOL_UNSUPPORTED_STATUSES = new Set([400, 404, 422])
/** 工具流默认输出预算（Agent 每步的工具调用说明通常很短） */
const TOOL_STREAM_DEFAULT_MAX_TOKENS = 8000

/**
 * 接口不支持工具调用（供应商协议不支持，或兼容端点未实现 tools）。
 * 上层捕获后应回退到 callAISmart 单次生成，而不是把错误抛给用户。
 */
export class AiToolUnsupportedError extends Error {
  public readonly status?: number

  constructor(message: string, status?: number) {
    super(message)
    this.name = "AiToolUnsupportedError"
    this.status = status
  }
}

/** 当前供应商是否支持 OpenAI 兼容的工具调用（首版不含通义 DashScope 原生协议） */
export function supportsToolCalling(provider: string): boolean {
  return provider !== "tongyi"
}

/** 统一消息 → OpenAI Chat Completions wire 格式 */
function toWireMessages(messages: AiWireMessage[]): any[] {
  return messages.map((message) => {
    if (message.role === "tool") {
      return {
        role: "tool",
        content: message.content,
        tool_call_id: message.toolCallId,
      }
    }
    if (message.role === "assistant" && message.toolCalls?.length) {
      return {
        role: "assistant",
        content: message.content || null,
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: {
            name: call.name,
            arguments: call.arguments,
          },
        })),
      }
    }
    return {
      role: message.role,
      content: message.content,
    }
  })
}

/**
 * 工具流请求体。
 * 与 buildRequestBody 分开构建：工具链路固定 stream，且 DeepSeek 工具流强制关闭思考，
 * 避免把「思考 + 工具」未验证的组合带进线上。
 */
function buildToolRequestBody(
  provider: AiProvider,
  model: string,
  messages: AiWireMessage[],
  temperature: number,
  maxTokens: number,
  tools?: AiToolSchema[],
  toolChoice?: AiToolChoice,
): any {
  const toolPayload = tools?.length
    ? tools.map((tool) => ({
        type: "function",
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        },
      }))
    : undefined

  const common: any = {
    model,
    messages: toWireMessages(messages),
    max_tokens: maxTokens,
    stream: true,
    ...(toolPayload ? { tools: toolPayload, tool_choice: toolChoice ?? "auto" } : {}),
  }

  if (provider === "deepseek" && supportsThinkingMode(model)) {
    return {
      ...common,
      thinking: { type: "disabled" },
    }
  }

  return {
    ...common,
    temperature,
  }
}

/**
 * 工具流 SSE 解析：文本即时产出，tool_calls 分片按 index 累积、流结束后统一产出。
 * 返回增量事件而非完整结果，调用方（LLM 适配器）可以直接转成 Agent 的 StreamChunk。
 */
async function* parseToolSSEStream(
  response: Response,
  onActivity: () => void,
  signal?: AbortSignal,
): AsyncGenerator<AiChatStreamEvent, void, void> {
  const reader = response.body?.getReader()
  if (!reader) throw new Error("无法读取响应流")

  const decoder = new TextDecoder("utf-8")
  const calls: AiToolCall[] = []
  let buffer = ""

  const handleLine = function* (line: string): Generator<AiChatStreamEvent> {
    if (!line.trim()) return

    let dataStr = line
    if (line.startsWith("data:")) {
      dataStr = line.slice(5).trim()
    }
    if (!dataStr || dataStr === "[DONE]") return

    // 只把 JSON.parse 包在 try 内：解析失败的行忽略，回调/产出异常照常上抛
    let json: any
    try {
      json = JSON.parse(dataStr)
    } catch {
      return
    }

    const delta = json.choices?.[0]?.delta
    if (!delta) return

    if (delta.reasoning_content) {
      yield {
        type: "reasoning",
        text: delta.reasoning_content,
      }
    }
    if (delta.content) {
      yield {
        type: "text",
        text: delta.content,
      }
    }
    for (const part of delta.tool_calls ?? []) {
      const index = typeof part.index === "number" ? part.index : calls.length
      let call = calls[index]
      if (!call) {
        call = {
          id: "",
          name: "",
          arguments: "",
        }
        calls[index] = call
      }
      if (part.id) call.id = part.id
      if (part.function?.name) call.name += part.function.name
      if (part.function?.arguments) call.arguments += part.function.arguments
    }
  }

  try {
    while (true) {
      if (signal?.aborted) {
        throw new DOMException("Aborted", "AbortError")
      }
      const {
        done,
        value,
      } = await reader.read()
      if (done) break
      // 收到任意数据即视为连接仍活跃，重置流式空闲超时
      onActivity()

      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split("\n")
      buffer = lines.pop() || ""
      for (const line of lines) {
        for (const event of handleLine(line)) {
          yield event
        }
      }
    }
    buffer += decoder.decode()
    if (buffer) {
      for (const event of handleLine(buffer)) {
        yield event
      }
    }
  } finally {
    try {
      await reader.cancel()
    } catch {
      // 忽略 cancel 异常
    }
    reader.releaseLock()
  }

  for (const [index, call] of calls.entries()) {
    if (!call?.name) continue
    yield {
      type: "tool-call",
      call: {
        ...call,
        id: call.id || `call_${index}`,
      },
    }
  }
}

/**
 * 工具调用流式入口（Agent 模式专用）。
 *
 * 与 callAIStream 的差异：
 * - 接受完整 wire messages（含 assistant.toolCalls / tool 结果），不支持 history 参数；
 * - 请求体带 tools + tool_choice=auto；
 * - 只有在本轮尚未产出任何事件时才允许重试（工具分片不可重放）。
 *
 * 供应商不兼容（通义）直接抛 AiToolUnsupportedError，不发起请求。
 */
export async function* streamChatWithTools(
  messages: AiWireMessage[],
  config: AiApiConfig,
  options: AiToolCallOptions = {},
): AsyncGenerator<AiChatStreamEvent, void, void> {
  if (!supportsToolCalling(config.provider)) {
    throw new AiToolUnsupportedError(`供应商 ${config.provider} 暂不支持工具调用`)
  }

  const providerConfig = API_PROVIDERS[config.provider]
  if (!providerConfig) {
    throw new Error(`不支持的API供应商: ${config.provider}`)
  }

  const apiUrl = getApiUrl(config, providerConfig)

  // 与 resolveBaseParams 同口径：自定义供应商必须显式配置模型，密钥必填
  if (config.provider === "custom" && !config.model) {
    throw new Error("请先在超级面板中设置自定义API的模型名称")
  }
  if (!config.apiKey) {
    throw new Error("请先在超级面板中配置API密钥")
  }

  const model = config.model || providerConfig.defaultModel
  let requestBody = buildToolRequestBody(
    config.provider,
    model,
    messages,
    options.temperature ?? 0.7,
    options.maxTokens ?? TOOL_STREAM_DEFAULT_MAX_TOKENS,
    options.tools,
    options.toolChoice,
  )
  const headers = buildHeaders(config.apiKey, config.provider, true)

  const maxAttempts = DEFAULT_AI_RETRY_POLICY.maxAttempts
  /** 已发生的失败次数（用于退避计算） */
  let attempt = 0
  /** 本轮是否已产出事件：一旦有输出就不再重试，避免重复文本/工具调用 */
  let emitted = false
  /** 是否已因接口拒绝 tool_choice 降级为 auto 重试过（只降一次） */
  let forcedChoiceRetried = false

  while (true) {
    const timeout = createTimeoutSignal(options.signal, AI_STREAM_IDLE_TIMEOUT_MS)
    try {
      const response = await postJson(apiUrl, headers, requestBody, timeout.signal)
      for await (const event of parseToolSSEStream(response, timeout.reset, timeout.signal)) {
        emitted = true
        yield event
      }
      if (timeout.timedOut()) {
        throw createTimeoutError("AI 流式响应超时，请稍后重试")
      }
      return
    } catch (error) {
      if (timeout.timedOut()) {
        throw createTimeoutError("AI 流式响应超时，请稍后重试")
      }
      // 用户取消不重试、不转成「不支持工具」
      if (options.signal?.aborted || isAbortError(error)) throw error

      if (error instanceof AiHttpError && TOOL_UNSUPPORTED_STATUSES.has(error.status)) {
        // 指定 function 的 tool_choice 不是所有兼容端点都支持：先降级 auto 重试一次，
        // 仍失败才判定「该接口不接受 tools」并让上层回退普通生成。
        if (options.toolChoice && !forcedChoiceRetried) {
          forcedChoiceRetried = true
          requestBody = buildToolRequestBody(
            config.provider,
            model,
            messages,
            options.temperature ?? 0.7,
            options.maxTokens ?? TOOL_STREAM_DEFAULT_MAX_TOKENS,
            options.tools,
            undefined,
          )
          console.warn("[aiApi] 接口拒绝 tool_choice，已降级为 auto 重试", { status: error.status })
          continue
        }
        throw new AiToolUnsupportedError(error.message, error.status)
      }

      attempt++
      if (emitted || !isRetryableAiError(error) || attempt >= maxAttempts) throw error

      const delayMs = computeRetryDelayMs(attempt, DEFAULT_AI_RETRY_POLICY, getRetryAfterMs(error))
      const info: AiRetryInfo = {
        attempt,
        maxAttempts,
        delayMs,
      }
      options.onRetry?.(info)
      console.warn("[aiApi] 工具流请求失败，准备重试", info)
      await sleepWithAbort(delayMs, options.signal)
    } finally {
      timeout.cleanup()
    }
  }
}

export type {
  AiChatStreamEvent,
  AiToolCall,
  AiToolCallOptions,
  AiToolChoice,
  AiToolSchema,
  AiWireMessage,
} from "@/types/ai"
