// gitPush 查询调度契约（独立模块：切断 cardServices ↔ composable 的循环引用）
import type { Ref } from "vue"
import type {
  PushStatusInfo,
  WorkingTreeInfo,
  WorkingTreeSummary,
} from "./storage"

/**
 * 项目级查询域。调度器对每个 (项目, 域) 维护单飞 Promise 与新鲜度时间戳，
 * 是「同一查询在任一时刻至多 1 个在飞 git 任务」的唯一权威。
 */
export type ProjectQueryKind =
  /** rev-parse --abbrev-ref HEAD（分支名，其余查询的共同前置） */
  | "branch"
  /** ahead/behind/noUpstream 检查 */
  | "pushStatus"
  /** 工作区变更摘要 */
  | "workingTree"
  /** 远程配置刷新 + fetch + 状态重查（复合网络管线） */
  | "remoteRefresh"
  // ── 卡片自持数据域（原 CardDataDomain）──
  | "log"
  /**
   * 提交变更规模域（LOG Tab 行悬停提示用）。
   * 已不再有批量查询：行数改为悬停某条提交时按需单条取（见 useCardData.ensureCommitStat），
   * 本域现在的唯一作用是「历史被改写 → 按 hash 的缓存作废」的脏标记。
   */
  | "logStats"
  | "branches"
  | "stash"
  | "tags"
  | "remoteTags"
  | "conflicts"
  // ── 历史可视化 / 恢复数据域（F6/F7/F8 的查询入口）──
  /** 提交图（DAG + 分支 lane + 引用装饰，随本地引用推进失效） */
  | "graph"
  /** reflog（`git reflog show`，随 `.git/logs/HEAD` 落盘失效） */
  | "reflog"
  /** 分支/提交对比（三点 diff，两侧引用任一推进即失效） */
  | "branchCompare"

/**
 * 跨页面共享的“仓库事实”版本域。
 *
 * 查询域描述卡片要缓存哪一种查询；本类型描述仓库的哪一类输入真的变了。
 * 同一个查询域可能只用于刷新卡片，不一定代表报告/分析所依赖的仓库事实也变了，
 * 因此写操作不能只靠 `ProjectQueryKind` 推断派生快照是否过期。
 */
export type RepoStateDomain =
  /** 项目身份、路径、远程配置与上游等输入 */
  | "config"
  /** 工作区、索引、冲突等磁盘可见状态 */
  | "workspace"
  /** 本地提交、引用与历史重写 */
  | "history"
  /** fetch/prune 后的远程跟踪引用 */
  | "remoteRefs"
  /** 清理/回收后的对象库 */
  | "objects"

/** 每个项目各仓库事实域最近一次变更的版本（只增不减，可被多个消费者读取） */
export type RepoStateRevisions = Record<RepoStateDomain, number>

/** `loadStatus` 的两档语义 */
export type ProjectStatusMode =
  /** 已有缓存即跳过（视图切换 / 首屏补齐用） */
  | "ensure"
  /** 强制重查（显式刷新用） */
  | "refresh"

/** `loadPushStatus` / `loadWorkingTree` 选项 */
export interface LoadStatusOptions {
  /** 已知分支名（调用方持有，传入可省一次 rev-parse） */
  branch?: string
  /** 绕过单飞共享，始终发起新查询（写操作后必须拿到写后状态时用） */
  force?: boolean
}

/** `loadStatus` 选项（在 LoadStatusOptions 之上增加模式与节流） */
export interface LoadProjectStatusOptions extends LoadStatusOptions {
  mode?: ProjectStatusMode
  /** refresh 模式下的最小重查间隔（ms），距上次成功过近则跳过；默认 0 = 不节流 */
  minIntervalMs?: number
}

/** `run` 选项 */
export interface RunQueryOptions {
  /** true 时绕过单飞，始终发起新查询（显式刷新用） */
  force?: boolean
}

/**
 * 后台远程检查的新鲜度窗口（ms）。
 *
 * 「需同步」视图与探测层共用：同一项目 5 分钟内只做一轮 fetch，避免切视图/轮询反复
 * 打同一批远程。手动「刷新远程」不读本值，始终全量刷新。
 * 取值介于 GitHub Desktop（30 分钟）与 lazygit（60 秒）之间。
 */
export const REMOTE_CHECK_FRESH_MS = 5 * 60 * 1000

/**
 * 后台远程检查的失败冷却窗口（ms）。
 *
 * 失败的项目不写新鲜度（结果不可信），若不做冷却，每次切回「需同步」都会重新付一次
 * fetch 超时（不可达远程单项目 20s）。窗口内直接跳过并计入「检查失败」；
 * 手动「刷新远程」（force）不读本值；项目被编辑/删除时由 `clearProject` 清除。
 */
export const REMOTE_CHECK_FAILURE_BACKOFF_MS = 2 * 60 * 1000

/** `refreshRemote` 选项 */
export interface RemoteRefreshOptions {
  /** true 时强制重新解析分支名，并穿透非 force 的在飞刷新 */
  force?: boolean
  /** 单远程 fetch 超时（ms）；后台批量检测传短超时 */
  timeoutMs?: number
  /** true 时跳过 `git remote -v`（自动/后台路径用） */
  skipRemoteDetection?: boolean
  /**
   * true 时只 fetch 当前分支（后台「需同步」检查用）：
   * 不传 `--prune`、不拉 tag/子模块，只更新 `refs/remotes/<remote>/<branch>`。
   *
   * ⚠️ 该模式必须覆盖所有仍需检查的远程：后台检查要的是所有平台的完整状态，
   * 若某个高优先级平台已最新就跳过后续平台，多远程项目的 behind 会漏报。
   * 逐远程的 behind 也不在此计算，由调用方随后一次 `loadPushStatus` 统一算完。
   * 实际 fetch 可经 `remotes` 只取仍需检查的子集；项目内远程并行，但由全局任务池统一限流。
   */
  branchOnly?: boolean
  /** 已知当前分支名（调用方缓存命中时传入，省掉 fetch 前的一次 rev-parse） */
  branch?: string
  /** 取消信号（切视图/暂停/卸载时中止在飞 fetch）；中止后不写新鲜度 */
  signal?: AbortSignal
  /**
   * 只刷新这些远程（git 远程名，如 `origin`）。
   * 非 branchOnly 时是卡片里「只刷新这个平台」的入口；branchOnly 时是后台检查本次
   * 仍需重查的远程子集（已新鲜/冷却中的远程由调度层过滤，不传则查全部）。
   *
   * 语义：只对列出的远程执行 fetch，其余平台的 `refs/remotes/*` 保持上次快照；
   * fetch 后仍重算**整个项目**的领先 / 落后（纯本地比对，按远程分别计算，不会串味）。
   *
   * 与全量刷新不同的约定：
   *   - 只标记被列出的远程新鲜；项目级 `remoteRefresh` 新鲜度由全部已配置远程派生，
   *     所以只刷一个平台时项目整体仍不算新鲜（其余平台不会被跳过一轮）；
   *   - **不跑** `git remote -v`：远程名来自卡片当前映射，在终端里改过远程配置时
   *     应走整卡「刷新远程状态」（它会先重探测再全量 fetch）。
   *
   * 传空数组按「未指定」处理。非 branchOnly 时走单平台刷新（其余平台保持旧快照）；
   * branchOnly 时是本次仍需检查的远程子集。
   */
  remotes?: string[]
}

/** 后台单分支检查的逐远程结论（供调度器记录每远程新鲜度/冷却） */
export interface RemoteCheckOutcome {
  name: string
  status: "ok" | "unknown" | "failed" | "skipped"
}

/**
 * 一次远程刷新真正做了什么，供清理页等调用方显示逐项结果并判断是否过期。
 *
 * `errors` 是 fetch 收集到的错误文本；单分支后台检查只关心计数，故该路径为空数组。
 */
export interface RemoteRefreshDetail {
  failures: number
  unknown: number
  errors: string[]
  /** 与 failures 对应的逐远程错误（后台单分支检查无明细时为空） */
  fetchErrors: { remote: string, error: string }[]
  fetched: string[]
  /** 本轮是否有 ref 真正变动（确定服务端情况不可知时为 false） */
  updated: boolean
  /** 后台单分支检查的逐远程结论；其他路径可缺省 */
  remoteOutcomes?: RemoteCheckOutcome[]
  /** 被用户手动刷新抢占而中止：不是失败，不写新鲜度、不写冷却、不计失败 */
  superseded?: boolean
}

/**
 * 项目查询调度器。三档职责：
 *   ① 单飞     — run/branch/pushStatus/workingTree/remoteRefresh 同键共享在飞 Promise
 *   ② 新鲜度   — lastLoadedAt 支撑 ensure 模式与 minIntervalMs 节流
 *   ③ 脏标记   — invalidate 标脏 + epoch 递增，卡片按需消费（取代 push 型 per-域信号）
 */
export interface ProjectQueryScheduler {
  /** 单值响应式脏信号：任何 invalidate 递增一次（卡片只 watch 它，避免 O(卡片数×域数) 求值） */
  epoch: Ref<number>
  /** 各项目仓库事实版本；只增不减，多个页面可同时读取，不负责取走脏集 */
  revisions: Ref<Record<string, RepoStateRevisions>>
  /** 读取某项目某事实域的当前版本（从未变更为 0） */
  revisionOf: (id: string, domain: RepoStateDomain) => number
  /** 发布一次仓库事实变更；非查询入口（fetch/清理/导入）必须经过这里 */
  recordRepoChange: (id: string, domains: readonly RepoStateDomain[]) => void
  /** 推送状态缓存（所有权在此，经 useGitOps 重导出保持公共面不变） */
  pushStatuses: Ref<Record<string, PushStatusInfo>>
  /** 工作区状态摘要缓存（轻量、不含文件列表；折叠卡片 / 统计 / 探测订阅此缓存） */
  workingTrees: Ref<Record<string, WorkingTreeSummary>>
  /**
   * 工作区完整明细缓存（仅当前展开/被详情页引用的项目保留）。
   * 折叠卡片不写入此表；收起或卸载后由 `releaseWorkingTreeDetails` 释放。
   */
  workingTreeDetails: Ref<Record<string, WorkingTreeInfo>>
  /**
   * 每项目「工作区状态真的查过一次」的代数（只增不减，clearProject 时归零）。
   *
   * 为什么不直接 watch `workingTrees[id]` 的引用：P1-5 做了「值未变不替换对象」的去重，
   * 引用变化已经**不能**代表「刚刚查过一次」。而单文件 diff 缓存必须靠「查过」失效 ——
   * 用户把同一个已修改文件再改一次时，status 仍是 M、路径不变、计数不变（快照完全相同），
   * 但 diff 内容已经变了。故 diff 缓存看本代数，其余派生计算看对象引用。
   */
  workingTreeEpoch: Ref<Record<string, number>>

  // ── 通用单飞原语 ──
  /** 单飞执行任意项目级查询（同 id+kind 在飞时共享同一 Promise） */
  run: <T>(id: string, kind: ProjectQueryKind, load: () => Promise<T>, opts?: RunQueryOptions) => Promise<T>
  /** 该域是否已有成功结果（替代卡片 detailsLoaded 布尔） */
  has: (id: string, kind: ProjectQueryKind) => boolean
  /** 该域最近一次成功加载的时间戳（ms；只读，供其他页面派生“上次刷新/覆盖度”） */
  loadedAt: (id: string, kind: ProjectQueryKind) => number | undefined
  /** 成功加载版本：任一域成功写入新鲜度即递增，供依赖 `has/loadedAt` 的 computed 响应 */
  queryVersion: Ref<number>
  /** 该域结果是否在 withinMs 内加载过（自动刷新节流用） */
  isFresh: (id: string, kind: ProjectQueryKind, withinMs: number) => boolean

  // ── 远程检查新鲜度与失败冷却（每远程为权威，项目级状态由全部已配置远程派生） ──
  /** 该项目的某个远程最近一次成功检查是否仍在新鲜窗口内 */
  isRemoteFresh: (id: string, remote: string, withinMs: number) => boolean
  /** 记录一次后台远程检查失败；不传 remote 为项目级兼容调用，传 remote 只冷却该远程 */
  markRemoteCheckFailed: (id: string, remote?: string) => void
  /** 清除失败记录：不传 remote 清整项目（编辑/删除/手动全量成功）；传 remote 只清该远程 */
  clearRemoteCheckFailure: (id: string, remote?: string) => void
  /** 该项目（或指定远程）是否仍在失败冷却窗口内（后台路径跳过；force 不读） */
  isRemoteCheckCoolingDown: (id: string, withinMs: number, remote?: string) => boolean

  // ── 脏标记 ──
  /** 标记指定项目的若干域为脏并递增 epoch（原 bumpCardRefresh） */
  invalidate: (id: string, ...kinds: ProjectQueryKind[]) => void
  /** 取出并清空该项目的脏域集合（卡片 epoch watch 调用） */
  consumeDirty: (id: string) => Set<ProjectQueryKind> | undefined

  // ── 写代数 ──
  /**
   * 标记该项目刚完成一次本地写操作（暂存 / 丢弃 / 提交 / 切分支 / stash / 撤销）。
   *
   * 为什么需要：查询结果的正确性只对「取数那一刻」成立。写之前发起、写之后才返回的查询
   * 带回的是写前快照，而 `isLatest()` 只识别「更新的同域查询」，识别不了「跨写操作的旧查询」——
   * 旧快照会被写回缓存，卡片继续显示已不存在的变更（点开差异却是空的），直到手动刷新才恢复。
   * 递增后 `run` 不再复用写前发起的在飞任务（含 force 任务），写后查询必然拿到写后状态。
   *
   * 调用时机：写命令**成功后、写后重载之前**立即调用（早于重载发起，才能把重载与旧查询隔开）。
   */
  markWrite: (id: string) => void

  // ── 状态查询（Tier 1） ──
  /** 解析当前分支名（单飞 + 缓存；force 时重查） */
  resolveBranch: (id: string, opts?: { force?: boolean }) => Promise<string>
  /** 直接写入已知分支名（切换分支后调用，避免后续查询再发一次 rev-parse） */
  setBranch: (id: string, branch: string) => void
  /** 加载推送状态（branch 缺省走 resolveBranch 缓存） */
  loadPushStatus: (id: string, opts?: LoadStatusOptions) => Promise<void>
  /** 加载工作区状态（branch 缺省走 resolveBranch 缓存） */
  loadWorkingTree: (id: string, opts?: LoadStatusOptions) => Promise<void>
  /** 详情路径按需保留文件明细并补齐缺失查询（单飞；与摘要查询共享同一次结果） */
  ensureWorkingTreeDetails: (id: string, opts?: LoadStatusOptions) => Promise<void>
  /** 收起/卸载卡片后释放该项目的文件明细（摘要保留），避免完整清单常驻 */
  releaseWorkingTreeDetails: (id: string) => void
  /** 一次 resolveBranch 后并行加载 pushStatus + workingTree（取代 loadProjectGitStatus / loadStatsData） */
  loadStatus: (id: string, opts?: LoadProjectStatusOptions) => Promise<void>
  /** 统一远程刷新：refreshRemotes(配置) → fetch(网络) → loadPushStatus(纯本地比对)。
   *  `timeoutMs` 为单远程 fetch 超时——后台批量检测传短超时，避免不可达远程挂满默认 240s。
   *  `skipRemoteDetection` 为 true 时跳过 `git remote -v`（自动/后台路径用）：项目已有远程名时
   *  不再每轮付一次本地进程；项目尚无远程名时仍会探测，保证首次发现。远程配置外部变更后
   *  由手动刷新或下次手动路径兜底。
   *  `branchOnly` / `signal` 供后台「需同步」检查使用；中止后不写新鲜度（下次仍会重试）。
   *  `remotes` 在非 branchOnly 时走「单平台刷新」分支：只 fetch 列出的远程，其余平台保持旧快照；
   *  只标记这些远程新鲜，项目级新鲜度仍由全部已配置远程派生（见 RemoteRefreshOptions.remotes）。
   *  返回 fetch 失败/无法判定的平台数（供调用方做「部分项目查不到」提示与批量汇总）；
   *  单平台刷新路径在 fetch 失败时**抛错**（调用方要能弹提示），成功返回 null。 */
  refreshRemote: (
    id: string,
    opts?: RemoteRefreshOptions,
  ) => Promise<{
    failures: number
    unknown: number
    remoteOutcomes?: RemoteCheckOutcome[]
    superseded?: boolean
  } | null>
  /**
   * 与 refreshRemote 共用同一条单飞/串行管线，但返回 fetch 明细。
   * refreshRemote 保留原来的摘要返回契约；需要逐项错误和是否更新引用的调用方用本方法。
   */
  refreshRemoteDetailed: (
    id: string,
    opts?: RemoteRefreshOptions,
  ) => Promise<RemoteRefreshDetail | null>

  // ── 缓存清理 ──
  /** 删除项目 / 项目路径或远程变更后清空其全部调度状态 */
  clearProject: (id: string) => void
}
