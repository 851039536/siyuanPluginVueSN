// Git 刷新操作集群（单项/工作区/远程；去重与分支复用统一由 useProjectQueryScheduler 承担）
import type { Ref } from "vue"
import type { RunBatch } from "./useBatchProgress"
import type { LocalPipelineStepper } from "./useOpPipeline"
import type { GitProject, PlatformKey, ProjectQueryKind, ProjectQueryScheduler } from "../types"
import type { PipelineOp, PipelineStageKey } from "../types/pipeline"
import { FETCH_STAGE_PLAN } from "../utils/opPipeline"
import { ref } from "vue"
import { showMessage } from "siyuan"
import { getErrorMessage } from "@/utils/stringUtils"
import { acquireFlag, findProject, getProjectRemoteName, platformLabel, releaseFlag } from "../utils"

/**
 * 工作区状态快照（用于「刷新后是否需要重载卡片自持数据」的变化判定）。
 * 只取对 log/branches/stash 有指示意义的维度，避免把无关字段抖动误判为变化。
 */
interface WorkingTreeSnapshot {
  /** 当前分支名（切分支 ⇒ 日志/分支列表必然要重载） */
  branch: string
  /** 变更文件数 */
  fileCount: number
  /** 已暂存 / 未暂存 / 未跟踪计数（提交、暂存、丢弃都会改动其中之一） */
  stagedCount: number
  unstagedCount: number
  untrackedCount: number
  /** 是否存在变更 */
  hasChanges: boolean
}

/** 读取某项目当前工作区快照（无缓存时返回 null，交由调用方按「已变化」保守处理） */
function snapshotWorkingTree(
  scheduler: ProjectQueryScheduler,
  id: string,
): WorkingTreeSnapshot | null {
  const wt = scheduler.workingTrees.value[id]
  if (!wt) return null
  return {
    branch: wt.branch,
    fileCount: wt.files.length,
    stagedCount: wt.stagedCount,
    unstagedCount: wt.unstagedCount,
    untrackedCount: wt.untrackedCount,
    hasChanges: wt.hasChanges,
  }
}

/**
 * 两次快照间是否发生了「会影响提交日志 / 分支列表 / stash」的变化。
 *
 * 任一快照缺失（首次加载 / 状态查询失败）一律判定为「已变化」：
 * 宁可多标脏一次（代价是重载，用户看到的是最新数据），
 * 也不可漏报（代价是卡片停留在陈旧数据上且无任何提示）。
 */
function workingTreeChanged(
  before: WorkingTreeSnapshot | null,
  after: WorkingTreeSnapshot | null,
): boolean {
  if (!before || !after) return true
  return before.branch !== after.branch
    || before.fileCount !== after.fileCount
    || before.stagedCount !== after.stagedCount
    || before.unstagedCount !== after.unstagedCount
    || before.untrackedCount !== after.untrackedCount
    || before.hasChanges !== after.hasChanges
}

/**
 * 批量刷新远程时单项目 fetch 的超时（ms）。
 *
 * 默认网络超时是 240s：单项目手动 Fetch 等得起，但「刷新远程」一次会上全部项目，
 * 只要有几台不可达远程各挂满 4 分钟，整批就变成十几分钟的假死。
 * 30s 足够正常网络完成一次 fetch（需同步视图的后台探测取 20s，比这里更保守）。
 */
const BATCH_REFRESH_TIMEOUT_MS = 30000

export function useRefreshOps(deps: {
  projects: Ref<GitProject[]>
  runBatchWithProgress: RunBatch
  tf: (key: string, ...args: (string | number)[]) => string
  /** 查询调度器：唯一的状态查询 / 远程刷新入口（单飞 + 分支复用 + 脏标记） */
  scheduler: ProjectQueryScheduler
  /** 按域标记卡片自持数据为脏（log/branches/stash 已下沉 ProjectCard） */
  bumpCardRefresh: (id: string, ...domains: ProjectQueryKind[]) => void
  /** 本地操作流水线（手动 FETCH 展示准备 → 更新引用 → 刷新状态） */
  runLocalPipeline: <T>(
    id: string,
    op: PipelineOp,
    label: string,
    plan: readonly PipelineStageKey[],
    fn: (stepper: LocalPipelineStepper) => Promise<T>,
  ) => Promise<T>
}) {
  const {
    projects,
    runBatchWithProgress,
    tf,
    scheduler,
    bumpCardRefresh,
    runLocalPipeline,
  } = deps

  /**
   * 正在「整体刷新」的项目 id 集合。
   *
   * 原实现是单个 `ref<string | null>` 做全局重入守卫：项目 A 在刷时点项目 B 的刷新按钮
   * 会**静默什么都不发生**（无排队、无提示），而 A 结束又把状态置空，B 的旋转指示也无从显示。
   * 改为按项目 id 记账后，同一项目连点仍只跑一次（防重复拉取），不同项目互不阻塞。
   * 每次都用新 Set 赋值，保证 ref 的响应式替换可被追踪。
   */
  const refreshingIds = ref<Set<string>>(new Set())

  function markRefreshing(id: string): void {
    const next = new Set(refreshingIds.value)
    next.add(id)
    refreshingIds.value = next
  }

  function unmarkRefreshing(id: string): void {
    const next = new Set(refreshingIds.value)
    next.delete(id)
    refreshingIds.value = next
  }
  /** FETCH 操作加载中 id → 计数 */
  const fetching = ref<Record<string, number>>({})
  /** 远程状态刷新加载中 id → 计数（整卡：一次刷新该项目全部平台） */
  const remoteStatusLoading = ref<Record<string, number>>({})
  /**
   * 单平台刷新加载中 `项目id:平台key` → 计数（卡片远程行的小刷新按钮）。
   *
   * 与 remoteStatusLoading 分开：只转被点那一行的图标，不再让整卡 / 其它平台一起转，
   * 否则用户分不清「在刷这一个」还是「在刷全部」。
   */
  const remotePlatformLoading = ref<Record<string, number>>({})
  /** 工作区刷新加载中 id → 计数 */
  const refreshingWorkingTree = ref<Record<string, number>>({})

  /** 按项目 id 维护 Record 型 loading 状态（引用计数 + finally 浅拷贝触发响应式）。
   * 计数防止并发同类操作时先完成者提前清除标志；统一 refreshingWorkingTree / remoteStatusLoading / fetching 三处重复模式 */
  async function withRecordLoading(
    loadingRef: Ref<Record<string, number>>,
    id: string,
    fn: () => Promise<void>,
  ): Promise<void> {
    acquireFlag(loadingRef.value, id)
    loadingRef.value = { ...loadingRef.value }
    try {
      await fn()
    } finally {
      releaseFlag(loadingRef.value, id)
      loadingRef.value = { ...loadingRef.value }
    }
  }

  async function handleRefresh(id: string) {
    const project = findProject(projects, id)
    if (!project) return
    // 按项目去重：同一项目连点只跑一次（否则先结束者 finally 会让后者的指示提前消失）；
    // 不同项目可以并行刷新，不再互相吞请求
    if (refreshingIds.value.has(id)) return
    markRefreshing(id)
    try {
      await runBatchWithProgress([project], tf("refreshingLabel"), async (p) => {
        // 统一远程管线（调度器单飞）：refreshRemotes → fetch → 状态重查。
        // 内含一次 rev-parse 并缓存分支名，供工作区重载复用（不再各自解析）。
        // 手动刷新必须 force：外部（终端）可能已切分支，缓存分支会算错 ahead/behind
        await scheduler.refreshRemote(p.id, { force: true })
        // 记录刷新前的工作区快照：仅当确实发生变化时才重载卡片自持数据
        const before = snapshotWorkingTree(scheduler, p.id)
        await handleRefreshWorkingTree(p.id)
        const after = snapshotWorkingTree(scheduler, p.id)
        // 无条件标脏 log/branches/stash 会让每次「刷新」都白跑 3+ 次 git 子进程
        // （每次调用固定约 210ms 进程费，与命令本身无关）。
        // 绝大多数刷新是「网络 fetch 后确认无变化」，此时这些域的数据必然未变，重载纯属浪费。
        // 判定依据取工作区快照 + 分支名：两者覆盖了提交、暂存、切换分支、stash 等全部会改动这些域的本地操作。
        if (workingTreeChanged(before, after)) {
          bumpCardRefresh(p.id, "log", "branches", "stash")
        }
      })
    } finally {
      unmarkRefreshing(id)
    }
  }

  // ---- 细分刷新操作 ----

  async function handleRefreshWorkingTree(id: string, opts?: { force?: boolean }) {
    const project = findProject(projects, id)
    if (!project) return
    await withRecordLoading(refreshingWorkingTree, id, async () => {
      // 不预先 resolveBranch：交给 loadWorkingTree 走 v2 单调用路径
      // （一次 git status --porcelain=v2 --branch 同时拿到分支名与工作区状态）。
      // 旧写法在这里先 await resolveBranch 会多付一次 rev-parse 进程，
      // 而 loadWorkingTree 随后又会用同一个分支名再查一次工作区。
      //
      // force 默认为 true（手动刷新/写后刷新语义）；自动触发（面板 pointerdown）传 false，
      // 让调度器单飞去重与探测层的同域查询合并，避免一次切换里对同一项目查两遍。
      await scheduler.loadWorkingTree(id, { force: opts?.force ?? true })
    })
  }

  /**
   * 手动 Fetch 的共用实现（两个入口同一网络操作、同一流水线）：
   * 真实 fetch + 状态重查；loading 标志由调用方按语义选择。
   */
  async function runFetchWithPipeline(id: string, loadingRef: Ref<Record<string, number>>) {
    await runLocalPipeline(id, "fetch", tf("fetch"), FETCH_STAGE_PLAN, async (stepper) => {
      stepper.step("fetchExec")
      await withRecordLoading(loadingRef, id, async () => {
        // 手动刷新走 force：与 Fetch 共用单飞管线，但分支名必须重新解析
        await scheduler.refreshRemote(id, { force: true })
      })
      stepper.step("refreshStatus")
    })
  }

  async function handleRefreshRemoteStatus(id: string) {
    const project = findProject(projects, id)
    if (!project) return
    // 与 handleFetchAll 同一套阶段；错误仍交给调用方（该入口原本就没有 toast）
    await runFetchWithPipeline(id, remoteStatusLoading)
  }

  /**
   * 只刷新指定平台（卡片远程行的小刷新按钮）。
   *
   * 与整卡「刷新远程状态」的差别只在 fetch 目标：这里只 fetch 该平台的远程，
   * 其它平台的 `refs/remotes/*` 保持上次快照；fetch 后仍重算整个项目的领先 / 落后
   * （纯本地比对，各平台分别计算，不会串味）。
   *
   * 成功 / 失败都给 toast：这是双指点击出来的显式动作，状态又未必发生变化
   * （fetch 之后 ahead/behind 没变时徽章一动不动），没有提示就会像「点了没反应」。
   * 失败还要把原因带出来——fetch 的错误不会体现在徽章上（refs 没更新而已）。
   */
  async function handleRefreshRemotePlatform(id: string, key: PlatformKey) {
    const project = findProject(projects, id)
    if (!project) return
    const label = platformLabel(key)
    const remoteName = getProjectRemoteName(project, key)
    if (!remoteName) {
      showMessage(tf("refreshRemotePlatformNoRemote", label), 5000, "error")
      return
    }
    try {
      await withRecordLoading(remotePlatformLoading, `${id}:${key}`, async () => {
        // force 与整卡手动刷新同口径：用户可能在终端切过分支，缓存的分支名会算错 ahead/behind
        await scheduler.refreshRemote(id, { force: true, remotes: [remoteName] })
      })
      showMessage(tf("refreshRemotePlatformDone", label), 3000, "info")
    } catch (e: unknown) {
      showMessage(
        tf("refreshRemotePlatformFailed", label, getErrorMessage(e) || tf("fetchFailed")),
        5000,
        "error",
      )
    }
  }

  /** Fetch 所有远程 + 刷新状态（与 handleRefreshRemoteStatus 共用同一流水线实现） */
  async function handleFetchAll(id: string) {
    try {
      await runFetchWithPipeline(id, fetching)
    } catch (e: unknown) {
      showMessage(getErrorMessage(e) || tf("fetchFailed"), 5000, "error")
    }
  }

  /** 批量刷新远程是否运行中（按钮 loading / 防连点；跨批排队由 runBatch 的串行链承担） */
  const refreshingAllRemotes = ref(false)

  /**
   * 批量刷新远程状态（「刷新远程」按钮入口）。
   *
   * 为什么不只刷当前列表：「需同步」的判据是 `refs/remotes/*`，只有 fetch 才会更新。
   * 远端被回退时，一个本来不在「需同步」列表里的项目会变成领先；只刷列表就永远看不到它。
   * 因此与「需同步」视图的后台检查（useNeedsSyncCheck）同口径：覆盖调用方给出的全量项目。
   *
   * 为什么不传 force：fetch 不会改 HEAD / 分支名，缓存的分支名仍然可信；
   * 省掉的那次 rev-parse 在 N 个项目上是 N 次进程。单项目级「刷新远程状态」仍用 force
   * （用户可能在终端切过分支，见 handleRefreshRemoteStatus）。
   *
   * @param targets 要刷新的项目（调用方传全量项目；空数组直接忽略）
   * @returns 汇总（总数 / 失败数）；已有批次在跑或目标为空时返回 null
   */
  async function handleRefreshAllRemotes(
    targets: GitProject[],
  ): Promise<{ total: number, failed: number } | null> {
    if (refreshingAllRemotes.value || targets.length === 0) return null
    // 复制快照：批次运行期间增删项目不影响本轮遍历
    const list = [...targets]
    refreshingAllRemotes.value = true
    let failed = 0
    try {
      await runBatchWithProgress(list, tf("refreshingLabel"), async (p) => {
        try {
          await scheduler.refreshRemote(p.id, { timeoutMs: BATCH_REFRESH_TIMEOUT_MS })
        } catch {
          // 单项目失败（路径失效等）只计数：整批不能被一个坏仓库打断
          failed++
        }
      })
    } finally {
      refreshingAllRemotes.value = false
    }
    return { total: list.length, failed }
  }

  return {
    refreshingIds,
    fetching,
    remoteStatusLoading,
    remotePlatformLoading,
    refreshingWorkingTree,
    refreshingAllRemotes,
    handleRefresh,
    handleRefreshWorkingTree,
    handleRefreshRemoteStatus,
    handleRefreshRemotePlatform,
    handleFetchAll,
    handleRefreshAllRemotes,
  }
}
