/**
 * useGeneration 的「生效配置 + 思考能力判定」回归测试。
 *
 * 面板的 provider / model / 思考开关必须与真实请求链路（resolveAiConfig + aiApi）同口径：
 * - 遗留 openai/zhipu 由 resolveAiConfig 归一化为 tongyi；
 * - supportsThinking 取「有效 provider + 有效 model」（本地 override 优先，否则全局设置）；
 * - buildGenerateOptions 的思考预算 / 回调 / enableThinking 字段共用同一个有效值。
 *
 * 不访问网络与宿主：plugin 只用带 settings 的假对象，生成回调不会被调用。
 */
import type { AgentRequestContext, DeepSeekReasoningEffort } from "@/types/ai"
import type { Plugin } from "siyuan"
import { describe, expect, it, vi } from "vitest"
import { computed, ref } from "vue"
import { PROVIDER_MODELS, supportsDeepThinking } from "@/config/aiModels"
import { resolveAiConfig } from "@/utils/aiConfigSource"
import { useGeneration } from "./useGeneration"

interface SetupOptions {
  selectedModel?: string
  customModel?: string
  enableThinking?: boolean
  reasoningEffort?: DeepSeekReasoningEffort
  webSearch?: boolean
  onAgentCapabilityReset?: () => void
}

/** 按 Dock 面板 index.vue 的接线方式创建 composable（selectedModel / customModel → resolvedModel） */
const setup = (settings: Record<string, unknown>, init: SetupOptions = {}) => {
  const plugin = { settings } as unknown as Plugin
  const enableThinking = ref(init.enableThinking ?? true)
  const reasoningEffort = ref<DeepSeekReasoningEffort>(init.reasoningEffort ?? "high")
  const webSearch = ref(init.webSearch ?? false)
  const selectedModel = ref(init.selectedModel ?? "")
  const customModel = ref(init.customModel ?? "")
  const resolvedModel = computed(() =>
    selectedModel.value === "custom" ? customModel.value : selectedModel.value,
  )
  const onAgentCapabilityReset = init.onAgentCapabilityReset ?? (() => {})

  const gen = useGeneration({
    enableThinking,
    reasoningEffort,
    webSearch,
    selectedModel,
    resolvedModel,
    i18n: {},
    plugin,
    onGenerate: async () => "",
    onAgentCapabilityReset,
  })
  gen.refreshProvider()

  return {
    gen,
    plugin,
    settings,
    enableThinking,
    reasoningEffort,
    webSearch,
    selectedModel,
    customModel,
    onAgentCapabilityReset,
  }
}

describe("supportsDeepThinking（共享判定）", () => {
  it.each([
    ["deepseek", "deepseek-v4-pro", true],
    ["deepseek", "deepseek-v4-flash", true],
    ["deepseek", "deepseek-chat", false],
    ["deepseek", "", false],
    ["tongyi", "deepseek-v4-pro", false],
    ["custom", "deepseek-v4-pro", false],
    ["opencode", "deepseek-v4-pro", false],
    ["opencode", "deepseek-v4.1-flash", false],
  ])("provider=%s model=%s → %s", (provider, model, expected) => {
    expect(supportsDeepThinking(provider, model)).toBe(expected)
  })
})

describe("useGeneration 生效配置", () => {
  describe("refreshProvider 与请求层同源（resolveAiConfig）", () => {
    it.each(["openai", "zhipu"])("遗留供应商 %s 归一化为 tongyi，可用模型列表与模型校验随之切换", (legacy) => {
      const { gen, selectedModel } = setup(
        { aiApiProvider: legacy, aiModel: "qwen-plus" },
        { selectedModel: "qwen-plus" },
      )

      expect(gen.provider.value).toBe("tongyi")
      expect(gen.availableModels.value).toEqual(PROVIDER_MODELS.tongyi)
      expect(gen.availableModels.value.common.length).toBeGreaterThan(0)
      // 归一化后的 provider 是 tongyi：本地已选的 tongyi 模型属于合法集合，不得被误清空
      expect(selectedModel.value).toBe("qwen-plus")
      expect(gen.effectiveModelInfo.value).toEqual({ model: "qwen-plus", source: "dock" })
    })

    it("遗留供应商 + V4 模型名：provider/model 与请求层一致，且不误判为支持思考", () => {
      const settings = { aiApiProvider: "openai", aiModel: "deepseek-v4-pro" }
      const { gen } = setup(settings)
      const requestConfig = resolveAiConfig({ settings })

      expect(requestConfig.provider).toBe("tongyi")
      expect(gen.provider.value).toBe(requestConfig.provider)
      expect(gen.effectiveModelInfo.value.model).toBe(requestConfig.model)
      expect(gen.supportsThinking.value).toBe(false)
    })

    it("供应商切换：清空回退原因、通知重置，旧供应商模型回落为默认模型", () => {
      const onAgentCapabilityReset = vi.fn()
      const settings: Record<string, unknown> = {
        aiApiProvider: "tongyi",
        aiModel: "qwen-plus",
      }
      const { gen, selectedModel } = setup(settings, {
        selectedModel: "qwen-plus",
        onAgentCapabilityReset,
      })
      // 首次解析不算「切换」
      expect(onAgentCapabilityReset).not.toHaveBeenCalled()
      gen.agentFallbackReason.value = "agentUnsupportedProvider"

      settings.aiApiProvider = "deepseek"
      settings.aiModel = "deepseek-v4-pro"
      gen.refreshProvider()

      expect(gen.provider.value).toBe("deepseek")
      expect(gen.availableModels.value).toEqual(PROVIDER_MODELS.deepseek)
      expect(selectedModel.value).toBe("")
      expect(gen.agentFallbackReason.value).toBe("")
      expect(onAgentCapabilityReset).toHaveBeenCalledTimes(1)
    })

    it("同供应商刷新不触发能力重置，也不改写合法本地模型", () => {
      const onAgentCapabilityReset = vi.fn()
      const settings: Record<string, unknown> = {
        aiApiProvider: "deepseek",
        aiModel: "deepseek-v4-pro",
      }
      const { gen, selectedModel } = setup(settings, {
        selectedModel: "deepseek-v4-flash",
        onAgentCapabilityReset,
      })

      settings.aiModel = "deepseek-v4-flash"
      gen.refreshProvider()

      expect(gen.provider.value).toBe("deepseek")
      expect(selectedModel.value).toBe("deepseek-v4-flash")
      expect(gen.effectiveModelInfo.value).toEqual({ model: "deepseek-v4-flash", source: "dock" })
      expect(onAgentCapabilityReset).not.toHaveBeenCalled()
    })
  })

  describe("supportsThinking：有效 provider + 有效 model", () => {
    it("全局 deepseek + deepseek-v4-*，本地未选模型 → true", () => {
      const { gen } = setup({ aiApiProvider: "deepseek", aiModel: "deepseek-v4-flash" })

      expect(gen.effectiveModelInfo.value).toEqual({ model: "deepseek-v4-flash", source: "global" })
      expect(gen.supportsThinking.value).toBe(true)
    })

    it("本地 selectedModel=custom + customModel=deepseek-v4-*，provider=deepseek → true", () => {
      const { gen } = setup(
        { aiApiProvider: "deepseek", aiModel: "deepseek-v4-flash" },
        { selectedModel: "custom", customModel: "deepseek-v4-pro" },
      )

      expect(gen.effectiveModelInfo.value).toEqual({ model: "deepseek-v4-pro", source: "dock" })
      expect(gen.supportsThinking.value).toBe(true)
    })

    it.each([
      {
        name: "custom 供应商",
        settings: { aiApiProvider: "custom", aiCustomModel: "deepseek-v4-pro" },
      },
      {
        name: "tongyi 供应商",
        settings: { aiApiProvider: "tongyi", aiModel: "deepseek-v4-pro" },
      },
      {
        name: "opencode 供应商",
        settings: { aiApiProvider: "opencode", aiModel: "deepseek-v4-pro" },
      },
    ])("$name 即使模型名以 deepseek-v4- 开头也不支持思考", ({ settings }) => {
      const { gen } = setup(settings)

      expect(gen.effectiveModelInfo.value.model).toBe("deepseek-v4-pro")
      expect(gen.supportsThinking.value).toBe(false)
    })

    it("本地自填 deepseek-v4-* 但 provider=tongyi → 仍不支持思考", () => {
      const { gen } = setup(
        { aiApiProvider: "tongyi", aiModel: "qwen-plus" },
        { selectedModel: "custom", customModel: "deepseek-v4-pro" },
      )

      expect(gen.effectiveModelInfo.value).toEqual({ model: "deepseek-v4-pro", source: "dock" })
      expect(gen.supportsThinking.value).toBe(false)
    })

    it("本地模型与全局模型冲突：以本地有效模型为准（全局非思考 → 本地思考）", () => {
      const { gen } = setup(
        { aiApiProvider: "deepseek", aiModel: "deepseek-chat" },
        { selectedModel: "custom", customModel: "deepseek-v4-pro" },
      )

      expect(gen.effectiveModelInfo.value).toEqual({ model: "deepseek-v4-pro", source: "dock" })
      expect(gen.supportsThinking.value).toBe(true)
    })

    it("本地模型与全局模型冲突：以本地有效模型为准（全局思考 → 本地非思考）", () => {
      const { gen } = setup(
        { aiApiProvider: "deepseek", aiModel: "deepseek-v4-pro" },
        { selectedModel: "custom", customModel: "deepseek-chat" },
      )

      expect(gen.effectiveModelInfo.value).toEqual({ model: "deepseek-chat", source: "dock" })
      expect(gen.supportsThinking.value).toBe(false)
    })

    it("本地下拉选择的模型优先于全局模型，清空本地后回落全局", () => {
      const { gen, selectedModel } = setup(
        { aiApiProvider: "deepseek", aiModel: "deepseek-chat" },
        { selectedModel: "deepseek-v4-flash" },
      )

      expect(gen.effectiveModelInfo.value).toEqual({ model: "deepseek-v4-flash", source: "dock" })
      expect(gen.supportsThinking.value).toBe(true)

      selectedModel.value = ""
      expect(gen.effectiveModelInfo.value).toEqual({ model: "deepseek-chat", source: "global" })
      expect(gen.supportsThinking.value).toBe(false)
    })
  })

  describe("buildGenerateOptions：预算 / 回调 / enableThinking 同一口径", () => {
    it("有效思考开启：32000 预算 + 思考回调 + enableThinking=true", () => {
      const { gen, webSearch } = setup(
        { aiApiProvider: "deepseek", aiModel: "deepseek-v4-flash" },
        { enableThinking: true, webSearch: true },
      )
      const agent: AgentRequestContext = { enabled: true, instruction: "润色" }
      const options = gen.buildGenerateOptions("hi", "sys", "query", agent)

      expect(options.maxTokens).toBe(32000)
      expect(options.enableThinking).toBe(true)
      expect(typeof options.onReasoningChunk).toBe("function")
      expect(typeof options.onTruncationRetry).toBe("function")
      // 其余参数保持原样
      expect(options.temperature).toBe(0.7)
      expect(options.reasoningEffort).toBe("high")
      expect(options.model).toBeUndefined()
      expect(options.webSearch).toBe(true)
      expect(webSearch.value).toBe(true)
      expect(options.searchQuery).toBe("query")
      expect(options.agent).toBe(agent)
    })

    it("本地思考模型覆盖全局非思考模型：32000 预算、model 取本地值", () => {
      const { gen } = setup(
        { aiApiProvider: "deepseek", aiModel: "deepseek-chat" },
        { enableThinking: true, selectedModel: "custom", customModel: "deepseek-v4-pro" },
      )
      const options = gen.buildGenerateOptions("hi", "sys")

      expect(options.model).toBe("deepseek-v4-pro")
      expect(options.maxTokens).toBe(32000)
      expect(options.enableThinking).toBe(true)
      expect(typeof options.onReasoningChunk).toBe("function")
      expect(typeof options.onTruncationRetry).toBe("function")
    })

    it("思考开关打开时回退 10000 预算：开关关闭（deepseek-v4-*）", () => {
      const { gen, enableThinking } = setup(
        { aiApiProvider: "deepseek", aiModel: "deepseek-v4-flash" },
        { enableThinking: false },
      )
      const options = gen.buildGenerateOptions("hi", "sys")

      expect(enableThinking.value).toBe(false)
      expect(gen.supportsThinking.value).toBe(true)
      expect(options.maxTokens).toBe(10000)
      expect(options.enableThinking).toBe(false)
      expect(options.onReasoningChunk).toBeUndefined()
      expect(options.onTruncationRetry).toBeUndefined()
      expect("onReasoningChunk" in options).toBe(false)
      expect("onTruncationRetry" in options).toBe(false)
      expect(options.temperature).toBe(0.7)
    })

    it.each([
      {
        name: "tongyi 的 qwen-plus",
        settings: { aiApiProvider: "tongyi", aiModel: "qwen-plus" },
      },
      {
        name: "custom 供应商的同名 V4 模型",
        settings: { aiApiProvider: "custom", aiCustomModel: "deepseek-v4-pro" },
      },
      {
        name: "DeepSeek 非 V4 模型",
        settings: { aiApiProvider: "deepseek", aiModel: "deepseek-chat" },
      },
      {
        name: "本地自填非思考模型（deepseek）",
        init: { selectedModel: "custom", customModel: "deepseek-chat" },
        settings: { aiApiProvider: "deepseek", aiModel: "deepseek-v4-pro" },
      },
    ])("非思考模型即使开关打开也不带 32000 预算/思考回调：$name", ({ settings, init }) => {
      const { gen } = setup(settings, { enableThinking: true, ...init })
      const options = gen.buildGenerateOptions("hi", "sys")

      expect(gen.supportsThinking.value).toBe(false)
      expect(options.maxTokens).toBe(10000)
      expect(options.enableThinking).toBe(false)
      expect(options.onReasoningChunk).toBeUndefined()
      expect(options.onTruncationRetry).toBeUndefined()
      expect("onReasoningChunk" in options).toBe(false)
      expect("onTruncationRetry" in options).toBe(false)
    })

    it("同一实例内切换思考开关：预算 / 回调 / 字段随有效值同步变化", () => {
      const { gen, enableThinking } = setup(
        { aiApiProvider: "deepseek", aiModel: "deepseek-v4-flash" },
        { enableThinking: true },
      )

      const on = gen.buildGenerateOptions("hi", "sys")
      expect(on.maxTokens).toBe(32000)
      expect(on.enableThinking).toBe(true)
      expect(typeof on.onReasoningChunk).toBe("function")

      enableThinking.value = false
      const off = gen.buildGenerateOptions("hi", "sys")
      expect(off.maxTokens).toBe(10000)
      expect(off.enableThinking).toBe(false)
      expect(off.onReasoningChunk).toBeUndefined()
      expect(off.onTruncationRetry).toBeUndefined()
    })
  })
})
