// src/features/gitPush/utils/commitPrompt.spec.ts — 提交信息提示词构造单元测试
//
// 提示词是「AI 产出合不合规」的第一道约束，但它没法被类型检查保护。这里锁住三件事：
// 1. 规则描述真的被拼进去了（最短字数、type 白名单、可选开关）；
// 2. 上下文（stat / diff / 文件清单 / 原提交信息）都在，且没有 undefined 泄漏；
// 3. 采样参数与输出格式配套（单行 / 多行的 systemPrompt 与 maxTokens 不串）。
import { describe, expect, it } from "vitest"
import { DEFAULT_COMMIT_RULE_CONFIG } from "../types/meta"
import {
  buildCommitFixPrompt,
  buildCommitFixPromptDeep,
  buildStagedCommitPrompt,
  buildStagedCommitPromptDeep,
} from "./commitPrompt"

const ruleConfig = { ...DEFAULT_COMMIT_RULE_CONFIG }

describe("buildStagedCommitPrompt", () => {
  it("包含规则描述、文件清单与 diff，并要求单行输出", () => {
    const { prompt, options } = buildStagedCommitPrompt({
      ruleConfig,
      statText: " src/a.ts | 2 ++",
      diffContext: "diff --git a/src/a.ts b/src/a.ts",
    })

    expect(prompt).toContain("输出格式：只输出一行")
    // 规则描述来自 buildCommitRulePrompt：type 白名单 + 最短字数
    expect(prompt).toContain("type 必须为 feat/fix/chore/docs/style/refactor/test 之一")
    expect(prompt).toContain(`描述不少于 ${ruleConfig.minSubjectLength} 个字`)
    expect(prompt).toContain("变更文件清单（含各文件增删行数）：")
    expect(prompt).toContain("diff --git a/src/a.ts b/src/a.ts")
    expect(options.systemPrompt).toContain("只输出一行")
    // 模型把分析过程当答案吐出来是实测事故（见 commitRuleChecker 顶部）：systemPrompt 必须显式禁止
    expect(options.systemPrompt).toContain("第一个字符就是 type")
    expect(options.systemPrompt).toContain("不得以「让我分析」")
    expect(options.temperature).toBe(0.1)
    expect(options.maxTokens).toBe(200)
    expect(options.enableThinking).toBe(false)
  })

  it("可选规则按开关下发（关闭时不出现对应约束）", () => {
    const { prompt } = buildStagedCommitPrompt({
      ruleConfig: {
        ...ruleConfig,
        scopeFormatEnabled: false,
        requireCapitalizedSubject: false,
        detectWipSubject: false,
      },
      statText: "stat",
      diffContext: "diff",
    })

    expect(prompt).not.toContain("scope（可选）仅允许小写字母")
    expect(prompt).not.toContain("不要以小写英文字母开头")
    expect(prompt).not.toContain("不要以 wip/todo/fixme")
  })

  it("空上下文不产生 undefined 文本", () => {
    const { prompt } = buildStagedCommitPrompt({
      ruleConfig,
      statText: "",
      diffContext: "",
    })
    expect(prompt).not.toContain("undefined")
  })
})

describe("buildStagedCommitPromptDeep", () => {
  it("包含 name-status 清单、多行格式与更长的 token 上限", () => {
    const { prompt, options } = buildStagedCommitPromptDeep({
      ruleConfig,
      statText: "stat",
      diffContext: "diff",
      fileListSection: "变更文件清单：\n- src/a.ts（modified）\n\n",
    })

    expect(prompt).toContain("输出格式（多行）")
    expect(prompt).toContain("变更文件清单：\n- src/a.ts（modified）")
    // 清单段与统计段必须相邻且不重复标题
    expect(prompt).toContain("（modified）\n\n变更统计（含各文件增删行数）：")
    expect(options.systemPrompt).toContain("- ")
    expect(options.systemPrompt).toContain("不得以「让我分析」")
    expect(options.maxTokens).toBe(600)
    expect(options.temperature).toBe(0.2)
  })

  it("无文件清单时直接省略该段（不多出空标题）", () => {
    const { prompt } = buildStagedCommitPromptDeep({
      ruleConfig,
      statText: "stat",
      diffContext: "diff",
      fileListSection: "",
    })

    expect(prompt).not.toContain("变更文件清单：")
    expect(prompt).toContain("变更统计（含各文件增删行数）：")
  })
})

describe("buildCommitFixPrompt", () => {
  it("以原提交信息为参考并要求单行", () => {
    const { prompt, options } = buildCommitFixPrompt({
      ruleConfig,
      currentMessage: "update stuff",
      diffContext: "diff",
      fileListSection: "",
    })

    expect(prompt).toContain("原提交信息仅供参考")
    expect(prompt).toContain("原提交信息：update stuff")
    expect(prompt).toContain("完整改动内容（diff）：")
    expect(options.maxTokens).toBe(100)
    expect(options.enableThinking).toBe(false)
  })
})

describe("buildCommitFixPromptDeep", () => {
  it("多行格式 + 600 token", () => {
    const { prompt, options } = buildCommitFixPromptDeep({
      ruleConfig,
      currentMessage: "update stuff",
      diffContext: "diff",
      fileListSection: "",
    })

    expect(prompt).toContain("输出格式（多行）")
    expect(prompt).toContain("原提交信息：update stuff")
    expect(options.maxTokens).toBe(600)
  })
})
