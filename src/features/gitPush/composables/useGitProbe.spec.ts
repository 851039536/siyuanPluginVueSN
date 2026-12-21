import type { ProbeConfig } from "../types/probeConfig"
// src/features/gitPush/composables/useGitProbe.spec.ts — 探测调度回归测试
//
// 本文件锁住一个**曾经真实发生**的缺陷，防止回退：
//
//   场景：项目 A 原本干净（不出现在「有变更」视图），用户在编辑器里改了某个
//         **已跟踪文件的内容但没 `git add`**，期待「有变更」视图自动显示项目 A。
//
//   旧实现为何失效：
//     ① `needStatusQuery` 只比对 `.git/index` 的 mtime 与 HEAD oid。改文件内容不改 index
//        （实测 mtime 毫秒级不变），HEAD 也不变 ⇒ 两项判据都判「无变化」⇒ 跳过本轮
//        `git status`，且**永不**强制查询；
//     ② `pollOnce` 因此拿到 changed=false，`nextProbeInterval` 把间隔翻倍
//        （15s→30s→60s→120s），跳过与退避形成恶性循环。
//     默认配置下轮询层是唯一能发现「工作区内容变化」的信号源（.git 源只监听 `.git` 下的文件，
//     工作区改动不写 .git 任何文件 —— 见 ProjectFsWatcher.git.spec.ts 的「纯工作区改动不触发」）。
//
// 修复后必须成立的不变式（本文件的断言）：
//   A. 连续被预筛跳过达到上限后，必须**强制**真跑一次 `git status`；
//   B. 被预筛跳过的轮次**不得**推进退避；
//   C. 真查且无变化才翻倍；探测到变化立即回基准，且标脏含 workingTree。
//
// ⚠️ 测试全部走**真实** useGitProbe 代码路径（经 probeNow 驱动一轮 runPollRoundNow）：
//    不 mock needStatusQuery / pollOnce 本体，否则测的就不是实现而是测试自己的假设。
//    git 子进程用假 manager 替代（本机 git 启动约 1s，真实 git 集成测试见
//    ProjectFsWatcher.git.spec.ts）。
import type { ProjectQueryScheduler } from "../types/queryScheduler"
import type { PlatformKey } from "../types/meta"
import type { GitProject } from "../types/storage"
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { ref } from "vue"
import { DEFAULT_PROBE_CONFIG } from "../types/probeConfig"
import { useGitProbe } from "./useGitProbe"

/** 测试用探测配置：关闭文件监听（不碰真实 .git 事件），保留预筛 */
function makeConfig(overrides?: Partial<ProbeConfig["poll"]>): ProbeConfig {
  return {
    ...DEFAULT_PROBE_CONFIG,
    watch: {
      enabled: false,
      debounceMs: 100,
    },
    poll: {
      ...DEFAULT_PROBE_CONFIG.poll,
      intervalMs: 1000,
      maxIntervalMs: 8000,
      ...overrides,
    },
    network: {
      ...DEFAULT_PROBE_CONFIG.network,
      enabled: false,
    },
  }
}

/**
 * useGitProbe.start() 会往 window 挂 focus/blur 监听（浏览器 API，Node 单测下不存在）。
 * 提供最小桩：本测试不触发聚焦语义，只需 API 可用。
 */
function stubWindow(): void {
  const g = globalThis as any
  if (typeof g.window !== "undefined") {
    return
  }
  g.window = {
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
  }
}

/**
 * 假调度器：只实现 useGitProbe 真正用到的能力。
 * `statusResult` 控制「git status 的返回」——用来模拟编辑器改动被发现的那一刻。
 * 「是否已展示」由用例通过 `isProjectDisplayed` 显式注入（探测层不再依赖 scheduler.has）。
 */
function makeScheduler(statusResult: () => any) {
  const workingTrees = ref<Record<string, any>>({})
  const loadStatus = vi.fn(async (id: string) => {
    workingTrees.value[id] = statusResult()
  })
  const loadWorkingTree = vi.fn(async (id: string) => {
    workingTrees.value[id] = statusResult()
  })
  const loadPushStatus = vi.fn(async () => {})
  const isFresh = vi.fn(() => false)
  const invalidate = vi.fn()
  const scheduler = {
    workingTrees,
    pushStatuses: ref<Record<string, any>>({}),
    loadStatus,
    loadWorkingTree,
    loadPushStatus,
    isFresh,
    invalidate,
  } as unknown as ProjectQueryScheduler
  return {
    scheduler,
    workingTrees,
    loadStatus,
    loadWorkingTree,
    loadPushStatus,
    isFresh,
    invalidate,
  }
}

const CLEAN = {
  branch: "main",
  fileCount: 0,
  stagedCount: 0,
  unstagedCount: 0,
  untrackedCount: 0,
  hasChanges: false,
  hasConflicts: false,
}
const DIRTY = {
  branch: "main",
  fileCount: 1,
  stagedCount: 0,
  unstagedCount: 1,
  untrackedCount: 0,
  hasChanges: true,
  hasConflicts: false,
}

describe("useGitProbe —— 工作区内容改动的兜底发现", () => {
  /** 假的「项目目录」：内含真实 .git/index 与 .git/HEAD，供预筛 stat/readFileSync */
  let repoDir: string
  let gitDir: string
  let indexFile: string
  let headFile: string

  beforeEach(() => {
    vi.useRealTimers()
    stubWindow()
    repoDir = mkdtempSync(join(tmpdir(), "gp-probe-"))
    gitDir = join(repoDir, ".git")
    mkdirSync(gitDir, { recursive: true })
    indexFile = join(gitDir, "index")
    writeFileSync(indexFile, "index-v1")
    // 预筛的 HEAD 判据读的是文件文本（不再跑 rev-parse），故必须提供真实 HEAD
    headFile = join(gitDir, "HEAD")
    writeFileSync(headFile, "ref: refs/heads/main\n")
  })

  afterEach(() => {
    try {
      rmSync(repoDir, {
        recursive: true,
        force: true,
      })
    } catch {
      // 清理失败不掩盖断言结果
    }
  })

  function makeProject(): GitProject {
    return {
      id: "A",
      name: "A",
      path: repoDir,
      categoryId: "c1",
      addedAt: 0,
    } as GitProject
  }

  /**
   * 缺陷①回归：index mtime 与 HEAD 文件文本**都不变**（正是「改了跟踪文件内容但没 add」的情形），
   * 预筛会判「无变化」。修复后必须每隔 MAX_SKIPPED_ROUNDS 轮强制真查一次。
   */
  it("index/HEAD 均不变时，连续跳过达上限后强制真查 status", async () => {
    const {
      scheduler,
      loadStatus,
    } = makeScheduler(() => CLEAN)
    // HEAD 判据读的是 .git/HEAD 文件文本（beforeEach 已写入固定内容）⇒ 判「无变化」
    const manager = {
      getGitDir: async () => gitDir,
    }

    const probe = useGitProbe({
      manager: manager as any,
      projects: ref([makeProject()]),
      scheduler,
      getConfig: () => makeConfig(),
      isPaused: () => false,
      isActive: () => true,
    })

    // probeNow 会清空全部预筛基准（含 skippedRounds）并跑一轮 ⇒ 首轮必然真查
    await probe.probeNow()
    const afterFirst = loadStatus.mock.calls.length
    expect(afterFirst).toBeGreaterThan(0)

    // 连跑多轮（每轮代表一次轮询）。index/HEAD 始终不变 ⇒ 大部分轮次被预筛跳过，
    // 但**绝不能**无限期不查：MAX_SKIPPED_ROUNDS = 2 ⇒ 每 3 轮内至少真查 1 次。
    const ROUNDS = 9
    for (let i = 0; i < ROUNDS; i++) {
      await probe.__testRunRound()
    }

    const queriedRounds = loadStatus.mock.calls.length - afterFirst
    // 旧实现此处 queriedRounds === 0（永久跳过）；修复后应约为 ROUNDS/3 = 3
    expect(queriedRounds).toBeGreaterThanOrEqual(2)

    probe.destroy()
  })

  /**
   * 缺陷②回归（新契约）：预筛持续判定「无变化」时，退避必须推进（空闲降频到上限）。
   *
   * 修复前：只有真查过才翻倍，跳过轮次不推进 ⇒ 间隔永远卡在 15s 基准，
   * 每轮仍要对全部项目 stat + 读 HEAD（旧实现是每项目 spawn 一次 rev-parse）。
   * 修复后：预筛是 0 进程的可靠结论，无变化就翻倍，最长间隔收敛到 maxIntervalMs。
   */
  it("预筛持续无变化时退避推进并收敛到上限（空闲 0 进程）", async () => {
    const { scheduler } = makeScheduler(() => CLEAN)
    const manager = {
      getGitDir: async () => gitDir,
    }

    const probe = useGitProbe({
      manager: manager as any,
      projects: ref([makeProject()]),
      scheduler,
      getConfig: () => makeConfig(),
      isPaused: () => false,
      isActive: () => true,
    })

    await probe.probeNow()
    const cfg = makeConfig()
    let last = 0
    for (let i = 0; i < 8; i++) {
      const [snap] = await probe.__testRunRound()
      expect(snap.interval).toBeLessThanOrEqual(cfg.poll.maxIntervalMs)
      expect(snap.interval).toBeGreaterThanOrEqual(cfg.poll.intervalMs)
      last = snap.interval
    }
    // 连续无变化后必须已退避到上限（测试配置为 8000ms），而不是停在基准 1000ms
    expect(last).toBe(cfg.poll.maxIntervalMs)

    probe.destroy()
  })

  /**
   * 新契约：当前不可见的项目不进入轮询轮（不建基线、不发起任何 git 查询），
   * 避免「进入页面即对全部项目跑 3N 次 git」；重新可见时由 refreshVisibility 回到基准间隔。
   */
  it("不可见的项目不进入轮询轮，不触发 loadStatus", async () => {
    const { scheduler, loadStatus } = makeScheduler(() => CLEAN)
    const manager = {
      getGitDir: async () => gitDir,
    }

    const probe = useGitProbe({
      manager: manager as any,
      projects: ref([makeProject()]),
      scheduler,
      getConfig: () => makeConfig(),
      isPaused: () => false,
      isActive: () => true,
      // 显式「未展示」判定：不能依赖 scheduler.has（全局刷新会给所有项目写时间戳）
      isProjectDisplayed: () => false,
    })

    await probe.probeNow()
    expect(loadStatus).not.toHaveBeenCalled()

    probe.destroy()
  })

  /**
   * 新契约：start 幂等——重复调用不得重复注册 window 监听（否则 destroy 只解绑最后一次，
   * 残留监听会钉住整棵组件树，正是 Dock 泄漏的放大路径）。
   */
  it("start 幂等：重复调用不重复注册 window focus/blur", async () => {
    const { scheduler } = makeScheduler(() => CLEAN)
    const manager = {
      getGitDir: async () => gitDir,
    }
    const focusAdded: string[] = []
    const g = globalThis as any
    const originalAdd = g.window.addEventListener
    g.window.addEventListener = (type: string) => { focusAdded.push(type) }

    const probe = useGitProbe({
      manager: manager as any,
      projects: ref([makeProject()]),
      scheduler,
      getConfig: () => makeConfig(),
      isPaused: () => false,
      isActive: () => true,
    })

    probe.start()
    probe.start()
    probe.start()
    expect(focusAdded.filter((t) => t === "focus").length).toBe(1)
    expect(focusAdded.filter((t) => t === "blur").length).toBe(1)

    probe.destroy()
    g.window.addEventListener = originalAdd
  })

  /**
   * 缺陷③回归：探测到变化时必须标脏 workingTree（工作区事实版本），
   * 但不得连带标脏 log/branches/stash —— 一次编辑器保存不应让收起卡片重载详情。
   */
  it("探测到变化时只标脏 workingTree（不连带历史域）且回基准间隔", async () => {
    let dirty = false
    const {
      scheduler,
      invalidate,
    } = makeScheduler(() => (dirty ? DIRTY : CLEAN))
    const manager = {
      getGitDir: async () => gitDir,
    }

    const probe = useGitProbe({
      manager: manager as any,
      projects: ref([makeProject()]),
      scheduler,
      getConfig: () => makeConfig(),
      isPaused: () => false,
      isActive: () => true,
    })

    // 首轮：干净
    await probe.probeNow()
    invalidate.mockClear()

    // 模拟「编辑器改了跟踪文件内容」——注意 index/HEAD 都没变，纯内容变化
    dirty = true
    // 跑到被迫真查的那一轮
    for (let i = 0; i < 3; i++) await probe.__testRunRound()

    expect(invalidate).toHaveBeenCalled()
    const kinds = invalidate.mock.calls.flatMap((c: any[]) => c.slice(1))
    expect(kinds).toContain("workingTree")
    expect(kinds).not.toContain("log")
    expect(kinds).not.toContain("branches")
    expect(kinds).not.toContain("stash")

    probe.destroy()
  })

  it("只轮询当前可见项目：隐藏项目不进入轮询轮", async () => {
    const { scheduler, loadStatus } = makeScheduler(() => CLEAN)
    const manager = { getGitDir: async () => gitDir }
    const projects = ref(["A", "B"].map((id) => ({
      id,
      name: id,
      path: repoDir,
      categoryId: "c1",
      addedAt: 0,
    } as GitProject)))

    const probe = useGitProbe({
      manager: manager as any,
      projects,
      scheduler,
      getConfig: () => makeConfig(),
      isPaused: () => false,
      isActive: () => true,
      isProjectDisplayed: (id) => id === "A",
    })

    await probe.probeNow()
    expect(loadStatus).toHaveBeenCalledTimes(1)
    expect((loadStatus as any).mock.calls[0][0]).toBe("A")
    probe.destroy()
  })

  /**
   * 监听开启时，index/HEAD 均未变的兜底轮只重查 workingTree；
   * 引用/历史变化由 .git 监听负责，不应每轮为所有项目多付一次 pushStatus 的 for-each-ref。
   */
  it("监听开启时兜底轮只重查 workingTree，不重复查 pushStatus", async () => {
    const watchOnConfig: ProbeConfig = {
      ...makeConfig(),
      watch: {
        enabled: true,
        debounceMs: 100,
      },
    }
    const {
      scheduler,
      loadStatus,
      loadWorkingTree,
    } = makeScheduler(() => CLEAN)
    const manager = { getGitDir: async () => gitDir }
    const probe = useGitProbe({
      manager: manager as any,
      projects: ref([makeProject()]),
      scheduler,
      getConfig: () => watchOnConfig,
      isPaused: () => false,
      isActive: () => true,
    })

    // 首轮建基线（首轮按两域查）
    await probe.probeNow()
    loadStatus.mockClear()
    loadWorkingTree.mockClear()

    // index 与 HEAD 文件均不变：前两轮预筛跳过，第 3 轮到达上限触发兜底真查
    for (let i = 0; i < 3; i++) await probe.__testRunRound()
    expect(loadStatus).not.toHaveBeenCalled()
    expect(loadWorkingTree).toHaveBeenCalledTimes(1)
    probe.destroy()
  })

  /**
   * P1-4 回归：一轮内多项目必须**并发**探测。
   *
   * 原实现对项目 `for...await` 串行：3 个项目各 80ms ⇒ 一轮 ≥240ms，20 个项目就要 8~12s
   * （基准间隔才 15s，等于轮询「一轮接一轮」）；并发 3 后应接近单项目耗时。
   */
  it("一轮内多项目并发探测：墙钟时间接近单项目耗时", async () => {
    const { scheduler } = makeScheduler(() => CLEAN)
    // 注入 80ms 延迟，等价于一次真查（status + for-each-ref 两次进程）
    const slowLoadStatus = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 80))
    })
    ;(scheduler as unknown as { loadStatus: unknown }).loadStatus = slowLoadStatus
    const manager = {
      getGitDir: async () => gitDir,
    }
    const projects = ref(["A", "B", "C"].map((id) => ({
      id,
      name: id,
      path: repoDir,
      categoryId: "c1",
      addedAt: 0,
    } as GitProject)))

    const probe = useGitProbe({
      manager: manager as any,
      projects,
      scheduler,
      getConfig: () => makeConfig(),
      isPaused: () => false,
      isActive: () => true,
    })

    const startedAt = Date.now()
    await probe.probeNow()
    const elapsed = Date.now() - startedAt

    expect(slowLoadStatus).toHaveBeenCalledTimes(3)
    // 串行下限 240ms；并发 3 实测约 80~110ms。上界取 200ms 以避开定时器粒度噪音，
    // 真正的语义证明是「远小于 3×单次」这个量级关系
    expect(elapsed).toBeLessThan(200)

    probe.destroy()
  })
})

/**
 * 回归：本应用写操作完成后已经 force 重查过状态，600ms 防抖后的 watcher 事件
 * 若再无条件重查，每次暂存/提交都会多付 1~2 个 git 进程。
 * 这里锁住「新鲜度窗口内不重复查询」与「窗口外照常 force」两条语义。
 */
describe("useGitProbe —— 监听命中与显式写后刷新去重", () => {
  function makeProbe(fresh: boolean) {
    const loadPushStatus = vi.fn(async () => {})
    const loadWorkingTree = vi.fn(async () => {})
    const invalidate = vi.fn()
    const isFresh = vi.fn(() => fresh)
    const scheduler = {
      workingTrees: ref({}),
      loadStatus: vi.fn(async () => {}),
      loadPushStatus,
      loadWorkingTree,
      invalidate,
      isFresh,
    } as unknown as ProjectQueryScheduler
    const projects = ref([{
      id: "A",
      name: "A",
      path: "/repo/A",
      categoryId: "c1",
      addedAt: 0,
    } as GitProject])
    const probe = useGitProbe({
      manager: { getGitDir: async () => "/repo/A/.git" } as any,
      projects,
      scheduler,
      getConfig: () => makeConfig(),
      isPaused: () => false,
      isActive: () => true,
    })
    return { probe, loadPushStatus, loadWorkingTree, invalidate, isFresh }
  }

  it("新鲜度窗口内：pushStatus / workingTree 都不重复查询", () => {
    const { probe, loadPushStatus, loadWorkingTree } = makeProbe(true)

    probe.__testWatchChange("A", ["refs/remotes/origin/main"])
    probe.__testWatchChange("A", ["index"])

    expect(loadPushStatus).not.toHaveBeenCalled()
    expect(loadWorkingTree).not.toHaveBeenCalled()
    probe.destroy()
  })

  it("超出窗口：按 force 重查；其余域仍标记为脏", () => {
    const { probe, loadPushStatus, loadWorkingTree, invalidate } = makeProbe(false)

    probe.__testWatchChange("A", ["refs/remotes/origin/main"])
    expect(loadPushStatus).toHaveBeenCalledWith("A", { force: true })

    probe.__testWatchChange("A", ["index"])
    expect(loadWorkingTree).toHaveBeenCalledWith("A", { force: true })

    probe.__testWatchChange("A", ["refs/heads/main"])
    const kinds = invalidate.mock.calls.flatMap((call: any[]) => call.slice(1))
    expect(kinds).toContain("log")
    expect(kinds).toContain("branches")
    probe.destroy()
  })

  /**
   * 新契约：`.git/config` 变化 = 远程可能被终端/其它工具增删改。
   * 必须先重算映射（本地 `git remote -v`）、替换项目对象，再按新映射 force 重查 pushStatus；
   * 否则状态查询会用旧映射算出 needsPush=false，卡片推送永远灰。
   */
  function makeConfigProbe(updated: GitProject, current: GitProject = updated) {
    stubWindow()
    const projects = ref<GitProject[]>([current])
    const refreshRemotes = vi.fn(async () => updated)
    const loadPushStatus = vi.fn(async () => {})
    const loadWorkingTree = vi.fn(async () => {})
    const invalidate = vi.fn()
    const scheduler = {
      workingTrees: ref({}),
      loadStatus: vi.fn(async () => {}),
      loadPushStatus,
      loadWorkingTree,
      invalidate,
      isFresh: vi.fn(() => false),
    } as unknown as ProjectQueryScheduler
    const probe = useGitProbe({
      manager: {
        getGitDir: async () => "/repo/A/.git",
        refreshRemotes,
      } as any,
      projects,
      scheduler,
      getConfig: () => makeConfig(),
      isPaused: () => false,
      isActive: () => true,
    })
    return {
      probe,
      projects,
      refreshRemotes,
      loadPushStatus,
      loadWorkingTree,
      invalidate,
    }
  }

  function projectWithRemote(patch: Partial<GitProject> = {}): GitProject {
    return {
      id: "A",
      name: "A",
      path: "/repo/A",
      categoryId: "c1",
      addedAt: 0,
      ...patch,
    } as GitProject
  }

  it(".git/config 变化：重算远程映射并替换项目对象，再按新映射重查 pushStatus", async () => {
    const updated = projectWithRemote({ githubRemote: "github" })
    const { probe, projects, refreshRemotes, loadPushStatus } = makeConfigProbe(
      updated,
      projectWithRemote(),
    )

    probe.__testWatchChange("A", ["config"])

    await vi.waitFor(() => expect(loadPushStatus).toHaveBeenCalledWith("A", { force: true }))
    expect(refreshRemotes).toHaveBeenCalledWith("A")
    expect(projects.value[0]).toEqual(updated)
    probe.destroy()
  })

  it(".git/config 变化但映射未变：只重载工作区，不额外重查 pushStatus", async () => {
    const same = projectWithRemote({ githubRemote: "github" })
    const { probe, refreshRemotes, loadPushStatus, loadWorkingTree } = makeConfigProbe(same)

    probe.__testWatchChange("A", ["config"])

    await vi.waitFor(() => expect(refreshRemotes).toHaveBeenCalledWith("A"))
    // 让 refresh 的后续判据（映射是否变化）跑完再断言「没有重查」
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(loadPushStatus).not.toHaveBeenCalled()
    expect(loadWorkingTree).toHaveBeenCalledWith("A", { force: true })
    probe.destroy()
  })
})

/**
 * 第 3 层网络轮询的调度契约：
 *   - 开启后首次可见/启动时，若尚未跑过或已到期，立即补一轮，不白等完整间隔；
 *   - 一轮结束后按「上次开始时间 + 间隔」排下一次，重排配置不会立刻重复 fetch；
 *   - 只有真正调用 refreshRemote 的项目才计入检查数，失败按项目汇总。
 */
describe("useGitProbe —— 网络轮询首轮与续排", () => {
  function makeNetworkConfig(overrides?: Partial<ProbeConfig["network"]>): ProbeConfig {
    return {
      watch: {
        enabled: false,
        debounceMs: 100,
      },
      poll: {
        ...DEFAULT_PROBE_CONFIG.poll,
        enabled: false,
      },
      network: {
        ...DEFAULT_PROBE_CONFIG.network,
        enabled: true,
        intervalMs: 300_000,
        fetchOnRefocusAfterMs: 0,
        ...overrides,
      },
      workspaceWatch: { ...DEFAULT_PROBE_CONFIG.workspaceWatch },
    }
  }

  function makeNetworkProbe(
    getConfig: () => ProbeConfig,
    options?: {
      refreshRemote?: (
        id: string,
        opts?: { timeoutMs?: number, skipRemoteDetection?: boolean },
      ) => Promise<{ failures: number, unknown: number } | null>
      onNetworkResult?: (result: { at: number, checked: number, failed: number }) => void
      project?: Partial<GitProject>
      enabledPlatforms?: PlatformKey[]
    },
  ) {
    stubWindow()
    const refreshRemote = options?.refreshRemote
      ?? vi.fn(async () => ({ failures: 0, unknown: 0 }))
    const scheduler = {
      workingTrees: ref({}),
      loadStatus: vi.fn(async () => {}),
      invalidate: vi.fn(),
      isFresh: vi.fn(() => false),
      isRemoteFresh: vi.fn(() => false),
      isRemoteCheckCoolingDown: vi.fn(() => false),
      refreshRemote,
    } as unknown as ProjectQueryScheduler
    const probe = useGitProbe({
      manager: { getGitDir: async () => "/repo/A/.git" } as any,
      projects: ref([{
        id: "A",
        name: "A",
        path: "/repo/A",
        categoryId: "c1",
        addedAt: 0,
        githubRemote: "origin",
        ...options?.project,
      } as GitProject]),
      scheduler,
      getConfig,
      isPaused: () => false,
      isActive: () => true,
      enabledPlatforms: options?.enabledPlatforms ? () => options.enabledPlatforms! : undefined,
      onNetworkResult: options?.onNetworkResult,
    })
    return { probe, refreshRemote }
  }

  it("启用后 start 不等待完整间隔，立即补一轮并上报结果", async () => {
    const refreshRemote = vi.fn(async () => ({ failures: 0, unknown: 0 }))
    const onNetworkResult = vi.fn()
    const { probe } = makeNetworkProbe(() => makeNetworkConfig(), {
      refreshRemote,
      onNetworkResult,
    })
    try {
      const started = Date.now()
      probe.start()
      await vi.waitFor(() => {
        expect(refreshRemote).toHaveBeenCalledTimes(1)
        expect(onNetworkResult).toHaveBeenCalledTimes(1)
      })
      expect(Date.now() - started).toBeLessThan(5_000)
      expect(refreshRemote).toHaveBeenCalledWith("A", {
        branchOnly: true,
        remotes: ["origin"],
        timeoutMs: 30_000,
        skipRemoteDetection: false,
      })
      expect(onNetworkResult).toHaveBeenCalledWith(expect.objectContaining({
        checked: 1,
        failed: 0,
      }))
    } finally {
      probe.destroy()
    }
  })

  it("关闭时不发起 fetch；配置打开后按剩余间隔立即补一轮", async () => {
    let cfg = makeNetworkConfig({ enabled: false })
    const { probe, refreshRemote } = makeNetworkProbe(() => cfg)
    try {
      probe.start()
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(refreshRemote).not.toHaveBeenCalled()

      cfg = makeNetworkConfig({ enabled: true })
      probe.applyConfig()
      await vi.waitFor(() => expect(refreshRemote).toHaveBeenCalledTimes(1))
    } finally {
      probe.destroy()
    }
  })

  it("一轮结束后重排配置不立刻重复 fetch；失败项目数会回调", async () => {
    const refreshRemote = vi.fn(async () => ({ failures: 2, unknown: 0 }))
    const onNetworkResult = vi.fn()
    const { probe } = makeNetworkProbe(() => makeNetworkConfig(), {
      refreshRemote,
      onNetworkResult,
    })
    try {
      probe.start()
      await vi.waitFor(() => expect(onNetworkResult).toHaveBeenCalledTimes(1))
      expect(onNetworkResult).toHaveBeenCalledWith(expect.objectContaining({
        checked: 1,
        failed: 1,
      }))

      probe.applyConfig()
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(refreshRemote).toHaveBeenCalledTimes(1)
    } finally {
      probe.destroy()
    }
  })

  it("网络轮询只请求勾选平台 + 仍过期的远程，且不再做全量 fetch", async () => {
    const refreshRemote = vi.fn(async () => ({ failures: 0, unknown: 0 }))
    const onNetworkResult = vi.fn()
    const { probe } = makeNetworkProbe(() => makeNetworkConfig(), {
      refreshRemote,
      onNetworkResult,
      project: { githubRemote: "gh", giteeRemote: "ge" },
      enabledPlatforms: ["gitee"],
    })
    try {
      probe.start()
      await vi.waitFor(() => expect(refreshRemote).toHaveBeenCalledTimes(1))
      expect(refreshRemote).toHaveBeenCalledWith("A", {
        branchOnly: true,
        remotes: ["ge"],
        timeoutMs: 30_000,
        skipRemoteDetection: false,
      })
      expect(onNetworkResult).toHaveBeenCalledWith(expect.objectContaining({ checked: 1, failed: 0 }))
    } finally {
      probe.destroy()
    }
  })
})

describe("useGitProbe —— 工作区根监听是摘要加速层", () => {
  const isWindows = process.platform === "win32"
  let root: string

  beforeEach(() => {
    vi.useRealTimers()
    stubWindow()
    root = mkdtempSync(join(tmpdir(), "gp-probe-ws-"))
    writeFileSync(join(root, "tracked.txt"), "v1\n")
  })

  afterEach(() => {
    try { rmSync(root, { recursive: true, force: true }) } catch { /* 清理失败不掩盖断言 */ }
  })

  function workspaceOnlyConfig(enabled = true): ProbeConfig {
    const base = makeConfig()
    return {
      ...base,
      watch: { enabled: false, debounceMs: 100 },
      poll: { ...base.poll, enabled: false },
      workspaceWatch: { enabled },
    }
  }

  function projectAt(id: string, path = root): GitProject {
    return {
      id,
      name: id,
      path,
      categoryId: "c1",
      addedAt: 0,
    } as GitProject
  }

  it("工作区信号只查 workingTree，不调用 loadStatus，也不标脏历史域", async () => {
    const { scheduler, loadStatus, loadWorkingTree, invalidate } = makeScheduler(() => DIRTY)
    const probe = useGitProbe({
      manager: { getGitDir: async () => "" } as any,
      projects: ref([projectAt("A")]),
      scheduler,
      getConfig: () => workspaceOnlyConfig(),
      isPaused: () => false,
      isActive: () => true,
    })
    probe.start()
    loadStatus.mockClear()
    loadWorkingTree.mockClear()
    invalidate.mockClear()

    probe.__testWorkspaceChange("A")
    await vi.waitFor(() => expect(loadWorkingTree).toHaveBeenCalledWith("A", { force: true }))
    expect(loadStatus).not.toHaveBeenCalled()
    expect(invalidate).not.toHaveBeenCalled()
    probe.destroy()
  })

  it("查询期间再来的工作区信号会在结束后尾随再查一次", async () => {
    const { scheduler, loadWorkingTree } = makeScheduler(() => CLEAN)
    let releaseFirst!: () => void
    const first = new Promise<void>((resolve) => { releaseFirst = resolve })
    loadWorkingTree
      .mockImplementationOnce(() => first)
      .mockImplementation(async () => {})
    const probe = useGitProbe({
      manager: { getGitDir: async () => "" } as any,
      projects: ref([projectAt("A")]),
      scheduler,
      getConfig: () => workspaceOnlyConfig(),
      isPaused: () => false,
      isActive: () => true,
    })

    probe.__testWorkspaceChange("A")
    await vi.waitFor(() => expect(loadWorkingTree).toHaveBeenCalledTimes(1))
    probe.__testWorkspaceChange("A")
    expect(loadWorkingTree).toHaveBeenCalledTimes(1)
    releaseFirst()
    await vi.waitFor(() => expect(loadWorkingTree).toHaveBeenCalledTimes(2))
    expect(loadWorkingTree).toHaveBeenNthCalledWith(2, "A", { force: true })
    probe.destroy()
  })

  it("checkout 同时命中 .git 与工作区时摘要只派发一次，推送域仍由 .git 路径触发", async () => {
    const { scheduler, loadWorkingTree, loadPushStatus } = makeScheduler(() => CLEAN)
    const probe = useGitProbe({
      manager: { getGitDir: async () => "" } as any,
      projects: ref([projectAt("A")]),
      scheduler,
      getConfig: () => workspaceOnlyConfig(),
      isPaused: () => false,
      isActive: () => true,
    })

    probe.__testWatchChange("A", ["HEAD", "index"], true)
    await vi.waitFor(() => expect(loadWorkingTree).toHaveBeenCalledTimes(1))
    expect(loadPushStatus).toHaveBeenCalledWith("A", { force: true })
    expect(loadWorkingTree).toHaveBeenCalledWith("A", { force: true })
    probe.destroy()
  })

  it("事件成功刷新不清退避间隔，只偿还预筛兜底的欠账", async () => {
    const { scheduler, loadWorkingTree } = makeScheduler(() => CLEAN)
    const probe = useGitProbe({
      manager: { getGitDir: async () => "" } as any,
      projects: ref([projectAt("A")]),
      scheduler,
      getConfig: () => ({ ...makeConfig(), workspaceWatch: { enabled: true } }),
      isPaused: () => false,
      isActive: () => true,
    })
    let before = 0
    for (let i = 0; i < 8; i++) {
      const [snap] = await probe.__testRunRound()
      before = snap.interval
    }
    expect(before).toBe(makeConfig().poll.maxIntervalMs)
    loadWorkingTree.mockClear()
    probe.__testWorkspaceChange("A")
    await vi.waitFor(() => expect(loadWorkingTree).toHaveBeenCalledTimes(1))
    const [after] = await probe.__testRunRound()
    expect(after.interval).toBe(before)
    expect(after.skippedRounds).toBe(0)
    probe.destroy()
  })

  it.skipIf(!isWindows)("隐藏面板立即释放根句柄；重新可见后重建并主动对账", async () => {
    const { scheduler, loadWorkingTree } = makeScheduler(() => CLEAN)
    const probe = useGitProbe({
      manager: { getGitDir: async () => "" } as any,
      projects: ref([projectAt("A")]),
      scheduler,
      getConfig: () => workspaceOnlyConfig(),
      isPaused: () => false,
      isActive: () => true,
    })
    probe.setWorkspaceWatchCandidates(["A"])
    probe.start()
    await vi.waitFor(() => expect(probe.getWorkspaceWatchedCount()).toBe(1), { timeout: 3000 })
    probe.setVisible(false)
    expect(probe.getWorkspaceWatchedCount()).toBe(0)
    loadWorkingTree.mockClear()
    writeFileSync(join(root, "while-hidden.txt"), "x\n")
    await new Promise((r) => setTimeout(r, 900))
    expect(loadWorkingTree).not.toHaveBeenCalled()

    probe.setVisible(true)
    await vi.waitFor(() => expect(probe.getWorkspaceWatchedCount()).toBe(1), { timeout: 3000 })
    await vi.waitFor(() => expect(loadWorkingTree).toHaveBeenCalledTimes(1), { timeout: 3000 })
    probe.destroy()
  })

  it.skipIf(!isWindows)("真实保存已跟踪文件会经根监听进入摘要查询（非轮询）", async () => {
    const { scheduler, loadWorkingTree } = makeScheduler(() => DIRTY)
    const probe = useGitProbe({
      manager: { getGitDir: async () => "" } as any,
      projects: ref([projectAt("A")]),
      scheduler,
      getConfig: () => workspaceOnlyConfig(),
      isPaused: () => false,
      isActive: () => true,
    })
    probe.setWorkspaceWatchCandidates(["A"])
    probe.start()
    await vi.waitFor(() => expect(probe.getWorkspaceWatchedCount()).toBe(1), { timeout: 3000 })
    // 丢弃「建监听后首次对账」的调用，只观察后续真实 fs 事件。
    await new Promise((r) => setTimeout(r, 80))
    loadWorkingTree.mockClear()
    writeFileSync(join(root, "tracked.txt"), "v2\n")
    await vi.waitFor(() => expect(loadWorkingTree).toHaveBeenCalledWith("A", { force: true }), { timeout: 4000 })
    probe.destroy()
  })

  it.skipIf(!isWindows)("暂停与恢复同样释放/重建根监听，候选上限只保留四个", async () => {
    const { scheduler } = makeScheduler(() => CLEAN)
    let paused = false
    const ids = ["p1", "p2", "p3", "p4", "p5", "p6"].map((id) => projectAt(id))
    const probe = useGitProbe({
      manager: { getGitDir: async () => "" } as any,
      projects: ref(ids),
      scheduler,
      getConfig: () => workspaceOnlyConfig(),
      isPaused: () => paused,
      isActive: () => true,
    })
    probe.setWorkspaceWatchCandidates(ids.map((p) => p.id))
    probe.start()
    await vi.waitFor(() => expect(probe.getWorkspaceWatchedCount()).toBe(4), { timeout: 3000 })
    paused = true
    probe.applyConfig()
    expect(probe.getWorkspaceWatchedCount()).toBe(0)
    paused = false
    probe.applyConfig()
    await vi.waitFor(() => expect(probe.getWorkspaceWatchedCount()).toBe(4), { timeout: 3000 })
    probe.destroy()
  })

  it("根路径失效时返回轮询：不保留监听，仍立即查一次工作区", async () => {
    const { scheduler, loadWorkingTree } = makeScheduler(() => CLEAN)
    const missing = join(root, "does-not-exist")
    const probe = useGitProbe({
      manager: { getGitDir: async () => "" } as any,
      projects: ref([projectAt("A", missing)]),
      scheduler,
      getConfig: () => workspaceOnlyConfig(),
      isPaused: () => false,
      isActive: () => true,
    })
    probe.setWorkspaceWatchCandidates(["A"])
    probe.start()
    await vi.waitFor(() => expect(loadWorkingTree).toHaveBeenCalledWith("A", { force: true }))
    expect(probe.getWorkspaceWatchedCount()).toBe(0)
    probe.destroy()
  })
})
