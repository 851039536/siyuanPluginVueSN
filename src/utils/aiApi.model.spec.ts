/**
 * `resolveAiModelName` 与 `getApiConfigFromPlugin` 的模型回落一致性。
 *
 * 该函数被请求链路（getApiConfigFromPlugin）与 UI 展示（Dock「本次使用」）共用，
 * 两处若各写一份规则会悄悄漂移：Dock 显示的模型与真正发给 API 的模型不一致。
 */
import { describe, expect, it } from "vitest"
import { getApiConfigFromPlugin, resolveAiModelName } from "./aiApi"
import { resolveAiConfig } from "./aiConfigSource"

interface ModelCase {
  name: string
  settings: Record<string, any>
  expected: string
}

const CASES: ModelCase[] = [
  {
    name: "内置供应商直接取 aiModel",
    settings: { aiApiProvider: "deepseek", aiModel: "deepseek-v4-pro" },
    expected: "deepseek-v4-pro",
  },
  {
    name: "内置供应商选「自定义模型」时取 aiCustomModel",
    settings: { aiApiProvider: "tongyi", aiModel: "custom", aiCustomModel: "gpt-x" },
    expected: "gpt-x",
  },
  {
    name: "自定义供应商取 aiCustomModel",
    settings: { aiApiProvider: "custom", aiModel: "", aiCustomModel: "my-model" },
    expected: "my-model",
  },
  {
    name: "自定义供应商未填模型时为空（不做默认值兜底）",
    settings: { aiApiProvider: "custom", aiModel: "", aiCustomModel: "" },
    expected: "",
  },
  {
    name: "未配置任何模型时回落 qwen-plus",
    settings: {},
    expected: "qwen-plus",
  },
  {
    name: "遗留 openai 供应商降级后仍取 aiModel",
    settings: { aiApiProvider: "openai", aiModel: "gpt-4o" },
    expected: "gpt-4o",
  },
]

describe("resolveAiModelName", () => {
  it.each(CASES)("$name", ({ settings, expected }) => {
    const provider = settings.aiApiProvider || "tongyi"
    expect(resolveAiModelName(provider, settings)).toBe(expected)
    // 展示口径必须与请求链路完全一致
    expect(resolveAiModelName(provider, settings)).toBe(
      getApiConfigFromPlugin({ settings }).model,
    )
  })
})

describe("resolveAiConfig", () => {
  it("默认用途为 generate，来源为 plugin", () => {
    const config = resolveAiConfig({
      settings: { aiApiProvider: "deepseek", aiModel: "deepseek-v4-flash" },
    })
    expect(config.purpose).toBe("generate")
    expect(config.source).toBe("plugin")
    expect(config.model).toBe("deepseek-v4-flash")
  })

  it("review 用途在 DeepSeek 上强制 V4 Pro", () => {
    const config = resolveAiConfig(
      { settings: { aiApiProvider: "deepseek", aiModel: "deepseek-v4-flash" } },
      { purpose: "review" },
    )
    expect(config.model).toBe("deepseek-v4-pro")
  })

  it("review 用途不改动非 DeepSeek 供应商的模型", () => {
    const config = resolveAiConfig(
      { settings: { aiApiProvider: "tongyi", aiModel: "qwen-max" } },
      { purpose: "review" },
    )
    expect(config.model).toBe("qwen-max")
  })

  it("历史供应商降级为 tongyi，且 Key 仍可回退到旧单值", () => {
    const config = resolveAiConfig({
      settings: { aiApiProvider: "openai", aiModel: "gpt-4o", aiApiKey: "legacy-key" },
    })
    expect(config.provider).toBe("tongyi")
    expect(config.apiKey).toBe("legacy-key")
  })

  it("搜索配置固定复用 deepseek 密钥", () => {
    const config = resolveAiConfig({
      settings: { aiApiProvider: "tongyi", aiApiKeys: { deepseek: "sk-search" } },
    })
    expect(config.searchConfig).toEqual({
      searchProvider: "deepseek",
      deepseekApiKey: "sk-search",
    })
  })
})
