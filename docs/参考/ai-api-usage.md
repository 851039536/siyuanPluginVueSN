# AI 调用统一文档（ai-api-usage）

> 本文档是**唯一**的 AI 调用参考文档，覆盖「如何读取超级面板 AI 设置」与「如何发起 AI 调用」的完整用法。
> 所有新增功能的 AI 功能**必须**遵循本文档的入口与模式（见 AGENTS_API.md「强制规则：AI 调用」）。

## 1. 背景与唯一入口

项目中所有 AI 调用统一收敛到 `src/utils/aiApi.ts`，禁止任何功能模块直接 `fetch` 第三方 LLM API 或硬编码 API Key / 端点。

超级面板（`PluginSettings`）中配置了 **AI 供应商（provider）、API Key、模型、思考模式、联网搜索** 等全局设置。功能模块通过 `getApiConfigFromPlugin(plugin)`（兼容壳，内部转调 `resolveAiConfig`）自动读取这些设置，无需感知设置面板的实现细节。

```
Feature 组件
  → getApiConfigFromPlugin(plugin)   // 或 resolveAiConfig(plugin, { purpose })
  → callAI / callAIStream / callAISmart
  → 返回 Promise<string>（完整回答文本）
```

`callAI` / `callAIStream` 内部统一处理：请求体与请求头构建、SSE 解析、超时、取消、**有界重试**、RAG 联网搜索。

## 2. API 总览

`src/utils/aiApi.ts` 的公开导出：

| 导出 | 签名 | 用途 |
|------|------|------|
| `callAI` | `(prompt, config, options?) => Promise<string>` | 非流式调用，一次性返回完整文本 |
| `callAIStream` | `(prompt, config, onChunk, options?) => Promise<string>` | 流式调用，通过 `onChunk` 增量返回正文 |
| `callAISmart` | `(prompt, config, options?) => Promise<string>` | **推荐入口**：传入 `onChunk` 自动走流式，否则走非流式 |
| `getApiConfigFromPlugin` | `(plugin) => AiApiConfig` | 从插件实例读取全局 AI 配置（兼容壳） |
| `resolveAiModelName` | `(provider, settings) => string` | 模型名回落规则（与请求链路同源） |
| `normalizeCustomEndpoint` | `(endpoint) => string` | 自定义端点规范化（纯函数） |
| `extractResponseText` | `(data) => string` | 从各供应商响应体中提取正文 |
| `AiHttpError` | `class` | HTTP 错误，携带 `status` / `retryAfterMs`（重试策略据此判断） |

> **推荐入口是 `callAISmart`**：调用方只需在 `options.onChunk` 上判断是否需要流式，由它自动选择底层实现。`callAI` / `callAIStream` 保留给明确只需要单一模式的场景。

配置适配层 `src/utils/aiConfigSource.ts`：

| 导出 | 签名 | 用途 |
|------|------|------|
| `resolveAiConfig` | `(plugin, { purpose? }) => ResolvedAiConfig` | 解析当前生效配置；`purpose: "review"` 在 DeepSeek 上强制 V4 Pro |
| `resolveAiModelName` | `(provider, settings) => string` | 模型名回落规则（custom / 自定义模型 / aiModel） |

`ResolvedAiConfig` 在 `AiApiConfig` 之外多出 `source`（当前恒为 `"plugin"`）与 `purpose`，便于 UI 展示与排查。

类型定义（`src/types/ai.ts`）：

```typescript
export type AiProvider = "tongyi" | "deepseek" | "xiaomi" | "opencode" | "custom"

export interface AiApiConfig {
  provider: AiProvider
  model: string
  apiKey: string
  customEndpoint: string
  enableThinking?: boolean
  searchConfig?: SearchApiConfig   // 固定 DeepSeek Search（复用 deepseek Key）
}

export type DeepSeekReasoningEffort = "low" | "high" | "max"

export interface AiChatMessage {
  role: "user" | "assistant"
  content: string
}

export interface AiRetryInfo {
  attempt: number       // 第几次尝试失败（1 = 首次）
  maxAttempts: number   // 总尝试次数上限
  delayMs: number       // 本次等待毫秒数
}

export interface AiCallOptions {
  systemPrompt?: string
  temperature?: number
  maxTokens?: number
  history?: AiChatMessage[]              // 多轮历史（system → history → user）
  signal?: AbortSignal                   // 取消请求（AbortController）
  onChunk?: (chunk: string) => void      // 流式正文增量
  onReasoningChunk?: (chunk: string) => void // DeepSeek 思考过程增量
  enableThinking?: boolean               // 覆盖全局思考开关
  reasoningEffort?: DeepSeekReasoningEffort // 思考强度（默认 "high"）
  webSearch?: boolean                    // 联网搜索（RAG 先搜后答）
  searchQuery?: string                   // 显式搜索关键词
  onSearchStart?: () => void
  onSearchResults?: (results: SearchResult[]) => void
  onSearchError?: (error: string) => void
  responseFormat?: { type: "json_object" } | { type: "text" } // 仅兼容 OpenAI 格式
  onRetry?: (info: AiRetryInfo) => void  // 有界重试前回调（UI 提示 / 日志）
}
```

内置供应商端点与默认模型（`API_PROVIDERS` 常量）：

| provider | 端点 | 默认模型 |
|----------|------|----------|
| `tongyi` | `https://dashscope.aliyuncs.com/api/v1/services/aigc/text-generation/generation` | `qwen-plus` |
| `deepseek` | `https://api.deepseek.com/v1/chat/completions` | `deepseek-v4-flash` |
| `xiaomi` | `https://api.xiaomimimo.com/v1/chat/completions` | `mimo-v2-flash` |
| `opencode` | `https://opencode.ai/inference/go/openai/v1/chat/completions` | `deepseek-v4.1-flash` |
| `custom` | 用户配置的 `customEndpoint` | 无默认（必须显式设置模型） |

## 3. 读取全局设置：`getApiConfigFromPlugin`

```typescript
import { getApiConfigFromPlugin } from "@/utils/aiApi"

const config = getApiConfigFromPlugin(plugin)
// {
//   provider: "deepseek",
//   model: "deepseek-v4-flash",   // 选「自定义模型」时取 aiCustomModel
//   apiKey: "sk-xxx",             // 按 provider 取 aiApiKeys[provider]（无则回退 aiApiKey）
//   customEndpoint: "",
//   enableThinking: false,
//   searchConfig: { searchProvider: "deepseek", deepseekApiKey: "sk-xxx" },
// }
```

要点：

- `model`：`custom` 供应商取 `aiCustomModel`；内置供应商选「自定义模型」时也取 `aiCustomModel`；否则取 `aiModel`。
- `apiKey`：优先取 `aiApiKeys[provider]`，缺失时回退旧字段 `aiApiKey`。
- **迁移降级**：已废弃的 `openai` / `zhipu` 供应商自动降级为 `tongyi`。
- 需要按用途派生时用 `resolveAiConfig(plugin, { purpose: "review" })`（审核在 DeepSeek 上强制 V4 Pro），不要在 UI 层手改 `config.model`。

## 4. 标准调用模式（非流式）

```typescript
import { callAI, getApiConfigFromPlugin } from "@/utils/aiApi"

const config = getApiConfigFromPlugin(plugin)
const result = await callAI(prompt, config, {
  systemPrompt: "你是一个专业的代码审查助手。",
  temperature: 0.7,
  maxTokens: 1000,
})
```

未配置 API Key 时抛出错误：`请先在超级面板中配置API密钥`。

## 5. 流式调用模式

```typescript
import { callAISmart, getApiConfigFromPlugin } from "@/utils/aiApi"

const config = getApiConfigFromPlugin(plugin)
const result = await callAISmart(prompt, config, {
  onChunk: (chunk) => { /* 追加到 UI 正文 */ },
  onReasoningChunk: (chunk) => { /* 展示 DeepSeek 思考过程 */ },
})
```

- 传入 `onChunk` → 自动走 `callAIStream`；不传 → 走 `callAI`。
- 内部使用 SSE 逐行解析，`try` 仅包住 JSON 解析，非 JSON 行（如通义 `event:`/`id:` 行）自动忽略。
- 取消：`signal` 传入 `AbortController.signal`；用户取消不会触发重试。

## 6. DeepSeek 思考模式

仅 `deepseek-v4-` 前缀模型启用思考模式（`supportsThinkingMode` 判断）。

```typescript
import { callAISmart, getApiConfigFromPlugin } from "@/utils/aiApi"

const config = getApiConfigFromPlugin(plugin)
config.model = "deepseek-v4-pro"   // 模型来自 config，不在 AiCallOptions 上
const result = await callAISmart(prompt, config, {
  enableThinking: true,        // 覆盖全局思考开关（单次调用 > 全局）
  reasoningEffort: "high",     // "low" | "high" | "max"，默认 "high"
  onReasoningChunk: (chunk) => { /* 思考过程增量 */ },
})
```

请求体结构（由 `buildRequestBody` 生成，调用方无需关心）：

```json
{
  "model": "deepseek-v4-pro",
  "messages": [...],
  "thinking": {
    "type": "enabled",
    "reasoning_effort": "high"
  }
}
```

**关键约束（调用方必须知道的 3 点）**：

1. `reasoning_effort` 必须放在 `thinking` 对象**内**（DeepSeek 官方规范），放在顶层会被忽略。
2. 思考模式下 DeepSeek **不接受 `temperature`**，`buildRequestBody` 会自动不传该字段。
3. 显式 `enableThinking: false` 时必须传 `thinking: { type: "disabled" }`，否则 DeepSeek API 仍默认开启思考——这已由 `buildRequestBody` 内部处理。

思考模式优先级：单次调用 `options.enableThinking` > 全局 `config.enableThinking`（`mergeOptions` 实现）。

## 7. 联网搜索（RAG 先搜后答）

固定使用 DeepSeek Search API（`https://api.deepseek.com/v1/tools/search`），复用 `aiApiKeys.deepseek`。开启后先搜索真实数据，格式化后注入 system prompt，再让 LLM 基于真实数据回答。

```typescript
import { callAISmart, getApiConfigFromPlugin } from "@/utils/aiApi"

const config = getApiConfigFromPlugin(plugin) // searchConfig 已自动带上
const result = await callAISmart(prompt, config, {
  webSearch: true,
  searchQuery: "思源笔记 插件开发",  // 可选，显式关键词优先于自动提取
  onSearchStart: () => { /* 显示「正在搜索...」 */ },
  onSearchResults: (results) => { /* 展示来源列表 */ },
  onSearchError: (err) => { /* 搜索失败提示 */ },
})
```

- 搜索 query 上限 128 字符；未显式传 `searchQuery` 时从 prompt 提取（去代码块/标题/链接后压缩空白）。
- 搜索超时 15s，由 `webSearch` 内部处理；搜索失败不中断生成，降级为「无搜索结果继续回答」并注入失败说明。
- 重试只包住 LLM 请求本身：搜索只执行一次，不会因重试被重复调用。

## 8. 多轮对话：`history`

不要在调用方把历史拼成一段文本塞进 prompt。直接传 `history`，由请求层按 `system → history → user` 组装 messages。

```typescript
import { callAISmart, getApiConfigFromPlugin } from "@/utils/aiApi"

const config = getApiConfigFromPlugin(plugin)
const result = await callAISmart("当前问题", config, {
  systemPrompt: "你是客服助手。",
  history: [
    { role: "user", content: "第一轮问题" },
    { role: "assistant", content: "第一轮回答" },
  ],
})
```

- `history` 只接受 `user` / `assistant`；空内容会被过滤，孤立的前导 `assistant` 会被丢弃。
- 历史裁剪参考 `src/features/aiContentGenerator/history.ts`：20 轮 / 单条 2000 字 / 总量 16000 字，超出按 head+tail 采样并优先保留最近对话。
- `callAISmart` 同样可传 `onChunk` 自动切流式。

## 9. 超时、取消与重试

| 项 | 行为 |
|---|---|
| 非流式超时 | 60s（`AI_REQUEST_TIMEOUT_MS`） |
| 流式空闲超时 | 30s 无数据（`AI_STREAM_IDLE_TIMEOUT_MS`），收到数据即重置 |
| 可重试错误 | HTTP 429 / 5xx、网络层 `TypeError` |
| 不重试 | 4xx（鉴权/参数/额度）、`AbortError`、`TimeoutError`、普通业务错误 |
| 退避 | 800ms 起、封顶 8s、±20% 抖动；`Retry-After` 优先并钳制到 30s |
| 次数 | 默认总 3 次（含首次） |
| 流式重试边界 | 只有在**尚未收到任何 chunk / reasoning** 时允许重试；已有输出即禁止，避免重复内容 |

重试由 `src/utils/aiRetry.ts` 的 `runWithRetry` 统一实现；调用方可传 `onRetry` 展示「正在重试」提示。

## 10. 已有调用方清单（参考实现）

以下模块均通过 `getApiConfigFromPlugin` + `callAI`/`callAISmart` 接入全局设置，新增功能可对照实现：

| 功能 | 文件 | 用途 |
|------|------|------|
| wordQuery 工具 | `src/features/toolCollection/tools/wordQuery/`（6 处） | 翻译、代码注释、代码解释、正则、字段翻译 |
| imageCreation | `src/features/imageCreation/components/CoverTab.vue` | 提取关键字、AI 配图 |
| gitPush | `src/features/gitPush/managers/CommitMsgGenerator.ts` | 生成 commit message |
| generalSettings | `src/features/generalSettings/modules/WordExplainer.ts` | 单词解释 |
| skillLearning | `src/features/skillLearning/components/SkillDialog.vue` | 技能卡片内容生成 |
| floatingToolbar | `src/features/floatingToolbar/core/actions/translate.ts`、`components/PronunciationDialog.vue` | 划词翻译、发音 |
| aiContentGenerator | `src/features/aiContentGenerator/modules/AIContentGenerator.ts` | 内容生成（`callAISmart` + 思考模式 + 审核 + 多轮 history） |

**完整链路参考**（aiContentGenerator，最完整的流式 + 思考 + 多轮 + 审核用例）：

- `src/features/aiContentGenerator/composables/useGeneration.ts` — 构建 `GenerateOptions`（history / reasoningEffort / onRetry）
- `src/features/aiContentGenerator/history.ts` — 多轮历史裁剪（纯函数）
- `src/features/aiContentGenerator/modules/AIContentGenerator.ts` — `generateContent()` 调用 `callAISmart` 透传全部选项

## 11. 禁止事项

- ❌ 禁止在功能模块中直接 `fetch` 第三方 LLM API——必须走 `@/utils/aiApi` 的统一入口
- ❌ 禁止硬编码 API Key / 模型名 / 端点 URL——必须通过 `getApiConfigFromPlugin(plugin)` 读取全局设置
- ❌ 禁止手写 `thinking.reasoning_effort` 到顶层字段或自行拼 SSE 解析——请求体构建与流式解析已封装
- ❌ 禁止把多轮历史拼成扁平文本塞进 prompt——用 `history` 传 role/content
- ❌ 禁止使用 `(window as any).siyuan` 访问插件实例——`plugin` 实例必须通过 props / 注册参数传入
- ✅ `callAISmart` 是推荐入口（自动选择流式/非流式）；仅需固定模式时才用 `callAI` / `callAIStream`

## 12. 相关文件

| 文件 | 说明 |
|------|------|
| `src/utils/aiApi.ts` | 统一 AI 调用入口（请求构建 / SSE / RAG / 超时 / 重试） |
| `src/utils/aiConfigSource.ts` | 配置解析适配层（`resolveAiConfig` / `resolveAiModelName`） |
| `src/utils/aiRetry.ts` | 有界重试策略（`runWithRetry` / 状态码与退避规则） |
| `src/types/ai.ts` | `AiProvider` / `AiApiConfig` / `AiCallOptions` / `AiChatMessage` / `AiRetryInfo` 等类型 |
| `src/utils/webSearch.ts` | RAG 搜索实现（`searchWeb` / `formatSearchResults`） |
| `src/features/aiContentGenerator/` | 最完整的参考实现（流式 + 思考 + 多轮 + 审核） |

## 13. 工具调用（Agent 模式）

> 仅 `aiContentGenerator` 的 Agent 适配器使用本入口；功能模块**不得**自行拼 `tools` 请求或解析
> `tool_calls`。请求仍由本模块统一处理端点、密钥、超时与有界重试。

### 13.1 新增导出

| 导出 | 签名 | 用途 |
|------|------|------|
| `streamChatWithTools` | `(messages, config, options?) => AsyncGenerator<AiChatStreamEvent>` | 工具流：文本增量 + `tool-call` 事件 |
| `supportsToolCalling` | `(provider) => boolean` | 当前供应商是否支持 OpenAI 兼容 tools（目前通义为 `false`） |
| `AiToolUnsupportedError` | `class` | 供应商/端点不支持 tools 的信号，上层捕获后回退单次生成 |

```typescript
export type AiWireMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: AiToolCall[] }
  | { role: "tool"; content: string; toolCallId: string }

export type AiChatStreamEvent =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "tool-call"; call: AiToolCall }

export interface AiToolCallOptions {
  temperature?: number
  maxTokens?: number
  signal?: AbortSignal
  tools?: AiToolSchema[]
  /** auto（默认）或指定首步必须调用的函数 */
  toolChoice?: "auto" | { type: "function", function: { name: string } }
  onRetry?: (info: AiRetryInfo) => void
}
```

### 13.2 行为约定

- **消息**：接受完整 wire messages（`system/user/assistant(toolCalls)/tool`），不接收 `history`。
- **请求体**：`stream: true` + `tools` + `tool_choice: "auto"`；DeepSeek V4 强制
  `thinking: { type: "disabled" }` 且不传 `temperature`（思考 + 工具并用未验证）。
- **SSE**：`delta.content` 即时产出 `text`；`delta.tool_calls` 按 `index` 累积 `id/name/arguments`，
  流结束后按序产出 `tool-call`；`reasoning_content` 产 `reasoning`（当前适配器不消费）。
- **重试**：只在尚未产出任何事件前允许（最多 3 次，复用 `aiRetry` 退避与 `Retry-After`）；
  一旦有文本或工具分片产出即禁止重试，避免重复输出。
- **超时**：沿用流式空闲超时 30s（收到数据即重置）。
- **强制工具**：`toolChoice: { type: "function", function: { name } }` 会写入 `tool_choice`，
  用于「首步必须读取文档」；若接口以 400/404/422 拒绝该参数，会先自动降级为 `auto` 重试一次，
  仍失败才抛 `AiToolUnsupportedError`（避免「支持 tools 但不支持强制选择」被误判为不支持）。
- **回退**：工具请求的 400/404/422（降级重试后仍失败）一律抛 `AiToolUnsupportedError`；
  401/403/429/5xx 仍按普通错误处理。
- **供应商矩阵**：`deepseek` / `xiaomi` / `opencode` / `custom` 支持；`tongyi` 不支持（抛
  `AiToolUnsupportedError`，不发请求）。

### 13.3 调用示例

```typescript
import { streamChatWithTools } from "@/utils/aiApi"

for await (const event of streamChatWithTools(messages, config, {
  tools: [{ name: "get_time", description: "获取时间", parameters: { type: "object", properties: {} } }],
  signal,
  maxTokens: 8000,
})) {
  if (event.type === "text") append(event.text)
  else if (event.type === "tool-call") calls.push(event.call)
}
```

### 13.4 禁止事项（补充）

- ❌ 禁止在功能模块中直接构造 `tools` 请求体或解析 `tool_calls`——用 `streamChatWithTools`。
- ❌ 禁止在工具流中开启 DeepSeek 思考（当前实现会强制关闭，调用方无需也无法覆盖）。
- ✅ Agent 的会话 / 工具 / 系统提示词由 `src/features/aiContentGenerator/agent/` 负责；
  请求层只管「把 messages 和 tools 发出去、把事件收回来」。
