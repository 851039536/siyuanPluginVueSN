// 旧历史回收 composable 单测（假 manager，无 DOM）：成功/失败/取消/进行中重复调用
import type { GitPushManager } from "../types"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { showMessage } from "siyuan"
import { useRepoCleanReclaim } from "./useRepoCleanReclaim"

vi.mock("siyuan", () => ({ showMessage: vi.fn() }))

const I18N = {
  repoCleanReclaimDone: "已回收：打包体积 {0} → {1}",
  errNoValidPath: "当前设备无有效项目路径，请先填写存在的本地路径",
}

/** 假 manager：只实现 reclaimRepoObjects，其余字段不参与 */
function managerWith(
  reclaim: GitPushManager["reclaimRepoObjects"],
): GitPushManager {
  return { reclaimRepoObjects: reclaim } as unknown as GitPushManager
}

/** 前后体积（字节）：1 MiB → 4 KiB，用于校验提示文案里的格式化结果 */
const SHRUNK = { packSizeBefore: 1024 * 1024, packSizeAfter: 4 * 1024 }

beforeEach(() => {
  vi.mocked(showMessage).mockClear()
})

describe("useRepoCleanReclaim", () => {
  it("回收成功：执行 onDone、提示前后体积、错误清空", async () => {
    const reclaim = vi.fn(async () => SHRUNK)
    const state = useRepoCleanReclaim(managerWith(reclaim), I18N)
    const onDone = vi.fn()

    const ok = await state.run("/repo", onDone)

    expect(ok).toBe(true)
    expect(reclaim).toHaveBeenCalledWith("/repo", expect.any(AbortSignal))
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(state.reclaiming.value).toBe(false)
    expect(state.reclaimError.value).toBe("")
    expect(showMessage).toHaveBeenCalledWith("已回收：打包体积 1.0 MB → 4.0 KB", 5000, "info")
  })

  it("回收失败：记录原因、弹错误提示、不执行 onDone", async () => {
    const reclaim = vi.fn(async () => { throw new Error("gc failed: index.lock") })
    const state = useRepoCleanReclaim(managerWith(reclaim), I18N)
    const onDone = vi.fn()

    const ok = await state.run("/repo", onDone)

    expect(ok).toBe(false)
    expect(state.reclaimError.value).toBe("gc failed: index.lock")
    expect(onDone).not.toHaveBeenCalled()
    expect(state.reclaiming.value).toBe(false)
    expect(showMessage).toHaveBeenCalledWith("gc failed: index.lock", 6000, "error")
  })

  it("取消：丢弃在飞结果，不执行 onDone、不弹成功提示", async () => {
    const holder: { resolve?: (value: typeof SHRUNK) => void } = {}
    const reclaim = vi.fn(() => new Promise<typeof SHRUNK>((resolve) => {
      holder.resolve = resolve
    }))
    const state = useRepoCleanReclaim(managerWith(reclaim), I18N)
    const onDone = vi.fn()

    const pending = state.run("/repo", onDone)
    expect(state.reclaiming.value).toBe(true)
    state.cancel()
    holder.resolve?.(SHRUNK)
    await pending

    expect(onDone).not.toHaveBeenCalled()
    expect(state.reclaiming.value).toBe(false)
    expect(state.reclaimError.value).toBe("")
    expect(showMessage).not.toHaveBeenCalled()
  })

  it("回收进行中重复调用直接拒绝", async () => {
    const reclaim = vi.fn(() => new Promise<typeof SHRUNK>(() => {}))
    const state = useRepoCleanReclaim(managerWith(reclaim), I18N)

    void state.run("/repo", vi.fn())
    const second = await state.run("/repo", vi.fn())

    expect(second).toBe(false)
    expect(reclaim).toHaveBeenCalledTimes(1)
    state.cancel()
  })

  it("路径不可用：不调 manager、不执行 onDone，但给出可见错误", async () => {
    const reclaim = vi.fn(async () => SHRUNK)
    const state = useRepoCleanReclaim(managerWith(reclaim), I18N)
    const onDone = vi.fn()

    const ok = await state.run("", onDone)

    expect(ok).toBe(false)
    expect(reclaim).not.toHaveBeenCalled()
    expect(onDone).not.toHaveBeenCalled()
    expect(state.reclaimError.value).toBe(I18N.errNoValidPath)
    expect(showMessage).toHaveBeenCalledWith(I18N.errNoValidPath, 6000, "error")
  })
})
