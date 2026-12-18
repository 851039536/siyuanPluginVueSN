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
import type { PlatformKey } from "../types/meta"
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
  /** 预置「已在失败冷却窗口内」的项目 */
  cooldown?: (id: string) => boolean
  /** 预置「已在失败冷却窗口内」的单个远程 */
  remoteCooldown?: (id: string, remote: string) => boolean
  /** 预置某个远程已在新鲜窗口内 */
  remoteFresh?: (id: string, remote: string) => boolean
  projects?: GitProject[]
  enabledPlatforms?: PlatformKey[]
  refreshRemote?: (
    id: string,
    opts?: { signal?: AbortSignal },
  ) => Promise<{ failures: number, unknown: number, superseded?: boolean, remoteOutcomes?: { name: string, status: "ok" | "unknown" | "failed" | "skipped" }[] }>
}

function makeHarness(opts: HarnessOptions = {}) {
  const projects = ref<GitProject[]>(opts.projects ?? [makeProject("A"), makeProject("B")])
  /** 失败冷却集合：mark / clear 会真实增删，供「第二轮跳过」类断言使用 */
  const cooling = new Set<string>()
  const remoteCooling = new Set<string>()
  if (opts.cooldown) {
    for (const p of projects.value) if (opts.cooldown(p.id)) cooling.add(p.id)
  }
  if (opts.remoteCooldown) {
    for (const p of projects.value) {
      for (const remote of ["gh", "ge", "origin", "mirror"]) {
        if (opts.remoteCooldown(p.id, remote)) remoteCooling.add(`${p.id}\0${remote}`)
      }
    }
  }
  const refreshRemote = vi.fn(opts.refreshRemote ?? (async () => ({ failures: 0, unknown: 0 })))
  const markRemoteCheckFailed = vi.fn((id: string, remote?: string) => {
    if (remote) remoteCooling.add(`${id}\0${remote}`)
    else cooling.add(id)
  })
  const clearRemoteCheckFailure = vi.fn((id: string, remote?: string) => {
    if (remote) remoteCooling.delete(`${id}\0${remote}`)
    else cooling.delete(id)
  })
  const isRemoteCheckCoolingDown = vi.fn((id: string, _withinMs: number, remote?: string) =>
    remote ? remoteCooling.has(`${id}\0${remote}`) : cooling.has(id))
  const isRemoteFresh = vi.fn((id: string, remote: string) => opts.remoteFresh?.(id, remote) ?? false)
  const scheduler = {
    isFresh: vi.fn((id: string) => (opts.fresh ? opts.fresh(id) : false)),
    isRemoteFresh,
    refreshRemote,
    markRemoteCheckFailed,
    clearRemoteCheckFailure,
    isRemoteCheckCoolingDown,
  } as unknown as ProjectQueryScheduler

  let includeArchived = false
  const hooks: { current: NeedsSyncLocalHooks | null } = { current: null }
  let settleLocal: (() => void) | null = null
  const loadLocal = vi.fn((_list: GitProject[], h: NeedsSyncLocalHooks) => {
    hooks.current = h
    return new Promise<void>((resolve) => {
      settleLocal = resolve
    })
  })
  const stopLocal = vi.fn()

  const check = useNeedsSyncCheck({
    projects,
    scheduler,
    isPaused: () => false,
    showArchived: () => includeArchived,
    loadLocal,
    stopLocal,
    enabledPlatforms: opts.enabledPlatforms ? () => opts.enabledPlatforms! : undefined,
    concurrency: 2,
    budgetMs: opts.budgetMs ?? 60000,
    doneVisibleMs: 3000,
    fetchTimeoutMs: 1000,
  })

  return {
    check,
    projects,
    refreshRemote,
    markRemoteCheckFailed,
    clearRemoteCheckFailure,
    loadLocal,
    hooks,
    stopLocal,
    /** 切换「显示归档」开关（影响本轮签名与队列） */
    setIncludeArchived: (v: boolean) => { includeArchived = v },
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

  it("loadLocal 预算到期先 resolve（本地池仍在跑）时不得启动远程", async () => {
    const { check, refreshRemote, hooks, finishLocal } = makeHarness()
    void check.start()
    hooks.current?.onProgress?.(1, 2)
    expect(check.progress.phase).toBe("local")

    // 生产中的 ensureSmartViewData 在渲染预算到期时就 resolve，但本地池仍在后台跑。
    // 这里模拟该时序：localTask resolve，但 onSettled 尚未触发。
    finishLocal()
    await drain()
    expect(refreshRemote).not.toHaveBeenCalled()
    expect(check.progress.phase).toBe("local")

    // 本地池真正结束（onSettled）后才允许远程启动
    hooks.current?.onSettled?.()
    await drain()
    expect(refreshRemote).toHaveBeenCalledTimes(2)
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
    const { check, refreshRemote, hooks, finishLocal, stopLocal } = makeHarness()
    void check.start()
    hooks.current?.onProgress?.(1, 2)
    check.cancel()

    expect(check.progress.phase).toBe("canceled")
    // 本地池必须被通知停手：否则按钮显示停止、本地 git 仍在跑
    expect(stopLocal).toHaveBeenCalledTimes(1)
    finishLocal()
    await drain()
    expect(refreshRemote).not.toHaveBeenCalled()
    check.dispose()
  })

  it("静默取消（切视图）：直接回到 idle，不展示汇总", async () => {
    const { check, hooks, finishLocal, stopLocal } = makeHarness()
    void check.start()
    hooks.current?.onProgress?.(1, 2)
    check.cancel({ silent: true })

    expect(check.progress.phase).toBe("idle")
    expect(check.progress.local.done).toBe(0)
    expect(stopLocal).toHaveBeenCalledTimes(1)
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
    // 预算中止 = 结果不完整：不得写「已完成过」，否则空态会谎报「所有项目均已最新」
    expect(check.progress.lastCheckedAt).toBe(0)
    finishLocal()
    check.dispose()
  })

  it("fetch 返回值 failures>0 计入 failed；unknown 不是失败", async () => {
    const { check, hooks, finishLocal } = makeHarness({
      refreshRemote: async (id) => id === "A"
        ? { failures: 1, unknown: 0 }
        : { failures: 0, unknown: 1 },
    })
    void check.start()
    hooks.current?.onSettled?.()
    await drain()

    // 只有 A 的真实 fetch 失败；B 的 unknown（如 detached / 首次推送无远端分支）不算失败
    expect(check.progress.remote.failed).toBe(1)
    expect(check.progress.remote.done).toBe(2)
    // 有失败 ⇒ 本轮不完整，不推进 lastCheckedAt
    expect(check.progress.lastCheckedAt).toBe(0)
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

describe("useNeedsSyncCheck —— 幂等启动与重排", () => {
  it("重复 start（切视图回来）：复用当前轮，不取消、不重置进度、不重复派发", async () => {
    const { check, refreshRemote, hooks, finishLocal, stopLocal } = makeHarness()
    const first = check.start()
    hooks.current?.onProgress?.(1, 2)

    const second = check.start()

    // 同一 promise：没有重新开一轮；stopLocal 只在 cancel 时调用，这里必须为 0
    expect(second).toBe(first)
    expect(stopLocal).not.toHaveBeenCalled()
    expect(check.progress.phase).toBe("local")
    expect(check.progress.local).toMatchObject({ done: 1, total: 2 })

    hooks.current?.onSettled?.()
    await drain()
    expect(refreshRemote).toHaveBeenCalledTimes(2)
    finishLocal()
    check.dispose()
  })

  it("restart：即使项目集不变也取消旧轮并重排", async () => {
    const { check, refreshRemote, hooks, stopLocal, finishLocal } = makeHarness()
    void check.start()
    hooks.current?.onProgress?.(1, 2)

    void check.restart()

    expect(stopLocal).toHaveBeenCalledTimes(1)
    expect(check.progress.local.done).toBe(0)
    hooks.current?.onSettled?.()
    await drain()
    expect(refreshRemote).toHaveBeenCalledTimes(2)
    finishLocal()
    check.dispose()
  })

  it("归档开关变化改变签名：重复 start 不再复用当前轮", async () => {
    const { check, hooks, setIncludeArchived, stopLocal, finishLocal } = makeHarness()
    void check.start()
    hooks.current?.onProgress?.(1, 2)

    setIncludeArchived(true)
    void check.start()

    expect(stopLocal).toHaveBeenCalledTimes(1)
    finishLocal()
    check.dispose()
  })
})

describe("useNeedsSyncCheck —— 归档口径与失败冷却", () => {
  it("隐藏归档时，本地补载与远程队列都不含归档项目", async () => {
    const { check, projects, loadLocal, hooks, refreshRemote, finishLocal } = makeHarness()
    projects.value.push({ ...makeProject("C"), archived: true } as GitProject)

    void check.start()

    expect(loadLocal.mock.calls[0]?.[0].map((p) => p.id)).toEqual(["A", "B"])
    expect(check.progress.local.total).toBe(2)

    hooks.current?.onSettled?.()
    await drain()
    expect(refreshRemote.mock.calls.map((c) => c[0])).toEqual(["A", "B"])
    finishLocal()
    check.dispose()
  })

  it("冷却窗口内的项目不发 fetch、仍计入 failed", async () => {
    const { check, refreshRemote, hooks, finishLocal } = makeHarness({ cooldown: (id) => id === "A" })
    void check.start()
    hooks.current?.onSettled?.()
    await drain()

    expect(refreshRemote.mock.calls.map((c) => c[0])).toEqual(["B"])
    expect(check.progress.remote).toMatchObject({ done: 2, total: 2, failed: 1 })
    // 有失败 ⇒ 本轮不完整，不推进 lastCheckedAt
    expect(check.progress.lastCheckedAt).toBe(0)
    finishLocal()
    check.dispose()
  })

  it("force 启动忽略失败冷却", async () => {
    const { check, refreshRemote, hooks, finishLocal } = makeHarness({ cooldown: (id) => id === "A" })
    void check.start({ force: true })
    hooks.current?.onSettled?.()
    await drain()

    expect(refreshRemote.mock.calls.map((c) => c[0])).toEqual(["A", "B"])
    finishLocal()
    check.dispose()
  })

  it("失败写冷却、成功清冷却（下一轮据此跳过失败项目）", async () => {
    const {
      check,
      refreshRemote,
      hooks,
      finishLocal,
      markRemoteCheckFailed,
      clearRemoteCheckFailure,
    } = makeHarness({
      refreshRemote: async (id) => (id === "A" ? { failures: 1, unknown: 0 } : { failures: 0, unknown: 0 }),
    })

    void check.start()
    hooks.current?.onSettled?.()
    await drain()

    expect(markRemoteCheckFailed).toHaveBeenCalledWith("A")
    expect(clearRemoteCheckFailure).toHaveBeenCalledWith("B")
    expect(refreshRemote).toHaveBeenCalledTimes(2)
    finishLocal()
    check.dispose()
  })

  it("每远程过滤：只把不新鲜且不在冷却中的远程交给 fetch", async () => {
    const projects = [
      { ...makeProject("A"), githubRemote: "gh", giteeRemote: "ge" } as GitProject,
      makeProject("B"),
    ]
    const { check, refreshRemote, hooks, finishLocal } = makeHarness({
      projects,
      remoteFresh: (id, remote) => id === "A" && remote === "gh",
    })
    void check.start()
    hooks.current?.onSettled?.()
    await drain()

    const call = refreshRemote.mock.calls.find((c) => c[0] === "A")
    expect(call?.[1]).toMatchObject({ branchOnly: true, remotes: ["ge"] })
    expect(check.progress.remote).toMatchObject({ done: 2, total: 2, failed: 0 })
    finishLocal()
    check.dispose()
  })

  it("远程冷却只跳过该远程：同项目其他健康远程照常 fetch，但项目计 failed", async () => {
    const projects = [
      { ...makeProject("A"), githubRemote: "gh", giteeRemote: "ge" } as GitProject,
      makeProject("B"),
    ]
    const { check, refreshRemote, hooks, finishLocal, markRemoteCheckFailed } = makeHarness({
      projects,
      remoteCooldown: (id, remote) => id === "A" && remote === "gh",
    })
    void check.start()
    hooks.current?.onSettled?.()
    await drain()

    const call = refreshRemote.mock.calls.find((c) => c[0] === "A")
    expect(call?.[1]).toMatchObject({ remotes: ["ge"] })
    expect(markRemoteCheckFailed).not.toHaveBeenCalledWith("A", "gh")
    expect(check.progress.remote).toMatchObject({ done: 2, total: 2, failed: 1 })
    finishLocal()
    check.dispose()
  })

  it("逐远程结果由调度器落库：编排不再写项目级失败，只汇总一次 failed", async () => {
    const projects = [
      { ...makeProject("A"), githubRemote: "gh", giteeRemote: "ge" } as GitProject,
      makeProject("B"),
    ]
    const { check, hooks, finishLocal, markRemoteCheckFailed, clearRemoteCheckFailure } = makeHarness({
      projects,
      refreshRemote: async (id) => id === "A"
        ? {
            failures: 1,
            unknown: 0,
            remoteOutcomes: [
              { name: "gh", status: "failed" },
              { name: "ge", status: "ok" },
            ],
          }
        : { failures: 0, unknown: 0 },
    })
    void check.start()
    hooks.current?.onSettled?.()
    await drain()

    expect(markRemoteCheckFailed).not.toHaveBeenCalled()
    // B 无远程配置、返回无明细，仍走项目级回退清理
    expect(clearRemoteCheckFailure).toHaveBeenCalledWith("B")
    expect(check.progress.remote.failed).toBe(1)
    finishLocal()
    check.dispose()
  })

  it("后台任务被手动刷新抢占（superseded）：计 skipped，不算失败也不清冷却", async () => {
    const { check, hooks, finishLocal, markRemoteCheckFailed, clearRemoteCheckFailure } = makeHarness({
      refreshRemote: async () => ({ failures: 0, unknown: 0, superseded: true }),
    })
    void check.start()
    hooks.current?.onSettled?.()
    await drain()

    expect(check.progress.remote).toMatchObject({ done: 2, skipped: 2, failed: 0 })
    expect(markRemoteCheckFailed).not.toHaveBeenCalled()
    expect(clearRemoteCheckFailure).not.toHaveBeenCalled()
    expect(check.progress.lastCheckedAt).toBe(0)
    finishLocal()
    check.dispose()
  })

  it("平台白名单：只检查勾选平台，跳过只配置了未勾选平台的项目", async () => {
    const projects = [
      { ...makeProject("A"), githubRemote: "gh", giteeRemote: "ge" } as GitProject,
      { ...makeProject("B"), githubRemote: "only-gh" } as GitProject,
    ]
    const { check, refreshRemote, hooks, finishLocal } = makeHarness({
      projects,
      enabledPlatforms: ["gitee"],
    })
    void check.start()
    hooks.current?.onSettled?.()
    await drain()

    // B 只配置 GitHub（未勾选）→ 整项目排除；A 只把 Gitee 远程交给 fetch
    expect(refreshRemote.mock.calls.map((c) => c[0])).toEqual(["A"])
    expect(refreshRemote.mock.calls[0]?.[1]).toMatchObject({ remotes: ["ge"] })
    expect(check.progress.remote).toMatchObject({ done: 1, total: 1, failed: 0 })
    finishLocal()
    check.dispose()
  })

  it("混合项目只按勾选远程算新鲜度：勾选远程都新鲜则不再入队", async () => {
    const projects = [{ ...makeProject("A"), githubRemote: "gh", giteeRemote: "ge" } as GitProject]
    const { check, refreshRemote, hooks, finishLocal } = makeHarness({
      projects,
      enabledPlatforms: ["gitee"],
      remoteFresh: (id, remote) => id === "A" && remote === "ge",
    })
    void check.start()
    hooks.current?.onSettled?.()
    await drain()

    expect(refreshRemote).not.toHaveBeenCalled()
    expect(check.progress.phase).toBe("idle")
    finishLocal()
    check.dispose()
  })
})
