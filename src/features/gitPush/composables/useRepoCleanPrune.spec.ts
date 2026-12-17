// 远端引用复核 composable 单测（假 manager，无 DOM）：成功/部分失败/异常/取消 + 手动刷新的新鲜度提示
import type { BfgRemoteCoverage, RepoRemoteRef } from "../types/meta"
import type { GitPushManager } from "../types"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { showMessage } from "siyuan"
import { useRepoCleanPrune } from "./useRepoCleanPrune"

vi.mock("siyuan", () => ({ showMessage: vi.fn() }))

const I18N = {
  repoCleanPruneFailed: "同步失败：{0}",
  repoCleanPruneDone: "已同步",
  repoCleanRefreshUnverified: "已刷新，但无法确认远端状态",
  repoCleanRefreshRemoteAhead: "本地落后 {0} 个分支：{1}",
  repoCleanRefreshRemoteNoTracking: "没有远程跟踪分支",
}

type RefreshFn = (projectId: string, signal: AbortSignal) => Promise<{
  fetchErrors: { remote: string, error: string }[]
}>

function pruneStateWith(
  refresh: RefreshFn,
  coverageOf?: GitPushManager["getBfgRemoteCoverage"],
) {
  const manager = {
    getBfgRemoteCoverage: coverageOf ?? (async () => {
      throw new Error("not stubbed")
    }),
  } as unknown as GitPushManager
  return useRepoCleanPrune(manager, I18N, {
    refreshRemote: async (projectId, signal) => {
      const result = await refresh(projectId, signal!)
      return {
        failures: result.fetchErrors.length,
        unknown: 0,
        errors: result.fetchErrors.map((e) => `${e.remote}: ${e.error}`),
        fetchErrors: result.fetchErrors,
        fetched: [],
        updated: false,
      }
    },
  })
}

/** 构造一条远端引用 */
function ref(remote: string, branch: string, state: RepoRemoteRef["state"]): RepoRemoteRef {
  return { remote, branch, state, localSha: "local", remoteSha: "remote" }
}

/** 构造覆盖度对象 */
function coverage(refs: RepoRemoteRef[]): BfgRemoteCoverage {
  return {
    currentBranch: "main",
    refs,
    stale: refs.filter((r) => r.state === "diverged" || r.state === "remote-only"),
    tags: [],
  }
}

beforeEach(() => {
  vi.mocked(showMessage).mockClear()
})

describe("useRepoCleanPrune", () => {
  it("复核成功：执行 onDone，错误清空", async () => {
    const refresh = vi.fn(async () => ({ fetchErrors: [] }))
    const state = pruneStateWith(refresh)
    const onDone = vi.fn()

    const ok = await state.run("P1", "/repo", onDone, { silentSuccess: true })

    expect(ok).toBe(true)
    expect(refresh).toHaveBeenCalledWith("P1", expect.any(AbortSignal))
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(state.pruning.value).toBe(false)
    expect(state.pruneError.value).toBe("")
    // 自动前奏保持静默：不弹任何提示
    expect(showMessage).not.toHaveBeenCalled()
  })

  it("部分远程失败：保留错误提示，但仍继续扫描", async () => {
    const refresh = vi.fn(async () => ({
      fetchErrors: [{ remote: "origin", error: "unreachable" }],
    }))
    const state = pruneStateWith(refresh)
    const onDone = vi.fn()

    await state.run("P1", "/repo", onDone, { silentSuccess: true })

    expect(state.pruneError.value).toContain("origin: unreachable")
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it("复核抛错：记录原因，离线扫描仍继续", async () => {
    const refresh = vi.fn(async () => { throw new Error("network down") })
    const state = pruneStateWith(refresh)
    const onDone = vi.fn()

    await state.run("P1", "/repo", onDone, { silentSuccess: true })

    expect(state.pruneError.value).toBe("network down")
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it("取消：丢弃后续动作，不执行 onDone", async () => {
    const holder: { resolve?: (value: { fetchErrors: never[] }) => void } = {}
    const refresh = vi.fn(() => new Promise<{ fetchErrors: never[] }>((resolve) => {
      holder.resolve = resolve
    }))
    const state = pruneStateWith(refresh)
    const onDone = vi.fn()

    const pending = state.run("P1", "/repo", onDone)
    expect(state.pruning.value).toBe(true)
    state.cancel()
    holder.resolve?.({ fetchErrors: [] })
    await pending

    expect(onDone).not.toHaveBeenCalled()
    expect(state.pruning.value).toBe(false)
    expect(state.pruneError.value).toBe("")
  })

  it("复核进行中重复调用直接拒绝", async () => {
    const refresh = vi.fn(() => new Promise<{ fetchErrors: never[] }>(() => {}))
    const state = pruneStateWith(refresh)

    void state.run("P1", "/repo", vi.fn())
    const second = await state.run("P1", "/repo", vi.fn())

    expect(second).toBe(false)
    expect(refresh).toHaveBeenCalledTimes(1)
    state.cancel()
  })

  it("手动刷新且本地落后：提示列出分支（自动前奏不弹）", async () => {
    const refresh = vi.fn(async () => ({ fetchErrors: [] }))
    const coverageOf = vi.fn(async () => coverage([
      ref("github", "main", "ahead"),
      ref("github", "dev", "diverged"),
    ]))
    const state = pruneStateWith(refresh, coverageOf)

    await state.run("P1", "/repo", vi.fn(), { silentSuccess: false })

    expect(showMessage).toHaveBeenCalledWith(
      "本地落后 1 个分支：github/main",
      6000,
      "info",
    )
  })

  it("手动刷新且没有远程跟踪分支：提示没有跟踪分支而不是「已同步」", async () => {
    const refresh = vi.fn(async () => ({ fetchErrors: [] }))
    const state = pruneStateWith(refresh, async () => coverage([]))

    await state.run("P1", "/repo", vi.fn(), { silentSuccess: false })

    expect(showMessage).toHaveBeenCalledWith("没有远程跟踪分支", 4000, "info")
  })

  it("手动刷新但覆盖度读取失败：退回「已刷新、无法确认」，不谎报已同步", async () => {
    const refresh = vi.fn(async () => ({ fetchErrors: [] }))
    const coverageOf = vi.fn(async () => { throw new Error("git failed") })
    const state = pruneStateWith(refresh, coverageOf)

    await state.run("P1", "/repo", vi.fn(), { silentSuccess: false })

    expect(showMessage).toHaveBeenCalledWith("已刷新，但无法确认远端状态", 4000, "info")
  })
})
