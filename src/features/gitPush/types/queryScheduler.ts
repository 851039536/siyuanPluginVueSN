// gitPush 查询调度契约（独立模块：切断 cardServices ↔ composable 的循环引用）
import type { Ref } from "vue"
import type {
  PushStatusInfo,
  WorkingTreeInfo,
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
  /** 提交变更规模（文件数/增删行数，LOG Tab 行悬停提示用；--shortstat 批量单命令，与 log 分开缓存） */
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
  /**
   * true 时按平台优先级短路 fetch：确认无需拉取才停（仅供需要「是否需要拉取」判定的调用方）。
   *
   * ⚠️ 当前生产侧**无调用方**：「需同步」已改为 `branchOnly`（逐远程全 fetch、不短路），
   * 现存的唯一消费者是 `useProjectQueryScheduler.spec.ts` 的短路用例。保留是为将来恢复
   * 「需拉取」判定或测试用；若确认该判定不会回归，可连同 `fetchUntilMoved` 的短路分支一起删。
   */
  shortCircuit?: boolean
  /** true 时跳过 `git remote -v`（自动/后台路径用） */
  skipRemoteDetection?: boolean
  /**
   * true 时只 fetch 当前分支（后台「需同步」检查用）：
   * 不传 `--prune`、不拉 tag/子模块，只更新 `refs/remotes/<remote>/<branch>`。
   *
   * ⚠️ 该模式会**逐个远程执行、不走拉取短路**：后台检查要的是所有平台的完整状态，
   * 若某个高优先级平台已最新就跳过后续平台，多远程项目的 behind 会漏报。
   * 逐远程的 behind 也不在此计算，由调用方随后一次 `loadPushStatus` 统一算完。
   */
  branchOnly?: boolean
  /** 已知当前分支名（调用方缓存命中时传入，省掉 fetch 前的一次 rev-parse） */
  branch?: string
  /** 取消信号（切视图/暂停/卸载时中止在飞 fetch）；中止后不写新鲜度 */
  signal?: AbortSignal
  /**
   * 只刷新这些远程（git 远程名，如 `origin`）—— 卡片里「只刷新这个平台」的入口。
   *
   * 语义：只对列出的远程执行 fetch，其余平台的 `refs/remotes/*` 保持上次快照；
   * fetch 后仍重算**整个项目**的领先 / 落后（纯本地比对，按远程分别计算，不会串味）。
   *
   * 两条与全量刷新不同的约定：
   *   - **不写** `remoteRefresh` 新鲜度：后台检查 5 分钟窗口的含义是「整个项目的远程快照
   *     都已是最新」，只刷一个平台不能代表其余平台，否则它们会被一起跳过一轮；
   *   - **不跑** `git remote -v`：远程名来自卡片当前映射，在终端里改过远程配置时
   *     应走整卡「刷新远程状态」（它会先重探测再全量 fetch）。
   *
   * 传空数组按「未指定」处理（仍走全量）；与 `branchOnly` / `shortCircuit` 互斥。
   */
  remotes?: string[]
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
  /** 推送状态缓存（所有权在此，经 useGitOps 重导出保持公共面不变） */
  pushStatuses: Ref<Record<string, PushStatusInfo>>
  /** 工作区状态缓存（所有权在此，经 useGitOps 重导出保持公共面不变） */
  workingTrees: Ref<Record<string, WorkingTreeInfo>>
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
  /** 该域结果是否在 withinMs 内加载过（自动刷新节流用） */
  isFresh: (id: string, kind: ProjectQueryKind, withinMs: number) => boolean

  // ── 远程检查失败冷却 ──
  /** 记录一次后台远程检查失败（不写新鲜度；冷却窗口内不再重试） */
  markRemoteCheckFailed: (id: string) => void
  /** 清除失败记录（检查成功 / 手动刷新成功后调用） */
  clearRemoteCheckFailure: (id: string) => void
  /** 该项目的远程检查是否仍在失败冷却窗口内（后台路径跳过；force 不读） */
  isRemoteCheckCoolingDown: (id: string, withinMs: number) => boolean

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
  /** 一次 resolveBranch 后并行加载 pushStatus + workingTree（取代 loadProjectGitStatus / loadStatsData） */
  loadStatus: (id: string, opts?: LoadProjectStatusOptions) => Promise<void>
  /** 统一远程刷新：refreshRemotes(配置) → fetch(网络) → loadPushStatus(纯本地比对)。
   *  `timeoutMs` 为单远程 fetch 超时——后台批量检测传短超时，避免不可达远程挂满默认 240s。
   *  `shortCircuit` 为 true 时按平台优先级短路 fetch：**确认无需拉取才停**（需拉取则继续下一个平台），
   *  仅供「需拉取」检测使用。
   *  `skipRemoteDetection` 为 true 时跳过 `git remote -v`（自动/后台路径用）：项目已有远程名时
   *  不再每轮付一次本地进程；项目尚无远程名时仍会探测，保证首次发现。远程配置外部变更后
   *  由手动刷新或下次手动路径兜底。
   *  `branchOnly` / `signal` 供后台「需同步」检查使用；中止后不写新鲜度（下次仍会重试）。
   *  `remotes` 非空时走「单平台刷新」分支：只 fetch 列出的远程，其余平台保持旧快照，
   *  且**不写** `remoteRefresh` 新鲜度（理由见 RemoteRefreshOptions.remotes）。
   *  返回 fetch 失败/无法判定的平台数（供调用方做「部分项目查不到」提示与批量汇总）；
   *  单平台刷新路径在 fetch 失败时**抛错**（调用方要能弹提示），成功返回 null。 */
  refreshRemote: (
    id: string,
    opts?: RemoteRefreshOptions,
  ) => Promise<{ failures: number, unknown: number } | null>

  // ── 缓存清理 ──
  /** 删除项目 / 项目路径或远程变更后清空其全部调度状态 */
  clearProject: (id: string) => void
}
