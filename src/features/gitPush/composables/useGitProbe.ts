// 第 2/3 层探测：工作区轮询（含 index mtime 预筛与指数退避）+ 网络慢轮询
//
// ⚠️ 本模块**不自己发 git 命令**，只决定「何时」调用既有入口（scheduler.loadStatus / refreshRemote）。
//    去重、单飞、新鲜度一律由 `useProjectQueryScheduler` 承担——避免出现第三条派发路径
//    （useProjectQueryScheduler.ts 顶部注释明确警告过该反模式）。
//
// 三层成本结构（实测：git 进程启动固定 ~210ms，命令本身仅 ~30ms，故「调用次数」是唯一杠杆）：
//   第 1 层 GitDirWatcher  —— fs.watch，0 次 spawn，捕获 commit/fetch/切分支/merge/stash
//   第 2 层 本模块 poll    —— stat 预筛（0 spawn）→ 未变则跳过；变了才跑一次 git status
//   第 3 层 本模块 network —— fetch，绝不进短定时器，默认关闭
import type { Ref } from "vue"
import type { PlatformKey } from "../types/meta"
import type { ProbeConfig } from "../types/probeConfig"
import type { ProjectQueryScheduler } from "../types/queryScheduler"
import type { GitProject } from "../types/storage"
import type { TimerHandle } from "@/utils/timerRegistry"
// ⚠️ 上面三个类型与下方 resolveValidPath 直连 types/utils 下的**纯模块**，不走 "../types"
//    与 "../utils" 桶：桶里有 `export { GitPushManager } from "../GitPushManager"`、
//    `PLATFORM_META` 这类**值**导出，Vite/Rollup 在转译期即需解析该模块图 ⇒ 拉进运行时
//    "siyuan" 依赖 ⇒ 本模块无法在 Node 单测环境加载（useGitProbe.spec.ts 会直接报
//    siyuan 包导出错误）。probeConfig / queryScheduler / storage / project.ts 均无运行时依赖。
import { getNodeModules } from "@/utils/nodeModules"
import { TimerRegistry } from "@/utils/timerRegistry"
import { GitDirWatcher } from "../managers/GitDirWatcher"
import { classifyGitDirChanges, hasGitConfigChange } from "../managers/gitDirDomains"
import { nextProbeInterval } from "../types/probeConfig"
import { REMOTE_CHECK_FAILURE_BACKOFF_MS, REMOTE_CHECK_FRESH_MS } from "../types/queryScheduler"
import { resolveValidPath } from "../utils/project"
import { getProjectRemoteNames } from "../utils/platform"
import { poolProcess } from "../utils/runtime"
import { NETWORK_POLL_FETCH_TIMEOUT_MS, planRemoteCheck } from "../utils/remoteCheckPolicy"
import { useRemoteMappingRefresh } from "./useRemoteMappingRefresh"

/** 单项目轮询运行态 */
interface PollEntry {
  /** 当前退避间隔（ms），探测到变化时回到基准 */
  interval: number
  /** 上次观察到的 .git/index mtimeMs（stat 预筛基准；undefined = 尚无基准） */
  lastIndexMtime?: number
  /**
   * 上次观察到的 `.git/HEAD` 文件内容（预筛第二判据，覆盖不动 index 的切分支/checkout）。
   *
   * ⚠️ 用**文件文本**而非 HEAD oid：读 oid 需 `git rev-parse HEAD`（每项目每轮一个进程，
   * 与「预筛 0 spawn」的设计承诺矛盾，见 docs/gitPush-memory-cpu-review.md §P0-3）。
   * 分支模式下文本是 `ref: refs/heads/xxx`（提交不改它，提交由 index mtime 判据覆盖）；
   * detached 模式下文本就是 oid（提交会改它）。
   */
  lastHeadMarker?: string
  /** 真实 gitdir 绝对路径缓存（供 stat 预筛定位 index；空串 = 解析失败，预筛不生效） */
  gitDir?: string
  /**
   * 连续被预筛跳过的轮数（预筛判定「无变化」而省掉 git status 的次数）。
   * 达到 `MAX_SKIPPED_ROUNDS` 后强制真查一次，用于兜住「改了已跟踪文件但没 git add」
   * 这类 index/HEAD 均不变、预筛无法察觉的改动。undefined = 0。
   */
  skippedRounds?: number
}

/**
 * 预筛判定结果：
 *   - `none`：index 与 HEAD 都没变且未到兜底轮，本轮跳过（0 进程）
 *   - `worktree`：只需重查工作区（监听开着时，引用/历史变化由第 1 层负责）
 *   - `both`：工作区与推送状态都重查（首轮/HEAD 变化/监听关闭时兜底）
 */
type StatusQueryReason = "none" | "worktree" | "both"

/** 探测依赖 */
export interface GitProbeDeps {
  /** 仅取所需能力，避免整包依赖 manager */
  manager: {
    getGitDir: (projectPath: string) => Promise<string>
    /**
     * 带缓存的 gitdir 解析（可选：manager 实现后跨面板复用，省掉重开页签时每项目一次 rev-parse）。
     * 测试桩可不提供，缺失时回退 getGitDir。
     */
    getGitDirCached?: (projectPath: string) => Promise<string>
    /** 重算项目远程映射（本地 `git remote -v`；`.git/config` 变化时用，不联网） */
    refreshRemotes: (id: string) => Promise<GitProject | null>
  }
  projects: Ref<GitProject[]>
  scheduler: ProjectQueryScheduler
  /** 读取当前探测配置（每次调度实时读取，设置改动无需重建实例） */
  getConfig: () => ProbeConfig
  /** git 全局暂停中（暂停期间不探测） */
  isPaused: () => boolean
  /** 视图是否在前台（不在前台不轮询；窗口失焦由 focus/blur 单独处理） */
  isActive: () => boolean
  /** 后台远程检查平台白名单（缺省 = 全部平台；与「需同步」设置同源） */
  enabledPlatforms?: () => readonly PlatformKey[]
  /**
   * 该项目当前是否在页面可见范围内（默认「全部可见」）。
   *
   * 不可见项目不进入轮询轮（不发起 git 查询，也不参与下一轮定时器间隔计算），
   * 避免「进入页面即对全部项目跑 3N 次 git」以及隐藏项目把轮询定时器钉死在基准间隔。
   * ⚠️ 不能用 `scheduler.has(id, "workingTree")` 代替：全局刷新（统计视图刷新、探针自身）
   * 会给所有项目写时间戳，导致「不可见零成本」的保证失效。
   */
  isProjectDisplayed?: (projectId: string) => boolean
  /** 每轮探测结果回调（供 UI 展示「刚刚检测过」状态） */
  onProbeResult?: (changed: boolean, at: number) => void
  /**
   * 网络轮询一轮结束回调（供设置页展示上次远程检查时间 / 失败项目数）。
   * 与 onProbeResult 分开：本地轮询、监听命中都可能触发 onProbeResult，
   * 不能把它们误显示成「上次远程检查」。
   */
  onNetworkResult?: (result: { at: number, checked: number, failed: number }) => void
}

/** 监听重建间隔：git gc / 项目增删可能使 watcher 失效，周期重建（5 分钟） */
const REBUILD_INTERVAL_MS = 5 * 60 * 1000

/**
 * 预筛允许连续跳过的轮数上限（达到即强制真跑一次 `git status`）。
 *
 * 存在的唯一理由：「在编辑器里改了已跟踪文件的内容、但还没 `git add`」这种改动
 * **不会改动 `.git/index` 的 mtime，也不改 HEAD**，两项预筛判据全部命中「无变化」。
 * 而第 1 层 GitDirWatcher 只监听 `.git` 下的文件（工作区改动不写 .git 任何文件），
 * 轮询层是唯一能发现它的信号源 —— 若这里无限期跳过，该项目的未提交改动将永远不显示。
 *
 * 取值 2 是在「兜底时效」与「空转成本」之间的折中：
 *   - 空闲项目退避到上限 120s 时，最坏 3 轮 ≈ 6 分钟内必然真查一次；
 *   - 而每 3 轮才多付一次 `git status`，对干净项目的影响可忽略。
 * 注意：本上限与退避相互独立 —— 即便退避把间隔拉长，跳过计数仍按「轮」累积，
 * 不会因为间隔变长而让兜底检查被无限推迟。
 */
const MAX_SKIPPED_ROUNDS = 2

/**
 * 窗口 focus 触发立即轮询的最小间隔（ms）。
 *
 * focus 极高频（切应用、点回面板、关闭原生弹窗都会触发）；不合并会让同一批项目
 * 在一次「切回」里被连续查多轮，每次 2~3 个 git 进程/项目。
 * 2s 与卡片自动刷新（AUTO_REFRESH_MIN_INTERVAL_MS）同口径。
 */
const FOCUS_MIN_INTERVAL_MS = 2000

/**
 * watcher 直接重载 pushStatus / workingTree 的最小间隔（ms）。
 *
 * 本应用自己的写操作（提交、暂存、丢弃、切分支、合并）在完成后已经 force 重查过对应域；
 * git 写事件经 600ms 防抖到达 watcher 时，多数情况下那次重查已完成。若这里再无条件
 * force 一次，每次写就会多付 1~2 个 git 进程（典型：暂存后 status 查两遍）。
 * 2s 与 focus/卡片自动刷新同口径；窗口内真正的外部写会由下一轮 poll/watcher 补上。
 */
const WATCH_RELOAD_MIN_INTERVAL_MS = 2000

/** 建 .git 监听时解析 gitdir 的并发上限（每项目一次 rev-parse；并发 6 在本地池 10 之内） */
const GIT_DIR_RESOLVE_CONCURRENCY = 6

/**
 * 一轮轮询的项目并发上限。
 *
 * 原实现对项目 `for...await` 串行：单项目真查要走 `status` + `for-each-ref` 两次进程
 * （本机每次 ~210ms 进程启动费），20 个项目一轮 8~12s，而基准间隔才 15s —— 轮询几乎
 * 「一轮接一轮」，界面看起来持续有 git.exe；一个慢项目（网络盘 / 失效路径 / 杀软拦截）
 * 还会把后面所有项目堵在队头。
 *
 * 取 3 而非满额 `gitConcurrency`：这是后台探测，必须给用户交互（点卡片 / 暂存 / 提交）
 * 留池内余量。
 */
const PROBE_ROUND_CONCURRENCY = 3

/**
 * 单项目探测超时（ms）。
 *
 * 并发后一个卡住的项目只占一个槽位，但整轮仍要等它——3 个项目同时卡住就等于回到串行。
 * 故给单项目设一个远小于本地命令默认超时（60s）的上限：超时按「无变化」处理，
 * 让整轮照常结束；被落下的那次查询仍在后台跑完（`loadStatus` 有单飞，不会叠加）。
 */
const PROBE_PROJECT_TIMEOUT_MS = 10_000

/** 给 Promise 套一层超时（超时/失败一律回退到 fallback，绝不抛出） */
async function withTimeout<T>(task: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms)
  })
  try {
    return await Promise.race([task.catch(() => fallback), timeout])
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
}

export function useGitProbe(deps: GitProbeDeps) {
  const {
    manager,
    projects,
    scheduler,
    getConfig,
    isPaused,
    isActive,
    isProjectDisplayed,
    onProbeResult,
    onNetworkResult,
  } = deps

  /** `.git/config` 变化 → 重算远程映射（本地 `git remote -v`，不联网） */
  const remoteMapping = useRemoteMappingRefresh({ manager, projects, scheduler })

  /** 定时器统一托管（随 destroy 清理，遵循统一入口原则） */
  const timers = new TimerRegistry()
  /** 第 1 层：.git 文件监听（0 spawn） */
  let watcher: GitDirWatcher | null = null
  /** 第 2 层：各项目轮询状态 */
  const pollEntries = new Map<string, PollEntry>()
  /** 第 1/2/3 层各自的待发定时器句柄（null = 无待发） */
  let pollTimer: TimerHandle | null = null
  let networkTimer: TimerHandle | null = null
  /** 网络轮询在途标记：focus / 定时器 / 配置重排共用一条链，避免并发 fetch */
  let networkInFlight = false
  /**
   * 上次网络轮询真正开始的时刻（0 = 本次会话尚未跑过）。
   * 用开始时间而不是结束时间计算剩余间隔：一轮串行 fetch 可能耗时较长，
   * 若从结束时间重新排完整间隔，实际频率会低于用户设置。
   */
  let lastNetworkStartedAt = 0
  /** 周期重建定时器句柄（destroy 时必须显式取消，否则闭包最长被钉住 5 分钟） */
  let rebuildTimer: TimerHandle | null = null
  /** 窗口最近一次失焦时间戳（0 = 当前聚焦），用于「离开较久后重聚焦补 fetch」 */
  let blurredAt = 0
  /** 上次 focus 触发立即轮询的时间戳（2s 合并窗口） */
  let lastFocusRunAt = 0
  /** 面板最近一次可见性（供 setVisible 去重） */
  let lastVisible = true
  /** 已销毁标记（异步链路在销毁后不再写状态/排定时器） */
  let destroyed = false
  /** 是否已 start（start 幂等；重复调用不再重复注册 window 监听/重建链） */
  let started = false
  /** ensureWatch 在途 Promise（并发调用共享同一次，避免「start 与 syncProjects 双跑」重复 rev-parse） */
  let ensureWatchInFlight: Promise<void> | null = null
  /**
   * 在途期间又有新请求（项目增删 / 配置变更 / 路径编辑）。
   * 合并只应省掉重复劳动，**不能吞掉更新**：结束后必须补跑一轮，否则新项目要等 5 分钟 rebuild 才被监听。
   */
  let ensureWatchDirty = false
  /** 轮询轮在途标记（focus 与定时器同时触发时合并为一次，避免并发多条轮询链） */
  let roundInFlight = false
  /** 在途期间又有轮询请求（取消后不能丢：结束后补跑，避免链停摆） */
  let roundPending = false
  /** 上次通知给探测层的可见项目集合（识别新进入可见范围的项目，刷新其退避间隔） */
  const visibleIds = new Set<string>()

  /** 该项目当前是否在页面可见范围内（未提供判定时视为全部可见，兼容测试/旧调用） */
  function isEligible(projectId: string): boolean {
    return isProjectDisplayed ? isProjectDisplayed(projectId) : true
  }

  // ── 第 1 层：文件监听（0 次 git 进程）──

  /**
   * 为全部项目建立/刷新 .git 监听（并发去重版本）。
   *
   * 每项目需一次 `rev-parse --absolute-git-dir`（~250ms），故**只在建立与周期性重建时执行**，
   * 不进轮询热路径。已在监听的项目跳过，避免重复付这份进程费。
   * 并发调用合并为同一次：`start()` 与 `syncProjects()`（projects 变化）在同一时机会同时触发，
   * 不去重会双倍 rev-parse。
   */
  function ensureWatch(): Promise<void> {
    if (ensureWatchInFlight) {
      // 在途期间有新请求：标记为脏，结束后补跑一轮（否则新项目/改路径项目要等 5 分钟 rebuild）
      ensureWatchDirty = true
      return ensureWatchInFlight
    }
    const run = async (): Promise<void> => {
      ensureWatchDirty = false
      await ensureWatchOnce()
      // 期间又有变化（syncProjects/applyConfig）：补跑一次直到稳定；destroyed 后不再自续
      if (ensureWatchDirty && !destroyed) await run()
    }
    const task = run().finally(() => {
      if (ensureWatchInFlight === task) ensureWatchInFlight = null
    })
    ensureWatchInFlight = task
    return task
  }

  async function ensureWatchOnce(): Promise<void> {
    const cfg = getConfig()
    if (!cfg.watch.enabled) {
      watcher?.destroy()
      watcher = null
      return
    }
    if (!watcher) {
      watcher = new GitDirWatcher(cfg.watch.debounceMs, handleWatchChange)
    } else {
      watcher.setDebounceMs(cfg.watch.debounceMs)
    }
    const active = watcher
    const pending = projects.value.filter((p) => !active.isWatching(p.id))
    if (pending.length === 0) return
    // 限流并发（而非串行）：每项目一次 rev-parse（~250ms），串行 N=20 时要 5s 以上的
    // 连续进程创建；并发 6 在 GitExecutor 本地池（默认 10）之内，不挤占卡片查询。
    await poolProcess(pending, GIT_DIR_RESOLVE_CONCURRENCY, async (project) => {
      if (destroyed || watcher !== active) return
      if (active.isWatching(project.id)) return
      const projectPath = resolveValidPath(project)
      // 方法缺失时才回退 getGitDir；解析失败（空串）fallback 也无意义，直接跳过建监听
      // （注释别写成「运行期失败回退」，Promise 不会是 nullish，那样读会被误导）
      const gitDir = manager.getGitDirCached
        ? await manager.getGitDirCached(projectPath)
        : await manager.getGitDir(projectPath)
      // await 期间可能已销毁或配置被关掉，双重检查后再落下监听
      if (!gitDir || destroyed || watcher !== active) return
      if (!active.watch(project.id, gitDir)) {
        // 环境不支持（无 Node / 路径不可用）→ 静默降级到第 2 层轮询。
        // 轮询层仍覆盖全部变化，只是延迟更高，无需打扰用户
        return
      }
      // 建监听时顺手记录 gitdir 与预筛基线（stat + 读 HEAD，均 0 进程），
      // 后续轮询可直接用，无需为「预筛」再付一次 rev-parse。
      const entry = ensurePollEntry(project.id)
      entry.gitDir = gitDir
      establishBaseline(entry, gitDir)
      // 建立监听时**不再**额外跑一次 rev-parse HEAD：原实现这里会为每个项目多付一次进程（2N → N）。
    })
  }

  /**
   * 文件监听命中：按**变化路径**分类，只重载真正受影响的域。
   *
   * 旧实现「任何事件都标脏六个域」，问题有二：
   *   ① `pushStatus` 标记没有任何消费者（卡片侧 applyDirty 只消费 log/branches/stash/tags/conflicts），
   *      是个死信号 —— fetch 之后 ahead/behind 永远不会因此刷新；
   *   ② 一旦把 `refs/remotes` 真正监听上，一次 fetch 就会让每张可见卡重载
   *      log + branches + stash（3 个进程/卡），「实时」换来新的进程风暴。
   *
   * 现在：本地/远程/合并三类事件各映射到自己的域（见 gitDirDomains.ts），
   * 需要**立即拿到新值**的两类（pushStatus / workingTree）直接走调度器重查，
   * 其余（log / branches / stash / tags / conflicts）只标脏，由卡片按需懒重载。
   *
   * 同时重置退避——用户刚动过仓库，接下来大概率还会动。
   */
  function handleWatchChange(projectId: string, changedPaths: string[]): void {
    if (destroyed || isPaused()) return
    const kinds = classifyGitDirChanges(changedPaths)
    const entry = pollEntries.get(projectId)
    if (entry) entry.interval = getConfig().poll.intervalMs

    // `.git/config` 变了：远程可能被终端/其它工具增删改。映射不重算的话，状态查询只会
    // 看到空远程列表（needsPush=false），卡片推送按钮一直灰且**没有任何自救入口**
    // （拉取/推送/Fetch 全被 hasAnyRemote 禁用）。这里只做本地探测，随后按需强制重查状态。
    if (hasGitConfigChange(changedPaths)) {
      void remoteMapping.refresh(projectId)
    }

    // 这两类没有（或不该依赖）卡片侧消费者：徽章与工作区摘要必须在卡片收起时也保持新鲜。
    // 走调度器而非直接调 manager：单飞/代数/迟到结果丢弃都由调度器统一保证。
    // 但刚被显式写后刷新过的域不再重复查（见 WATCH_RELOAD_MIN_INTERVAL_MS）。
    const isFreshEnough = (kind: "pushStatus" | "workingTree"): boolean =>
      scheduler.isFresh?.(projectId, kind, WATCH_RELOAD_MIN_INTERVAL_MS) === true
    if (kinds.includes("pushStatus") && !isFreshEnough("pushStatus")) {
      void scheduler.loadPushStatus(projectId, { force: true }).catch(() => {})
    }
    if (kinds.includes("workingTree") && !isFreshEnough("workingTree")) {
      void scheduler.loadWorkingTree(projectId, { force: true }).catch(() => {})
    }

    // 其余域只标脏：卡片挂载时由 applyDirty 按需重载（收起/未展示的卡片不付这个成本）。
    // graph / reflog / branchCompare 目前尚无消费者，落地 F6/F7/F8 后由对应视图消费。
    const lazyKinds = kinds.filter((kind) => kind !== "pushStatus" && kind !== "workingTree")
    if (lazyKinds.length > 0) scheduler.invalidate(projectId, ...lazyKinds)
    onProbeResult?.(true, Date.now())
  }

  // ── 第 2 层：工作区轮询（stat 预筛 + 指数退避）──

  function ensurePollEntry(projectId: string): PollEntry {
    let entry = pollEntries.get(projectId)
    if (!entry) {
      entry = { interval: getConfig().poll.intervalMs }
      pollEntries.set(projectId, entry)
    }
    return entry
  }

  /** gitdir 解析结果缓存（避免每轮 stat 预筛都付一次 rev-parse；失败也缓存空串以免反复重试） */
  const gitDirCache = new Map<string, string>()

  /**
   * 解析并缓存项目 gitdir（stat 预筛定位 .git/index 用）。
   * 失败缓存空串：预筛对该项目永久走「总是查询」的保守路径，不会每轮重试打转。
   * `syncProjects` 会清本地缓存，使路径修正后能重新解析。
   *
   * ⚠️ 统一走 manager.getGitDirCached（若提供）：与 ensureWatchOnce 共用同一份解析结果，
   * 否则两条路径各自 rev-parse 后可能漂移——一边监听旧 gitdir、一边 stat 新 gitdir。
   */
  async function resolveGitDirCached(projectId: string): Promise<string> {
    const cached = gitDirCache.get(projectId)
    if (cached !== undefined) return cached
    const project = projects.value.find((p) => p.id === projectId)
    if (!project) return ""
    const projectPath = resolveValidPath(project)
    let dir = ""
    try {
      dir = manager.getGitDirCached
        ? await manager.getGitDirCached(projectPath)
        : await manager.getGitDir(projectPath)
    } catch {
      dir = ""
    }
    if (!destroyed) gitDirCache.set(projectId, dir)
    return dir
  }

  /**
   * stat 预筛：用一次 `fs.stat`（微秒级、**零子进程**）判断值不值得跑 git。
   *
   * 这是本方案减少 spawn 的核心手段——工作区干净且无 git 操作时 `.git/index` 的 mtime 不变，
   * 直接跳过本轮 `git status`，省下一次进程费。空闲时轮询成本 ≈ 一次 stat。
   *
   * ⚠️ 判据含两项：index mtime（暂存/提交/checkout）+ HEAD oid（reset --soft、detached 切换
   *    等不动 index 的场景）。任一变化即需查询。
   *
   * ⚠️ **预筛命中「无变化」不能无限期跳过查询**（曾经的历史缺陷，勿回退）：
   *    在编辑器里修改**已跟踪文件的内容而未 `git add`** 时，`.git/index` 的 mtime 毫秒级完全不变
   *    （实测确认，git status 的回写也不改动它），HEAD oid 自然也不变 —— 两项判据同时命中
   *    「无变化」。若此时直接返回 false 且**永不**强制查询，该项目的未提交改动就**永远**发现不了：
   *    轮询层是唯一能感知「工作区内容变化」的信号源（GitDirWatcher 监听的是 .git 下的文件，
   *    工作区改动不写 .git 任何文件，见该类顶部注释的「覆盖边界」），一旦这里漏报即彻底失效。
   *    故引入 `MAX_SKIPPED_ROUNDS` 上限：连续跳过的轮数达到上限后**强制真跑一次 status**。
   *
   * ⚠️ 预筛的其余部分仍是**保守**设计：宁可多查，不可漏报。任何不确定路径（gitdir 未解析出、
   *    index 不存在、stat 抛错、无 HEAD 基准）一律返回 both 交给 git 定夺。
   */
  async function needStatusQuery(project: GitProject, entry: PollEntry): Promise<StatusQueryReason> {
    const cfg = getConfig()
    if (!cfg.poll.statPrefilter) return "both"
    const node = getNodeModules()
    if (!node) return "both"
    const {
      fs,
      path,
    } = node

    // ③ 跳过轮数上限（见上方注释）。放在最前：即便 index/HEAD 判据都判定「无变化」，
    //    到达上限也必须真查一次，否则未提交的工作区改动永远发现不了。
    const skipped = entry.skippedRounds ?? 0
    if (skipped >= MAX_SKIPPED_ROUNDS) {
      // 兜底轮只重查工作区内容（index/HEAD 均未变）：监听开着时引用/历史由第 1 层捕获，
      // 不必每轮再付一次 for-each-ref；用户关掉监听时仍两域都查，避免漏掉终端改引用。
      entry.skippedRounds = 0
      return cfg.watch.enabled ? "worktree" : "both"
    }

    /** 判定本轮需要查询；重跳过计数（下轮重新累积上限额度） */
    const query = (): StatusQueryReason => {
      entry.skippedRounds = 0
      return "both"
    }
    /** 判定本轮可安全跳过；累加跳过计数 */
    const skip = (): StatusQueryReason => {
      entry.skippedRounds = skipped + 1
      return "none"
    }

    // ① index mtime 判据。必须用真实 gitdir 而非拼接 `${projectPath}/.git`：
    //    worktree / submodule / 分离式 gitdir 下 `.git` 可能是文件或指向别处，
    //    拼接路径会 stat 失败 → 永久回退「总是查询」→ 该用户的预筛优化静默失效。
    //    gitdir 解析结果缓存进 entry，避免每轮多付一次 rev-parse。
    let gitDir = entry.gitDir
    if (gitDir === undefined) {
      gitDir = await resolveGitDirCached(project.id)
      entry.gitDir = gitDir
    }
    if (!gitDir) return query()
    try {
      const indexStat = fs.statSync(path.join(gitDir, "index"))
      const mtime = indexStat.mtimeMs
      const firstRun = entry.lastIndexMtime === undefined
      const indexChanged = !firstRun && mtime !== entry.lastIndexMtime
      entry.lastIndexMtime = mtime
      if (firstRun || indexChanged) {
        // index 变了说明工作区/暂存动过：顺带刷新 HEAD 基准（读文件，0 spawn）
        refreshHeadMarker(entry, gitDir)
        return query()
      }
    } catch {
      return query()
    }

    // ② `.git/HEAD` 文本判据（index 未变时才需要）：
    //    切分支 / checkout / detached 切换会改写 HEAD 文件，但往往不改 index；
    //    **读文件而不是跑 rev-parse**，空闲轮次所以是真正的 0 子进程。
    //    分支模式下提交不改 HEAD 文本（提交已由 index mtime 判据覆盖）。
    const marker = readHeadMarker(gitDir)
    if (marker === null) return query()
    if (entry.lastHeadMarker === undefined) {
      entry.lastHeadMarker = marker
      return query()
    }
    if (marker !== entry.lastHeadMarker) {
      entry.lastHeadMarker = marker
      return query()
    }
    return skip()
  }

  /** 读取 `.git/HEAD` 文件文本作为变更标记；文件缺失/读取失败返回 null（保守走查询） */
  function readHeadMarker(gitDir: string): string | null {
    const node = getNodeModules()
    if (!node) return null
    try {
      return node.fs.readFileSync(node.path.join(gitDir, "HEAD"), "utf8").trim()
    } catch {
      return null
    }
  }

  /** 刷新 HEAD 基准（读文件；读取失败保留旧基准，由 needStatusQuery 的保守路径兜底，不产生进程） */
  function refreshHeadMarker(entry: PollEntry, gitDir: string): void {
    if (!gitDir) return
    const marker = readHeadMarker(gitDir)
    if (marker !== null && !destroyed) entry.lastHeadMarker = marker
  }

  /** 建立预筛基线（index mtime + HEAD 文本；单次 stat/read，0 进程） */
  function establishBaseline(entry: PollEntry, gitDir: string): void {
    const node = getNodeModules()
    if (!node) return
    try {
      entry.lastIndexMtime = node.fs.statSync(node.path.join(gitDir, "index")).mtimeMs
    } catch {
      // index 缺失（空仓库）不影响 HEAD 基线
    }
    refreshHeadMarker(entry, gitDir)
  }

  /** 单项目一轮轮询；返回「本轮是否探测到变化」（供退避判定） */
  async function pollOnce(project: GitProject): Promise<boolean> {
    const entry = ensurePollEntry(project.id)
    let changed = false
    /** 本轮是否出错（出错不推进退避，避免一次 git 抖动把间隔越拉越长） */
    let failed = false
    try {
      // 只有当前可见项目会进入轮询轮（runPollRoundNow 已过滤）；不可见项目不花 stat 基线成本。
      const reason = await needStatusQuery(project, entry)
      if (reason !== "none") {
        const before = scheduler.workingTrees.value[project.id]
        const beforePush = scheduler.pushStatuses?.value[project.id]
        if (reason === "worktree") {
          // 只查工作区：与卡片自动刷新共用 2s 节流（探测轮与 focus/卡片刷新可能同时触发）；
          // 直接走 loadWorkingTree 省掉一次 for-each-ref。
          if (scheduler.isFresh?.(project.id, "workingTree", 2000) === true) {
            // 被 2s 新鲜度窗口挡下：下轮仍应尝试兜底，不能退回「跳过两轮再查」的慢路径
            entry.skippedRounds = MAX_SKIPPED_ROUNDS
          } else {
            await scheduler.loadWorkingTree(project.id)
          }
        } else {
          // 与卡片自动刷新共用 2s 节流：探测轮与卡片 focus 刷新可能同时触发，
          // 不传 minIntervalMs 会让同一项目在一次切换里被查两遍（每次 2~3 个 git 进程）。
          await scheduler.loadStatus(project.id, { mode: "refresh", minIntervalMs: 2000 })
        }
        const after = scheduler.workingTrees.value[project.id]
        // 变化判定：任一计数 / 文件总数 / 冲突标志 / 分支名不同即视为「有变化」。
        // 只比较对用户可见的维度，避免把无关字段抖动当成变化而破坏退避。
        // ⚠️ 必须含 branch：`loadStatus` 的 refresh 模式复用缓存分支名而非强制 rev-parse，
        //    故「外部切了分支但 index 未变」（HEAD 被非 checkout 方式改写，或文件监听不可用时）
        //    单凭计数无法察觉，卡片会一直停留在旧分支的数据上。
        changed = !before
          || before.fileCount !== after?.fileCount
          || before.hasChanges !== after?.hasChanges
          || before.hasConflicts !== after?.hasConflicts
          || before.stagedCount !== after?.stagedCount
          || before.unstagedCount !== after?.unstagedCount
          || before.untrackedCount !== after?.untrackedCount
          || before.branch !== after?.branch
        // 推送状态只在「两域都查」时可能变化；loadPushStatus 无变化时不替换引用，可直接比引用
        if (!changed && reason === "both" && scheduler.pushStatuses) {
          changed = beforePush !== scheduler.pushStatuses.value[project.id]
        }
        if (changed) {
          // 只标 workingTree：轮询检测到的是工作区变化；历史/分支/Stash 若真变了由
          // GitDirWatcher 精确标脏，监听关闭或漏事件时等用户展开详情走 ensure 取最新，
          // 不因为一次编辑器保存就给收起卡片重载 log/branches/stash。
          scheduler.invalidate(project.id, "workingTree")
        }
      }
    } catch {
      // 探测失败静默：下一轮重试。探测是后台增强，失败不得打扰用户
      failed = true
    }
    // 退避推进（修复：跳过轮次也推进）：
    // 预筛判「无变化」是 0 进程的可靠结论（index mtime / HEAD 文本），没有任何理由不让它退避——
    // 原实现只在真查后才翻倍，导致间隔永远卡在 15s 基准，每轮仍要 stat+读 HEAD 全部项目。
    // 失败轮不推进（避免一次 git 抖动把间隔拉长）；有变化则回基准。
    if (!failed) {
      const cfg = getConfig()
      entry.interval = nextProbeInterval(entry.interval, changed, cfg.poll.intervalMs, cfg.poll.maxIntervalMs)
    }
    return changed
  }

  /** 一轮全量轮询（暂停 / 非前台时跳过，但保持调度链不断） */
  async function pollRound(): Promise<void> {
    if (destroyed) return
    // 定时器已触发，句柄自然失效，只需清记账（此处不经 timers.clear——它已从注册表移除）
    pollTimer = null
    if (isPaused() || !isActive()) {
      schedulePollRound()
      return
    }
    await runPollRoundNow()
  }

  /**
   * 取消待发的轮询定时器。
   *
   * ⚠️ 必须在**直接调用 `pollRound()` 之前**调用：`pollRound` 自身只是把 `pollTimer` 置 null，
   * 并不取消已注册到 TimerRegistry 的真实句柄。若不清句柄就再跑一轮，那个待发定时器稍后仍会
   * 触发并开启**第二条并发的轮询链**——每轮都会对全部项目跑一次 git status（每次约 210ms 进程费），
   * 正是本特性要消除的开销。并发链还会让 `pollTimer` 的记账（以及「取最小间隔」的节奏）失真。
   */
  function cancelPollTimer(): void {
    if (pollTimer !== null) {
      timers.clear(pollTimer)
      pollTimer = null
    }
  }

  /**
   * 排下一轮。间隔取「全部项目当前退避间隔的最小值」——
   * 各项目独立退避，但只要有一个项目还处于基准间隔（近期动过），整体就按更快的节奏跑；
   * 全部空闲时自然收敛到上限。
   */
  function schedulePollRound(): void {
    if (destroyed) return
    const cfg = getConfig()
    if (!cfg.poll.enabled) return
    if (pollTimer !== null) return
    // 只让「当前可见」项目参与下一轮间隔：未展示项目不轮询，也不会把全局定时器钉在基准间隔。
    const eligible = projects.value.filter((p) => isEligible(p.id))
    if (eligible.length === 0) return
    const delay = Math.min(...eligible.map((p) => pollEntries.get(p.id)?.interval ?? cfg.poll.intervalMs))
    pollTimer = timers.setTimeout(() => { pollTimer = null; void pollRound() }, delay)
  }

  /**
   * 页面可见项目集合变化时调用（切分类/切视图/搜索过滤后）。
   *
   * 只把「新进入可见范围」的项目间隔重置回基准；隐藏项目从轮询集合排除并取消待发定时器。
   * 这样空列表或全部隐藏时探测真正做到 0 定时器，重新可见的项目也不用继承隐藏期间已退避的长间隔。
   */
  function refreshVisibility(): void {
    if (destroyed || !started) return
    const cfg = getConfig()
    const eligible = new Set(projects.value.filter((p) => isEligible(p.id)).map((p) => p.id))
    let changed = false
    for (const id of [...visibleIds]) {
      if (!eligible.has(id)) {
        visibleIds.delete(id)
        changed = true
      }
    }
    for (const id of eligible) {
      if (visibleIds.has(id)) continue
      visibleIds.add(id)
      changed = true
      const entry = ensurePollEntry(id)
      entry.interval = cfg.poll.intervalMs
      entry.skippedRounds = undefined
    }
    if (!changed) return
    if (!cfg.poll.enabled) return
    cancelPollTimer()
    schedulePollRound()
  }

  // ── 第 3 层：网络轮询（唯一能发现「需拉取」的层）──

  /**
   * 网络轮询一轮：调既有 `refreshRemote`（内含「刷新远程配置 → fetch → 状态重查」单飞管线）。
   *
   * ⚠️ 默认关闭：fetch 是网络往返，不能像本地查询那样高频跑。
   *    开启后也由 clampProbeConfig 强制 ≥ 5 分钟。
   * ⚠️ 开启后若距上次轮询已到一个间隔（或本次会话尚未跑过），
   *    首次可见时直接补一轮，不白等一整个间隔；之后按间隔续排。
   * ⚠️ 串行而非并发：避免同时对 N 个远程发起 fetch 造成网络拥塞；
   *    且 fetch 走的是 GitExecutor 独立网络池，不会挤占本地查询通道。
   */
  async function networkRound(): Promise<void> {
    if (destroyed) return
    networkTimer = null
    const cfg = getConfig()
    if (!cfg.network.enabled || isPaused() || !isActive()) return
    // focus / 定时器 / 配置重排可能同时进入；已有网络轴在跑时直接退出，
    // 当前轮结束后会按最新配置重排下一条链。
    if (networkInFlight) return
    networkInFlight = true
    lastNetworkStartedAt = Date.now()
    let checked = 0
    let failed = 0
    try {
      for (const project of projects.value) {
        if (destroyed) return
        // 轮询过程中可能被暂停 / 隐藏 / 关闭网络开关；中止后不再继续后续项目。
        // 恢复入口（setVisible / applyConfig / 重聚焦）会重新调度，不能在此处空转重排。
        const nowCfg = getConfig()
        if (!nowCfg.network.enabled || isPaused() || !isActive()) return
        const configured = getProjectRemoteNames(project)
        if (configured.length === 0) continue
        const plan = planRemoteCheck({
          configured,
          enabledPlatforms: deps.enabledPlatforms?.(),
          isFresh: (name) => scheduler.isRemoteFresh(project.id, name, REMOTE_CHECK_FRESH_MS),
          isCoolingDown: (name) => scheduler.isRemoteCheckCoolingDown(project.id, REMOTE_CHECK_FAILURE_BACKOFF_MS, name),
        })
        // 未勾选任何该项目的平台，或启用的远程全在新鲜窗口内：不发网络
        if (!plan.hasEnabledRemotes || plan.allFresh) continue
        if (plan.requestRemotes.length === 0) {
          // 仍需检查的远程全在失败冷却中：不 spawn，但本轮如实记失败
          checked++
          failed++
          continue
        }
        checked++
        try {
          // 与「需同步」共用同一条逐远程新鲜度/冷却/平台白名单策略：
          // 只查当前分支与本次请求的远程，不再整项目全量 fetch。
          const result = await scheduler.refreshRemote(project.id, {
            branchOnly: true,
            remotes: plan.requestRemotes,
            timeoutMs: NETWORK_POLL_FETCH_TIMEOUT_MS,
            skipRemoteDetection: nowCfg.watch.enabled,
          })
          if (result?.superseded) continue
          if ((result?.failures ?? 0) > 0 || plan.coolingCount > 0) failed++
        } catch {
          // 网络失败静默降级：下轮重试（错误呈现由用户主动刷新路径负责）
          failed++
        }
      }
      if (!destroyed) {
        const at = Date.now()
        onProbeResult?.(true, at)
        onNetworkResult?.({ at, checked, failed })
      }
    } finally {
      networkInFlight = false
    }
    scheduleNetworkRound()
  }

  function cancelNetworkTimer(): void {
    if (networkTimer === null) return
    timers.clear(networkTimer)
    networkTimer = null
  }

  function scheduleNetworkRound(): void {
    if (destroyed) return
    const cfg = getConfig()
    // 隐藏 / 暂停时不再保留空转定时器；重新可见由 setVisible 重排，恢复暂停由 applyConfig 重排。
    if (!cfg.network.enabled || isPaused() || !isActive()) return
    if (networkTimer !== null || networkInFlight) return
    const elapsed = lastNetworkStartedAt > 0 ? Date.now() - lastNetworkStartedAt : Number.POSITIVE_INFINITY
    const delay = Math.max(0, cfg.network.intervalMs - elapsed)
    networkTimer = timers.setTimeout(() => { networkTimer = null; void networkRound() }, delay)
  }

  /**
   * 窗口重新聚焦：补一轮本地状态；离开较久则再补一次 fetch。
   * 这是「需拉取」的主要发现时机——用户离开一段时间回来，最可能想知道远程有没有新提交。
   *
   * ⚠️ focus 是高频事件（切窗口/点回面板都会触发），必须门控：
   *   - 面板不可见（Dock 隐藏/被其它 Dock 顶掉）时不跑；
   *   - 2s 内重复 focus 合并为一次（与卡片自动刷新同口径）；
   *   - 在跑的一轮未结束时，新一轮直接跳过（runPollRoundNow 自带在途合并）。
   * 原实现无条件立即全量跑一轮，是「每次切回 CPU 暴涨」的直接来源（见审查报告 §P0-1）。
   */
  function handleFocus(): void {
    if (destroyed || isPaused()) return
    const now = Date.now()
    const cfg = getConfig()
    const away = blurredAt > 0 ? now - blurredAt : 0
    // 先消费 blurredAt 再做可见性门控：窗口在面板隐藏期间重获焦点时，
    // 若提前 return 会把旧失焦时间留到下一次，away 计算失真（漏 fetch 或误 fetch）
    blurredAt = 0
    if (!isActive()) return
    if (now - lastFocusRunAt < FOCUS_MIN_INTERVAL_MS) return
    lastFocusRunAt = now
    // 先取消待发定时器再直接跑一轮：否则待发定时器稍后仍会触发，形成第二条并发轮询链
    cancelPollTimer()
    void pollRound()
    if (!cfg.network.enabled || cfg.network.fetchOnRefocusAfterMs <= 0) return
    if (away >= cfg.network.fetchOnRefocusAfterMs) {
      // 网络层同理：取消待发 fetch 再立即补一次，避免同一时刻两轮 fetch
      cancelNetworkTimer()
      void networkRound()
    }
  }

  function handleBlur(): void {
    blurredAt = Date.now()
  }

  // ── 生命周期 ──

  /**
   * 启动探测（配置全关时为空操作）。
   *
   * 幂等：重复调用不会重复注册 window 监听/重建链（Dock 重建、面板重挂载、
   * 未来的 KeepAlive 场景都可能再次调用；原实现每个监听都有两份）。
   */
  function start(): void {
    if (destroyed || started) return
    started = true
    const cfg = getConfig()
    // 建监听需逐项目 rev-parse，故仅在监听开启时付这份成本
    if (cfg.watch.enabled) void ensureWatch()
    if (cfg.poll.enabled) {
      for (const p of projects.value) ensurePollEntry(p.id)
      schedulePollRound()
    }
    if (cfg.network.enabled) scheduleNetworkRound()
    window.addEventListener("focus", handleFocus)
    window.addEventListener("blur", handleBlur)
    scheduleRebuild()
  }

  /**
   * 面板可见性切换（由承载组件在 Dock/Tab 显隐/文档可见性变化时调用）。
   *
   * 不可见时**停掉轮询链**：否则面板隐藏后仍按最小间隔空转，每轮对全部项目
   * statSync(index) + readFileSync(HEAD)，与「空闲零成本」目标相悖。
   * 重新可见时把退避重置回基准并立即排一轮（暂停中则只重置状态、由恢复暂停路径 probeNow 补跑）。
   */
  function setVisible(visible: boolean): void {
    if (destroyed) return
    const changed = visible !== lastVisible
    lastVisible = visible
    if (!visible) {
      if (changed) {
        cancelPollTimer()
        cancelNetworkTimer()
      }
      return
    }    // 不可见 → 可见：重置退避节奏，避免等满 maxIntervalMs 才刷新。
    // ⚠️ 状态更新（lastVisible/interval）必须在暂停判断之前完成：
    //    否则「可见但处于暂停」时提前 return 会把 lastVisible 留在 true，
    //    之后解除暂停再次 setVisible(true) 被去重，面板可能停在旧快照直到下一个定时器周期。
    if (changed) for (const entry of pollEntries.values()) entry.interval = getConfig().poll.intervalMs
    if (isPaused()) return
    cancelPollTimer()
    schedulePollRound()
    // 隐藏期间网络定时器已被取消：重新可见时按剩余间隔重排（已到期则立即补一轮）。
    scheduleNetworkRound()
  }

  /**
   * 周期性：清理已删项目 + 重建失效监听。
   * git gc 会删掉 packed-refs / refs 下文件使 watcher 静默失效，项目增删也需要补建。
   *
   * ⚠️ 不再清 gitdir 缓存：原实现每 5 分钟清空并置 entry.gitDir=undefined，
   * 使下一轮为每个项目重付一次 `rev-parse --absolute-git-dir`（N 个进程/5min）。
   * gitdir 只在「项目集合/路径变化」时可能变，那由 syncProjects() 统一失效。
   */
  function scheduleRebuild(): void {
    if (destroyed) return
    rebuildTimer = timers.setTimeout(() => {
      rebuildTimer = null
      if (destroyed) return
      // 已删除的项目解除监听并清调度状态（避免句柄与缓存泄漏）
      const alive = new Set(projects.value.map((p) => p.id))
      for (const id of [...pollEntries.keys()]) {
        if (alive.has(id)) continue
        watcher?.unwatch(id)
        pollEntries.delete(id)
        gitDirCache.delete(id)
        scheduler.clearProject(id)
      }
      void ensureWatch()
      scheduleRebuild()
    }, REBUILD_INTERVAL_MS)
  }

  /** 项目集合变化时重排（新增补监听与轮询状态；删除由下轮 rebuild 清理） */
  function syncProjects(): void {
    if (destroyed) return
    // 项目集合变了，gitdir 缓存可能对应已删除/改路径的项目，整体失效重解析
    gitDirCache.clear()
    for (const entry of pollEntries.values()) {
      entry.gitDir = undefined
      entry.lastIndexMtime = undefined
      entry.lastHeadMarker = undefined
      entry.skippedRounds = undefined
    }
    visibleIds.clear()
    const cfg = getConfig()
    if (cfg.watch.enabled) void ensureWatch()
    if (cfg.poll.enabled) {
      for (const p of projects.value) ensurePollEntry(p.id)
    }
  }

  /** 配置变更后重排（开关/间隔改动立即生效，无需重启面板） */
  function applyConfig(): void {
    if (destroyed) return
    const cfg = getConfig()
    // 基准间隔可能被改小：已退避的项目一律回到新基准
    for (const entry of pollEntries.values()) entry.interval = cfg.poll.intervalMs

    if (pollTimer !== null) { timers.clear(pollTimer); pollTimer = null }
    cancelNetworkTimer()

    if (!cfg.watch.enabled) {
      watcher?.destroy()
      watcher = null
    } else {
      void ensureWatch()
    }
    if (cfg.poll.enabled) schedulePollRound()
    if (cfg.network.enabled) scheduleNetworkRound()
  }  /**
   * 立即探测一次（用户点「立即检测」/ 解除暂停时调用）。
   *
   * 清零预筛基准：用户主动要求，不能因「看起来没变化」被跳过。
   * 同时取消待发定时器，保证这次主动探测与既有调度链**合并为一轮**而非并发两轮。
   *
   * ⚠️ 与 `pollRound` 的可见性门控不同：这是**显式用户动作**，即便此刻
   * `isActive()` 为假（如独立窗口切到后台再点按钮）也应给出反馈而非静默无操作。
   * 故此处不经 `pollRound` 的早退分支，改为无条件执行一轮本地状态查询。
   */
  async function probeNow(): Promise<void> {
    if (destroyed || isPaused()) return
    const cfg = getConfig()
    for (const entry of pollEntries.values()) {
      entry.interval = cfg.poll.intervalMs
      entry.lastIndexMtime = undefined
      entry.lastHeadMarker = undefined
      // 清空跳过计数：用户主动要求，不能因「看起来没变化」被预筛跳过或提前触发兜底
      entry.skippedRounds = undefined
      // 路径可能在面板外被改过：一并失效 gitdir 缓存，让本轮重新解析
      entry.gitDir = undefined
    }
    gitDirCache.clear()
    cancelPollTimer()
    await runPollRoundNow()
  }

  /**
   * 无条件跑一轮（不做可见性/暂停门控——调用方负责判定）。
   * `pollRound` 保留门控语义供自动调度使用，此处供显式动作使用。
   *
   * 在途合并：focus 事件与定时器可能同时进入；并发两条轮询链会让每个项目在一次切换中
   * 被查两遍（每次 2~3 个 git 进程），故用 roundInFlight 把并发调用合并为一次。
   */
  async function runPollRoundNow(): Promise<void> {
    // 在途合并：不能直接丢弃请求（调用方可能刚 cancelPollTimer，丢弃会导致链停摆）。
    // 标记 pending，由在途那一轮结束后补跑。
    if (roundInFlight) {
      roundPending = true
      return
    }
    roundInFlight = true
    try {
      do {
        roundPending = false
        let anyChanged = false
        // 并发跑（见 PROBE_ROUND_CONCURRENCY 说明）：串行 `for...await` 会让 20 个项目
        // 一轮耗掉 8~12s，且单个慢项目堵住整轮。anyChanged 在单线程里并发累加是安全的。
        const eligible = projects.value.filter((p) => isEligible(p.id))
        await poolProcess(eligible, PROBE_ROUND_CONCURRENCY, async (project) => {
          if (destroyed) return
          // 单项目超时按「无变化」处理：整轮不能被一个卡死的仓库拖住（见 PROBE_PROJECT_TIMEOUT_MS）
          if (await withTimeout(pollOnce(project), PROBE_PROJECT_TIMEOUT_MS, false)) anyChanged = true
        })
        // 销毁后不再回调（池内守卫只能拦住「还没开始的项目」，拦不住本轮已跑完的部分）
        if (destroyed) return
        onProbeResult?.(anyChanged, Date.now())
      } while (roundPending && !destroyed)
    } finally {
      roundInFlight = false
    }
    schedulePollRound()
  }

  function destroy(): void {
    destroyed = true
    started = false
    roundInFlight = false
    roundPending = false
    window.removeEventListener("focus", handleFocus)
    window.removeEventListener("blur", handleBlur)
    watcher?.destroy()
    watcher = null
    remoteMapping.dispose()
    pollEntries.clear()
    visibleIds.clear()
    gitDirCache.clear()
    // 显式取消待发的重建定时器：只靠 destroyed 守卫会让闭包被钉住到下次触发（最长 5 分钟）
    if (rebuildTimer !== null) timers.clear(rebuildTimer)
    rebuildTimer = null
    timers.clearAll()
    pollTimer = null
    networkTimer = null
    networkInFlight = false
    lastNetworkStartedAt = 0
    ensureWatchInFlight = null
    ensureWatchDirty = false
  }

  /** 已建立文件监听的项目数（设置面板/诊断展示） */
  function getWatchedCount(): number {
    return watcher?.watchedCount ?? 0
  }

  return {
    start,
    destroy,
    probeNow,
    syncProjects,
    refreshVisibility,
    applyConfig,
    setVisible,
    getWatchedCount,
    /**
     * 仅测试用：直接触发一次「监听命中」分类与重载。
     *
     * 真实 watcher 受 fs.watch 时序影响，无法稳定断言「新鲜度窗口内不重复查询」；
     * 这里暴露与 `__testRunRound` 同类的显式测试入口，避免测试反射访问私有函数。
     */
    __testWatchChange: (projectId: string, changedPaths: string[]): void => {
      handleWatchChange(projectId, changedPaths)
    },
    /**
     * 仅测试用：直接跑一轮并返回本轮状态快照（各项目退避间隔 / 跳过计数）。
     *
     * 生产代码不应调用 —— 正常的轮询触发路径是定时器与 focus 事件。
     * 存在的理由：预筛行为（跳过 / 强制查询 / 退避推进）只能通过「连续跑多轮」
     * 才能断言，而 probeNow 每轮都会清空基准（等于永远走首轮），无法复现连续跳过。
     * 以显式测试入口替代 `(probe as any).__private` 反射访问，避免测试与内部实现名耦合。
     */
    __testRunRound: async (): Promise<{ interval: number, skippedRounds: number }[]> => {
      await runPollRoundNow()
      return [...pollEntries.values()].map((e) => ({
        interval: e.interval,
        skippedRounds: e.skippedRounds ?? 0,
      }))
    },
  }
}
