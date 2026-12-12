// src/features/gitPush/utils/commitHeuristic.spec.ts — 启发式提交信息单元测试
//
// 启发式是 AI 不可用时的唯一产出路径，也是「偶发生成失败」的集中点：
// 它产出的消息必须能过提交规则，否则一键提交会直接中止（旧实现 `chore: foo.ts` 就是这种情况）。
// 因此这里既测 type 推断，也测「任意规则配置下都必须合规」的矩阵。
import type { CommitRuleConfig } from "../types/meta"
import { describe, expect, it } from "vitest"
import { checkCommitRule } from "../commitRuleChecker"
import { DEFAULT_COMMIT_RULE_CONFIG } from "../types/meta"
import { buildHeuristicCommitMessage } from "./commitHeuristic"

/** 构造 --stat 输出（首行是文件，末行是 git 的汇总行） */
function stat(...files: string[]): string {
  return [...files.map((f) => ` ${f} | 2 ++`), ` ${files.length} files changed, 2 insertions(+)`].join("\n")
}

describe("buildHeuristicCommitMessage", () => {
  it("按文件类型推断 type（test / style / docs / refactor）", () => {
    expect(buildHeuristicCommitMessage(stat("src/a.spec.ts")).startsWith("test: ")).toBe(true)
    expect(buildHeuristicCommitMessage(stat("src/a.scss")).startsWith("style: ")).toBe(true)
    expect(buildHeuristicCommitMessage(stat("README.md")).startsWith("docs: ")).toBe(true)
    expect(buildHeuristicCommitMessage(stat("src/types/a.d.ts")).startsWith("refactor: ")).toBe(true)
  })

  it("文件多（≥5）时按 feat 处理，文件少且无特征时按 chore", () => {
    expect(buildHeuristicCommitMessage(stat("a.ts", "b.ts", "c.ts", "d.ts", "e.ts")).startsWith("feat: ")).toBe(true)
    expect(buildHeuristicCommitMessage(stat("src/main.ts")).startsWith("chore: ")).toBe(true)
  })

  it("摘要用文件名而非全路径，超过 3 个文件追加数量", () => {
    const one = buildHeuristicCommitMessage(stat("src/deep/main.ts"))
    expect(one).toContain("main.ts")
    expect(one).not.toContain("src/deep/main.ts")

    const many = buildHeuristicCommitMessage(stat("a.ts", "b.ts", "c.ts", "d.ts", "e.ts"))
    expect(many).toContain("等 5 个文件")
  })

  it("描述以中文开头（不能落进「描述必须含中文」的违规）", () => {
    const message = buildHeuristicCommitMessage(stat("src/main.ts"))
    expect(message).toContain("更新")
    expect(message).not.toMatch(/[.。]$/)
  })

  it("无法解析出文件时返回空串（无改动语义，不回填输入框）", () => {
    expect(buildHeuristicCommitMessage("")).toBe("")
    expect(buildHeuristicCommitMessage(" 2 files changed, 3 insertions(+)")).toBe("")
  })

  it("任意规则配置下都通过提交规则校验", () => {
    const configs: CommitRuleConfig[] = [
      DEFAULT_COMMIT_RULE_CONFIG,
      { ...DEFAULT_COMMIT_RULE_CONFIG, minSubjectLength: 1 },
      { ...DEFAULT_COMMIT_RULE_CONFIG, minSubjectLength: 20 },
      { ...DEFAULT_COMMIT_RULE_CONFIG, minSubjectLength: 60 },
      { ...DEFAULT_COMMIT_RULE_CONFIG, minSubjectLength: 100 },
      { ...DEFAULT_COMMIT_RULE_CONFIG, requireCapitalizedSubject: false },
      {
        ...DEFAULT_COMMIT_RULE_CONFIG,
        scopeFormatEnabled: true,
        detectWipSubject: false,
        bodyLineLimitEnabled: false,
      },
    ]
    const stats = [
      stat("a.ts"),
      stat("src/a.spec.ts"),
      stat("README.md"),
      stat("a.ts", "b.ts", "c.ts", "d.ts"),
    ]
    for (const config of configs) {
      for (const text of stats) {
        const message = buildHeuristicCommitMessage(text, config)
        expect(checkCommitRule(message, config), `配置 ${JSON.stringify(config)} / 文件 ${text}`).toBeNull()
      }
    }
  })
})
