// 全部项目敏感信息扫描 composable 单测（假 manager，无 DOM）：串行/摘要/持久化/取消
import type { GitProject, GitPushManager, SecretFinding, SecretScanBatchCache, SecretScanResult } from "../types"
import { describe, expect, it, vi } from "vitest"
import { ref } from "vue"
import type { SecretResolutionAccess } from "./useSecretResolutions"
import { useRepoSecretScanBatch } from "./useRepoSecretScanBatch"

function project(id: string, name = id): GitProject {
  return { id, name, path: `/repo/${id}`, categoryId: "", addedAt: 0 } as GitProject
}

function finding(id: string, severity: SecretFinding["severity"]): SecretFinding {
  return {
    id,
    ruleId: "githubToken",
    category: "vcs",
    severity,
    masked: "ghp_…abcd",
    path: "a.ts",
    line: 1,
    commit: "abc",
    commitSubject: "add",
    author: "tester",
    committedAt: "2026-01-01T00:00:00.000Z",
    occurrences: 1,
    locations: [],
    action: "replace",
    replaceRule: "ghp_x==>***REMOVED***",
  }
}

function result(findings: SecretFinding[]): SecretScanResult {
  return {
    findings,
    scannedCommits: 1,
    totalCommits: 1,
    scope: "all",
    truncated: false,
    limitReached: false,
    empty: false,
    skippedLongLines: 0,
    durationMs: 10,
    scannedAt: "2026-01-01T00:00:00.000Z",
  }
}

function withProof(finding: SecretFinding, evidence: string): SecretFinding {
  return { ...finding, resolutionKey: "a".repeat(64), evidence }
}

/** 假 storage：只实现本用例用到的缓存方法 */
function fakeManager(scan: (path: string) => Promise<SecretScanResult>, cached?: SecretScanBatchCache) {
  const saved: SecretScanBatchCache[] = []
  const manager = {
    scanRepoSecrets: vi.fn(async (path: string) => scan(path)),
    storage: {
      secretScanBatchCache: {
        loadOrDefault: async () => cached ?? { scannedAt: "", scope: "all", rows: [] },
        save: async (value: SecretScanBatchCache) => { saved.push(value) },
      },
    },
  } as unknown as GitPushManager
  return { manager, saved }
}

describe("useRepoSecretScanBatch", () => {
  it("串行扫描全部项目，汇总计数并只持久化摘要", async () => {
    const { manager, saved } = fakeManager(async (path) => {
      if (path.endsWith("/b")) throw new Error("不是 Git 仓库")
      return result([finding("f1", "critical"), finding("f2", "high")])
    })
    const state = useRepoSecretScanBatch(manager, ref([project("a"), project("b")]))
    await state.runAll("all")

    expect(state.rows.value.map((row) => row.status)).toEqual(["ok", "error"])
    expect(state.summary.value).toMatchObject({ total: 1, affected: 1, findings: 2 })
    expect(state.rows.value[0]).toMatchObject({ total: 2, critical: 1, high: 1, inHead: 0 })
    expect(saved).toHaveLength(1)
    expect(JSON.stringify(saved[0])).not.toContain("replaceRule")
    expect(JSON.stringify(saved[0])).not.toContain("ghp_")
  })

  it("restores cached summaries without findings", async () => {
    const cached: SecretScanBatchCache = {
      scannedAt: "2026-01-01T00:00:00.000Z",
      scope: "recent",
      rows: [{
        projectId: "a", name: "a", path: "/repo/a", status: "ok", scannedAt: "2026-01-01T00:00:00.000Z",
        scope: "recent", total: 3, critical: 1, high: 1, medium: 1, inHead: 1,
        truncated: false, limitReached: false, skippedLongLines: 0,
      }],
    }
    const { manager } = fakeManager(async () => result([]), cached)
    const state = useRepoSecretScanBatch(manager, ref([project("a")]))
    await Promise.resolve()
    await Promise.resolve()
    expect(state.hasResult.value).toBe(true)
    expect(state.rows.value[0].total).toBe(3)
    expect(state.summary.value.affected).toBe(1)
  })

  it("cancel 中止在飞项目、剩余项标 canceled，且不把半轮结果写进缓存", async () => {
    const deferred: { resolve?: (value: SecretScanResult) => void } = {}
    const { manager, saved } = fakeManager((path) => {
      if (path.endsWith("/a")) return new Promise((resolve) => { deferred.resolve = resolve })
      return Promise.resolve(result([]))
    })
    const state = useRepoSecretScanBatch(manager, ref([project("a"), project("b")]))
    const running = state.runAll("all")
    await Promise.resolve()
    state.cancel()
    deferred.resolve?.(result([]))
    await running
    expect(state.running.value).toBe(false)
    expect(state.rows.value.some((row) => row.status === "canceled")).toBe(true)
    // 半轮结果不能刷新缓存：否则下一会话会把「1/2 个项目」当成上次完整体检
    expect(saved).toHaveLength(0)
    expect(state.scannedAt.value).toBe("")
  })

  it("whenIdle：取消在飞轮次后等待收敛，下钻可安全启动单项目扫描", async () => {
    const { manager } = fakeManager((path) => {
      if (path.endsWith("/a")) {
        return new Promise<SecretScanResult>((_resolve, reject) => {
          // 取消时立即收敛，模拟 real manager 的 abort 语义
          setTimeout(() => reject(new Error("操作已取消")), 0)
        })
      }
      return Promise.resolve(result([]))
    })
    const state = useRepoSecretScanBatch(manager, ref([project("a"), project("b")]))
    const task = state.runAll("all")
    await Promise.resolve()
    expect(state.running.value).toBe(true)
    state.cancel()
    await state.whenIdle()
    expect(state.running.value).toBe(false)
    await task
  })

  it("待处理排行按证据仍成立的标记折叠；切换全部模式只换口径，不丢全部计数", async () => {
    const mark = {
      kind: "cleaned" as const,
      evidence: "b".repeat(64),
      markedAt: "2026-01-01T00:00:00.000Z",
      scope: "all" as const,
    }
    const provider: SecretResolutionAccess = {
      ensureReady: async () => {},
      ensureMarkerKey: async () => "k".repeat(64),
      revision: () => "r1",
      marksFor: (path) => path.endsWith("/a") ? { ["a".repeat(64)]: mark } : {},
    }
    const { manager, saved } = fakeManager(async () => result([
      withProof(finding("f1", "critical"), "b".repeat(64)),
      withProof(finding("f2", "high"), "c".repeat(64)),
    ]))
    const state = useRepoSecretScanBatch(manager, ref([project("a")]), provider)
    await state.runAll("all")

    expect(state.rows.value[0]).toMatchObject({ total: 2, pending: 1, cleaned: 1, pendingCritical: 0, pendingHigh: 1 })
    expect(state.summary.value).toMatchObject({ findings: 1, affected: 1, hidden: 1 })
    state.mode.value = "all"
    expect(state.summary.value).toMatchObject({ findings: 2, affected: 1, hidden: 0 })
    expect(saved[0].resolutionRevision).toBe("r1")
    expect(JSON.stringify(saved[0])).not.toContain("***REMOVED***")

    const opts = (manager.scanRepoSecrets as ReturnType<typeof vi.fn>).mock.calls[0][1]
    expect(opts).toEqual({ scope: "all", markerKey: "k".repeat(64) })
  })

  it("缓存来自旧版本（没有折叠口径或标记版本不同）时标为过期，不冒充当前标记结果", async () => {
    const cached: SecretScanBatchCache = {
      scannedAt: "2026-01-01T00:00:00.000Z",
      scope: "all",
      resolutionRevision: "r1",
      rows: [{
        projectId: "a", name: "a", path: "/repo/a", status: "ok", scannedAt: "2026-01-01T00:00:00.000Z",
        scope: "all", total: 2, critical: 1, high: 1, medium: 0, inHead: 0,
        pending: 1, pendingCritical: 1, pendingHigh: 0, pendingMedium: 0, pendingInHead: 0,
        cleaned: 1, falsePositive: 0,
        truncated: false, limitReached: false, skippedLongLines: 0,
      }],
    }
    const provider: SecretResolutionAccess = {
      ensureReady: async () => {},
      ensureMarkerKey: async () => "k".repeat(64),
      revision: () => "r2",
      marksFor: () => ({}),
    }
    const { manager } = fakeManager(async () => result([]), cached)
    const state = useRepoSecretScanBatch(manager, ref([project("a")]), provider)
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(state.hasResult.value).toBe(true)
    expect(state.stale.value).toBe(true)
    expect(state.summary.value.findings).toBe(1)
  })
})
