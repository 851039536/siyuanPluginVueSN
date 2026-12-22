// gitPush 项目查询调度器：单飞去重 + 分支名复用 + 新鲜度节流 + 脏标记（查询调度的唯一权威）
import type { Ref } from "vue"
import type {
  GitProject,
  GitPushManager,
  LoadProjectStatusOptions,
  LoadStatusOptions,
  ProjectQueryKind,
  ProjectQueryScheduler,
  PushStatusInfo,
  RemoteCheckOutcome,
  RemoteRefreshDetail,
  RemoteRefreshOptions,
  RepoStateDomain,
  RepoStateRevisions,
  RunQueryOptions,
  WorkingTreeInfo,
  WorkingTreeSummary,
} from "../types"
import { ref } from "vue"
// ⚠️ 直连 utils/project.ts 而非 "../utils" 桶：桶经 utils/platform.ts 转出 `PLATFORM_META`
//    （来自 "../types" 桶，内含运行时 "siyuan" 依赖），会让本模块无法在 Node 单测环境加载
//    （useProjectQueryScheduler.spec.ts 会直接报 siyuan 包导出错误）。
//    project.ts 只依赖 types/storage（纯类型）与 nodeModules，无副作用。
import {
  applyRemoteMapping,
  findProject,
  resolveValidPath,
} from "../utils/project"
// 直连纯模块（同上）：只做值比较，无任何运行时依赖
import {
  isSamePushStatus,
  isSameWorkingTree,
  isSameWorkingTreeSummary,
  toWorkingTreeSummary,
} from "../utils/queryStateCompare"
import { PLATFORM_META } from "../types/meta"
import { getProjectRemoteNames } from "../utils/platform"

/** 在飞查询 / 新鲜度时间戳的复合键 */
function queryKey(id: string, kind: ProjectQueryKind): string {
  return `${id}:${kind}`
}

/**
 * 调度器内部选项：`shouldCache` 只用于把「命令完成但结果不完整」的查询排除在成功缓存之外。
 * 不放进公开的 RunQueryOptions，避免调用方误把一次部分失败标记成已检查。
 */
interface InternalRunOptions extends RunQueryOptions {
  shouldCache?: (result: unknown) => boolean
}

/**
 * 单卡 / 非 force 刷新跳过 `git remote -v` 的窗口。
 *
 * 远程映射的外部变更由文件监听（`.git/config`）兜底；60s 内的重复手动刷新再探测一次
 * 只是白付进程（本机约 220ms/次）。force（整卡刷新 / 单平台刷新）不受限，
 * 所以外部改名最迟 60s 后自愈。
 */
const REMOTE_DETECTION_TTL_MS = 60_000

/**
 * 项目查询调度器。
 *
 * 收敛此前分散在 5 处的调度关注点：
 *   - useGitOps        的 loadPushStatus / loadWorkingTree / loadProjectGitStatus / loadStatsData 四份实现
 *   - useRefreshOps    内联的第五份（含 refreshRemotes 与状态重查的竞态处理）
 *   - index.vue        的 loadingProjectIds Set（跨触发器项目级去重）
 *   - useCardData      的 detailsLoaded 布尔（卡片级详情去重，原实现存在并发缺口）
 *   - WorkingTreePanel 的 lastRefreshStartedAt（自动刷新最小间隔）
 *
 * 三档职责互不重叠：
 *   ① 单飞   — 同 (id, kind) 在飞时共享 Promise，失败不缓存（下次可重试）
 *   ② 新鲜度 — 成功后写时间戳，支撑 ensure 模式跳过与 minIntervalMs 节流
 *   ③ 脏标记 — 父层写操作标脏，卡片消费脏集按需重载（取代 push 型 per-域信号）
 */
export function useProjectQueryScheduler(
  manager: GitPushManager,
  projects: Ref<GitProject[]>,
): ProjectQueryScheduler {
  /** 推送状态缓存（所有权在此，useGitOps 重导出以保持既有公共面） */
  const pushStatuses = ref<Record<string, PushStatusInfo>>({})
  /** 工作区状态摘要缓存（所有权在此；轻量，不含文件列表） */
  const workingTrees = ref<Record<string, WorkingTreeSummary>>({})
  /** 工作区完整明细（含 files）；只对当前展开/详情引用的项目保留 */
  const workingTreeDetails = ref<Record<string, WorkingTreeInfo>>({})
  /** 已登记需要文件明细的项目（展开卡片/详情）；清数据不清订阅，仅在收起或卸载时移除 */
  const detailInterest = new Set<string>()
  /**
   * 最近一次完整工作区结果的有界快照（**非响应式** Map，固定上限淘汰最旧）。
   *
   * 为什么需要：摘要轮询已经拿到完整结果，若展开时一律重跑 `git status`，用户会先看到
   * 一两秒空白（大仓库更久），退化成「点开看不到变更文件」。这里只留最近 N 个原始结果，
   * 展开/重新展开在命中时同步点亮文件明细；未命中再回落到按需查询（面板显示加载中）。
   * 不放进 Vue 响应式缓存，不参与无变化比较，内存上限固定。
   */
  const workingTreeSnapshots = new Map<string, WorkingTreeInfo>()
  /** 快照条数上限：覆盖首页默认可见卡片规模，同时给大仓库的完整文件数组设硬上限 */
  const WORKING_TREE_SNAPSHOT_LIMIT = 16

  function rememberWorkingTreeSnapshot(id: string, tree: WorkingTreeInfo): void {
    workingTreeSnapshots.delete(id)
    workingTreeSnapshots.set(id, tree)
    while (workingTreeSnapshots.size > WORKING_TREE_SNAPSHOT_LIMIT) {
      const oldest = workingTreeSnapshots.keys().next().value
      if (oldest === undefined) break
      workingTreeSnapshots.delete(oldest)
    }
  }
  /** 每项目「工作区状态真的查过一次」的代数（diff 缓存失效判据，见类型注释） */
  const workingTreeEpoch = ref<Record<string, number>>({})
  /** 响应式脏信号：任何 invalidate 递增（卡片只 watch 此单值） */
  const epoch = ref(0)
  /** 成功加载版本：`lastLoadedAt` 是普通 Map，页面派生覆盖度/时间时订阅本值 */
  const queryVersion = ref(0)
  /**
   * 仓库事实版本：与 `dirty` 不同，这里只能读、不取走。
   * 页面按输入版本判断自己的快照是否过期，因此写入方只需发布一次，读取方之间不会互相消费。
   */
  const revisions = ref<Record<string, RepoStateRevisions>>({})

  function revisionOf(id: string, domain: RepoStateDomain): number {
    return revisions.value[id]?.[domain] ?? 0
  }

  /** 发布仓库事实变更；版本只增不减，项目删除后也保留旧版本供迟到结果比对 */
  function recordRepoChange(id: string, domains: readonly RepoStateDomain[]): void {
    if (domains.length === 0) return
    const current = revisions.value[id]
    const next = { ...(current ?? {} as RepoStateRevisions) }
    for (const domain of domains) next[domain] = (next[domain] ?? 0) + 1
    revisions.value = {
      ...revisions.value,
      [id]: next,
    }
  }

  /**
   * 查询域 → 仓库事实域。
   *
   * `workingTree` 在写操作里通常已由 markWrite 发布过 workspace，这里重复递增没有副作用；
   * 关键价值是覆盖不经过 markWrite 的入口（如外部 git 监听直接 invalidate 卡片域）。
   * log 类查询可能是“切分支后刷新装饰”，故这里只用于兜底，不追求版本号等于写操作次数。
   */
  const QUERY_KIND_REPO_DOMAINS: Partial<Record<ProjectQueryKind, RepoStateDomain>> = {
    workingTree: "workspace",
    conflicts: "workspace",
    log: "history",
    logStats: "history",
    graph: "history",
    reflog: "history",
    branchCompare: "history",
  }

  /** 在飞查询：键 `${id}:${kind}` → task + 是否 force（同键并发时按 force 语义决定共享或穿透）+ 发起时的写代数 */
  const inflight = new Map<string, { task: Promise<unknown>, force: boolean, writeGen: number }>()
  /** 各域最后一次成功加载时间戳（ms），支撑 ensure 与节流 */
  const lastLoadedAt = new Map<string, number>()
  /**
   * 每项目上次后台远程检查失败的时间戳（ms）。
   *
   * 失败不写 `lastLoadedAt`（结果不可信，不能算「查过了」），所以没有这层记录时，
   * 每次切回「需同步」都会对不可达远程重新付一次超时。冷却窗口内后台路径直接跳过，
   * 但仍计入本轮 failed（空态继续如实提示）；手动刷新与项目编辑不受影响。
   */
  const remoteCheckFailedAt = new Map<string, number>()
  /** 每 (项目, 远程) 最近一次成功检查时间（ms）；项目级 remoteRefresh 新鲜度由它派生 */
  const remoteFreshAt = new Map<string, number>()
  /** 每 (项目, 远程) 最近一次失败时间（ms）；只冷却失败的远程，不牵连同项目其他平台 */
  const remoteFailedAt = new Map<string, number>()
  /** 每项目在飞的后台单分支 fetch 控制器：用户手动刷新优先时用它中止后台任务 */
  const branchOnlyControllers = new Map<string, AbortController>()
  /** 每项目最近一次 `git remote -v` 探测时间（ms）；TTL 内跳过重复探测，见 REMOTE_DETECTION_TTL_MS */
  const remoteDetectionAt = new Map<string, number>()
  /** 每项目「本地写操作」代数（markWrite 递增；只用于 run 的在飞复用判据，无 UI 消费者） */
  const writeGenerations = new Map<string, number>()
  /** 分支名缓存：分支名是 pushStatus / workingTree 的共同前置，缓存后每轮至多 1 次 rev-parse */
  const branchCache = new Map<string, string>()
  /** 脏域集合（非响应式；epoch 负责通知，脏集负责「哪些域」） */
  const dirty = new Map<string, Set<ProjectQueryKind>>()
  /**
   * 每项目查询代数：clearProject 递增，用于丢弃在飞查询的迟到结果（防旧值回写）。
   *
   * **只增不删**（项目 id 的墓碑）：clearProject 之后旧任务仍可能在飞，它们手里握着
   * 清除前读到的代数；若此时把条目删掉，`generationOf(id)` 会退回 0，恰好等于这些旧任务
   * 的发起代数，于是 `isCurrentGeneration` 判定通过，旧结果会被当成当前代写回缓存。
   * 代价是每次删除/重建项目留一个 string → number 条目，实测可忽略；要清理必须先证明
   * 该 id 没有任何在飞任务（clearProject 已删 inflight 条目，无法据此判断），收益远小于风险。
   * 详见 docs/completed/GITPUSH-NEEDS-SYNC-P2-CLEANUP-PLAN-2026-12-07.md 的 P2-3。
   */
  const generations = new Map<string, number>()
  /** 每 (id, kind) 查询序号：仅最新任务允许落库，防止 force 穿透后旧任务晚到覆盖新结果 */
  const runSeq = new Map<string, number>()
  /**
   * 每项目在飞的后台单分支刷新（branchOnly）。
   *
   * 手动/全量刷新必须先等它结束：`run` 的在飞键只有 id+kind，非 force 的全量刷新
   * 若直接 join 单分支任务，会被静默降级成「只刷当前分支」（prune / 其他分支都不更新）；
   * 等它结束再走完整 fetch，也避免同一 remote 并发 fetch 抢 ref 锁。
   */
  const branchOnlyTails = new Map<string, Promise<unknown>>()
  /**
   * 每项目「单平台刷新」串行链。
   *
   * 为什么不能复用 `run` 的单飞键：键只有 id+kind，两个**不同平台**的刷新若共用
   * `remoteRefresh`，后一个会直接复用前一个的 Promise 而被静默跳过（少刷一个平台）；
   * 而放任两者并发，又会在同一仓库上撞 `.git/FETCH_HEAD` 锁。所以改成「每项目一条
   * Promise 链」：同项目的远程 fetch 排队执行，不同平台都不会丢。
   */
  const platformRefreshChains = new Map<string, Promise<unknown>>()
  /** 已排队 / 执行中的（项目 → 远程名集合）：同一平台连点只发一次网络请求 */
  const platformRefreshPending = new Map<string, Set<string>>()

  function generationOf(id: string): number {
    return generations.get(id) ?? 0
  }

  function writeGenerationOf(id: string): number {
    return writeGenerations.get(id) ?? 0
  }

  function isCurrentGeneration(id: string, gen: number): boolean {
    return generationOf(id) === gen
  }

  /**
   * 标记该项目完成了一次本地写操作（见 ProjectQueryScheduler.markWrite 的类型注释）。
   * 递增后，写之前发起的所有在飞查询都会在 `run` 里失去复用资格 —— 它们的快照可能取自写之前。
   */
  function markWrite(id: string): void {
    writeGenerations.set(id, writeGenerationOf(id) + 1)
    // markWrite 的契约是“本地写已成功”。即使调用方只重载工作区、没再标卡片脏，
    // 行数统计等依赖工作区内容的快照也必须能看见这次变化。
    recordRepoChange(id, ["workspace"])
  }

  // ── ① 单飞原语 ──

  async function run<T>(
    id: string,
    kind: ProjectQueryKind,
    load: (isLatest: () => boolean) => Promise<T>,
    opts?: InternalRunOptions,
  ): Promise<T> {
    const key = queryKey(id, kind)
    // 非 force 请求共享任意在飞任务；force 请求只在在飞任务本身也是 force 时共享，
    // 否则穿透后台探测的在飞查询，确保手动刷新拿到新分支/新状态（两个 force 仍去重）。
    //
    // ⚠️ 写代数不同时必须新建：那个在飞任务是在**写之前**发起的，快照可能取自写之前
    //    （典型：后台探测的 status 读到了丢弃/提交前的磁盘），复用它等于把旧状态写回缓存，
    //    表现为卡片继续显示已不存在的变更、点开差异却是空的，直到手动刷新。force 语义本身
    //    表达不了「跨写操作」这件事，故这里是独立判据（force 任务同样不复用）。
    const pending = inflight.get(key)
    const writeGen = writeGenerationOf(id)
    const pendingFrozenByWrite = pending !== undefined && pending.writeGen !== writeGen
    if (pending && !pendingFrozenByWrite && (!opts?.force || pending.force)) return pending.task as Promise<T>

    // 新建任务即抢占序号：force 穿透后旧任务即使晚到，也不再是最新任务
    const token = (runSeq.get(key) ?? 0) + 1
    runSeq.set(key, token)
    const isLatest = (): boolean => runSeq.get(key) === token

    const task = (async () => {
      const gen = generationOf(id)
      const result = await load(isLatest)
      // 查询期间被 clearProject 或被更新的同域查询抢占：不写新鲜度，后续 ensure 仍会重试
      // 部分远程失败等「完成了但结果不完整」的查询由 shouldCache 拒绝写入成功时间
      if (isLatest() && isCurrentGeneration(id, gen) && (opts?.shouldCache?.(result) ?? true)) {
        lastLoadedAt.set(key, Date.now())
        queryVersion.value++
      }
      return result
    })()
    inflight.set(key, {
      task,
      force: !!opts?.force,
      writeGen,
    })
    try {
      return await task
    } finally {
      // 失败不缓存：无论成败都清在飞条目，调用方可立即重试
      if (inflight.get(key)?.task === task) inflight.delete(key)
    }
  }

  function has(id: string, kind: ProjectQueryKind): boolean {
    return lastLoadedAt.has(queryKey(id, kind))
  }

  function loadedAt(id: string, kind: ProjectQueryKind): number | undefined {
    return lastLoadedAt.get(queryKey(id, kind))
  }

  function remoteKey(id: string, remote: string): string {
    return `${id}\0${remote}`
  }

  function configuredRemoteNames(id: string): string[] {
    const project = findProject(projects, id)
    return project ? getProjectRemoteNames(project).map((r) => r.name) : []
  }

  function forEachRemoteEntry(map: Map<string, number>, id: string, fn: (key: string, value: number) => void): void {
    const prefix = `${id}\0`
    for (const [key, value] of [...map.entries()]) {
      if (key.startsWith(prefix)) fn(key, value)
    }
  }

  function isRemoteFresh(id: string, remote: string, withinMs: number): boolean {
    const at = remoteFreshAt.get(remoteKey(id, remote))
    return at !== undefined && Date.now() - at < withinMs
  }

  function markRemoteFresh(id: string, remote: string, at = Date.now()): void {
    const key = remoteKey(id, remote)
    remoteFreshAt.set(key, at)
    remoteFailedAt.delete(key)
  }

  function markRemoteFailed(id: string, remote: string, at = Date.now()): void {
    const key = remoteKey(id, remote)
    remoteFailedAt.set(key, at)
    remoteFreshAt.delete(key)
  }

  function isFresh(id: string, kind: ProjectQueryKind, withinMs: number): boolean {
    // remoteRefresh 是项目级聚合：任一已配置远程不新鲜，整个项目就不能算已检查。
    // 无远程项目仍走原有 lastLoadedAt 口径。
    if (kind === "remoteRefresh") {
      const names = configuredRemoteNames(id)
      if (names.length > 0) return names.every((name) => isRemoteFresh(id, name, withinMs))
    }
    const at = lastLoadedAt.get(queryKey(id, kind))
    return at !== undefined && Date.now() - at < withinMs
  }

  /** 记录一次后台远程检查失败（冷却窗口内不再重试）；传 remote 只冷却该远程 */
  function markRemoteCheckFailed(id: string, remote?: string): void {
    const now = Date.now()
    if (remote) {
      markRemoteFailed(id, remote, now)
      return
    }
    remoteCheckFailedAt.set(id, now)
    forEachRemoteEntry(remoteFreshAt, id, (key) => remoteFreshAt.delete(key))
  }

  /** 清除失败记录；不传 remote 清整项目（编辑/删除/手动全量成功），传 remote 只清该远程 */
  function clearRemoteCheckFailure(id: string, remote?: string): void {
    if (remote) {
      remoteFailedAt.delete(remoteKey(id, remote))
      return
    }
    remoteCheckFailedAt.delete(id)
    forEachRemoteEntry(remoteFailedAt, id, (key) => remoteFailedAt.delete(key))
  }

  /** 该项目（或指定远程）是否仍在失败冷却窗口内（后台路径据此跳过，避免每轮重付超时） */
  function isRemoteCheckCoolingDown(id: string, withinMs: number, remote?: string): boolean {
    if (remote) {
      const at = remoteFailedAt.get(remoteKey(id, remote))
      return at !== undefined && Date.now() - at < withinMs
    }
    const at = remoteCheckFailedAt.get(id)
    if (at !== undefined && Date.now() - at < withinMs) return true
    let anyCooling = false
    forEachRemoteEntry(remoteFailedAt, id, (_key, value) => {
      if (Date.now() - value < withinMs) anyCooling = true
    })
    return anyCooling
  }

  // ── ②+③ 脏标记 ──

  function invalidate(id: string, ...kinds: ProjectQueryKind[]): void {
    if (kinds.length === 0) return
    let set = dirty.get(id)
    if (!set) {
      set = new Set()
      dirty.set(id, set)
    }
    for (const k of kinds) set.add(k)
    const domains = new Set<RepoStateDomain>()
    for (const kind of kinds) {
      const domain = QUERY_KIND_REPO_DOMAINS[kind]
      if (domain) domains.add(domain)
    }
    recordRepoChange(id, [...domains])
    // 单值信号：卡片只需比较 epoch，无需 O(卡片数 × 域数) 的 getter 求值
    epoch.value++
  }

  function consumeDirty(id: string): Set<ProjectQueryKind> | undefined {
    const set = dirty.get(id)
    if (!set) return undefined
    dirty.delete(id)
    return set
  }

  // ── 分支名（pushStatus / workingTree 的共同前置） ──

  async function resolveBranch(id: string, opts?: { force?: boolean }): Promise<string> {
    if (!opts?.force) {
      const cached = branchCache.get(id)
      if (cached !== undefined) return cached
    }
    return run(id, "branch", async (isLatest) => {
      const gen = generationOf(id)
      const project = findProject(projects, id)
      if (!project) return ""
      const branch = await manager.getBranch(resolveValidPath(project))
      // 仅缓存非空分支：空串代表 detached HEAD / 空仓库 / 路径失效，
      // 缓存会使项目修复后永远拿不到分支名（原实现每次都重试）
      if (branch && isLatest() && isCurrentGeneration(id, gen)) branchCache.set(id, branch)
      return branch
    }, opts)
  }

  function setBranch(id: string, branch: string): void {
    branchCache.set(id, branch)
  }

  // ── 状态查询 ──

  async function loadPushStatus(id: string, opts?: LoadStatusOptions): Promise<void> {
    await run(id, "pushStatus", async (isLatest) => {
      const gen = generationOf(id)
      const branch = opts?.branch ?? (await resolveBranch(id))
      const status = await manager.checkPushStatus(id, { branch })
      // 期间被编辑/删除，或被更新的同域查询抢占：迟到结果不得覆盖新状态
      if (!isLatest() || !isCurrentGeneration(id, gen)) return
      // 值未变就**不替换对象引用**：下游（卡片 diff 缓存、统计 computed、watch）全靠引用判变化，
      // 后台探测每轮无条件赋新对象会让「什么都没变的一轮」也触发整片重算与缓存失效。
      if (isSamePushStatus(pushStatuses.value[id], status)) return
      pushStatuses.value[id] = status
    }, { force: opts?.force })
  }

  async function loadWorkingTree(id: string, opts?: LoadStatusOptions): Promise<void> {
    await run(id, "workingTree", async (isLatest) => {
      const gen = generationOf(id)
      const project = findProject(projects, id)
      if (!project) return
      // ⚠️ 只有在**调用方显式给了分支名**时才这里解析；否则一律留空交给
      //    WorktreeOps.getWorkingTreeStatus 走 v2 单调用路径（一次 git 同时拿分支+工作区）。
      //
      //    历史写法是 `opts?.branch ?? (await resolveBranch(id))` —— 这会让每次
      //    独立调用 loadWorkingTree（卡片工作区刷新、handleRefresh 等）都先付一次
      //    rev-parse，v2 合并省下的进程又被赔回去。缓存命中时看似免费，但
      //    缓存未命中/被 clearProject 后就是一次白跑的进程。
      //
      //    P2-3 之后 v2 是唯一生产路径（`opts.branch` 只作 v1 回退提示），
      //    这条「不传缓存分支名」的约定依然要守：传了就放弃了「顺带刷新 HEAD」。
      const branch = opts?.branch
      const tree = await manager.getWorkingTreeStatus(resolveValidPath(project), {
        branch,
      })
      if (!isLatest() || !isCurrentGeneration(id, gen)) return
      // 「刚查过一次」是 diff 缓存唯一可靠的失效信号（内容可能变了，即使快照完全相同）
      workingTreeEpoch.value[id] = (workingTreeEpoch.value[id] ?? 0) + 1
      const summary = toWorkingTreeSummary(tree)
      // 摘要按固定字段去重：无变化轮次保持引用稳定；比较成本与变更文件数无关
      if (!isSameWorkingTreeSummary(workingTrees.value[id], summary)) {
        workingTrees.value[id] = summary
      }
      // 文件明细只给已登记详情兴趣（展开卡片）或已保留明细的项目；摘要轮询不落完整文件数组。
      // 在结果落地时才读 detailInterest：与在飞摘要查询共享单飞的任务若中途登记了详情兴趣，
      // 也能在同一次结果里拿到明细，不必再补一次 git status。
      if (detailInterest.has(id) || id in workingTreeDetails.value) {
        const previousDetails = workingTreeDetails.value[id]
        if (!previousDetails || !isSameWorkingTree(previousDetails, tree)) {
          workingTreeDetails.value[id] = tree
        }
        // 明细已在响应式缓存持有，不再保留第二份快照引用
        workingTreeSnapshots.delete(id)
      } else {
        // 折叠态摘要轮询：完整结果仅进有界非响应式快照，供随后展开同步复用
        rememberWorkingTreeSnapshot(id, tree)
      }
      // 分支名回填缓存 —— **这是本模块唯一的写入点**（另两处曾各写一次，守卫还不一致，
      // 已移除）。理由：只有这里刚读过 HEAD（v2 路径）或由调用方显式提供，
      // 是当前最可信的分支名来源。仅在非空时写：空串代表 detached / 空仓库 / 路径失效，
      // 缓存会让项目修复后永远拿不到分支名。
      // ⚠️ v1 路径（调用方显式给 branch）也会写，那正是调用方的意图，可接受。
      const settled = summary.branch
      if (settled) setBranch(id, settled)
    }, { force: opts?.force })
  }

  /**
   * 详情路径按需保留文件明细。
   *
   * 先登记兴趣再加载：即使已有摘要查询在飞，也能在结果落地时把同一次 `git status`
   * 的完整文件列表留存到 `workingTreeDetails`；已有明细时直接复用（除非显式 force）。
   */
  async function ensureWorkingTreeDetails(id: string, opts?: LoadStatusOptions): Promise<void> {
    if (!findProject(projects, id)) return
    detailInterest.add(id)
    if (workingTreeDetails.value[id] && !opts?.force) return
    if (!opts?.force) {
      const snapshot = workingTreeSnapshots.get(id)
      if (snapshot) {
        // 同步命中最近一次摘要查询的完整结果：展开即出文件行，无需再等一次 git status
        workingTreeDetails.value[id] = snapshot
        workingTreeSnapshots.delete(id)
        return
      }
    }
    await loadWorkingTree(id, opts)
  }

  /** 收起/卸载卡片后释放完整文件明细（摘要仍保留，供折叠摘要与统计使用） */
  function releaseWorkingTreeDetails(id: string): void {
    detailInterest.delete(id)
    const detail = workingTreeDetails.value[id]
    if (detail) {
      // 释放响应式明细前留一份有界快照：马上重新展开无需再等 git status
      rememberWorkingTreeSnapshot(id, detail)
      delete workingTreeDetails.value[id]
    }
  }

  /** ensure 模式是否可跳过（两域都已有成功结果） */
  function statusAlreadyLoaded(id: string): boolean {
    return has(id, "pushStatus") && has(id, "workingTree")
  }

  async function loadStatus(id: string, opts?: LoadProjectStatusOptions): Promise<void> {
    const mode = opts?.mode ?? "refresh"
    if (mode === "ensure" && statusAlreadyLoaded(id)) return
    // 节流：refresh 时距上次成功过近则跳过（自动刷新与面板内操作的去重）
    if (mode === "refresh" && opts?.minIntervalMs && isFresh(id, "workingTree", opts.minIntervalMs)) return

    const project = findProject(projects, id)
    if (!project) return

    // ── 分支名来源（决定能否省掉一次 git 进程）──
    // 目标：让 loadWorkingTree 走 WorktreeOps 的 v2 单调用路径（一次 git 同时返回
    // 分支名与工作区），因此这里**尽量不预先 resolveBranch**（那会多付一次进程）。
    //
    // 关键区分（曾经的错误实现，勿回退）：
    //   · `opts.branch` = 调用方**显式**传入，可信且新鲜（如 refreshRemote 刚 force 解析过）
    //     ⇒ 直接透传给 loadWorkingTree 走 v1，省下这一次进程
    //   · `workingTrees.value[id].branch` = **上一次查询的缓存** ⇒ **绝不能**透传！
    //     若透传，WorktreeOps 会因 opts.branch 存在而走 v1 且不回查 HEAD，
    //     于是「缓存里有值 ⇒ 永远 v1 ⇒ 永远不刷新分支名」形成死循环，
    //     v2 合并只在每个项目首次加载时生效一次，之后全部退回旧路径（P0 收益归零）。
    //     而且外部 checkout 后缓存不会失效，分支名会静默陈旧。
    //   · 两者都没有 ⇒ 留空交给 v2 自取，取回后回填缓存。
    const explicitBranch = opts?.branch || ""

    const needPushStatus = !(mode === "ensure" && has(id, "pushStatus"))
    const needWorkingTree = !(mode === "ensure" && has(id, "workingTree"))

    // 工作区查询：仅在调用方显式给了分支名时透传（走 v1）；
    // 否则**一律留空**交给 v2 刷新分支名 —— 即便缓存里已有值也不透传（见上方说明）。
    const workingTreeTask = needWorkingTree
      ? loadWorkingTree(id, { branch: explicitBranch || undefined })
      : Promise.resolve()

    /**
     * pushStatus 需要一个分支名才能算 ahead/behind。
     *
     * 取法按「是否已经有可信分支名」分两种，**关键是绝不与 v2 重复解析**：
     *   · 显式传入或有缓存 ⇒ 立即发起，与工作区查询重叠
     *   · 都没有 ⇒ 等工作区查询的 v2 结果把 branch 写进 workingTrees，再从这里取。
     *     此时**不能**再调 resolveBranch —— 那会额外发一次 rev-parse，
     *     与 v2 的 status 构成「2 次进程」，把 P0 省下的那一次又赔回去。
     *     只有在 v2 也没拿到分支（查询失败/空仓库/detached）时，才回退 resolveBranch 兜底。
     */
    const pushStatusTask = (async () => {
      if (!needPushStatus) return

      // pushStatus 用「显式 > 缓存 > 等 v2」三级取：缓存值对 pushStatus 是可接受的
      // （它只需一个能对上 refs/remotes 的分支名，且下方 loadWorkingTree 会顺带刷新缓存）
      let branch = explicitBranch || workingTrees.value[id]?.branch || ""
      if (!branch) {
        // 等 v2 结果落地（workingTreeTask 已完成 or 未发起），再从缓存读
        await workingTreeTask
        branch = workingTrees.value[id]?.branch || ""
      }
      if (!branch) {
        // v2 未产出分支名（空仓库 / detached / 查询失败）：兜底走一次解析。
        // 此路径下 v2 本就未多付进程（它已失败或确实无分支），故不算重复。
        branch = await resolveBranch(id)
      }
      if (!branch) return
      await loadPushStatus(id, { branch })
    })()

    await Promise.all([workingTreeTask, pushStatusTask])
  }

  /** 后台单分支检查落每远程状态；旧返回无明细时按整体成败回退到全部已配置远程 */
  function recordBranchOnlyOutcomes(
    id: string,
    result: { failures: number, remoteOutcomes?: RemoteCheckOutcome[] },
  ): void {
    const now = Date.now()
    if (result.remoteOutcomes?.length) {
      for (const item of result.remoteOutcomes) {
        if (item.status === "ok" || item.status === "unknown") markRemoteFresh(id, item.name, now)
        else if (item.status === "failed") markRemoteFailed(id, item.name, now)
      }
      return
    }
    const names = configuredRemoteNames(id)
    for (const name of names) {
      if (result.failures === 0) markRemoteFresh(id, name, now)
      else markRemoteFailed(id, name, now)
    }
  }

  /** 全量 / 单平台刷新落每远程状态；fetched 与 errorEntries 均缺失时按整体成败回退 */
  function recordFetchOutcomes(
    id: string,
    requestedNames: string[],
    fetched: string[],
    errorEntries: { remote: string, error: string }[] | undefined,
    failures: number,
  ): void {
    const now = Date.now()
    const targets = requestedNames.length > 0 ? requestedNames : configuredRemoteNames(id)
    const successSet = new Set(fetched)
    const errorSet = new Set((errorEntries ?? []).map((e) => e.remote))
    if (successSet.size === 0 && errorSet.size === 0) {
      for (const name of targets) {
        if (failures === 0) markRemoteFresh(id, name, now)
        else markRemoteFailed(id, name, now)
      }
      return
    }
    for (const name of successSet) markRemoteFresh(id, name, now)
    for (const name of errorSet) markRemoteFailed(id, name, now)
  }

  /**
   * 单平台刷新（`refreshRemote` 的 `remotes` 分支）。
   *
   * 与全量刷新共用「fetch → 重算该项目全部远程状态」的收尾，但有三处刻意的不同：
   *   1. 只 fetch 指定远程，其他平台的 `refs/remotes/*` 保持上一次快照；
   *   2. 只标记 *被刷新的远程* 新鲜；项目级 `remoteRefresh` 新鲜度由全部已配置远程派生，
   *      所以只刷一个平台时项目整体仍不算新鲜（其余平台不会被后台跳过）；
   *   3. 不跑 `git remote -v`（远程名来自卡片当前映射，配置变更走整卡刷新）。
   */
  async function refreshRemoteNames(
    id: string,
    opts: RemoteRefreshOptions & { remotes: string[] },
  ): Promise<RemoteRefreshDetail | null> {
    const names = [...new Set(opts.remotes)]
    const pending = platformRefreshPending.get(id)
    const fresh = names.filter((name) => !pending?.has(name))
    if (fresh.length === 0) {
      // 同一平台连点：等已排队的那笔收尾即可（按钮 loading 保持到它结束），不再发一次 fetch
      const tail = platformRefreshChains.get(id)
      if (tail) await tail.catch(() => {})
      return null
    }
    const pendingSet = pending ?? new Set<string>()
    for (const name of fresh) pendingSet.add(name)
    platformRefreshPending.set(id, pendingSet)

    // 排队前先记下**此刻**已在飞的远程刷新：执行时不能再读，否则会与
    // 「全量刷新等待本链」互相等待（全量等本链、本链又等全量 ⇒ 死锁）。
    const fullAtQueue = inflight.get(queryKey(id, "remoteRefresh"))?.task
    const branchOnlyAtQueue = branchOnlyTails.get(id)

    const prev = platformRefreshChains.get(id) ?? Promise.resolve()
    const task = prev.catch(() => {}).then(async () => {
      try {
        if (fullAtQueue) await fullAtQueue.catch(() => {})
        if (branchOnlyAtQueue) await branchOnlyAtQueue.catch(() => {})
        if (opts.signal?.aborted) throw new Error("操作已取消")
        // 代数在真正开跑时才取：排队期间项目可能被编辑 / 删除
        const gen = generationOf(id)
        const fetched = await manager.fetchAllForProject(id, {
          timeoutMs: opts.timeoutMs,
          signal: opts.signal,
          remotes: fresh,
        })
        if (fetched.updated) recordRepoChange(id, ["remoteRefs"])
        if (opts.signal?.aborted) throw new Error("操作已取消")
        if (!isCurrentGeneration(id, gen)) return null
        const missingRequested = fetched.fetched.length === 0 && fetched.failures === 0 && fetched.errors.length === 0
        if (!missingRequested) {
          recordFetchOutcomes(id, fresh, fetched.fetched, fetched.errorEntries, fetched.failures)
        }
        // fetch 不改 HEAD：手动路径（force）重解析一次（用户可能在终端切过分支）；
        // 非 force 复用缓存，省掉这次 rev-parse
        const branch = opts.force
          ? await resolveBranch(id, { force: true })
          : branchCache.get(id) || await resolveBranch(id)
        // 状态重查必须 force：否则会复用 fetch 之前发起的在飞查询，拿回旧 ahead/behind
        if (branch) await loadPushStatus(id, { branch, force: true })
        // 单平台刷新是用户点出来的显式动作：失败必须冒泡给调用方弹提示。
        // （整卡 / 批量刷新才把错误交给状态徽章与汇总，见 fetchAllForProject 的调用方）
        // 首条通常是路径回退告警，最后一条才是 git 的真实报错，取后者。
        if (fetched.errors.length > 0) {
          throw new Error(fetched.errors[fetched.errors.length - 1])
        }
        // 远程名在项目配置里找不到时 git 根本不会执行：不能当成「刷新成功」
        if (fetched.fetched.length === 0) {
          throw new Error(`未找到远程 ${fresh.join(" / ")}`)
        }
        return {
          failures: fetched.failures,
          unknown: 0,
          errors: fetched.errors,
          fetchErrors: fetched.errorEntries ?? [],
          fetched: fetched.fetched,
          updated: fetched.updated,
        }
      } finally {
        const set = platformRefreshPending.get(id)
        if (set) {
          for (const name of fresh) set.delete(name)
          if (set.size === 0) platformRefreshPending.delete(id)
        }
      }
    })
    platformRefreshChains.set(id, task)
    try {
      return await task
    } finally {
      if (platformRefreshChains.get(id) === task) platformRefreshChains.delete(id)
    }
  }

  /**
   * 统一远程刷新管线。合并此前两条会各自 fetch 的入口
   * （handleFetchAll 直调 fetchAllForProject 与 handleRefreshRemoteStatus 经 checkPushStatus 内部 fetch）：
   * 单飞后同一项目同时触发两个 force 入口仍只产生一轮网络 fetch；
   * 手动 force 会穿透后台非 force 探测（见 opts.force）。
   * 本管线是全局唯一的「fetch 后重查状态」路径，checkPushStatus 不再承担 fetch 职责。
   *
   * @param opts.force `true` 时**强制重新解析分支名**（多付一次 rev-parse）；
   *   同时让本次刷新穿透「非 force 的在飞刷新」，避免手动操作被后台探测的在飞查询复用。
   *   （两个 force 刷新仍共享同一任务。）
   *   何时需要：分支可能在面板外被切换，且接下来要拿新分支去比对 refs/remotes。
   *   何时不需要：普通「拉取最新状态」——fetch 不会改 HEAD，复用工作区缓存的分支名即可，
   *   省掉的这次进程在批量场景（N 个项目）下等于 N 次进程创建。
   * @param opts.timeoutMs 单远程 fetch 超时（ms）。后台批量检测应传短超时，
   *   避免不可达远程各自挂满默认 240s 造成「整批永久无结果」。
   * @returns 远程检查结果摘要（fetch 失败/无法判定的平台数），供调用方累计失败提示。
   *          完整刷新返回 `{ failures: 失败的远程数, unknown: 0 }`（批量「刷新远程」据此汇总）；
   *          单平台刷新成功返回 null、失败直接抛错（调用方要能弹提示）。
   * @param opts.branchOnly 后台「需同步」检查用：对仍需检查的远程并行单分支 fetch；
   *   逐远程 behind 不在这里算，由 fetch 后的 `loadPushStatus` 一次 `for-each-ref` 统一算完。
   *   整体失败数 >0 时不写项目级新鲜度，但成功远程仍按逐远程结果写新鲜度。
   *   被同项目非 branchOnly 刷新抢占时，后台任务主动中止并返回 `superseded`（不写状态）。
   * @param opts.signal 取消信号；中止后抛错，使 `run` 不写新鲜度（下次进入仍会重试）。
   */
  async function refreshRemoteDetailed(
    id: string,
    opts?: RemoteRefreshOptions,
  ): Promise<RemoteRefreshDetail | null> {
    const externalSignal = opts?.signal
    // 后台单分支任务用自己的控制器，便于被同项目的手动刷新主动抢占（AbortSignal 组合）
    let branchController: AbortController | null = null
    let detachExternalAbort: (() => void) | null = null
    if (opts?.branchOnly) {
      branchController = new AbortController()
      if (externalSignal) {
        if (externalSignal.aborted) {
          branchController.abort()
        } else {
          const onExternalAbort = (): void => branchController?.abort()
          externalSignal.addEventListener("abort", onExternalAbort, { once: true })
          detachExternalAbort = () => externalSignal.removeEventListener("abort", onExternalAbort)
        }
      }
      branchOnlyControllers.set(id, branchController)
    }
    const signal = branchController?.signal ?? externalSignal
    const isSuperseded = (): boolean => !!branchController && branchController.signal.aborted && !externalSignal?.aborted
    /** 中止即抛错：`run` 只在 load 正常返回后写 lastLoadedAt，抛错可避免把「没查完」记成「已查」 */
    const throwIfAborted = (): void => {
      if (signal?.aborted) throw new Error("操作已取消")
    }
    throwIfAborted()
    // 手动/全量刷新不得复用后台单分支任务（否则只刷当前分支）；
    // 并且要主动中止它而不是等它跑完再二次 fetch（否则用户白等一次超时、网络也重复）。
    // 中止后仍等它收尾，确保同一仓库同一时刻只有一次 fetch 在写 refs。
    if (!opts?.branchOnly) {
      branchOnlyControllers.get(id)?.abort()
      const tail = branchOnlyTails.get(id)
      if (tail) await tail.catch(() => {})
    }
    // 单平台刷新走独立分支：不进 `run` 的单飞键（否则不同平台会互相吞请求），
    // 由 `platformRefreshChains` 保证同项目的 fetch 串行、不撞 FETCH_HEAD 锁。
    if (opts?.remotes?.length && !opts?.branchOnly) return refreshRemoteNames(id, { ...opts, remotes: opts.remotes })
    const supersededDetail = (): RemoteRefreshDetail => ({
      failures: 0,
      unknown: 0,
      errors: [],
      fetchErrors: [],
      fetched: [],
      updated: false,
      superseded: true,
    })
    const execRefresh = async (isLatest: () => boolean): Promise<RemoteRefreshDetail | null> => {
      const gen = generationOf(id)
      const project = findProject(projects, id)
      if (!project) return null
      // 单平台刷新也在写同一批 refs（含 FETCH_HEAD）：等它收尾再 fetch。
      // 它只等「排队前已在飞的全量刷新」，不会反过来等本任务，故无循环等待。
      const platformTail = platformRefreshChains.get(id)
      if (platformTail) await platformTail.catch(() => {})
      // 自动/后台路径（需拉取检测、网络轮询）跳过 `git remote -v`：项目已有远程名时
      // 每轮付一次本地进程没有收益。项目尚无远程名时仍探测，保证首次发现。
      // 非 force 刷新在 TTL 内也跳过：外部改 remote 由 watcher 兜底，重复手动刷新不必再付进程。
      const hasConfiguredRemote = PLATFORM_META.some((pm) => !!project[pm.remoteProp])
      const detectionFresh = !opts?.force
        && Date.now() - (remoteDetectionAt.get(id) ?? 0) < REMOTE_DETECTION_TTL_MS
      if (!detectionFresh && (!opts?.skipRemoteDetection || !hasConfiguredRemote)) {
        // 先刷新远程配置（本地 git remote -v），避免后续用陈旧远程名 fetch
        const refreshed = await manager.refreshRemotes(id)
        remoteDetectionAt.set(id, Date.now())
        // store 已更新但 projects Ref 仍指向旧对象（卡片上的远程名会滞后）：
        // 仅在远程配置确实变化时就地替换，保持列表顺序。
        // 未变化时不替换数组：避免后台批量检查为每个项目触发一次全列表重算，
        // 也避免覆盖并发产生的非远程字段编辑（如收藏）。
        // 期间被 clearProject（编辑/删除）或被更新的刷新抢占则跳过。
        // 回写逻辑与 useRemoteMappingRefresh 共用 applyRemoteMapping（映射未变返回 null）。
        if (refreshed && isLatest() && isCurrentGeneration(id, gen)) {
          const next = applyRemoteMapping(projects.value, id, refreshed)
          if (next) projects.value = next
        }
      }
      // 已知分支名：force 必须现在重解析（fetch 不改 HEAD，解析结果同时喂给 fetch 与状态重查）；
      // 非 force 只用缓存（本地阶段 / worktree v2 已回填），缓存缺失时留给 fetch 内部解析，
      // 避免后台路径为「可能用不上的分支名」多付一次 rev-parse。
      throwIfAborted()
      const knownBranch = opts?.force
        ? await resolveBranch(id, { force: true })
        : branchCache.get(id) ?? ""

      const fetchOpts = {
        timeoutMs: opts?.timeoutMs,
        signal,
        ...(knownBranch ? { branch: knownBranch } : {}),
      }
      let outcome: RemoteRefreshDetail | null = null
      /** 本轮 fetch 确认没动任何 ref，且已有状态缓存：跳过下面的状态重算 */
      let skipStatusReload = false
      if (opts?.branchOnly) {
        // 后台「需同步」：并行 fetch 仍需检查的远程当前分支（不传 --prune、不拉 tag/子模块）；
        // behind 由下方 loadPushStatus 的一次 for-each-ref 统一算完。
        const result = await manager.fetchCurrentBranchForProject(id, {
          ...fetchOpts,
          ...(opts.remotes?.length ? { remotes: opts.remotes } : {}),
        })
        throwIfAborted()
        outcome = {
          failures: result.failures,
          unknown: result.unknown,
          errors: [],
          fetchErrors: [],
          fetched: [],
          updated: result.updated ?? false,
          remoteOutcomes: result.remoteOutcomes,
        }
        recordBranchOnlyOutcomes(id, result)
        // 只有 ref 真被更新才发布事实版本；“检查了但远程没变”不能把清理结果误标过期
        if (result.updated) recordRepoChange(id, ["remoteRefs"])
        // 与全量路径同一口径：fetch 没动任何 ref 且缓存状态就是当前分支时跳过 for-each-ref。
        // 任一项不确定（分支未知/对不上、updated 非明确 false）都照常重算，避免把旧 ahead/behind 当新结果。
        const cachedStatus = pushStatuses.value[id]
        skipStatusReload = !opts?.force
          && result.updated === false
          && !!knownBranch
          && cachedStatus?.branch === knownBranch
      } else {
        // 完整刷新：一次网络 fetch 更新全部跟踪分支。
        // 失败不再吞掉——把「失败的远程数」带回调用方，批量「刷新远程」的
        // 「成功 N / 失败 M」汇总才能如实（此前只统计抛错，表现为永远 0 失败）。
        const result = await manager.fetchAllForProject(id, {
          timeoutMs: opts?.timeoutMs,
          signal,
        })
        throwIfAborted()
        outcome = {
          failures: result.failures,
          unknown: 0,
          errors: result.errors,
          fetchErrors: result.errorEntries ?? [],
          fetched: result.fetched,
          updated: result.updated,
        }
        recordFetchOutcomes(id, configuredRemoteNames(id), result.fetched, result.errorEntries, result.failures)
        if (result.updated) recordRepoChange(id, ["remoteRefs"])
        // fetch 一条 ref 都没动且已有状态缓存：跳过这次 for-each-ref。
        // 只对非 force（批量 / 后台）生效；且必须确认缓存状态就是按当前分支算的 ——
        // 分支缓存可能已过期（终端切分支而监听/轮询都关），此时宁可多付一次进程，
        // 也不要把旧分支的 ahead/behind 当新结果。
        // 批量刷新的常见结局就是「全都没变」，N 个项目能省 N 次本地进程（本机约 250ms/次）。
        const cachedStatus = pushStatuses.value[id]
        skipStatusReload = !opts?.force
          && result.updated === false
          && !!knownBranch
          && cachedStatus?.branch === knownBranch
      }
      throwIfAborted()
      // fetch 只会更新 refs/remotes，**不会改变 HEAD/当前分支名**，故无需在 fetch 后
      // 强制 rev-parse（旧实现每次付一次进程，本机实测 0.6~1.3s）。这里复用
      // 「force 已解析 > 缓存 > resolveBranch 兜底」三级取值：正常情况缓存已命中，
      // 零进程；缓存缺失时才兜底解析一次。
      // 期间被 clearProject 或被更新的刷新抢占：停止后续状态重查，避免旧任务派生新查询覆盖新结果。
      if (!isLatest() || !isCurrentGeneration(id, gen)) return outcome
      const branch = opts?.force ? knownBranch : knownBranch || await resolveBranch(id)
      // 分支解析期间同样可能被抢占：再验一次，避免旧 refresh 触发一次迟到的状态查询
      if (!isLatest() || !isCurrentGeneration(id, gen)) return outcome
      // 状态重查必须 force：若加入别处在飞的状态查询，会拿到 fetch 之前的旧 ahead/behind
      if (branch && !skipStatusReload) {
        await loadPushStatus(id, {
          branch,
          force: true,
        })
      }
      // 收尾再验一次：中止的那一轮不得把项目标成「新鲜」，否则下次进入不会重查
      throwIfAborted()
      return outcome
    }
    const task = run(id, "remoteRefresh", async (isLatest) => {
      try {
        const result = await execRefresh(isLatest)
        // 被同项目的手动刷新抢占（run 序号已前进）：交回 superseded 而不是冒充成功/失败
        if (branchController && !isLatest() && !externalSignal?.aborted) return supersededDetail()
        return result
      } catch (e) {
        if (isSuperseded()) return supersededDetail()
        throw e
      }
    }, {
      force: !!opts?.force,
      shouldCache: (result) => {
        const detail = result as RemoteRefreshDetail | null
        return !detail?.superseded && (detail?.failures ?? 0) === 0
      },
    })
    // 记录后台单分支任务：后续全量刷新要等它收尾，不能直接 join
    if (opts?.branchOnly) {
      branchOnlyTails.set(id, task)
      void task.catch(() => {}).finally(() => {
        if (branchOnlyTails.get(id) === task) branchOnlyTails.delete(id)
        detachExternalAbort?.()
        if (branchController && branchOnlyControllers.get(id) === branchController) {
          branchOnlyControllers.delete(id)
        }
      })
    } else {
      detachExternalAbort?.()
    }
    return task
  }

  /**
   * 兼容旧调用方的摘要返回：批量汇总只需要失败数，单平台入口原本成功返回 null。
   * 明细由 refreshRemoteDetailed 提供，两者共享完全相同的在飞任务。
   */
  async function refreshRemote(
    id: string,
    opts?: RemoteRefreshOptions,
  ): Promise<{
    failures: number
    unknown: number
    remoteOutcomes?: RemoteCheckOutcome[]
    superseded?: boolean
  } | null> {
    const detail = await refreshRemoteDetailed(id, opts)
    if (!detail) return null
    if (opts?.remotes?.length) return null
    return {
      failures: detail.failures,
      unknown: detail.unknown,
      ...(detail.remoteOutcomes ? { remoteOutcomes: detail.remoteOutcomes } : {}),
      ...(detail.superseded ? { superseded: true } : {}),
    }
  }

  // ── 缓存清理 ──

  function clearProject(id: string): void {
    // 项目 id 不变但路径/远程可能已经换掉：派生快照必须把“同名项目”视为新输入。
    // 删除也走这里，让仍持有旧结果的页面能通过版本差异发现它已不是当前项目。
    recordRepoChange(id, ["config"])
    delete pushStatuses.value[id]
    delete workingTrees.value[id]
    delete workingTreeDetails.value[id]
    // detailInterest 是已展开卡片的订阅，不是缓存：编辑路径/导入/清缓存不能把订阅一起删掉。
    // 卡片仍展开时 watch(isExpanded) 不会再触发，删掉后摘要能回来、文件明细却无人认领，
    // 只能折叠重开才恢复。收起和卸载统一由 releaseWorkingTreeDetails 释放。
    workingTreeSnapshots.delete(id)
    delete workingTreeEpoch.value[id]
    branchCache.delete(id)
    branchOnlyControllers.get(id)?.abort()
    branchOnlyControllers.delete(id)
    branchOnlyTails.delete(id)
    dirty.delete(id)
    writeGenerations.delete(id)
    // 编辑/删除/导入后必须允许立刻重试：失败冷却随项目状态一起失效
    remoteCheckFailedAt.delete(id)
    forEachRemoteEntry(remoteFreshAt, id, (key) => remoteFreshAt.delete(key))
    forEachRemoteEntry(remoteFailedAt, id, (key) => remoteFailedAt.delete(key))
    remoteDetectionAt.delete(id)
    // 递增代数：在飞查询完成时据此丢弃结果，避免旧路径状态回写
    generations.set(id, generationOf(id) + 1)
    const prefix = `${id}:`
    for (const key of [...inflight.keys()]) {
      if (key.startsWith(prefix)) inflight.delete(key)
    }
    for (const key of [...lastLoadedAt.keys()]) {
      if (key.startsWith(prefix)) lastLoadedAt.delete(key)
    }
    // 查询序号仅用于丢弃迟到结果；项目已删除后无需继续保留其键
    for (const key of [...runSeq.keys()]) {
      if (key.startsWith(prefix)) runSeq.delete(key)
    }
  }

  return {
    epoch,
    revisions,
    revisionOf,
    recordRepoChange,
    pushStatuses,
    workingTrees,
    workingTreeDetails,
    workingTreeEpoch,
    run,
    has,
    loadedAt,
    queryVersion,
    isFresh,
    isRemoteFresh,
    markRemoteCheckFailed,
    clearRemoteCheckFailure,
    isRemoteCheckCoolingDown,
    invalidate,
    consumeDirty,
    markWrite,
    resolveBranch,
    setBranch,
    loadPushStatus,
    loadWorkingTree,
    ensureWorkingTreeDetails,
    releaseWorkingTreeDetails,
    loadStatus,
    refreshRemote,
    refreshRemoteDetailed,
    clearProject,
  }
}
