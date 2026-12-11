// Git 刷新操作集群（单项/工作区/远程；去重与分支复用统一由 useProjectQueryScheduler 承担）
import type { Ref } from "vue"
import type { LocalPipelineStepper } from "./useOpPipeline"
import type { GitProject, PlatformKey, ProjectQueryScheduler } from "../types"
import type { PipelineOp, PipelineStageKey } from "../types/pipeline"
import { FETCH_STAGE_PLAN } from "../utils/opPipeline"
import { ref } from "vue"
import { showMessage } from "siyuan"
import { getErrorMessage } from "@/utils/stringUtils"
import { acquireFlag, findProject, getProjectRemoteName, platformLabel, poolProcess, releaseFlag } from "../utils"

/**
 * 手动「刷新远程」类操作的单次网络超时（ms）。
 *
 * 默认网络超时是 240s：单项目手动 Fetch 等得起，但「刷新远程」一次会上全部项目，
 * 只要有几台不可达远程各挂满 4 分钟，整批就变成十几分钟的假死；单平台刷新同样会
 * 让一个坏远程把按钮转满 4 分钟。30s 足够正常网络完成一次 fetch
 * （「需同步」后台检查取 20s，比这里更保守）。
 */
const REFRESH_TIMEOUT_MS = 30000

export function useRefreshOps(deps: {
  projects: Ref<GitProject[]>
  /** 批量刷新的批内并发（缺省 3；调用方传 manager.getGitConcurrency） */
  getConcurrency?: () => number
  tf: (key: string, ...args: (string | number)[]) => string
  /** 查询调度器：唯一的状态查询 / 远程刷新入口（单飞 + 分支复用 + 脏标记） */
  scheduler: ProjectQueryScheduler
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
    tf,
    scheduler,
    runLocalPipeline,
  } = deps

  /** 远程状态刷新加载中 id → 计数（整卡：一次刷新该项目全部平台；拉取菜单的 Fetch 项共用） */
  const remoteStatusLoading = ref<Record<string, number>>({})
  /**
   * 单平台刷新加载中 `项目id:平台key` → 计数。
   *
   * 与 remoteStatusLoading 分开：只转被点的那一项，不再让整卡 / 其它平台一起转，
   * 否则用户分不清「在刷这一个」还是「在刷全部」。
   */
  const remotePlatformLoading = ref<Record<string, number>>({})
  /** 工作区刷新加载中 id → 计数 */
  const refreshingWorkingTree = ref<Record<string, number>>({})

  /** 按 key 维护 Record 型 loading 状态（引用计数 + finally 浅拷贝触发响应式）。
   * 计数防止并发同类操作时先完成者提前清除标志；统一 refreshingWorkingTree / remoteStatusLoading 两处重复模式 */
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
   * 手动 Fetch 的唯一实现：「远程区 ⟳」与拉取菜单里的 Fetch 项共用这一条管线
   * （原先两个入口各自维护 loading 状态，同一操作会亮两个 spinner）。
   */
  async function runFetchWithPipeline(id: string) {
    await runLocalPipeline(id, "fetch", tf("fetch"), FETCH_STAGE_PLAN, async (stepper) => {
      stepper.step("fetchExec")
      await withRecordLoading(remoteStatusLoading, id, async () => {
        // 手动刷新走 force：与 Fetch 共用单飞管线，但分支名必须重新解析
        await scheduler.refreshRemote(id, { force: true })
      })
      stepper.step("refreshStatus")
    })
  }

  async function handleRefreshRemoteStatus(id: string) {
    const project = findProject(projects, id)
    if (!project) return
    // 与 handleFetchAll（已合并到此）同一套阶段；错误仍交给调用方（该入口原本就没有 toast）
    await runFetchWithPipeline(id)
  }

  /**
   * 只刷新指定平台（卡片远程行的小刷新按钮）。
   *
   * 与整卡「刷新远程状态」的差别只在 fetch 目标：这里只 fetch 该平台的远程，
   * 其它平台的 `refs/remotes/*` 保持上次快照；fetch 后仍重算整个项目的领先 / 落后
   * （纯本地比对，各平台分别计算，不会串味）。
   *
   * 成功 / 失败都给 toast：这是用户点出来的显式动作，状态又未必发生变化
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
        // force 与整卡手动刷新同口径：用户可能在终端切过分支，缓存的分支名会算错 ahead/behind；
        // 超时统一 30s（不传会落到默认 240s，一个不可达平台能把按钮转满 4 分钟）
        await scheduler.refreshRemote(id, { force: true, remotes: [remoteName], timeoutMs: REFRESH_TIMEOUT_MS })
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
   * 为什么传 skipRemoteDetection：批量的目的是「更新远端快照」，不是重探远程配置；
   * 每个项目多跑一次 `git remote -v`（本机实测约 220ms）在 N 个项目上是纯进程费。
   * 尚无远程名的项目调度器仍会自动探测一次（保证首次发现），不会漏掉新远程。
   *
   * 为什么不用 `useBatchProgress.runBatch`：它的跨批次串行链是全局的，
   * 一批 N × 30s 的网络刷新会把随后「推送全部 / 统计刷新 / 首屏补载」全部堵在队列里。
   * 这里改用独立并发池（只共享 `refreshingAllRemotes` 这个按钮态）。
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
      await poolProcess(list, Math.max(1, deps.getConcurrency?.() ?? 3), async (p) => {
        try {
          // 失败的远程数由调度器带回（fetch 内部已 allSettled，不会抛）：据此汇总才有意义
          const outcome = await scheduler.refreshRemote(p.id, {
            timeoutMs: REFRESH_TIMEOUT_MS,
            skipRemoteDetection: true,
          })
          if (outcome && outcome.failures > 0) failed++
        } catch {
          // 路径失效 / 取消等抛出：同样计入失败，整批不能被一个坏仓库打断
          failed++
        }
      })
    } finally {
      refreshingAllRemotes.value = false
    }
    return { total: list.length, failed }
  }

  return {
    remoteStatusLoading,
    remotePlatformLoading,
    refreshingWorkingTree,
    refreshingAllRemotes,
    handleRefreshWorkingTree,
    handleRefreshRemoteStatus,
    handleRefreshRemotePlatform,
    handleRefreshAllRemotes,
  }
}
