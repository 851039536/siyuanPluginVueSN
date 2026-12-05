// useNeedsSyncCheck.spec.ts —— 「需同步」检查编排的状态机回归
//
// 锁住的不变式（都对应计划文档里的完成标准）：
//   ① 阶段顺序 preparing → local → remote → done；
//   ② 本地池**真正结束**（onSettled）之前不得发起任何远程 fetch；
//   ③ 5 分钟新鲜度窗口内的项目不入队，force 时入队；
//   ④ 取消后不再派发新项目，且不会把「没查完」记成已完成；
//   ⑤ 60s 轮次预算到点后中止在飞 fetch，未完成项目计入 skipped。
//
// 用假 scheduler / 假 loadLocal，不启动任何 git 子进程。
import type { ProjectQueryScheduler } from "../types/queryScheduler"
import type { GitProject } from "../types/storage"
import {
  afterEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { ref } from "vue"
import { useNeedsSyncCheck } from "./useNeedsSyncCheck"
import type { NeedsSyncLocalHooks } from "./useNeedsSyncCheck"

function makeProject(id: string): GitProject {
  return {
    id,
    name: `P-${id}`,
    path: `/repo/${id}`,
    categoryId: "c1",
    addedAt: 0,
  } as GitProject
}

/** 排空微任务队列（poolProcess 是纯 Promise 并发池，无定时器依赖） */
async function drain(times = 30): Promise<void> {
  for (let i = 0; i < times; i++) await Promise.resolve()
}

interface HarnessOptions {
  fresh?: (id: string) => boolean
  budgetMs?: number
  refreshRemote?: (
    id: string,
    opts?: { signal?: AbortSignal },
  ) => Promise<{ failures: number, unknown: number }>
}

function makeHarness(opts: HarnessOptions = {}) {
  const projects = ref<GitProject[]>([makeProject("A"), makeProject("B")])
  const refreshRemote = vi.fn(opts.refreshRemote ?? (async () => ({ failures: 0, unknown: 0 })))
  const scheduler = {
    isFresh: vi.fn((id: string) => (opts.fresh ? opts.fresh(id) : false)),
    refreshRemote,
  } as unknown as ProjectQueryScheduler

  const hooks: { current: NeedsSyncLocalHooks | null } = { current: null }
  let settleLocal: (() => void) | null = null
  const loadLocal = vi.fn((_list: GitProject[], h: NeedsSyncLocalHooks) => {
    hooks.current = h
    return new Promise<void>((resolve) => {
      settleLocal = resolve
    })
  })

  const check = useNeedsSyncCheck({
    projects,
    scheduler,
    isPaused: () => false,
    showArchived: () => false,
    loadLocal,
    concurrency: 2,
    budgetMs: opts.budgetMs ?? 60000,
    doneVisibleMs: 3000,
    fetchTimeoutMs: 1000,
  })

  return {
    check,
    projects,
    refreshRemote,
    hooks,
    /** 模拟本地补载池真正结束（调用方 onSettled 已触发） */
    finishLocal: () => settleLocal?.(),
  }
}

afterEach(() => {
  vi.useRealTimers()
})

describe("useNeedsSyncCheck —— 阶段与串行", () => {
  it("阶段顺序：preparing → local → remote → done，本地结束前不发起远程", async () => {
    const { check, refreshRemote, hooks, finishLocal } = makeHarness()
    void check.start()
    expect(check.progress.phase).toBe("preparing")

    hooks.current?.onProgress?.(1, 2)
    expect(check.progress.phase).toBe("local")
    expect(check.progress.local).toMatchObject({ done: 1, total: 2 })
    // 关键：本地池结束前，远程一个都没查
    expect(refreshRemote).not.toHaveBeenCalled()

    hooks.current?.onSettled?.()
    await drain()
    expect(check.progress.phase).toBe("done")
    expect(refreshRemote).toHaveBeenCalledTimes(2)
    expect(check.progress.remote).toMatchObject({ done: 2, total: 2, failed: 0, skipped: 0 })

    finishLocal()
    check.dispose()
  })

  it("all-fresh：不发任何网络请求，直接回到 idle 并记录已检查时间", async () => {
    const { check, refreshRemote, hooks, finishLocal } = makeHarness({ fresh: () => true })
    void check.start()
    hooks.current?.onSettled?.()
    await drain()

    expect(refreshRemote).not.toHaveBeenCalled()
    expect(check.progress.phase).toBe("idle")
    expect(check.progress.lastCheckedAt).toBeGreaterThan(0)
    finishLocal()
    check.dispose()
  })

  it("force 模式跳过新鲜度过滤", async () => {
    const { check, refreshRemote, hooks, finishLocal } = makeHarness({ fresh: () => true })
    void check.start({ force: true })
    hooks.current?.onSettled?.()
    await drain()

    expect(refreshRemote).toHaveBeenCalledTimes(2)
    finishLocal()
    check.dispose()
  })

  it("项目集合变化：新项目入队，窗口内的旧项目跳过", async () => {
    const { check, projects, refreshRemote, hooks, finishLocal } = makeHarness({
      fresh: (id) => id === "A",
    })
    const callsOf = () => refreshRemote.mock.calls.map((c) => c[0])

    void check.start()
    hooks.current?.onSettled?.()
    await drain()
    expect(callsOf()).toEqual(["B"])

    projects.value.push(makeProject("C"))
    void check.start()
    hooks.current?.onSettled?.()
    await drain()
    expect(callsOf()).toEqual(["B", "B", "C"])

    finishLocal()
    check.dispose()
  })
})

describe("useNeedsSyncCheck —— 取消与预算", () => {
  it("用户点停止：进入 canceled，且不再派发新项目", async () => {
    const { check, refreshRemote, hooks, finishLocal } = makeHarness()
    void check.start()
    hooks.current?.onProgress?.(1, 2)
    check.cancel()

    expect(check.progress.phase).toBe("canceled")
    finishLocal()
    await drain()
    expect(refreshRemote).not.toHaveBeenCalled()
    check.dispose()
  })

  it("静默取消（切视图）：直接回到 idle，不展示汇总", async () => {
    const { check, hooks, finishLocal } = makeHarness()
    void check.start()
    hooks.current?.onProgress?.(1, 2)
    check.cancel({ silent: true })

    expect(check.progress.phase).toBe("idle")
    expect(check.progress.local.done).toBe(0)
    finishLocal()
    check.dispose()
  })

  it("轮次预算到点：中止在飞 fetch，未完成项目计入 skipped", async () => {
    vi.useFakeTimers()
    const { check, hooks, finishLocal } = makeHarness({
      budgetMs: 5000,
      // 模拟真实 refreshRemote：signal 中止时抛错（execGit 被杀）
      refreshRemote: (_id, opts) => new Promise((_, reject) => {
        opts?.signal?.addEventListener("abort", () => reject(new Error("操作已取消")))
      }),
    })
    void check.start()
    hooks.current?.onSettled?.()
    await Promise.resolve()

    await vi.advanceTimersByTimeAsync(5000)
    await vi.advanceTimersByTimeAsync(0)

    expect(check.progress.budgetExceeded).toBe(true)
    expect(check.progress.remote.skipped).toBe(2)
    expect(check.progress.phase).toBe("done")
    finishLocal()
    check.dispose()
  })

  it("fetch 失败计入 failed（不阻断其余项目）", async () => {
    const { check, hooks, finishLocal } = makeHarness({
      refreshRemote: async (id) => {
        if (id === "A") throw new Error("network down")
        return { failures: 0, unknown: 0 }
      },
    })
    void check.start()
    hooks.current?.onSettled?.()
    await drain()

    expect(check.progress.remote.failed).toBe(1)
    expect(check.progress.remote.done).toBe(2)
    finishLocal()
    check.dispose()
  })
})
