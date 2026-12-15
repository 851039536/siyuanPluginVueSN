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

function managerWith(
  refresh: GitPushManager["refreshRemoteTrackingRefs"],
  coverage?: GitPushManager["getBfgRemoteCoverage"],
): GitPushManager {
  return {
    refreshRemoteTrackingRefs: refresh,
    getBfgRemoteCoverage: coverage ?? (async () => {
      throw new Error("not stubbed")
    }),
  } as unknown as GitPushManager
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
    const state = useRepoCleanPrune(managerWith(refresh), I18N)
    const onDone = vi.fn()

    const ok = await state.run("/repo", onDone, { silentSuccess: true })

    expect(ok).toBe(true)
    expect(refresh).toHaveBeenCalledWith("/repo", expect.any(AbortSignal))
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
    const state = useRepoCleanPrune(managerWith(refresh), I18N)
    const onDone = vi.fn()

    await state.run("/repo", onDone, { silentSuccess: true })

    expect(state.pruneError.value).toContain("origin: unreachable")
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it("复核抛错：记录原因，离线扫描仍继续", async () => {
    const refresh = vi.fn(async () => { throw new Error("network down") })
    const state = useRepoCleanPrune(managerWith(refresh), I18N)
    const onDone = vi.fn()

    await state.run("/repo", onDone, { silentSuccess: true })

    expect(state.pruneError.value).toBe("network down")
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it("取消：丢弃后续动作，不执行 onDone", async () => {
    const holder: { resolve?: (value: { fetchErrors: never[] }) => void } = {}
    const refresh = vi.fn(() => new Promise<{ fetchErrors: never[] }>((resolve) => {
      holder.resolve = resolve
    }))
    const state = useRepoCleanPrune(managerWith(refresh), I18N)
    const onDone = vi.fn()

    const pending = state.run("/repo", onDone)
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
    const state = useRepoCleanPrune(managerWith(refresh), I18N)

    void state.run("/repo", vi.fn())
    const second = await state.run("/repo", vi.fn())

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
    const state = useRepoCleanPrune(managerWith(refresh, coverageOf), I18N)

    await state.run("/repo", vi.fn(), { silentSuccess: false })

    expect(showMessage).toHaveBeenCalledWith(
      "本地落后 1 个分支：github/main",
      6000,
      "info",
    )
  })

  it("手动刷新且没有远程跟踪分支：提示没有跟踪分支而不是「已同步」", async () => {
    const refresh = vi.fn(async () => ({ fetchErrors: [] }))
    const state = useRepoCleanPrune(managerWith(refresh, async () => coverage([])), I18N)

    await state.run("/repo", vi.fn(), { silentSuccess: false })

    expect(showMessage).toHaveBeenCalledWith("没有远程跟踪分支", 4000, "info")
  })

  it("手动刷新但覆盖度读取失败：退回「已刷新、无法确认」，不谎报已同步", async () => {
    const refresh = vi.fn(async () => ({ fetchErrors: [] }))
    const coverageOf = vi.fn(async () => { throw new Error("git failed") })
    const state = useRepoCleanPrune(managerWith(refresh, coverageOf), I18N)

    await state.run("/repo", vi.fn(), { silentSuccess: false })

    expect(showMessage).toHaveBeenCalledWith("已刷新，但无法确认远端状态", 4000, "info")
  })
})
