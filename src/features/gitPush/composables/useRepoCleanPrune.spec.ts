// 远端引用复核 composable 单测（假 manager，无 DOM）：成功/部分失败/异常/取消语义
import type { GitPushManager } from "../types"
import { describe, expect, it, vi } from "vitest"
import { useRepoCleanPrune } from "./useRepoCleanPrune"

const I18N = {
  repoCleanPruneFailed: "同步失败：{0}",
  repoCleanPruneDone: "已同步",
}

function managerWith(refresh: GitPushManager["refreshRemoteTrackingRefs"]): GitPushManager {
  return { refreshRemoteTrackingRefs: refresh } as unknown as GitPushManager
}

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
})
