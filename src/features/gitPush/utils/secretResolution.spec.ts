// 敏感信息人工标记纯逻辑：证据一致才折叠、坏数据不隐藏、按本地仓库路径归属。
import type { SecretFinding, SecretResolutionStore } from "../types/meta"
import { describe, expect, it } from "vitest"
import {
  createSecretResolution,
  normalizeSecretRepoPath,
  putSecretResolution,
  removeSecretResolution,
  sanitizeSecretResolutionStore,
  secretFindingStatus,
  secretMarksForRepo,
  buildSecretScanView,
} from "./secretResolution"

function finding(overrides: Partial<SecretFinding> = {}): SecretFinding {
  return {
    id: "f1",
    ruleId: "githubToken",
    category: "vcs",
    severity: "critical",
    masked: "ghp_…6789",
    path: "a.ts",
    line: 1,
    commit: "abc123",
    commitSubject: "add token",
    author: "tester",
    committedAt: "2026-01-01T00:00:00.000Z",
    occurrences: 1,
    locations: [],
    action: "replace",
    replaceRule: "ghp_secret==>***REMOVED***",
    resolutionKey: "a".repeat(64),
    evidence: "b".repeat(64),
    ...overrides,
  }
}

function storeWith(repo: string, key: string, evidence: string, kind: "cleaned" | "falsePositive" = "cleaned"): SecretResolutionStore {
  return putSecretResolution(
    { version: 1, revision: "", repos: {} },
    repo,
    key,
    { kind, evidence, markedAt: "2026-01-01T00:00:00.000Z", scope: "all" },
    "r1",
  )
}

describe("secretResolution", () => {
  it("只把证据完全一致的命中当作已折叠；证据变化单列为 changed", () => {
    const marks = secretMarksForRepo(storeWith("/repo/a", "a".repeat(64), "b".repeat(64)), "/repo/a")
    expect(secretFindingStatus(finding(), marks).status).toBe("cleaned")
    expect(secretFindingStatus(finding({ evidence: "c".repeat(64) }), marks).status).toBe("changed")
    expect(secretFindingStatus(finding({ resolutionKey: "d".repeat(64) }), marks).status).toBe("pending")
    expect(secretFindingStatus(finding({ evidence: undefined }), marks).status).toBe("changed")
  })

  it("默认视图只折叠仍成立的清理/误报，changed 与 pending 都算待处理", () => {
    const marks = secretMarksForRepo(storeWith("/repo/a", "a".repeat(64), "b".repeat(64)), "/repo/a")
    const findings = [
      finding({ id: "ok" }),
      finding({ id: "new", evidence: "c".repeat(64) }),
      finding({ id: "plain", resolutionKey: "d".repeat(64) }),
    ]
    const pending = buildSecretScanView(findings, marks, "pending")
    expect(pending.items.map((item) => item.finding.id)).toEqual(["new", "plain"])
    expect(pending.counts).toMatchObject({ total: 3, pending: 2, changed: 1, cleaned: 1, hidden: 1 })

    const all = buildSecretScanView(findings, marks, "all")
    expect(all.items.map((item) => item.finding.id)).toEqual(["ok", "new", "plain"])
    expect(all.counts.hidden).toBe(1)
  })

  it("标记记录只包含摘要、类型与时间，没有原文/脱敏值/上下文", () => {
    const mark = createSecretResolution(finding(), "cleaned", "all", "2026-02-01T00:00:00.000Z")
    expect(mark).toBeTruthy()
    const json = JSON.stringify(mark)
    expect(json).not.toContain("ghp_")
    expect(json).not.toContain("a.ts")
    expect(json).not.toContain("add token")
    expect(createSecretResolution(finding({ evidence: undefined }), "cleaned", "all")).toBeNull()
  })

  it("仓库键规范化：Windows 盘符路径同等大小写视为同一仓库，其它系统保留大小写", () => {
    expect(normalizeSecretRepoPath("E:\\Repo\\Demo\\")).toBe("e:/repo/demo")
    expect(normalizeSecretRepoPath("E:/Repo/Demo")).toBe("e:/repo/demo")
    expect(normalizeSecretRepoPath("/home/A/Repo/")).toBe("/home/A/Repo")
    expect(normalizeSecretRepoPath("")).toBe("")
  })

  it("按仓库路径归属：不同克隆不共享，撤销只删对应项", () => {
    const key = "a".repeat(64)
    const store = storeWith("E:/Repo/A", key, "b".repeat(64))
    expect(Object.keys(secretMarksForRepo(store, "e:/repo/a"))).toEqual([key])
    expect(secretMarksForRepo(store, "E:/Repo/B")).toEqual({})
    const removed = removeSecretResolution(store, "e:/repo/a", key, "r2")
    expect(secretMarksForRepo(removed, "e:/repo/a")).toEqual({})
    expect(removed.revision).toBe("r2")
    // 没有对应项时不产生写入
    expect(removeSecretResolution(store, "e:/repo/a", "f".repeat(64), "r3")).toBe(store)
  })

  it("坏结构/未知版本/坏记录一律不隐藏；有效记录仍保留", () => {
    expect(sanitizeSecretResolutionStore(null).repos).toEqual({})
    expect(sanitizeSecretResolutionStore({ version: 99, repos: {} }).repos).toEqual({})
    const key = "a".repeat(64)
    const raw = {
      version: 1,
      revision: "r1",
      repos: {
        "E:/Repo/A": {
          [key]: { kind: "cleaned", evidence: "b".repeat(64), markedAt: "2026-01-01T00:00:00.000Z", scope: "all" },
          bad: { kind: "cleaned", evidence: "not-a-digest", markedAt: "", scope: "all" },
        },
        "": { [key]: { kind: "cleaned", evidence: "b".repeat(64), markedAt: "x", scope: "all" } },
      },
    }
    const clean = sanitizeSecretResolutionStore(raw)
    expect(Object.keys(secretMarksForRepo(clean, "e:/repo/a"))).toEqual([key])
    expect(Object.keys(clean.repos)).toEqual(["e:/repo/a"])
  })
})
