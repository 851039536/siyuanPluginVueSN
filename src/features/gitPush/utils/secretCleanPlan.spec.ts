// 敏感信息清理草稿：默认规则不变、自定义替换安全编译、非法草稿不进入 BFG。
import type { SecretFinding } from "../types/meta"
import { describe, expect, it } from "vitest"
import {
  DEFAULT_SECRET_REPLACEMENT,
  SECRET_REPLACEMENT_MAX_LENGTH,
  buildSecretCleanupPlan,
  canDraftSecretCleanup,
  defaultSecretCleanDraft,
  secretReplaceRule,
  validateSecretReplacement,
} from "./secretCleanPlan"

const RAW = "ghp_abcdefghijklmnopqrstuvwxyz0123456789"

function finding(overrides: Partial<SecretFinding> = {}): SecretFinding {
  return {
    id: "f1",
    ruleId: "githubToken",
    category: "vcs",
    severity: "critical",
    masked: "ghp_…6789",
    path: "src/a.ts",
    line: 3,
    commit: "c1",
    commitSubject: "add",
    author: "tester",
    committedAt: "2026-01-01T00:00:00.000Z",
    occurrences: 3,
    locations: [],
    action: "replace",
    replaceRule: `${RAW}==>***REMOVED***`,
    ...overrides,
  }
}

describe("secretCleanPlan", () => {
  it("默认草稿保持原来的 ***REMOVED*** 规则", () => {
    expect(defaultSecretCleanDraft(finding())).toEqual({ mode: "replace", replacement: DEFAULT_SECRET_REPLACEMENT })
    const plan = buildSecretCleanupPlan([finding()], { f1: defaultSecretCleanDraft(finding())! })
    expect(plan.replaceRules).toEqual([`${RAW}==>***REMOVED***`])
    expect(plan.deleteFileGlobs).toEqual([])
    expect(plan.invalidCount).toBe(0)
  })

  it("自定义替换值按原文前缀拼回 BFG 规则，摘要只暴露替换值而不暴露原文", () => {
    const item = finding()
    expect(secretReplaceRule(item, "[REDACTED]")).toBe(`${RAW}==>[REDACTED]`)
    const plan = buildSecretCleanupPlan([item], { f1: { mode: "replace", replacement: "[REDACTED]" } })
    expect(plan.replaceRules).toEqual([`${RAW}==>[REDACTED]`])
    expect(plan.items[0].replacement).toBe("[REDACTED]")
    expect(JSON.stringify(plan.items.map(({ findingId, mode, replacement, error }) => ({ findingId, mode, replacement, error }))))
      .not.toContain(RAW)
  })

  it("空值/换行/过长/分隔符/与原文相同都被拒绝，不生成规则", () => {
    const item = finding()
    expect(validateSecretReplacement(item, "   ")).toBe("empty")
    expect(validateSecretReplacement(item, "a\nb")).toBe("multiline")
    expect(validateSecretReplacement(item, "a\u0000b")).toBe("multiline")
    expect(validateSecretReplacement(item, "x".repeat(SECRET_REPLACEMENT_MAX_LENGTH + 1))).toBe("tooLong")
    expect(validateSecretReplacement(item, "a==>b")).toBe("separator")
    expect(validateSecretReplacement(item, RAW)).toBe("same")
    for (const value of ["", "a\nb", "a==>b", RAW, "x".repeat(500)]) {
      expect(secretReplaceRule(item, value)).toBeNull()
    }
    const plan = buildSecretCleanupPlan([item], { f1: { mode: "replace", replacement: "" } })
    expect(plan.replaceRules).toEqual([])
    expect(plan.invalidCount).toBe(1)
    expect(plan.items[0].error).toBe("empty")
  })

  it("删除文件的草稿只生成 glob；不能用替换模式绕过文件级处置", () => {
    const item = finding({
      id: "env",
      action: "deleteFile",
      replaceRule: undefined,
      deleteFileGlob: ".env",
      masked: ".env",
    })
    expect(canDraftSecretCleanup(item)).toBe(true)
    const plan = buildSecretCleanupPlan([item], {
      env: { mode: "replace", replacement: "hacked" },
    })
    expect(plan.replaceRules).toEqual([])
    expect(plan.deleteFileGlobs).toEqual([".env"])
    expect(plan.items[0].mode).toBe("deleteFile")
  })

  it("替换型命中不能通过草稿切到按名删除；manual 命中不进计划", () => {
    const item = finding()
    const plan = buildSecretCleanupPlan([item], { f1: { mode: "deleteFile", replacement: "x" } })
    expect(plan.replaceRules).toEqual([`${RAW}==>***REMOVED***`])
    expect(plan.deleteFileGlobs).toEqual([])
    expect(defaultSecretCleanDraft(finding({ action: "manual", replaceRule: undefined }))).toBeNull()
  })

  it("同一原始值在多条规则中只生成一次 BFG 规则", () => {
    const a = finding({ id: "a" })
    const b = finding({ id: "b", path: "src/b.ts" })
    const plan = buildSecretCleanupPlan([a, b], {
      a: { mode: "replace", replacement: "[X]" },
      b: { mode: "replace", replacement: "[X]" },
    })
    expect(plan.replaceRules).toEqual([`${RAW}==>[X]`])
    expect(plan.items).toHaveLength(2)
  })
})
