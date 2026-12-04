/**
 * AI 配置解析适配层（单一入口）
 *
 * 目标：把「配置从哪来、按用途做什么派生」收敛到一处，消费方不再各自拼 `plugin.settings` 字段。
 * 当前唯一来源是插件设置（`plugin-settings`，真源）；思源官方 `conf.AI` 作为**只读可选源**
 * 需先完成运行时核实（见 docs/superPanel-ai-integration-plan.md §6.2：getConf 是否返回明文 key、
 * 官方模型 ID 如何映射），核实前不接入、也不静默切换默认源，否则只在插件里配了 Key 的用户会突然不可用。
 *
 * 兼容性：`getApiConfigFromPlugin` 仍是原签名，内部转调本模块，13+ 个调用点无需改动。
 */
import type { AiApiConfig, AiProvider, SearchApiConfig } from "@/types/ai"
import { DEEPSEEK_V4_PRO } from "@/config/aiModels"

/** 配置用途：审核需要最强模型，普通编辑沿用用户配置 */
export type AiConfigPurpose = "generate" | "review"

/** 配置来源（官方 conf.AI 接入后扩展为 "plugin" | "siyuan"） */
export type AiConfigSourceKind = "plugin"

/** 解析结果：在请求配置之外标注来源与用途，便于 UI 展示与排查 */
export interface ResolvedAiConfig extends AiApiConfig {
  source: AiConfigSourceKind
  purpose: AiConfigPurpose
}

export interface ResolveAiConfigOptions {
  /** 用途，默认 generate */
  purpose?: AiConfigPurpose
}

/**
 * 由供应商 + 扁平设置字段解析实际模型名。
 *
 * 请求链路与 UI 展示（Dock 的「本次使用」）共用本函数，避免两处各写一份回落规则后悄悄漂移：
 * - custom 供应商：模型名直接来自 `aiCustomModel`，不做默认值兜底
 * - 内置供应商：选择「自定义模型」时用 `aiCustomModel`，否则用 `aiModel`
 */
export function resolveAiModelName(provider: string, settings: any): string {
  const rawModel = settings?.aiModel || "qwen-plus"
  if (provider === "custom") return settings?.aiCustomModel || ""
  return rawModel === "custom" ? (settings?.aiCustomModel || "qwen-plus") : rawModel
}

/**
 * 解析当前生效的 AI 配置。
 *
 * - provider：默认 tongyi；历史值 openai / zhipu 降级为 tongyi（旧配置兼容）
 * - model：见 resolveAiModelName；review 用途在 DeepSeek 上强制 V4 Pro（审核需要最强模型）
 * - apiKey：优先按供应商隔离的 KeyMap，回退旧版单值 aiApiKey
 * - searchConfig：固定 DeepSeek Search，复用 deepseek 供应商的 Key
 */
export function resolveAiConfig(
  plugin: any,
  options: ResolveAiConfigOptions = {},
): ResolvedAiConfig {
  const purpose = options.purpose ?? "generate"
  const settings = plugin?.settings || {}

  // 先解析 provider（带默认值），再据此解析 model 与 apiKey，
  // 避免 aiApiProvider 未设置时 aiApiKeys[undefined] 取不到已配置的 key
  const rawProvider: string = settings.aiApiProvider || "tongyi"
  const provider: AiProvider = rawProvider === "openai" || rawProvider === "zhipu"
    ? "tongyi"
    : (rawProvider as AiProvider)

  let model = resolveAiModelName(provider, settings)
  if (purpose === "review" && provider === "deepseek") {
    model = DEEPSEEK_V4_PRO
  }

  const searchConfig: SearchApiConfig = {
    searchProvider: "deepseek",
    deepseekApiKey: settings.aiApiKeys?.deepseek || "",
  }

  return {
    provider,
    model,
    apiKey: settings.aiApiKeys?.[provider] || settings.aiApiKey || "",
    customEndpoint: settings.aiCustomEndpoint || "",
    enableThinking: settings.aiEnableThinking ?? false,
    searchConfig,
    source: "plugin",
    purpose,
  }
}
