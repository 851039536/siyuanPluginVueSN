// src/features/gitPush/composables/useProjectQueryScheduler.spec.ts
//
// 锁住 code review 发现的一个**会让性能优化归零**的缺陷（勿回退）：
//
//   背景：loadStatus 原本把「调用方显式传入的分支名」和「上次查询缓存的 branch」
//        混为一谈，都透传给 loadWorkingTree。而 WorktreeOps.getWorkingTreeStatus
//        只要收到 opts.branch 就走 v1 路径，**且不回查 HEAD**。
//        于是形成死循环：缓存有值 ⇒ 传 branch ⇒ 走 v1 ⇒ 仍写回同一缓存值
//        ⇒ 下次继续传 ⇒ 永远 v1。v2 单调用合并（每项目省一次 git 进程）
//        只在每个项目**首次**加载时生效一次，之后全部退回旧路径，收益归零。
//        副作用：外部 checkout 后缓存分支名不会失效，静默陈旧。
//
// 修复后的契约：
//   ① 只有**调用方显式** opts.branch 才透传给 loadWorkingTree
//   ② 缓存命中的 branch **绝不**透传 —— 必须留空让 v2 刷新分支名
//   ③ loadWorkingTree 是分支名缓存的**唯一写入点**
//
// ⚠️ 2026-11-17 起前提变了（P2-3 收敛）：`WorktreeOps.getWorkingTreeStatus` 无论有没有
// `opts.branch` 都走 `status --porcelain=v2 --branch -z`，`opts.branch` 只在 v2 不可用时
// 作为 v1 回退提示。因此上面「走 v1 ⇒ 收益归零」的进程数论证不再成立，但 ② 仍然必须守：
// 透传缓存分支名等于放弃「顺带刷新 HEAD」这件事，外部 checkout 后分支名会静默陈旧。
// 本文件断言的是「传了什么 opts」，与新路径无关，故继续有效。
//
// 用假 manager，不启动任何 git 子进程。
import type { Ref } from "vue"
import type { GitProject, PushStatusInfo, WorkingTreeInfo } from "../types/storage"
import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { ref } from "vue"
import { useProjectQueryScheduler } from "./useProjectQueryScheduler"

function makeProject(): GitProject {
  return {
    id: "P1",
    name: "P1",
    path: "/repo/p1",
    categoryId: "c1",
    addedAt: 0,
  } as GitProject
}

function makeWorkingTree(branch: string) {
  return {
    branch,
    files: [],
    stagedCount: 0,
    unstagedCount: 0,
    untrackedCount: 0,
    hasChanges: false,
  }
}

/**
 * 假 manager：记录 getWorkingTreeStatus 收到的 opts，
 * 并模拟 WorktreeOps 的行为 —— 有 opts.branch 时按该值返回（v1），否则"自己发现"分支（v2）。
 */
function makeManager(v2DiscoveredBranch: string) {
  const getWorkingTreeStatus = vi.fn(async (_path: string, opts?: { branch?: string }) => {
    return makeWorkingTree(opts?.branch ?? v2DiscoveredBranch)
  })
  const manager = {
    getBranch: vi.fn(async () => v2DiscoveredBranch),
    getWorkingTreeStatus,
    checkPushStatus: vi.fn(async (_id: string, opts?: { branch?: string }) => ({
      branch: opts?.branch ?? "",
      remotes: {},
      needsPush: false,
    })),
  }
  return {
    manager,
    getWorkingTreeStatus,
  }
}

/** 手动控制 resolve 时机的 Promise（模拟查询在飞期间 clearProject） */
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

describe("useProjectQueryScheduler —— 分支名透传契约", () => {
  let projects: Ref<GitProject[]>

  beforeEach(() => {
    projects = ref<GitProject[]>([makeProject()])
  })

  it("首次加载：不传分支名给 loadWorkingTree（走 v2 单调用）", async () => {
    const {
      manager,
      getWorkingTreeStatus,
    } = makeManager("main")
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.loadStatus("P1", { mode: "refresh" })

    expect(getWorkingTreeStatus).toHaveBeenCalled()
    const opts = getWorkingTreeStatus.mock.calls[0][1]
    // ⚠️ 核心断言：没有分支名 ⇒ WorktreeOps 走 v2 合并路径
    expect(opts?.branch).toBeUndefined()
  })

  it("第二次刷新：缓存已有分支名，仍不得透传（否则永远退回 v1）", async () => {
    const {
      manager,
      getWorkingTreeStatus,
    } = makeManager("main")
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    // 第一次：v2 发现分支名并写入缓存
    await scheduler.loadStatus("P1", { mode: "refresh" })
    expect(scheduler.workingTrees.value.P1?.branch).toBe("main")

    // 重置调用记录，观察第二次
    getWorkingTreeStatus.mockClear()
    await scheduler.loadStatus("P1", { mode: "refresh" })

    const opts = getWorkingTreeStatus.mock.calls[0][1]
    // ⚠️ 回归断言：这是 review 发现的缺陷点 —— 修复前此处会是 "main"
    expect(opts?.branch).toBeUndefined()
  })

  it("调用方显式传入分支名：透传（走 v1，调用方已解析故合理）", async () => {
    const {
      manager,
      getWorkingTreeStatus,
    } = makeManager("main")
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.loadStatus("P1", {
      mode: "refresh",
      branch: "feature/x",
    })

    const opts = getWorkingTreeStatus.mock.calls[0][1]
    expect(opts?.branch).toBe("feature/x")
  })

  it("loadWorkingTree 是分支名缓存的唯一写入点：刷新后缓存等于最新分支名", async () => {
    const { manager } = makeManager("main")
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.loadWorkingTree("P1")

    // 直接查缓存（resolveBranch 命中缓存时不再发 git）
    const cached = await scheduler.resolveBranch("P1")
    expect(cached).toBe("main")
    // getBranch 只在缓存未命中时才被调用；此处缓存已由 v2 结果回填，故应为 0 次
    expect(manager.getBranch).not.toHaveBeenCalled()
  })

  it("v2 未产出分支名（空仓库/detached）时不写缓存，后续仍可重试", async () => {
    const { manager } = makeManager("") // 模拟 v2 取不到分支名
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.loadWorkingTree("P1")
    expect(scheduler.workingTrees.value.P1?.branch).toBe("")

    // 缓存为空 ⇒ 后续 resolveBranch 会真正去问 git（可恢复，不会被空串永久污染）
    manager.getBranch.mockResolvedValueOnce("main")
    const branch = await scheduler.resolveBranch("P1")
    expect(branch).toBe("main")
    expect(manager.getBranch).toHaveBeenCalledTimes(1)
  })
})

describe("useProjectQueryScheduler —— clearProject 代际守卫", () => {
  let projects: Ref<GitProject[]>

  beforeEach(() => {
    projects = ref<GitProject[]>([makeProject()])
  })

  it("查询在飞时 clearProject：迟到的 pushStatus 不得回写，且不记新鲜度", async () => {
    const status = deferred<{ branch: string, remotes: Record<string, never>, needsPush: boolean }>()
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(),
      checkPushStatus: vi.fn(() => status.promise),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    const loading = scheduler.loadPushStatus("P1", { branch: "main" })
    scheduler.clearProject("P1")
    status.resolve({ branch: "main", remotes: {}, needsPush: false })
    await loading

    expect(scheduler.pushStatuses.value.P1).toBeUndefined()
    // 过期查询不得标记为「已加载」，否则 ensure 会永久跳过该项目
    expect(scheduler.has("P1", "pushStatus")).toBe(false)
  })

  it("查询在飞时 clearProject：迟到的 workingTree 与分支名都不得回写", async () => {
    const tree = deferred<WorkingTreeInfo>()
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(() => tree.promise),
      checkPushStatus: vi.fn(),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    const loading = scheduler.loadWorkingTree("P1")
    scheduler.clearProject("P1")
    tree.resolve(makeWorkingTree("main"))
    await loading

    expect(scheduler.workingTrees.value.P1).toBeUndefined()
    expect(scheduler.has("P1", "workingTree")).toBe(false)
    // 分支名缓存也不得被过期结果污染：后续解析必须真正问 git
    expect(await scheduler.resolveBranch("P1")).toBe("main")
    expect(manager.getBranch).toHaveBeenCalledTimes(1)
  })
})

describe("useProjectQueryScheduler —— 远程检查失败冷却", () => {
  let projects: Ref<GitProject[]>

  beforeEach(() => {
    projects = ref<GitProject[]>([makeProject()])
  })

  it("标记后窗口内为真，过期后自动失效", async () => {
    vi.useFakeTimers()
    try {
      const scheduler = useProjectQueryScheduler({} as never, projects)
      expect(scheduler.isRemoteCheckCoolingDown("P1", 2000)).toBe(false)
      scheduler.markRemoteCheckFailed("P1")
      expect(scheduler.isRemoteCheckCoolingDown("P1", 2000)).toBe(true)
      await vi.advanceTimersByTimeAsync(2000)
      expect(scheduler.isRemoteCheckCoolingDown("P1", 2000)).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it("成功后清除；clearProject（编辑/删除/导入）也会清除", () => {
    const scheduler = useProjectQueryScheduler({} as never, projects)

    scheduler.markRemoteCheckFailed("P1")
    scheduler.clearRemoteCheckFailure("P1")
    expect(scheduler.isRemoteCheckCoolingDown("P1", 60_000)).toBe(false)

    scheduler.markRemoteCheckFailed("P1")
    scheduler.clearProject("P1")
    expect(scheduler.isRemoteCheckCoolingDown("P1", 60_000)).toBe(false)
  })
})

describe("useProjectQueryScheduler —— refreshRemote", () => {
  let projects: Ref<GitProject[]>

  beforeEach(() => {
    projects = ref<GitProject[]>([makeProject()])
  })

  function makeRemoteManager() {
    const updated = { ...makeProject(), githubRemote: "github" } as GitProject
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(),
      checkPushStatus: vi.fn(async () => ({ branch: "main", remotes: {}, needsPush: false })),
      refreshRemotes: vi.fn(async () => updated),
      fetchAllForProject: vi.fn(async () => ({ fetched: [], errors: [], failures: 0 })),
    }
    return { manager, updated }
  }

  it("刷新后把最新项目快照同步回 projects Ref（卡片远程名不滞后）", async () => {
    const { manager, updated } = makeRemoteManager()
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.refreshRemote("P1")

    // ref 深响应式会把对象包装为 proxy，故比较值而非引用
    expect(projects.value[0]).toEqual(updated)
    expect(projects.value[0].githubRemote).toBe("github")
  })

  it("远程配置未变时不替换 projects 数组（避免后台批量刷新触发全量重渲染）", async () => {
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(),
      checkPushStatus: vi.fn(async () => ({ branch: "main", remotes: {}, needsPush: false })),
      refreshRemotes: vi.fn(async () => ({ ...makeProject() })),
      fetchAllForProject: vi.fn(async () => ({ fetched: [], errors: [], failures: 0 })),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)
    const before = projects.value[0]

    await scheduler.refreshRemote("P1")

    expect(projects.value[0]).toBe(before)
  })

  it("force=true 时忽略缓存分支，重新解析 HEAD", async () => {
    const { manager } = makeRemoteManager()
    const scheduler = useProjectQueryScheduler(manager as any, projects)
    scheduler.setBranch("P1", "cached-old")

    await scheduler.refreshRemote("P1", { force: true })

    expect(manager.getBranch).toHaveBeenCalledTimes(1)
  })

  it("不传 force 时复用缓存分支（省一次 rev-parse）", async () => {
    const { manager } = makeRemoteManager()
    const scheduler = useProjectQueryScheduler(manager as any, projects)
    scheduler.setBranch("P1", "cached-old")

    await scheduler.refreshRemote("P1")

    expect(manager.getBranch).not.toHaveBeenCalled()
  })

  it("force 刷新可穿透非 force 的在飞刷新（手动不被后台探测吞掉）", async () => {
    const gate = deferred<{ fetched: string[], errors: string[], failures: number }>()
    let fetchCalls = 0
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(),
      checkPushStatus: vi.fn(async () => ({ branch: "main", remotes: {}, needsPush: false })),
      refreshRemotes: vi.fn(async () => makeProject()),
      fetchAllForProject: vi.fn(() => {
        fetchCalls++
        return fetchCalls === 1 ? gate.promise : Promise.resolve({ fetched: [], errors: [], failures: 0 })
      }),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    const background = scheduler.refreshRemote("P1")
    const manual = scheduler.refreshRemote("P1", { force: true })
    await manual

    // 未被后台任务复用：重新 fetch 一次，并强制解析分支
    expect(manager.fetchAllForProject).toHaveBeenCalledTimes(2)
    expect(manager.getBranch).toHaveBeenCalledTimes(1)

    gate.resolve({ fetched: [], errors: [], failures: 0 })
    await background
  })

  it("skipRemoteDetection 且已有远程名：不再跑 git remote -v", async () => {
    projects.value = [{ ...makeProject(), githubRemote: "origin" } as GitProject]
    const { manager } = makeRemoteManager()
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.refreshRemote("P1", { skipRemoteDetection: true })

    expect(manager.refreshRemotes).not.toHaveBeenCalled()
    expect(manager.fetchAllForProject).toHaveBeenCalledTimes(1)
  })

  it("skipRemoteDetection 但项目尚无远程名：仍探测一次，保证首次发现", async () => {
    const { manager } = makeRemoteManager()
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.refreshRemote("P1", { skipRemoteDetection: true })

    expect(manager.refreshRemotes).toHaveBeenCalledTimes(1)
  })

  it("单卡非 force 刷新：60s 内不重复探测远程配置，force 仍探测", async () => {
    const { manager } = makeRemoteManager()
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.refreshRemote("P1")
    expect(manager.refreshRemotes).toHaveBeenCalledTimes(1)

    await scheduler.refreshRemote("P1")
    expect(manager.refreshRemotes).toHaveBeenCalledTimes(1)

    await scheduler.refreshRemote("P1", { force: true })
    expect(manager.refreshRemotes).toHaveBeenCalledTimes(2)
  })

  it("无远程项目：TTL 内批量不再反复探测（首轮仍探测以发现新远程）", async () => {
    const { manager } = makeRemoteManager()
    manager.refreshRemotes.mockImplementation(async () => makeProject())
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.refreshRemote("P1", { skipRemoteDetection: true })
    await scheduler.refreshRemote("P1", { skipRemoteDetection: true })

    expect(manager.refreshRemotes).toHaveBeenCalledTimes(1)
  })

  /**
   * 批量「刷新远程」的「成功 N / 失败 M」依赖这个返回值。
   * fetch 失败被 RemoteOps 收进 errors（不抛错），若这里不把失败数带回，
   * 汇总永远是「失败 0」——正是审查发现的「提示撒谎」。
   */
  it("完整刷新把失败的远程数带回给调用方", async () => {
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(),
      checkPushStatus: vi.fn(async () => ({ branch: "main", remotes: {}, needsPush: false })),
      refreshRemotes: vi.fn(async () => makeProject()),
      fetchAllForProject: vi.fn(async () => ({ fetched: ["origin"], errors: ["fatal: timeout"], failures: 1 })),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    const outcome = await scheduler.refreshRemote("P1", { skipRemoteDetection: true })

    expect(outcome).toEqual({ failures: 1, unknown: 0 })
    // 失败也照常重算状态（用现有 refs，不会把旧值当新结果）
    expect(manager.checkPushStatus).toHaveBeenCalledTimes(1)
  })

  /**
   * 批量刷新最常见的结局是「所有项目都没变」。`updated === false` 时跳过 for-each-ref，
   * N 个项目能省 N 次本地进程（本机约 250ms/次）。
   */
  it("非 force 刷新且 fetch 没动任何 ref：跳过状态重算", async () => {
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(),
      checkPushStatus: vi.fn(async () => ({ branch: "main", remotes: {}, needsPush: false })),
      refreshRemotes: vi.fn(async () => makeProject()),
      fetchAllForProject: vi.fn(async () => ({ fetched: ["origin"], errors: [], failures: 0, updated: false })),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    // 先建立一次状态缓存（也是分支缓存）
    await scheduler.loadPushStatus("P1")
    expect(manager.checkPushStatus).toHaveBeenCalledTimes(1)

    await scheduler.refreshRemote("P1", { skipRemoteDetection: true })

    // 没有第二次 for-each-ref
    expect(manager.checkPushStatus).toHaveBeenCalledTimes(1)
  })

  it("force 刷新即使没动 ref 也重算状态（终端里可能换过分支）", async () => {
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(),
      checkPushStatus: vi.fn(async () => ({ branch: "main", remotes: {}, needsPush: false })),
      refreshRemotes: vi.fn(async () => makeProject()),
      fetchAllForProject: vi.fn(async () => ({ fetched: ["origin"], errors: [], failures: 0, updated: false })),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.refreshRemote("P1", { force: true, skipRemoteDetection: true })

    expect(manager.checkPushStatus).toHaveBeenCalledTimes(1)
  })

  it("缓存状态的分支与当前分支不一致：不跳过，照常重算", async () => {
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(),
      checkPushStatus: vi.fn(async () => ({ branch: "main", remotes: {}, needsPush: false })),
      refreshRemotes: vi.fn(async () => makeProject()),
      fetchAllForProject: vi.fn(async () => ({ fetched: ["origin"], errors: [], failures: 0, updated: false })),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    // 状态按 main 算；随后分支缓存变成 dev（模拟终端切分支、监听/轮询还没跟上）
    await scheduler.loadPushStatus("P1")
    scheduler.setBranch("P1", "dev")

    await scheduler.refreshRemote("P1", { skipRemoteDetection: true })

    // 分支对不上时不能把 main 的 ahead/behind 当成 dev 的结果
    expect(manager.checkPushStatus).toHaveBeenCalledTimes(2)
  })
})

describe("useProjectQueryScheduler —— 单平台刷新（remotes）", () => {
  let projects: Ref<GitProject[]>

  beforeEach(() => {
    projects = ref<GitProject[]>([makeProject()])
  })

  function makePlatformManager(
    fetchImpl?: (id?: string, opts?: any) => Promise<{ fetched: string[], errors: string[], failures: number }>,
  ) {
    return {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(),
      checkPushStatus: vi.fn(async () => ({ branch: "main", remotes: {}, needsPush: false })),
      refreshRemotes: vi.fn(async () => makeProject()),
      // 成功时把请求的远程名回填到 fetched：单平台分支据此区分「真的刷了」与「名字不存在」
      fetchAllForProject: vi.fn(fetchImpl ?? (async (_id?: string, opts?: any) => ({ fetched: opts?.remotes ?? [], errors: [], failures: 0 }))),
    }
  }

  /** 让所有已排队的微任务跑完（用于「此刻不应发生某事」的断言） */
  const flushMacrotask = () => new Promise<void>((resolve) => { setTimeout(resolve, 0) })

  it("只 fetch 指定远程；不跑 git remote -v，fetch 后重算状态", async () => {
    const manager = makePlatformManager()
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.refreshRemote("P1", { force: true, remotes: ["origin"] })

    expect(manager.fetchAllForProject).toHaveBeenCalledTimes(1)
    expect(manager.fetchAllForProject.mock.calls[0][1]).toMatchObject({ remotes: ["origin"] })
    // 远程名来自卡片当前映射：单平台刷新不做配置重探测（那是整卡刷新的职责）
    expect(manager.refreshRemotes).not.toHaveBeenCalled()
    // fetch 完仍要重算整个项目（纯本地比对，按远程分别算，不会串味）
    expect(manager.checkPushStatus).toHaveBeenCalledTimes(1)
  })

  it("空数组按「未指定」处理：仍走全量刷新", async () => {
    const manager = makePlatformManager()
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.refreshRemote("P1", { remotes: [] })

    expect(manager.fetchAllForProject).toHaveBeenCalledTimes(1)
    expect(manager.fetchAllForProject.mock.calls[0][1]?.remotes).toBeUndefined()
  })

  it("单平台刷新不写 remoteRefresh 新鲜度（否则后台检查会跳过其余平台）", async () => {
    const manager = makePlatformManager()
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.refreshRemote("P1", { remotes: ["origin"] })
    expect(scheduler.isFresh("P1", "remoteRefresh", 60_000)).toBe(false)

    // 对照：全量刷新会写新鲜度
    await scheduler.refreshRemote("P1")
    expect(scheduler.isFresh("P1", "remoteRefresh", 60_000)).toBe(true)
  })

  it("同一平台连点只发一次 fetch", async () => {
    const gate = deferred<void>()
    let calls = 0
    const manager = makePlatformManager(async (_id?: string, opts?: any) => {
      calls++
      await gate.promise
      return { fetched: opts?.remotes ?? [], errors: [], failures: 0 }
    })
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    const first = scheduler.refreshRemote("P1", { remotes: ["origin"] })
    const second = scheduler.refreshRemote("P1", { remotes: ["origin"] })
    gate.resolve()
    await Promise.all([first, second])

    expect(calls).toBe(1)
  })

  it("不同平台串行执行（并发 fetch 会撞 FETCH_HEAD 锁）", async () => {
    const order: string[] = []
    const gate = deferred<void>()
    const manager = makePlatformManager(async (_id?: string, opts?: any) => {
      const name = opts?.remotes?.[0] ?? "all"
      order.push(`start:${name}`)
      if (name === "origin") await gate.promise
      order.push(`end:${name}`)
      return { fetched: opts?.remotes ?? [], errors: [], failures: 0 }
    })
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    const a = scheduler.refreshRemote("P1", { remotes: ["origin"] })
    const b = scheduler.refreshRemote("P1", { remotes: ["mirror"] })
    await vi.waitFor(() => expect(order).toEqual(["start:origin"]))
    // 第一个还没收尾：第二个必须仍排队，不得并发起第二笔 fetch
    expect(order).toEqual(["start:origin"])

    gate.resolve()
    await Promise.all([a, b])
    expect(order).toEqual(["start:origin", "end:origin", "start:mirror", "end:mirror"])
  })

  it("全量刷新会等在跑的单平台刷新收尾后再 fetch", async () => {
    const order: string[] = []
    const gate = deferred<void>()
    const manager = makePlatformManager(async (_id?: string, opts?: any) => {
      const name = opts?.remotes?.[0] ?? "all"
      order.push(`start:${name}`)
      if (name === "origin") await gate.promise
      order.push(`end:${name}`)
      return { fetched: opts?.remotes ?? [], errors: [], failures: 0 }
    })
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    const platform = scheduler.refreshRemote("P1", { remotes: ["origin"] })
    await vi.waitFor(() => expect(order).toEqual(["start:origin"]))

    const full = scheduler.refreshRemote("P1")
    await flushMacrotask()
    // 单平台刷新没结束前，全量刷新不得并发写 refs
    expect(order).toEqual(["start:origin"])

    gate.resolve()
    await Promise.all([platform, full])
    expect(order).toEqual(["start:origin", "end:origin", "start:all", "end:all"])
  })

  it("全量刷新在飞时发起的单平台刷新，等它收尾后才 fetch", async () => {
    const order: string[] = []
    const gate = deferred<void>()
    const manager = makePlatformManager(async (_id?: string, opts?: any) => {
      const name = opts?.remotes?.[0] ?? "all"
      order.push(`start:${name}`)
      if (name === "all") await gate.promise
      order.push(`end:${name}`)
      return { fetched: opts?.remotes ?? [], errors: [], failures: 0 }
    })
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    const full = scheduler.refreshRemote("P1")
    await vi.waitFor(() => expect(order).toEqual(["start:all"]))

    const platform = scheduler.refreshRemote("P1", { remotes: ["origin"] })
    await flushMacrotask()
    expect(order).toEqual(["start:all"])

    gate.resolve()
    await Promise.all([full, platform])
    expect(order).toEqual(["start:all", "end:all", "start:origin", "end:origin"])
  })

  /**
   * 单平台刷新是用户点出来的显式动作：fetch 失败必须让调用方拿到错误，
   * 否则界面既不报错也不成功（用户看到的就是「点了没反应」）。
   * 首条错误通常是路径回退告警，要抛最后一条（git 的真实报错）。
   */
  it("fetch 失败时把真实错误抛给调用方，且仍先重算一次状态", async () => {
    const manager = makePlatformManager(async () => ({
      fetched: [],
      errors: ["项目路径已回退到可用来源", "fatal: unable to access 'https://example.com/x.git/': timeout"],
      failures: 1,
    }))
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await expect(scheduler.refreshRemote("P1", { remotes: ["origin"] }))
      .rejects.toThrow("fatal: unable to access")

    // 失败前仍用现有 refs 重算了一次状态（本地比对，不会被误当成成功）
    expect(manager.checkPushStatus).toHaveBeenCalledTimes(1)
  })

  it("远程名未配置时抛错，不假装刷新成功", async () => {
    const manager = makePlatformManager(async () => ({ fetched: [], errors: [], failures: 0 }))
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await expect(scheduler.refreshRemote("P1", { remotes: ["origin"] }))
      .rejects.toThrow("未找到远程 origin")
  })
})

describe("useProjectQueryScheduler —— 并发顺序守卫（run token）", () => {
  let projects: Ref<GitProject[]>

  beforeEach(() => {
    projects = ref<GitProject[]>([makeProject()])
  })

  it("旧非 force 的 pushStatus 晚到不得覆盖新 force 结果", async () => {
    const stale = deferred<PushStatusInfo>()
    const fresh: PushStatusInfo = {
      branch: "main",
      remotes: { github: { ahead: 2, behind: 0, noUpstream: false } },
      needsPush: true,
    }
    let calls = 0
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(),
      checkPushStatus: vi.fn(() => {
        calls++
        return calls === 1
          ? stale.promise
          : Promise.resolve(fresh)
      }),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    // 非 force 查询先起飞；force 穿透并先完成
    const oldLoad = scheduler.loadPushStatus("P1", { branch: "main" })
    const forceLoad = scheduler.loadPushStatus("P1", { branch: "main", force: true })
    await forceLoad
    expect(scheduler.pushStatuses.value.P1).toEqual(fresh)

    // 旧查询现在才完成：必须被 run token 丢弃
    stale.resolve({
      branch: "main",
      remotes: { github: { ahead: 0, behind: 0, noUpstream: false } },
      needsPush: false,
    })
    await oldLoad
    expect(scheduler.pushStatuses.value.P1).toEqual(fresh)
  })

  it("被 force 取代的 refresh 在 fetch 后不得再重查状态", async () => {
    const gate = deferred<{ fetched: string[], errors: string[], failures: number }>()
    let fetchCalls = 0
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(),
      checkPushStatus: vi.fn(async () => ({ branch: "main", remotes: {}, needsPush: false })),
      refreshRemotes: vi.fn(async () => makeProject()),
      fetchAllForProject: vi.fn(() => {
        fetchCalls++
        return fetchCalls === 1 ? gate.promise : Promise.resolve({ fetched: [], errors: [], failures: 0 })
      }),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    const background = scheduler.refreshRemote("P1")
    const manual = scheduler.refreshRemote("P1", { force: true })
    await manual
    // 只有手动刷新触发了状态重查
    expect(manager.checkPushStatus).toHaveBeenCalledTimes(1)

    gate.resolve({ fetched: [], errors: [], failures: 0 })
    await background
    // 被取代的后台刷新不得派生迟到的状态查询
    expect(manager.checkPushStatus).toHaveBeenCalledTimes(1)
  })

  it("旧的非 force 分支解析晚到不得覆盖新 force 分支缓存", async () => {
    const oldBranch = deferred<string>()
    let calls = 0
    const manager = {
      getBranch: vi.fn(() => {
        calls++
        return calls === 1 ? oldBranch.promise : Promise.resolve("new-branch")
      }),
      getWorkingTreeStatus: vi.fn(),
      checkPushStatus: vi.fn(),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    const oldResolve = scheduler.resolveBranch("P1")
    expect(await scheduler.resolveBranch("P1", { force: true })).toBe("new-branch")

    oldBranch.resolve("old-branch")
    expect(await oldResolve).toBe("old-branch")

    // 缓存必须保留 force 结果，不得再发 git
    manager.getBranch.mockClear()
    expect(await scheduler.resolveBranch("P1")).toBe("new-branch")
    expect(manager.getBranch).not.toHaveBeenCalled()
  })
})

describe("useProjectQueryScheduler —— 后台单分支检查（branchOnly / signal）", () => {
  let projects: Ref<GitProject[]>

  beforeEach(() => {
    projects = ref<GitProject[]>([{ ...makeProject(), githubRemote: "origin" } as GitProject])
  })

  function makeBranchOnlyManager() {
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(),
      checkPushStatus: vi.fn(async () => ({ branch: "main", remotes: {}, needsPush: false })),
      refreshRemotes: vi.fn(async () => makeProject()),
      fetchCurrentBranchForProject: vi.fn(async (_id?: string, _opts?: any) => ({ failures: 0, unknown: 0 })),
    }
    return { manager }
  }

  it("branchOnly 路径把 signal / 短超时转发给 fetchCurrentBranchForProject", async () => {
    const { manager } = makeBranchOnlyManager()
    const scheduler = useProjectQueryScheduler(manager as any, projects)
    const controller = new AbortController()

    const outcome = await scheduler.refreshRemote("P1", {
      branchOnly: true,
      skipRemoteDetection: true,
      timeoutMs: 20000,
      signal: controller.signal,
    })

    const passed = manager.fetchCurrentBranchForProject.mock.calls[0]?.[1]
    expect(passed).toMatchObject({ timeoutMs: 20000 })
    // 后台任务用自己的组合控制器，外部 signal 中止会联动到它
    expect(passed?.signal).toBeInstanceOf(AbortSignal)
    expect(passed?.signal?.aborted).toBe(false)
    expect(outcome).toEqual({ failures: 0, unknown: 0 })
  })

  it("branchOnly：缓存命中时把已知分支传给 fetchCurrentBranchForProject（省一次 rev-parse）", async () => {
    const { manager } = makeBranchOnlyManager()
    const scheduler = useProjectQueryScheduler(manager as any, projects)
    scheduler.setBranch("P1", "cached-branch")

    await scheduler.refreshRemote("P1", { branchOnly: true, skipRemoteDetection: true })

    expect(manager.fetchCurrentBranchForProject).toHaveBeenCalledWith("P1", expect.objectContaining({
      branch: "cached-branch",
    }))
  })

  it("全量刷新先等后台单分支任务收尾，不把它当成一次完整刷新", async () => {
    const gate = deferred<{ failures: number, unknown: number }>()
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(),
      checkPushStatus: vi.fn(async () => ({ branch: "main", remotes: {}, needsPush: false })),
      refreshRemotes: vi.fn(async () => makeProject()),
      fetchCurrentBranchForProject: vi.fn(() => gate.promise),
      fetchAllForProject: vi.fn(async () => ({ fetched: [], errors: [], failures: 0 })),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    const branchOnly = scheduler.refreshRemote("P1", { branchOnly: true, skipRemoteDetection: true })
    await Promise.resolve()
    const full = scheduler.refreshRemote("P1", { skipRemoteDetection: true })
    await Promise.resolve()

    // 分支任务还没结束：全量刷新必须等，不能直接 join（否则只刷当前分支）
    expect(manager.fetchAllForProject).not.toHaveBeenCalled()

    gate.resolve({ failures: 0, unknown: 0 })
    await branchOnly
    await full
    expect(manager.fetchAllForProject).toHaveBeenCalledTimes(1)
  })

  it("fetch 完成后 signal 已中止：抛错且不写新鲜度（下次仍会重试）", async () => {
    const controller = new AbortController()
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(),
      checkPushStatus: vi.fn(),
      refreshRemotes: vi.fn(async () => makeProject()),
      // 模拟「fetch 期间被取消」：命令抛错前 signal 已置位
      fetchCurrentBranchForProject: vi.fn(async () => {
        controller.abort()
        return { failures: 0, unknown: 0 }
      }),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await expect(scheduler.refreshRemote("P1", {
      skipRemoteDetection: true,
      branchOnly: true,
      signal: controller.signal,
    })).rejects.toThrow("操作已取消")

    // 中止的一轮不得把项目标成「刚查过」，否则 5 分钟内不会补查
    expect(scheduler.isFresh("P1", "remoteRefresh", 5 * 60 * 1000)).toBe(false)
    // 也不得派生 fetch 后的状态重查
    expect(manager.checkPushStatus).not.toHaveBeenCalled()
  })

  it("正常完成写新鲜度；clearProject 后失效", async () => {
    const { manager } = makeBranchOnlyManager()
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.refreshRemote("P1", { branchOnly: true, skipRemoteDetection: true })
    expect(scheduler.isFresh("P1", "remoteRefresh", 5 * 60 * 1000)).toBe(true)

    scheduler.clearProject("P1")
    expect(scheduler.isFresh("P1", "remoteRefresh", 5 * 60 * 1000)).toBe(false)
  })

  it("部分远程失败不写新鲜度：失败冷却结束后后台仍能再次重试", async () => {
    const manager = {
      ...makeBranchOnlyManager().manager,
      fetchCurrentBranchForProject: vi.fn(async () => ({ failures: 1, unknown: 0, updated: false })),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    const outcome = await scheduler.refreshRemote("P1", { branchOnly: true, skipRemoteDetection: true })

    expect(outcome).toEqual({ failures: 1, unknown: 0 })
    // 失败不是「已检查」：否则下一次进入会在 5 分钟 TTL 内直接跳过，冷却永远等不到
    expect(scheduler.isFresh("P1", "remoteRefresh", 5 * 60 * 1000)).toBe(false)
  })

  it("branchOnly 未动任何 ref 且缓存分支一致：跳过 fetch 后的状态重算", async () => {
    const fetch = vi.fn(async () => ({ failures: 0, unknown: 0, updated: false }))
    const manager = {
      ...makeBranchOnlyManager().manager,
      fetchCurrentBranchForProject: fetch,
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    scheduler.setBranch("P1", "main")
    await scheduler.loadPushStatus("P1", { branch: "main" })
    expect(manager.checkPushStatus).toHaveBeenCalledTimes(1)

    await scheduler.refreshRemote("P1", { branchOnly: true, skipRemoteDetection: true })

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(manager.checkPushStatus).toHaveBeenCalledTimes(1)
  })

  it("branchOnly 更新了 ref 或缓存分支对不上：照常重算状态", async () => {
    const fetch = vi.fn(async () => ({ failures: 0, unknown: 0, updated: true }))
    const manager = {
      ...makeBranchOnlyManager().manager,
      fetchCurrentBranchForProject: fetch,
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    scheduler.setBranch("P1", "main")
    await scheduler.loadPushStatus("P1", { branch: "main" })
    await scheduler.refreshRemote("P1", { branchOnly: true, skipRemoteDetection: true })
    expect(manager.checkPushStatus).toHaveBeenCalledTimes(2)

    fetch.mockResolvedValue({ failures: 0, unknown: 0, updated: false })
    scheduler.setBranch("P1", "dev")
    await scheduler.refreshRemote("P1", { branchOnly: true, skipRemoteDetection: true })
    // 缓存状态仍是按 main 算的，不能当成 dev 的结果
    expect(manager.checkPushStatus).toHaveBeenCalledTimes(3)
  })

  it("每远程新鲜度：只补查过期远程，单平台刷新只标记该远程", async () => {
    projects.value = [{ ...makeProject(), githubRemote: "gh", giteeRemote: "ge" } as GitProject]
    const manager = {
      ...makeBranchOnlyManager().manager,
      fetchAllForProject: vi.fn(async (_id?: string, opts?: any) => ({
        fetched: opts?.remotes ?? [],
        errors: [],
        failures: 0,
        errorEntries: [],
      })),
      fetchCurrentBranchForProject: vi.fn(async (_id?: string, opts?: any) => ({
        failures: 0,
        unknown: 0,
        updated: false,
        remoteOutcomes: (opts?.remotes ?? []).map((name: string) => ({ name, status: "ok" as const })),
      })),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.refreshRemote("P1", { remotes: ["gh"] })
    expect(scheduler.isRemoteFresh("P1", "gh", 60_000)).toBe(true)
    expect(scheduler.isRemoteFresh("P1", "ge", 60_000)).toBe(false)
    // 只刷一个平台不代表整个项目新鲜
    expect(scheduler.isFresh("P1", "remoteRefresh", 60_000)).toBe(false)

    await scheduler.refreshRemote("P1", { branchOnly: true, skipRemoteDetection: true, remotes: ["ge"] })
    expect(scheduler.isRemoteFresh("P1", "ge", 60_000)).toBe(true)
    expect(scheduler.isFresh("P1", "remoteRefresh", 60_000)).toBe(true)
  })

  it("每远程失败：失败远程不新鲜且只冷却它，同项目健康远程仍新鲜", async () => {
    projects.value = [{ ...makeProject(), githubRemote: "gh", giteeRemote: "ge" } as GitProject]
    const manager = {
      ...makeBranchOnlyManager().manager,
      fetchCurrentBranchForProject: vi.fn(async () => ({
        failures: 1,
        unknown: 0,
        updated: false,
        remoteOutcomes: [
          { name: "gh", status: "failed" as const },
          { name: "ge", status: "ok" as const },
        ],
      })),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.refreshRemote("P1", { branchOnly: true, skipRemoteDetection: true })

    expect(scheduler.isRemoteFresh("P1", "gh", 60_000)).toBe(false)
    expect(scheduler.isRemoteFresh("P1", "ge", 60_000)).toBe(true)
    expect(scheduler.isFresh("P1", "remoteRefresh", 60_000)).toBe(false)
    expect(scheduler.isRemoteCheckCoolingDown("P1", 120_000, "gh")).toBe(true)
    expect(scheduler.isRemoteCheckCoolingDown("P1", 120_000, "ge")).toBe(false)
  })

  it("手动刷新抢占后台单分支 fetch：中止并等其收尾，只发一轮完整 fetch", async () => {
    let capturedSignal: AbortSignal | undefined
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(),
      checkPushStatus: vi.fn(async () => ({ branch: "main", remotes: {}, needsPush: false })),
      refreshRemotes: vi.fn(async () => makeProject()),
      fetchAllForProject: vi.fn(async () => ({ fetched: ["origin"], errors: [], failures: 0, errorEntries: [] })),
      fetchCurrentBranchForProject: vi.fn((_id: string, opts?: { signal?: AbortSignal }) => {
        capturedSignal = opts?.signal
        return new Promise<never>((_, reject) => {
          opts?.signal?.addEventListener("abort", () => reject(new Error("操作已取消")), { once: true })
        })
      }),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    const background = scheduler.refreshRemote("P1", { branchOnly: true, skipRemoteDetection: true })
    await Promise.resolve()
    await scheduler.refreshRemote("P1", { force: true, skipRemoteDetection: true })

    expect(capturedSignal?.aborted).toBe(true)
    expect(manager.fetchAllForProject).toHaveBeenCalledTimes(1)
    await expect(background).resolves.toMatchObject({ superseded: true })
  })
})

// P1-5：无变化轮次不得替换状态对象
//
// 后台探测每轮都会重查，但仓库没变时「写入新对象」会让所有按引用判变化的消费者白跑：
//   · 每张卡 watch(workingTrees[id]) → diffTreeVersion++ → 单文件 diff 缓存整体过期；
//   · useGitStats 的 projectStats 聚合 computed 反复求值；
//   · 表现为「刷新时界面抖」，而进程数其实没增加。
describe("useProjectQueryScheduler —— 无变化轮次不替换状态对象", () => {
  let projects: Ref<GitProject[]>

  beforeEach(() => {
    projects = ref<GitProject[]>([makeProject()])
  })

  it("两次相同的工作区状态：对象引用保持不变，但查询代数递增", async () => {
    const { manager } = makeManager("main")
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.loadWorkingTree("P1", { force: true })
    const first = scheduler.workingTrees.value.P1
    expect(first).toBeDefined()
    const epoch1 = scheduler.workingTreeEpoch.value.P1

    await scheduler.loadWorkingTree("P1", { force: true })
    const second = scheduler.workingTrees.value.P1

    // 引用未变（不触发下游重算）
    expect(second).toBe(first)
    // 但「查过一次」的信号必须推进：同一文件被再改一次时快照相同、diff 内容已变
    expect(scheduler.workingTreeEpoch.value.P1).toBe(epoch1 + 1)
  })

  it("工作区状态变化（新增文件）：替换对象引用", async () => {
    let dirty = false
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(async () => ({
        branch: "main",
        files: dirty
          ? [{
              path: "a.ts",
              status: "modified",
              staged: false,
            }]
          : [],
        stagedCount: 0,
        unstagedCount: dirty ? 1 : 0,
        untrackedCount: 0,
        hasChanges: dirty,
      })),
      checkPushStatus: vi.fn(async () => ({
        branch: "main",
        remotes: {},
        needsPush: false,
      })),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.loadWorkingTree("P1", { force: true })
    const first = scheduler.workingTrees.value.P1
    dirty = true
    await scheduler.loadWorkingTree("P1", { force: true })
    expect(scheduler.workingTrees.value.P1).not.toBe(first)
    expect(scheduler.workingTrees.value.P1?.fileCount).toBe(1)
  })

  it("两次相同的推送状态：对象引用保持不变", async () => {
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(async () => makeWorkingTree("main")),
      checkPushStatus: vi.fn(async () => ({
        branch: "main",
        remotes: {
          github: {
            ahead: 0,
            behind: 0,
            noUpstream: false,
          },
        },
        needsPush: false,
      })),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.loadPushStatus("P1", { force: true })
    const first = scheduler.pushStatuses.value.P1
    await scheduler.loadPushStatus("P1", { force: true })
    expect(scheduler.pushStatuses.value.P1).toBe(first)
  })

  it("推送状态变化（ahead 从 0 变 1）：替换对象引用", async () => {
    let ahead = 0
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(async () => makeWorkingTree("main")),
      checkPushStatus: vi.fn(async () => ({
        branch: "main",
        remotes: {
          github: {
            ahead,
            behind: 0,
            noUpstream: false,
          },
        },
        needsPush: ahead > 0,
      })),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.loadPushStatus("P1", { force: true })
    const first = scheduler.pushStatuses.value.P1
    ahead = 1
    await scheduler.loadPushStatus("P1", { force: true })
    expect(scheduler.pushStatuses.value.P1).not.toBe(first)
    expect(scheduler.pushStatuses.value.P1?.needsPush).toBe(true)
  })
})

// 阶段 2：摘要（折叠卡片/统计）与详情（展开后的完整文件清单）分缓存保留。
// 折叠卡片只写固定字段摘要，不把 files 数组常驻响应式缓存；展开时才登记详情兴趣。
describe("useProjectQueryScheduler —— 摘要/明细分缓存", () => {
  let projects: Ref<GitProject[]>

  beforeEach(() => {
    projects = ref<GitProject[]>([makeProject()])
  })

  it("摘要加载不保留文件明细：workingTrees 只有轻量摘要", async () => {
    const { manager } = makeManager("main")
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.loadWorkingTree("P1", { force: true })

    expect(scheduler.workingTrees.value.P1).toEqual({
      branch: "main",
      fileCount: 0,
      stagedCount: 0,
      unstagedCount: 0,
      untrackedCount: 0,
      hasChanges: false,
      hasConflicts: false,
    })
    expect(scheduler.workingTreeDetails.value.P1).toBeUndefined()
  })

  it("ensureWorkingTreeDetails 保留完整明细；release 后释放且后续摘要刷新不再留存", async () => {
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(async () => ({
        branch: "main",
        files: [{ path: "a.ts", status: "modified", staged: false }],
        stagedCount: 0,
        unstagedCount: 1,
        untrackedCount: 0,
        hasChanges: true,
      })),
      checkPushStatus: vi.fn(async () => ({ branch: "main", remotes: {}, needsPush: false })),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.ensureWorkingTreeDetails("P1")
    expect(scheduler.workingTreeDetails.value.P1?.files).toHaveLength(1)
    expect(scheduler.workingTrees.value.P1?.fileCount).toBe(1)

    scheduler.releaseWorkingTreeDetails("P1")
    expect(scheduler.workingTreeDetails.value.P1).toBeUndefined()
    // 摘要仍在（折叠卡片数量徽标不受影响）
    expect(scheduler.workingTrees.value.P1?.fileCount).toBe(1)

    // 释放后再次摘要刷新：只更新摘要，不重新保留文件数组
    await scheduler.loadWorkingTree("P1", { force: true })
    expect(scheduler.workingTrees.value.P1?.fileCount).toBe(1)
    expect(scheduler.workingTreeDetails.value.P1).toBeUndefined()
  })

  it("摘要查询的最近快照供展开同步复用；收起后再展开也不重复查 git", async () => {
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(async () => ({
        branch: "main",
        files: [
          { path: "a.ts", status: "modified", staged: false },
          { path: "b.ts", status: "untracked", staged: false },
        ],
        stagedCount: 0,
        unstagedCount: 1,
        untrackedCount: 1,
        hasChanges: true,
      })),
      checkPushStatus: vi.fn(async () => ({ branch: "main", remotes: {}, needsPush: false })),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    // 折叠态摘要轮询：只写摘要，但最近完整快照可复用
    await scheduler.loadWorkingTree("P1", { force: true })
    expect(scheduler.workingTreeDetails.value.P1).toBeUndefined()
    expect(manager.getWorkingTreeStatus).toHaveBeenCalledTimes(1)

    // 展开：同步从快照恢复文件明细，不再等一次 git status
    await scheduler.ensureWorkingTreeDetails("P1")
    expect(scheduler.workingTreeDetails.value.P1?.files).toHaveLength(2)
    expect(manager.getWorkingTreeStatus).toHaveBeenCalledTimes(1)

    // 收起释放响应式明细 → 留快照；再展开仍零查询恢复
    scheduler.releaseWorkingTreeDetails("P1")
    expect(scheduler.workingTreeDetails.value.P1).toBeUndefined()
    await scheduler.ensureWorkingTreeDetails("P1")
    expect(scheduler.workingTreeDetails.value.P1?.files).toHaveLength(2)
    expect(manager.getWorkingTreeStatus).toHaveBeenCalledTimes(1)
  })

  it("摘要查询在飞时登记详情兴趣：共享同一次 git 查询并在结果落地时保留明细", async () => {
    const tree = deferred<WorkingTreeInfo>()
    const getWorkingTreeStatus = vi.fn(() => tree.promise)
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus,
      checkPushStatus: vi.fn(async () => ({ branch: "main", remotes: {}, needsPush: false })),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    const summaryLoad = scheduler.loadWorkingTree("P1", { force: true })
    const detailLoad = scheduler.ensureWorkingTreeDetails("P1")
    expect(getWorkingTreeStatus).toHaveBeenCalledTimes(1)

    tree.resolve({
      branch: "main",
      files: [{ path: "a.ts", status: "modified", staged: false }],
      stagedCount: 0,
      unstagedCount: 1,
      untrackedCount: 0,
      hasChanges: true,
    })
    await Promise.all([summaryLoad, detailLoad])

    expect(getWorkingTreeStatus).toHaveBeenCalledTimes(1)
    expect(scheduler.workingTreeDetails.value.P1?.files).toHaveLength(1)
    expect(scheduler.workingTrees.value.P1?.fileCount).toBe(1)
  })

  it("clearProject 同时清理摘要与文件明细", async () => {
    const { manager } = makeManager("main")
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.ensureWorkingTreeDetails("P1")
    expect(scheduler.workingTreeDetails.value.P1).toBeDefined()
    scheduler.clearProject("P1")
    expect(scheduler.workingTrees.value.P1).toBeUndefined()
    expect(scheduler.workingTreeDetails.value.P1).toBeUndefined()
  })

  it("已展开卡片经历 clearProject 后，下一次摘要刷新仍保留完整文件明细", async () => {
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(async () => ({
        branch: "main",
        files: [{ path: "a.ts", status: "modified", staged: false }],
        stagedCount: 0,
        unstagedCount: 1,
        untrackedCount: 0,
        hasChanges: true,
      })),
      checkPushStatus: vi.fn(async () => ({ branch: "main", remotes: {}, needsPush: false })),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await scheduler.ensureWorkingTreeDetails("P1")
    scheduler.clearProject("P1")
    await scheduler.loadWorkingTree("P1", { force: true })

    expect(scheduler.workingTrees.value.P1?.fileCount).toBe(1)
    expect(scheduler.workingTreeDetails.value.P1?.files).toHaveLength(1)

    // 收起/卸载才释放兴趣：之后的摘要刷新不再保留文件数组。
    scheduler.releaseWorkingTreeDetails("P1")
    await scheduler.loadWorkingTree("P1", { force: true })
    expect(scheduler.workingTreeDetails.value.P1).toBeUndefined()
  })
})

// 写代数（markWrite）：跨写操作的旧查询
//
// 背景：写后刷新（暂存 / 丢弃 / 提交 / 切分支 / stash）一旦命中单飞，会复用「写之前发起」
// 的在飞查询。它带回的是写前快照，而 isLatest() 只识别「更新的同域查询」，识别不了
// 「跨写操作的旧查询」—— 旧快照被写回缓存后，卡片继续显示已被丢弃的变更（点开差异却是空的），
// 直到手动刷新才恢复。markWrite 让写后查询必然另起一笔，且旧结果晚到也写不进去。
describe("useProjectQueryScheduler —— 写代数（markWrite）", () => {
  let projects: Ref<GitProject[]>

  beforeEach(() => {
    projects = ref<GitProject[]>([makeProject()])
  })

  /** 写之前取到的脏快照（迟到的旧结果） */
  function dirtyTree(): WorkingTreeInfo {
    return {
      branch: "main",
      files: [{
        path: "a.ts",
        status: "modified",
        staged: false,
      }],
      stagedCount: 0,
      unstagedCount: 1,
      untrackedCount: 0,
      hasChanges: true,
    }
  }

  it("写后 force 刷新不复用写之前的在飞查询，旧结果晚到也不覆盖", async () => {
    const gate = deferred<WorkingTreeInfo>()
    let calls = 0
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(() => {
        calls++
        return calls === 1 ? gate.promise : Promise.resolve(makeWorkingTree("main"))
      }),
      checkPushStatus: vi.fn(),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    // 写之前发起（force：模拟另一处手动刷新正在飞）
    const beforeWrite = scheduler.loadWorkingTree("P1", { force: true })
    scheduler.markWrite("P1")
    await scheduler.loadWorkingTree("P1", { force: true })

    // 未被复用：写后刷新真正发起了新查询，且落的是写后结果
    expect(manager.getWorkingTreeStatus).toHaveBeenCalledTimes(2)
    expect(scheduler.workingTrees.value.P1?.hasChanges).toBe(false)

    // 写前的旧结果现在才到：不得覆盖写后结果
    gate.resolve(dirtyTree())
    await beforeWrite
    expect(scheduler.workingTrees.value.P1?.hasChanges).toBe(false)
  })

  it("写后非 force 刷新同样穿过写之前的在飞查询", async () => {
    const gate = deferred<WorkingTreeInfo>()
    let calls = 0
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(() => {
        calls++
        return calls === 1 ? gate.promise : Promise.resolve(makeWorkingTree("main"))
      }),
      checkPushStatus: vi.fn(),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    const beforeWrite = scheduler.loadWorkingTree("P1")
    scheduler.markWrite("P1")
    await scheduler.loadWorkingTree("P1")

    expect(manager.getWorkingTreeStatus).toHaveBeenCalledTimes(2)

    gate.resolve(dirtyTree())
    await beforeWrite
    expect(scheduler.workingTrees.value.P1?.hasChanges).toBe(false)
  })
})

describe("useProjectQueryScheduler —— 仓库事实版本账本", () => {
  it("版本可被多个读取方读取，不会像脏集一样被消费掉", () => {
    const projects = ref<GitProject[]>([makeProject()])
    const scheduler = useProjectQueryScheduler({} as any, projects)

    scheduler.recordRepoChange("P1", ["history", "objects"])
    const firstRead = scheduler.revisionOf("P1", "history")
    const secondRead = scheduler.revisionOf("P1", "history")

    expect(firstRead).toBe(1)
    expect(secondRead).toBe(firstRead)
    expect(scheduler.revisionOf("P1", "objects")).toBe(1)
    expect(scheduler.revisionOf("P1", "remoteRefs")).toBe(0)
    scheduler.invalidate("P1", "log")
    scheduler.consumeDirty("P1")
    expect(scheduler.revisionOf("P1", "history")).toBe(2)
  })

  it("markWrite 只推进 workspace；log 脏信号推进 history；clearProject 推进 config", () => {
    const projects = ref<GitProject[]>([makeProject()])
    const scheduler = useProjectQueryScheduler({} as any, projects)

    scheduler.markWrite("P1")
    expect(scheduler.revisionOf("P1", "workspace")).toBe(1)
    expect(scheduler.revisionOf("P1", "history")).toBe(0)

    scheduler.invalidate("P1", "log", "logStats")
    expect(scheduler.revisionOf("P1", "history")).toBe(1)
    expect(scheduler.revisionOf("P1", "workspace")).toBe(1)

    scheduler.invalidate("P1", "workingTree")
    expect(scheduler.revisionOf("P1", "workspace")).toBe(2)

    scheduler.clearProject("P1")
    expect(scheduler.revisionOf("P1", "config")).toBe(1)
  })

  it("详细刷新返回逐远程错误并只在引用更新时发布 remoteRefs", async () => {
    const projects = ref<GitProject[]>([makeProject()])
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(),
      checkPushStatus: vi.fn(async () => ({ branch: "main", remotes: {}, needsPush: false })),
      refreshRemotes: vi.fn(async () => makeProject()),
      fetchAllForProject: vi.fn(async () => ({
        fetched: ["origin"],
        errors: ["origin: rejected"],
        failures: 1,
        updated: true,
      })),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    const detail = await scheduler.refreshRemoteDetailed("P1", {
      force: true,
      skipRemoteDetection: true,
    })

    expect(detail).toEqual({
      failures: 1,
      unknown: 0,
      errors: ["origin: rejected"],
      fetchErrors: [],
      fetched: ["origin"],
      updated: true,
    })
    expect(scheduler.revisionOf("P1", "remoteRefs")).toBe(1)
    expect(scheduler.revisionOf("P1", "history")).toBe(0)
  })

  it("兼容摘要接口不暴露明细字段，单平台刷新成功仍返回 null", async () => {
    const projects = ref<GitProject[]>([makeProject()])
    const manager = {
      getBranch: vi.fn(async () => "main"),
      getWorkingTreeStatus: vi.fn(),
      checkPushStatus: vi.fn(async () => ({ branch: "main", remotes: {}, needsPush: false })),
      refreshRemotes: vi.fn(async () => makeProject()),
      fetchAllForProject: vi.fn(async () => ({
        fetched: ["origin"],
        errors: [],
        failures: 0,
        updated: false,
      })),
    }
    const scheduler = useProjectQueryScheduler(manager as any, projects)

    await expect(scheduler.refreshRemote("P1", { skipRemoteDetection: true }))
      .resolves.toEqual({ failures: 0, unknown: 0 })
    await expect(scheduler.refreshRemote("P1", {
      force: true,
      remotes: ["origin"],
    })).resolves.toBeNull()
    expect(scheduler.revisionOf("P1", "remoteRefs")).toBe(0)
  })
})
