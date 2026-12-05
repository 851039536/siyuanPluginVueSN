// 敏感信息扫描 composable 单测（假 manager，无 DOM）：结果/进度/忽略/取消/重置
import type { GitPushManager, SecretFinding, SecretScanProgress, SecretScanResult } from "../types"
import { describe, expect, it, vi } from "vitest"
import { useRepoSecretScan } from "./useRepoSecretScan"

function finding(overrides: Partial<SecretFinding> = {}): SecretFinding {
  return {
    id: "f1",
    ruleId: "githubToken",
    category: "vcs",
    severity: "critical",
    masked: "ghp_…6789",
    path: "a.txt",
    line: 1,
    commit: "abc",
    commitSubject: "add",
    author: "tester",
    committedAt: "2026-01-01T00:00:00.000Z",
    occurrences: 1,
    locations: [],
    action: "replace",
    replaceRule: "ghp_x==>***REMOVED***",
    ...overrides,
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
    durationMs: 10,
    scannedAt: "2026-01-01T00:00:00.000Z",
  }
}

describe("useRepoSecretScan", () => {
  it("run 写入结果与进度，ignore/unignore 只影响可见列表", async () => {
    const scanned = result([finding({ id: "f1" }), finding({ id: "f2", path: "b.txt" })])
    const manager = {
      scanRepoSecrets: vi.fn(async (_path: string, _opts: unknown, callbacks: { onProgress?: (p: SecretScanProgress) => void }) => {
        callbacks.onProgress?.({ phase: "scan", scannedCommits: 3, totalCommits: 5, findings: 2 })
        return scanned
      }),
    } as unknown as GitPushManager

    const state = useRepoSecretScan(manager)
    await state.run("/repo", "all")

    expect(state.result.value).toEqual(scanned)
    expect(state.findings.value.map((item) => item.id)).toEqual(["f1", "f2"])
    expect(state.progress.value).toMatchObject({ scannedCommits: 3, totalCommits: 5 })

    state.ignore("f1")
    expect(state.findings.value.map((item) => item.id)).toEqual(["f2"])
    expect(state.ignoredCount.value).toBe(1)

    state.unignore("f1")
    expect(state.findings.value.map((item) => item.id)).toEqual(["f1", "f2"])
  })

  it("失败写入 error；未扫描时 hasRun=false", async () => {
    const manager = {
      scanRepoSecrets: vi.fn(async () => {
        throw new Error("不是 Git 仓库")
      }),
    } as unknown as GitPushManager

    const state = useRepoSecretScan(manager)
    expect(state.hasRun.value).toBe(false)
    await state.run("/bad", "all")
    expect(state.error.value).toBe("不是 Git 仓库")
    expect(state.hasRun.value).toBe(true)
    expect(state.scanning.value).toBe(false)
  })

  it("cancel 中止在飞扫描并回到空闲，不写入错误", async () => {
    const manager = {
      scanRepoSecrets: vi.fn((_path: string, _opts: unknown, _cb: unknown, signal: AbortSignal) =>
        new Promise<SecretScanResult>((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new Error("操作已取消")))
        })),
    } as unknown as GitPushManager

    const state = useRepoSecretScan(manager)
    const running = state.run("/repo", "all")
    expect(state.scanning.value).toBe(true)
    state.cancel()
    await running
    expect(state.scanning.value).toBe(false)
    expect(state.error.value).toBe("")
    expect(state.result.value).toBeNull()
  })

  it("reset 中止扫描并清空结果/错误/忽略集合", async () => {
    const manager = {
      scanRepoSecrets: vi.fn(async () => result([finding()])),
    } as unknown as GitPushManager
    const state = useRepoSecretScan(manager)
    await state.run("/repo", "all")
    state.ignore("f1")
    state.reset()

    expect(state.result.value).toBeNull()
    expect(state.findings.value).toEqual([])
    expect(state.ignoredCount.value).toBe(0)
    expect(state.error.value).toBe("")
    expect(state.hasRun.value).toBe(false)
  })

  it("旧一轮的迟到结果不会覆盖新一轮（token 作废）", async () => {
    let rejectFirst: ((error: Error) => void) | null = null
    const scanRepoSecrets = vi.fn((_path: string, _opts: unknown, _cb: unknown, signal: AbortSignal) =>
      new Promise<SecretScanResult>((resolve, reject) => {
        // 第一轮：挂起，等 reset 后由 abort 拒绝；第二轮：立即返回
        if (scanRepoSecrets.mock.calls.length === 1) {
          rejectFirst = reject
          signal.addEventListener("abort", () => reject(new Error("操作已取消")))
          return
        }
        resolve(result([finding({ id: "second" })]))
      }))
    const manager = { scanRepoSecrets } as unknown as GitPushManager

    const state = useRepoSecretScan(manager)
    const first = state.run("/repo", "all")
    state.reset()
    await first
    expect(rejectFirst).toBeTruthy()
    await state.run("/repo", "all")

    expect(state.result.value?.findings[0].id).toBe("second")
    expect(state.scanning.value).toBe(false)
  })
})
