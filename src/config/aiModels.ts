/**
 * AI 供应商模型清单（项目级单一数据源）
 * 供 superPanel 设置面板与 aiContentGenerator 模型选择器共用
 */
export interface ModelOption {
  value: string
  label: string
}

export interface ProviderModels {
  common: ModelOption[]
  all: ModelOption[]
}

/** DeepSeek V4 系列模型名前缀（思考模式开关等前缀判断依赖） */
export const DEEPSEEK_V4_MODEL_PREFIX = "deepseek-v4-"

/** DeepSeek V4 Pro（审核等需要最强模型的场景默认使用） */
export const DEEPSEEK_V4_PRO = "deepseek-v4-pro"

/**
 * 模型是否支持深度思考（DeepSeek V4 系列）。
 *
 * 请求体构造（aiApi）与 Dock 面板能力展示（useGeneration）共用这一判定，
 * 避免两处各写一份后出现「面板显示可思考、实际请求未按思考模式发送」的漂移。
 * 仅 provider === "deepseek" 的 V4 模型支持；同名模型经其他供应商（如 custom）请求不启用。
 */
export function supportsDeepThinking(provider: string, model: string): boolean {
  return provider === "deepseek" && model.startsWith(DEEPSEEK_V4_MODEL_PREFIX)
}

export const PROVIDER_MODELS: Record<string, ProviderModels> = {
  tongyi: {
    common: [
      { value: "qwen-plus", label: "Qwen Plus (推荐)" },
      { value: "qwen-turbo", label: "Qwen Turbo (快速)" },
      { value: "qwen-max", label: "Qwen Max (最强)" },
    ],
    all: [
      { value: "qwen-long", label: "Qwen Long (长文本)" },
      { value: "qwen-vl-plus", label: "Qwen VL Plus (视觉)" },
      { value: "qwen-vl-max", label: "Qwen VL Max (视觉最强)" },
    ],
  },
  deepseek: {
    common: [
      { value: "deepseek-v4-flash", label: "V4 Flash (快速)" },
      { value: DEEPSEEK_V4_PRO, label: "V4 Pro (最强)" },
    ],
    all: [],
  },
  xiaomi: {
    common: [
      { value: "mimo-v2-flash", label: "MiMo-V2-Flash (推荐)" },
    ],
    all: [
      { value: "mimo-v2-pro", label: "MiMo-V2-Pro" },
    ],
  },
  // OpenCode Go 模型清单（订阅制聚合网关，模型 ID 取自 https://opencode.ai/inference/go/v1/models）
  opencode: {
    common: [
      { value: "deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash (推荐)" },
      { value: "glm-5.3", label: "GLM-5.3" },
      { value: "kimi-k3", label: "Kimi K3" },
    ],
    all: [
      { value: "deepseek-v4-pro", label: "DeepSeek V4 Pro" },
      { value: "glm-5.3-flash", label: "GLM-5.3 Flash" },
      { value: "kimi-k3.1-pro", label: "Kimi K3.1 Pro" },
      { value: "mimo-v2.6-flash", label: "MiMo V2.6 Flash" },
      { value: "mimo-v2.6-pro", label: "MiMo V2.6 Pro" },
      { value: "minimax-m3.1-flash", label: "MiniMax M3.1 Flash" },
      { value: "qwen3.8-max", label: "Qwen3.8 Max" },
      { value: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
      { value: "gpt-5.6-luna", label: "GPT-5.6 Luna" },
      { value: "grok-4.7", label: "Grok 4.7" },
      { value: "step-5", label: "Step 5" },
      { value: "hy4", label: "Hy4" },
      { value: "longcat-2.5", label: "LongCat 2.5" },
    ],
  },
  custom: {
    common: [],
    all: [],
  },
}
