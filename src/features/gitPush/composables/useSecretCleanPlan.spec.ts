// 清理草稿状态（无 DOM）：默认/自定义加入、改值、移出，以及换一轮结果后整份作废。
import type { SecretFinding, SecretScanResult } from "../types"
import { describe, expect, it } from "vitest"
import { nextTick, ref } from "vue"
import { useSecretCleanPlan } from "./useSecretCleanPlan"

function finding(overrides: Partial<SecretFinding> = {}): SecretFinding {
  return {
    id: "f1",
    ruleId: "githubToken",
    category: "vcs",
    severity: "critical",
    masked: "ghp_…6789",
    path: "a.ts",
    line: 1,
    commit: "abc",
    commitSubject: "add",
    author: "tester",
    committedAt: "2026-01-01T00:00:00.000Z",
    occurrences: 2,
    locations: [],
    action: "replace",
    replaceRule: "ghp_secret==>***REMOVED***",
    ...overrides,
  }
}

function result(findings: SecretFinding[], scannedAt = "2026-01-01T00:00:00.000Z"): SecretScanResult {
  return {
    findings,
    scannedCommits: 1,
    totalCommits: 1,
    scope: "all",
    truncated: false,
    limitReached: false,
    empty: false,
    durationMs: 10,
    scannedAt,
  }
}

describe("useSecretCleanPlan", () => {
  it("批量加入用默认值；已有草稿不被批量操作覆盖", () => {
    const a = finding()
    const b = finding({ id: "f2", path: "b.ts" })
    const resultRef = ref<SecretScanResult | null>(result([a, b]))
    const plan = useSecretCleanPlan(resultRef)
    plan.add([a])
    plan.set(a, { mode: "replace", replacement: "[A]" })
    plan.add([a, b])
    expect(plan.items.value.map((item) => [item.findingId, item.replacement])).toEqual([
      ["f1", "[A]"],
      ["f2", "***REMOVED***"],
    ])
    expect(plan.build.value.replaceRules).toEqual([
      "ghp_secret==>[A]",
      "ghp_secret==>***REMOVED***",
    ])
  })

  it("改为手动即移出计划；非法替换值留在条目中并计入 invalidCount", () => {
    const a = finding()
    const resultRef = ref<SecretScanResult | null>(result([a]))
    const plan = useSecretCleanPlan(resultRef)
    plan.add([a])
    plan.set(a, { mode: "replace", replacement: "" })
    expect(plan.items.value).toHaveLength(1)
    expect(plan.invalidCount.value).toBe(1)
    expect(plan.build.value.replaceRules).toEqual([])
    plan.set(a, null)
    expect(plan.count.value).toBe(0)
  })

  it("manual 命中不会进入草稿；批量加入不会重置已有自定义值", () => {
    const manual = finding({ id: "m", action: "manual", replaceRule: undefined })
    const a = finding()
    const resultRef = ref<SecretScanResult | null>(result([manual, a]))
    const plan = useSecretCleanPlan(resultRef)
    plan.add([manual, a], { f1: { mode: "replace", replacement: "自定义" } })
    expect(plan.items.value.map((item) => item.findingId)).toEqual(["f1"])
    expect(plan.items.value[0].replacement).toBe("自定义")
    plan.remove("f1")
    expect(plan.count.value).toBe(0)
  })

  it("新扫描结果（scannedAt 变化）会清空草稿，旧规则不跨轮次复用", async () => {
    const a = finding()
    const resultRef = ref<SecretScanResult | null>(result([a]))
    const plan = useSecretCleanPlan(resultRef)
    plan.add([a])
    resultRef.value = result([a], "2026-01-02T00:00:00.000Z")
    await nextTick()
    expect(plan.count.value).toBe(0)
    expect(plan.build.value.replaceRules).toEqual([])
  })
})
