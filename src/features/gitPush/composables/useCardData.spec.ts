// 卡片详情读取失败语义（P2-2）：只读方法「失败即抛出」后，卡片必须把
// 「读不到仓库」与「确实没有数据」区分开 —— 前者写 detailsError 并进入失败冷却，后者保持正常空态。
//
// 为什么值得单独测：这两条语义此前**都走不到**（manager 把错误吞成 []），
// 于是注释里承诺的「失败冷却 / 可重试」是死代码。现在一旦有人把 catch 加回去，
// 本文件会立刻红，防止「错误态又一次静默退化成空态」。
//
// 用假 manager + 假调度器，不启动任何 git 进程；`onMounted` 打桩避免「无组件实例」告警。
import type { CardServices, GitProject } from "../types"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { createApp, nextTick, ref } from "vue"
import { CARD_SERVICES_KEY } from "../types"
import { useCardData } from "./useCardData"

vi.mock("vue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("vue")>()
  return {
    ...actual,
    // 这里只测数据语义，不测挂载时机；没有组件实例时 onMounted 只会告警
    onMounted: () => {},
  }
})

/** 每个用例用独立项目 id：useCardData 的卡片态按「id::path」缓存在模块级 Map 里 */
let seq = 0
function makeProject(): GitProject {
  seq++
  return {
    id: `p-${seq}`,
    name: `p${seq}`,
    path: `E:/repo-${seq}`,
    localPaths: [],
    githubRemote: "",
    giteeRemote: "",
    giteaRemote: "",
    cnbRemote: "",
  } as unknown as GitProject
}

type Calls = Record<"log" | "branches" | "stash" | "tags" | "conflicts" | "stat", ReturnType<typeof vi.fn>>

function makeHarness(opts?: { fail?: string }) {
  const calls: Calls = {
    log: vi.fn(async () => {
      if (opts?.fail) throw new Error(opts.fail)
      return []
    }),
    branches: vi.fn(async () => {
      if (opts?.fail) throw new Error(opts.fail)
      return []
    }),
    stash: vi.fn(async () => {
      if (opts?.fail) throw new Error(opts.fail)
      return []
    }),
    tags: vi.fn(async () => {
      if (opts?.fail) throw new Error(opts.fail)
      return []
    }),
    conflicts: vi.fn(async () => {
      if (opts?.fail) throw new Error(opts.fail)
      return []
    }),
    // 单条提交行数：默认返回一条正常统计；用例按需覆盖为 null（merge）或抛错
    stat: vi.fn(async () => ({
      files: 1,
      insertions: 2,
      deletions: 0,
    })),
  }
  const manager = {
    getCommitLog: calls.log,
    getBranches: calls.branches,
    stashList: calls.stash,
    getTags: calls.tags,
    getConflictFiles: calls.conflicts,
    getRemoteTags: vi.fn(async () => []),
    getCommitShortStat: calls.stat,
    getChangesetDiff: vi.fn(async () => ({}) as Record<string, string> | null),
    getFileDiffResult: vi.fn(async () => ({
      status: "ok" as const,
      text: "",
    })),
  }
  /** 脏域集合（applyDirty 消费后清空，由用例填充后递增 epoch 触发） */
  const dirty = new Set<string>()
  const scheduler = {
    // 单飞与新鲜度不在本文件职责内，直接执行保证语义不受调度器影响
    run: async (_id: string, _kind: string, load: () => Promise<unknown>) => load(),
    consumeDirty: () => {
      if (dirty.size === 0) return undefined
      const snapshot = new Set(dirty)
      dirty.clear()
      return snapshot
    },
    epoch: ref(0),
    workingTreeEpoch: ref<Record<string, number>>({}),
  }
  const services = {
    manager,
    scheduler,
    recordCommitActivity: vi.fn(async () => {}),
  }
  const app = createApp({})
  // 只实现本文件用到的那几个成员（manager 的 5 个只读 + 调度器单飞入口），其余由类型断言略过
  app.provide(CARD_SERVICES_KEY, services as unknown as CardServices)
  const project = makeProject()
  const card = app.runWithContext(() => useCardData(() => project))
  return {
    card,
    calls,
    project,
    scheduler,
    dirty,
    manager,
  }
}

describe("卡片详情读取失败语义", () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it("成功但为空：不写错误态，且标记为已加载（空仓库仍是正常空态）", async () => {
    const { card } = makeHarness()
    await card.ensureDetailsLoaded()

    expect(card.detailsError.value).toBe("")
    expect(card.logEntries.value).toEqual([])
    expect(card.stashList.value).toEqual([])
  })

  it("命令失败：写入原始错误信息，且不标记为已加载（允许重试）", async () => {
    const { card } = makeHarness({ fail: "git 命令执行失败（exit code: 128）" })
    await card.ensureDetailsLoaded()

    expect(card.detailsError.value).toContain("exit code: 128")
    expect(card.logEntries.value).toEqual([])
  })

  it("连续两次失败后进入 30s 冷却：冷却期内不再发查询，超时后可重试", async () => {
    const { card, calls } = makeHarness({ fail: "boom" })
    const now = vi.spyOn(Date, "now")

    now.mockReturnValue(1_000_000)
    await card.ensureDetailsLoaded()
    now.mockReturnValue(1_000_001)
    await card.ensureDetailsLoaded()

    // 两次失败累计到阈值：之后的调用在冷却期内直接返回，不产生任何 git 查询
    calls.log.mockClear()
    calls.branches.mockClear()
    now.mockReturnValue(1_000_002)
    await card.ensureDetailsLoaded()
    expect(calls.log).not.toHaveBeenCalled()
    expect(calls.branches).not.toHaveBeenCalled()

    // 冷却 30s 过后允许重试
    now.mockReturnValue(1_000_001 + 30_001)
    await card.ensureDetailsLoaded()
    expect(calls.log).toHaveBeenCalledTimes(1)
  })

  it("手动刷新失败也写错误态（不静默变成空列表）", async () => {
    const { card, calls } = makeHarness()
    await card.ensureDetailsLoaded()
    expect(card.detailsError.value).toBe("")

    // 首次加载成功后仓库被删：用户点「刷新提交日志」必须看到失败，而不是列表变空
    calls.log.mockRejectedValueOnce(new Error("fatal: not a git repository"))
    await card.reloadLog()

    expect(card.detailsError.value).toContain("not a git repository")
  })

  it("刷新成功后清掉上一次的错误态", async () => {
    const { card, calls } = makeHarness()
    // 先制造一次失败态（直接替换实现，模拟仓库短暂不可读）
    calls.log.mockRejectedValueOnce(new Error("temporary failure"))
    calls.branches.mockRejectedValueOnce(new Error("temporary failure"))
    calls.stash.mockRejectedValueOnce(new Error("temporary failure"))
    calls.tags.mockRejectedValueOnce(new Error("temporary failure"))
    await card.ensureDetailsLoaded()
    expect(card.detailsError.value).toContain("temporary failure")

    // 仓库恢复后手动刷新：错误态必须清空，否则用户会一直看到过期错误
    await card.reloadLog()
    expect(card.detailsError.value).toBe("")
  })
})

// 提交行数改为「悬停哪条取哪条」后的语义：单飞 + 缓存 + 失败可重试 + 历史改写后清空。
// 为什么值得单独测：批量改按需后，重复悬停/快速扫过列表是最容易退化成「每悬一次发一次 git」
// 的地方，而这类回归在类型检查与肉眼验收里都看不出来。
describe("提交行数按需取数（ensureCommitStat）", () => {
  const HASH = "a".repeat(40)

  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it("首次悬停取一次并写入缓存，二次悬停不再发 git", async () => {
    const { card, calls } = makeHarness()

    await card.ensureCommitStat(HASH)
    expect(calls.stat).toHaveBeenCalledTimes(1)
    expect(calls.stat).toHaveBeenCalledWith(expect.any(String), HASH)
    expect(card.commitStatOf(HASH)).toEqual({
      files: 1,
      insertions: 2,
      deletions: 0,
    })
    expect(card.commitStatStatusOf(HASH)).toBeUndefined()

    await card.ensureCommitStat(HASH)
    expect(calls.stat).toHaveBeenCalledTimes(1)
  })

  it("并发两次（快速悬停再移回）只发一次 git", async () => {
    const { card, calls } = makeHarness()
    let resolveStat: (() => void) | undefined
    calls.stat.mockImplementationOnce(() => new Promise((resolve) => {
      resolveStat = () => resolve({
        files: 3,
        insertions: 7,
        deletions: 1,
      })
    }))

    const first = card.ensureCommitStat(HASH)
    // 第一个请求还在飞时再悬停一次：必须复用在飞请求而不是再 spawn 一个 git
    const second = card.ensureCommitStat(HASH)
    // 让第一个请求真正发出（信号量 acquire 是异步的），再断言只发了一次
    await Promise.resolve()
    expect(calls.stat).toHaveBeenCalledTimes(1)
    resolveStat?.()
    await Promise.all([first, second])

    expect(card.commitStatOf(HASH)).toEqual({
      files: 3,
      insertions: 7,
      deletions: 1,
    })
  })

  it("merge / 空改动提交（null）被缓存：不会每次悬停都重发", async () => {
    const { card, calls } = makeHarness()
    calls.stat.mockResolvedValueOnce(null)

    await card.ensureCommitStat(HASH)
    expect(card.commitStatOf(HASH)).toBeNull()

    await card.ensureCommitStat(HASH)
    expect(calls.stat).toHaveBeenCalledTimes(1)
  })

  it("失败写 error 状态且不缓存，下次悬停自动重试", async () => {
    const { card, calls } = makeHarness()
    calls.stat.mockRejectedValueOnce(new Error("fatal: bad object"))

    await card.ensureCommitStat(HASH)
    expect(card.commitStatStatusOf(HASH)).toBe("error")
    expect(card.commitStatOf(HASH)).toBeUndefined()

    // 再次悬停：重试成功并清掉 error 状态
    await card.ensureCommitStat(HASH)
    expect(calls.stat).toHaveBeenCalledTimes(2)
    expect(card.commitStatStatusOf(HASH)).toBeUndefined()
    expect(card.commitStatOf(HASH)).not.toBeUndefined()
  })

  it("日志脏域（提交/amend/删除/变基后）清空缓存，下次悬停按新 hash 重取", async () => {
    const { card, calls, scheduler, dirty } = makeHarness()
    await card.ensureCommitStat(HASH)
    expect(card.commitStatOf(HASH)).not.toBeUndefined()

    dirty.add("log")
    scheduler.epoch.value += 1
    await nextTick()

    expect(card.commitStatOf(HASH)).toBeUndefined()
    calls.stat.mockClear()
    await card.ensureCommitStat(HASH)
    expect(calls.stat).toHaveBeenCalledTimes(1)
  })

  it("清空前发起的取数完成后不写回（历史已改写，旧 hash 的结果没有意义）", async () => {
    const { card, calls, scheduler, dirty } = makeHarness()
    let resolveStat: (() => void) | undefined
    calls.stat.mockImplementationOnce(() => new Promise((resolve) => {
      resolveStat = () => resolve({
        files: 1,
        insertions: 1,
        deletions: 0,
      })
    }))

    const pending = card.ensureCommitStat(HASH)
    await Promise.resolve()
    // 取数途中历史被改写：清空缓存（代数递增）
    dirty.add("log")
    scheduler.epoch.value += 1
    await nextTick()

    resolveStat?.()
    await pending
    // 旧结果被丢弃：既不进缓存，也不留「读取失败」状态
    expect(card.commitStatOf(HASH)).toBeUndefined()
    expect(card.commitStatStatusOf(HASH)).toBeUndefined()
  })
})

function deferredValue<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return {
    promise,
    resolve,
    reject,
  }
}

describe("审阅流版本化取数", () => {
  it("变化集取数期间版本前进：按新版本重取，只返回稳定结果", async () => {
    const { card, manager, scheduler, project } = makeHarness()
    const first = deferredValue<Record<string, string> | null>()
    const second = deferredValue<Record<string, string> | null>()
    let calls = 0
    ;(manager.getChangesetDiff as ReturnType<typeof vi.fn>).mockImplementation(
      () => (++calls === 1 ? first.promise : second.promise),
    )

    const pending = card.loadChangeset(false)
    await vi.waitFor(() => expect(manager.getChangesetDiff).toHaveBeenCalledTimes(1))
    scheduler.workingTreeEpoch.value[project.id] = 1
    await nextTick()
    first.resolve({ "a.ts": "old" })
    await vi.waitFor(() => expect(manager.getChangesetDiff).toHaveBeenCalledTimes(2))
    second.resolve({ "a.ts": "new" })

    await expect(pending).resolves.toEqual({ "a.ts": "new" })
    // 再次非强制调用应命中新版本的缓存，不再发进程
    await expect(card.loadChangeset(false)).resolves.toEqual({ "a.ts": "new" })
    expect(manager.getChangesetDiff).toHaveBeenCalledTimes(2)
  })

  it("force 另起代次：旧请求晚到不覆盖新结果，也不能把新结果清掉", async () => {
    const { card, manager } = makeHarness()
    const oldRequest = deferredValue<Record<string, string> | null>()
    const newRequest = deferredValue<Record<string, string> | null>()
    ;(manager.getChangesetDiff as ReturnType<typeof vi.fn>)
      .mockImplementationOnce(() => oldRequest.promise)
      .mockImplementationOnce(() => newRequest.promise)

    const oldPending = card.loadChangeset(false)
    await vi.waitFor(() => expect(manager.getChangesetDiff).toHaveBeenCalledTimes(1))
    const newPending = card.loadChangeset(false, { force: true })
    await vi.waitFor(() => expect(manager.getChangesetDiff).toHaveBeenCalledTimes(2))

    newRequest.resolve({ "a.ts": "new" })
    await expect(newPending).resolves.toEqual({ "a.ts": "new" })
    oldRequest.resolve({ "a.ts": "old" })
    await expect(oldPending).resolves.toBeUndefined()
    await expect(card.loadChangeset(false)).resolves.toEqual({ "a.ts": "new" })
    expect(manager.getChangesetDiff).toHaveBeenCalledTimes(2)
  })

  it("单文件 force 不等旧请求；旧响应不写回，也不提前清掉 loading", async () => {
    const { card, manager } = makeHarness()
    const oldRequest = deferredValue<{ status: "ok", text: string }>()
    const newRequest = deferredValue<{ status: "ok", text: string }>()
    ;(manager.getFileDiffResult as ReturnType<typeof vi.fn>)
      .mockImplementationOnce(() => oldRequest.promise)
      .mockImplementationOnce(() => newRequest.promise)

    const oldPending = card.loadDiff("a.ts", false)
    await vi.waitFor(() => expect(manager.getFileDiffResult).toHaveBeenCalledTimes(1))
    const newPending = card.loadDiff("a.ts", false, { force: true })
    await vi.waitFor(() => expect(manager.getFileDiffResult).toHaveBeenCalledTimes(2))

    oldRequest.resolve({
      status: "ok",
      text: "old",
    })
    await oldPending
    expect(card.fileDiffs.value["u::a.ts"]).toBeUndefined()
    expect(card.diffLoading.value["u::a.ts"]).toBe(true)

    newRequest.resolve({
      status: "ok",
      text: "new",
    })
    await newPending
    expect(card.fileDiffs.value["u::a.ts"]).toBe("new")
    expect(card.diffLoading.value["u::a.ts"]).toBeUndefined()
    expect(card.isDiffFresh("u::a.ts")).toBe(true)
  })

  it("单文件取数期间版本前进：重取不再沿用旧的 status 快路径提示", async () => {
    const { card, manager, scheduler, project } = makeHarness()
    const first = deferredValue<{ status: "ok", text: string }>()
    const second = deferredValue<{ status: "ok", text: string }>()
    let calls = 0
    ;(manager.getFileDiffResult as ReturnType<typeof vi.fn>).mockImplementation(
      () => (++calls === 1 ? first.promise : second.promise),
    )

    const pending = card.loadDiff("u.ts", false, { status: "untracked" })
    await vi.waitFor(() => expect(manager.getFileDiffResult).toHaveBeenCalledTimes(1))
    expect((manager.getFileDiffResult as ReturnType<typeof vi.fn>).mock.calls[0][3]).toBe("untracked")
    scheduler.workingTreeEpoch.value[project.id] = 1
    await nextTick()
    first.resolve({
      status: "ok",
      text: "old",
    })
    await vi.waitFor(() => expect(manager.getFileDiffResult).toHaveBeenCalledTimes(2))
    expect((manager.getFileDiffResult as ReturnType<typeof vi.fn>).mock.calls[1][3]).toBeUndefined()
    second.resolve({
      status: "ok",
      text: "new",
    })

    await pending
    expect(card.fileDiffs.value["u::u.ts"]).toBe("new")
    expect(card.isDiffFresh("u::u.ts")).toBe(true)
  })
})

// force 穿透后旧查后到不得覆盖 force 新结果（调度器只守卫新鲜度时间戳，
// 不守卫卡片赋值）：用可控延迟让 force 结果先回、旧非 force 结果后回，断言状态保留新结果。
// branches 与 tags 两类参数化覆盖（tags 还验证列表与映射同属一笔，不跨代混搭）。
describe("卡片 force 重取不被旧结果覆盖", () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it("branches：force 新结果先回、旧查后回，状态保留新分支列表", async () => {
    const { card, calls, scheduler, dirty } = makeHarness()
    await card.ensureDetailsLoaded()
    calls.branches.mockClear()

    const branch = (name: string) => ({ name }) as never
    let resolveOld!: (value: unknown) => void
    calls.branches.mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve }))
    // 旧非 force 查在途：直接驱动脏域入口（applyDirty 对 branches 走 loadBranches(true)），
    // 其 getBranches 被 mockImplementationOnce 挂起；此时再排一笔 force 新查：
    // applyDirty 是 fire-and-forget，无法 await，须轮询等新结果真正落盘后才放行旧查，
    // 不能用固定 nextTick 次数断言（多一拍少一拍都会测错时序）
    dirty.add("branches")
    scheduler.epoch.value += 1
    await nextTick()
    calls.branches.mockResolvedValueOnce([branch("fresh")])
    dirty.add("branches")
    scheduler.epoch.value += 1
    for (let i = 0; i < 50; i++) {
      await nextTick()
      if (card.branches.value.length > 0) break
    }
    expect(card.branches.value.map((b: { name: string }) => b.name)).toEqual(["fresh"])

    // 旧查此时才回：必须被序号守卫丢弃，不能盖回新结果
    resolveOld([branch("stale")])
    await nextTick()
    await Promise.resolve()
    await nextTick()
    expect(card.branches.value.map((b: { name: string }) => b.name)).toEqual(["fresh"])
  })

  it("tags：force 新结果先回、旧查后回，列表与 hash 映射整笔保留新代", async () => {
    const { card, calls, scheduler, dirty } = makeHarness()
    await card.ensureDetailsLoaded()
    calls.tags.mockClear()

    let resolveOld!: (value: unknown) => void
    calls.tags.mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve }))
    // 经脏域入口起一笔在途旧查（applyDirty 对 tags 走 loadTags(true) 的 .then 链，
    // fire-and-forget；getTags 被上方 once 挂起）。再以可 await 的 refreshTags
    // （内部 loadTags(true)）起 force 新查对冲：两笔并存即真实穿透时序
    dirty.add("tags")
    scheduler.epoch.value += 1
    await nextTick()
    await Promise.resolve()
    const staleTags = [{ name: "v-stale", hash: "h-stale" }] as never[]
    const freshTags = [{ name: "v-fresh", hash: "h-fresh" }] as never[]
    calls.tags.mockResolvedValueOnce(freshTags)
    await card.refreshTags()
    expect(card.tags.value.map((t: { name: string }) => t.name)).toEqual(["v-fresh"])
    expect(card.tagCommitMap.value.get("h-fresh")).toEqual(["v-fresh"])

    // 旧查后回：列表与映射必须整笔丢弃（任一被写入都会造成跨代混搭）
    resolveOld(staleTags)
    await nextTick()
    await Promise.resolve()
    expect(card.tags.value.map((t: { name: string }) => t.name)).toEqual(["v-fresh"])
    expect(card.tagCommitMap.value.get("h-fresh")).toEqual(["v-fresh"])
    expect(card.tagCommitMap.value.has("h-stale")).toBe(false)
  })
})

// 折叠卡片 / 未展开详情的卡片不应因为一次工作区保存就后台启动完整 log/branches/stash 查询；
// 但首次详情加载在飞期间收到的脏域不能吞掉，否则首载取到写前快照后会一直陈旧。
describe("卡片脏域懒重载", () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it("详情未加载时收到脏域不启动详情查询，首次 ensureDetailsLoaded 仍取最新", async () => {
    const { card, calls, scheduler, dirty } = makeHarness()

    dirty.add("log")
    dirty.add("branches")
    dirty.add("stash")
    scheduler.epoch.value += 1
    await nextTick()

    expect(calls.log).not.toHaveBeenCalled()
    expect(calls.branches).not.toHaveBeenCalled()
    expect(calls.stash).not.toHaveBeenCalled()

    await card.ensureDetailsLoaded()
    expect(calls.log).toHaveBeenCalledTimes(1)
    expect(calls.branches).toHaveBeenCalledTimes(1)
    expect(calls.stash).toHaveBeenCalledTimes(1)
  })

  it("首次详情加载在飞期间收到脏域：收尾后只重载对应域", async () => {
    const { card, calls, scheduler, dirty } = makeHarness()
    let resolveBranches: (() => void) | undefined
    calls.branches.mockImplementationOnce(() => new Promise((resolve) => {
      resolveBranches = () => resolve([])
    }))

    const pending = card.ensureDetailsLoaded()
    await Promise.resolve()
    dirty.add("log")
    scheduler.epoch.value += 1
    await nextTick()

    resolveBranches?.()
    await pending
    await nextTick()

    expect(calls.log).toHaveBeenCalledTimes(2)
    expect(calls.branches).toHaveBeenCalledTimes(1)
    expect(calls.stash).toHaveBeenCalledTimes(1)
  })
})
