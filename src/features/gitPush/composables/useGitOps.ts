// Git 底层操作封装（加载/提交/暂存/分支切换；远程推送/拉取已提取到 useRemoteProgress，查询调度已下沉 useProjectQueryScheduler）
import type { Ref } from "vue"
import type {
  CommitMsgResult,
  DiscardTarget,
  GitProject,
  GitPushManager,
  LoadStatusOptions,
  ProjectQueryKind,
  UndoOutcome,
} from "../types"
import { NO_DIFF_COMMIT_MESSAGE } from "../types"
import type { CommitSearchQuery } from "../managers/CommitSearchOps"
import type { CompareOptions } from "../managers/CompareOps"
import type { PipelineStageKey } from "../types/pipeline"
import type { NumstatEntry } from "../utils"
import { onUnmounted, ref } from "vue"
import {
  findProject,
  requireProject,
  resolveValidPath,
  acquireFlag,
  releaseFlag,
} from "../utils"
import { useRemoteProgress } from "./useRemoteProgress"
import { useOpPipeline } from "./useOpPipeline"
import { useProjectQueryScheduler } from "./useProjectQueryScheduler"
import { COMMIT_STAGE_PLAN, STASH_DROP_STAGE_PLAN, STASH_STAGE_PLAN, SWITCH_STAGE_PLAN } from "../utils/opPipeline"
export type { PushOutputEntry, ProgressStatus } from "./useRemoteProgress"

export function useGitOps(manager: GitPushManager, projects: Ref<GitProject[]>, i18n: Record<string, any>) {
  /** 正在提交的项目 id → true */
  const committing = ref<Record<string, boolean>>({})
  /** Stash 操作加载中（引用计数防并发同类操作先完成者提前清除标志） */
  const stashLoading = ref<Record<string, number>>({})

  // ── 查询调度（单飞/新鲜度/脏标记唯一权威；pushStatuses / workingTrees 由调度器持有）──
  const scheduler = useProjectQueryScheduler(manager, projects)
  const { pushStatuses, workingTrees } = scheduler
  /** 操作流水线（远程真实进度 + 本地真实步骤） */
  const pipeline = useOpPipeline()

  /** 按域标记卡片自持数据为脏，触发卡片重载对应数据（原 cardRefreshSignals 的 push 型信号入口） */
  function bumpCardRefresh(id: string, ...domains: ProjectQueryKind[]) {
    scheduler.invalidate(id, ...domains)
  }

  /** 项目状态补齐（ensure 语义：已有缓存即跳过） */
  function ensureProjectStatus(id: string) {
    return scheduler.loadStatus(id, { mode: "ensure" })
  }

  /**
   * 项目状态显式刷新（refresh 语义 + 最小间隔节流，合并面板内操作与自动刷新的重复触发）。
   * `minIntervalMs` 缺省 2s；卡片挂载时的「进入刷新」传更大值（详细模式下所有卡片都会挂载）。
   */
  function refreshProjectStatus(id: string, opts?: { minIntervalMs?: number }) {
    return scheduler.loadStatus(id, { mode: "refresh", minIntervalMs: opts?.minIntervalMs ?? 2000 })
  }

  /** 待清理的 setTimeout ID */
  const pendingTimers = new Set<ReturnType<typeof setTimeout>>()

  /** 创建可追踪的超时 */
  function safeTimeout(fn: () => void, delay: number) {
    const id = setTimeout(() => {
      pendingTimers.delete(id)
      fn()
    }, delay)
    pendingTimers.add(id)
    return id
  }

  // ── 加载函数（委托调度器，保持既有调用签名） ──

  function loadPushStatus(id: string, opts?: LoadStatusOptions) {
    return scheduler.loadPushStatus(id, opts)
  }

  function loadWorkingTree(id: string, opts?: LoadStatusOptions) {
    return scheduler.loadWorkingTree(id, opts)
  }

  /** 合并加载 pushStatus + workingTree（共享 rev-parse HEAD，减少子进程调用） */
  function loadProjectGitStatus(id: string) {
    return scheduler.loadStatus(id, { mode: "ensure" })
  }

  /** 统计视图最小数据集（与 loadProjectGitStatus 同语义，合并为调度器单实现） */
  function loadStatsData(id: string) {
    return scheduler.loadStatus(id, { mode: "ensure" })
  }

  async function switchBranch(id: string, branch: string) {
    await pipeline.runLocalPipeline(
      id, "switch", i18n.switchBranch ?? "切换分支", SWITCH_STAGE_PLAN,
      async (stepper) => {
        const project = requireProject(projects, id)
        stepper.step("switchExec", branch)
        await manager.switchBranch(resolveValidPath(project), branch)
        // 写完成：让调度器不再复用切分支之前发起的在飞查询（其快照取自旧分支）
        scheduler.markWrite(id)
        // 分支已切换：写入新分支名，避免后续查询再发一次 rev-parse
        scheduler.setBranch(id, branch)
        stepper.step("refreshState")
        // 写后刷新必须 force：非 force 会并进「切分支之前」发起的状态查询，
        // 把旧分支的工作区文件与 ahead/behind 写回缓存（卡片显示旧分支的变更）。
        await Promise.all([
          loadWorkingTree(id, { branch, force: true }),
          loadPushStatus(id, { branch, force: true }),
        ])
        // 提交日志与分支列表已下沉卡片，切换分支后经脏标记通知重载
        stepper.step("reloadViews")
        bumpCardRefresh(id, "log", "branches")
      },
    )
  }

  /** 删除本地分支（force=true 时强制删除未合并分支）；仅需重载卡片分支列表 */
  async function deleteBranch(id: string, branch: string, force = false) {
    const project = requireProject(projects, id)
    await manager.deleteBranch(resolveValidPath(project), branch, force)
    bumpCardRefresh(id, "branches")
  }

  /**
   * 新建分支。
   * - 创建并切换：与 switchBranch 同口径（markWrite + setBranch + 强制重载工作区与推送状态），
   *   否则卡片会沿用切分支前的工作区快照；
   * - 仅创建：只失效分支列表与日志（新分支带来新的 ref 装饰）。
   */
  async function createBranch(id: string, name: string, opts?: { start?: string, checkout?: boolean }) {
    const project = requireProject(projects, id)
    await manager.createBranch(resolveValidPath(project), name, opts)
    if (opts?.checkout) {
      scheduler.markWrite(id)
      scheduler.setBranch(id, name)
      await Promise.all([
        loadWorkingTree(id, { branch: name, force: true }),
        loadPushStatus(id, { branch: name, force: true }),
      ])
    }
    bumpCardRefresh(id, "branches", "log")
  }

  /** 重命名分支：改名当前分支时同步调度器的分支缓存，否则后续查询仍按旧名发起 */
  async function renameBranch(id: string, oldName: string, newName: string) {
    const project = requireProject(projects, id)
    await manager.renameBranch(resolveValidPath(project), oldName, newName)
    if (workingTrees.value[id]?.branch === oldName) scheduler.setBranch(id, newName)
    bumpCardRefresh(id, "branches", "log")
  }

  /** 设置上游分支：只影响 ahead/behind 与分支列表展示 */
  async function setBranchUpstream(id: string, branch: string, remote: string, remoteBranch?: string) {
    const project = requireProject(projects, id)
    await manager.setBranchUpstream(resolveValidPath(project), branch, remote, remoteBranch)
    bumpCardRefresh(id, "branches", "pushStatus")
  }

  /** 列出可选的本地 / 远程跟踪 ref（只读） */
  async function listCompareRefs(id: string) {
    const project = requireProject(projects, id)
    return manager.listCompareRefs(resolveValidPath(project))
  }

  /** 对比两个 ref（只读）：提交列表 + 文件清单 + merge-base + 方向计数 */
  async function compareRefs(id: string, base: string, target: string, opts?: CompareOptions) {
    const project = requireProject(projects, id)
    return manager.compareRefs(resolveValidPath(project), base, target, opts)
  }

  /** 对比单个文件的补丁（只读） */
  async function compareFile(id: string, base: string, target: string, file: string, opts?: CompareOptions) {
    const project = requireProject(projects, id)
    return manager.compareFile(resolveValidPath(project), base, target, file, opts)
  }

  /** 预览合并（只读）：冲突路径用于合并弹窗的确认文案 */
  async function previewMerge(id: string, ref: string) {
    const project = requireProject(projects, id)
    return manager.previewMerge(resolveValidPath(project), ref)
  }

  /**
   * 合并分支（--no-ff）。
   * 干净完成与产生冲突都要刷新：后者要让冲突区立刻出现，用户才能进入解决流程；
   * 历史/分支装饰一并失效（产生了合并提交）。
   */
  async function mergeBranch(id: string, ref: string, message?: string) {
    const project = requireProject(projects, id)
    const result = await manager.mergeBranch(resolveValidPath(project), ref, message)
    scheduler.markWrite(id)
    const branch = workingTrees.value[id]?.branch
    await Promise.all([
      reloadWorkingTreeAfterWrite(id),
      loadPushStatus(id, branch ? { branch, force: true } : { force: true }),
    ])
    bumpCardRefresh(id, "log", "logStats", "branches", "conflicts")
    return result
  }

  /** 冲突全部解决后完成合并提交 */
  async function continueMerge(id: string, message?: string) {
    const project = requireProject(projects, id)
    await manager.continueConflictOperation(resolveValidPath(project), message)
    scheduler.markWrite(id)
    const branch = workingTrees.value[id]?.branch
    await Promise.all([
      reloadWorkingTreeAfterWrite(id),
      loadPushStatus(id, branch ? { branch, force: true } : { force: true }),
    ])
    bumpCardRefresh(id, "log", "logStats", "branches", "conflicts")
  }

  /** 拣选 / 还原后的统一刷新：工作区、日志、分支装饰与冲突区都可能变化 */
  async function refreshAfterCommitApply(id: string) {
    scheduler.markWrite(id)
    const branch = workingTrees.value[id]?.branch
    await Promise.all([
      reloadWorkingTreeAfterWrite(id),
      loadPushStatus(id, branch ? { branch, force: true } : { force: true }),
    ])
    bumpCardRefresh(id, "log", "logStats", "branches", "conflicts")
  }

  /** 拣选提交到当前分支（冲突时返回冲突文件，由调用方引导解决） */
  async function cherryPickCommit(id: string, hash: string) {
    const project = requireProject(projects, id)
    const result = await manager.cherryPick(resolveValidPath(project), hash)
    await refreshAfterCommitApply(id)
    return result
  }

  /** 还原提交（冲突时返回冲突文件） */
  async function revertCommit(id: string, hash: string) {
    const project = requireProject(projects, id)
    const result = await manager.revertCommit(resolveValidPath(project), hash)
    await refreshAfterCommitApply(id)
    return result
  }

  /** 提交搜索（只读）：全局历史检索，不改任何状态 */
  async function searchCommits(id: string, query: CommitSearchQuery) {
    const project = requireProject(projects, id)
    return manager.searchCommits(resolveValidPath(project), query)
  }

  // ── 工作区操作 ──

  /**
   * 变更后重载工作区：复用缓存分支名，避免每次写操作再发一次 rev-parse。
   *
   * ⚠️ 必须 force（勿回退成普通调用）：写操作之后「数据必然已变」，而非 force 会命中
   * 调度器的单飞去重，被**写之前就发起**的后台探测查询（它读的是写之前的磁盘状态）吞掉 ——
   * 写后刷新静默失效、旧快照被写回缓存，卡片继续显示已被丢弃 / 已暂存的变更，点开差异却是空的，
   * 直到用户手动刷新（默认 force）才恢复。
   */
  function reloadWorkingTreeAfterWrite(id: string) {
    const branch = workingTrees.value[id]?.branch
    return loadWorkingTree(id, {
      force: true,
      ...(branch ? { branch } : {}),
    })
  }

  async function withProjectPath(id: string, fn: (path: string) => Promise<void>) {
    // 变更类操作统一抛错（而非静默跳过），由调用方的 handleGitOp 展示错误
    const project = requireProject(projects, id)
    await fn(resolveValidPath(project))
    // 写完成后、重载之前递增写代数：中断「写之前发起、写之后才返回」的旧查询
    scheduler.markWrite(id)
    await reloadWorkingTreeAfterWrite(id)
  }

  async function stageItem(id: string, file: string) {
    await withProjectPath(id, (path) => manager.stageFile(path, file))
  }

  async function stageAllItems(id: string) {
    await withProjectPath(id, (path) => manager.stageAll(path))
  }

  /** 暂存区变更规模（numstat）：一键提交据此选择简单/深度生成 */
  async function getStagedOverview(id: string): Promise<Record<string, NumstatEntry> | null> {
    const project = findProject(projects, id)
    if (!project) return null
    return manager.getChangesetOverview(resolveValidPath(project), true)
  }

  async function unstageItem(id: string, file: string) {
    await withProjectPath(id, (path) => manager.unstageFile(path, file))
  }

  async function unstageAllItems(id: string) {
    await withProjectPath(id, (path) => manager.unstageAll(path))
  }

  /**
   * hunk 级操作：补丁由渲染层按**当前展示的 diff** 重建（`buildHunkPatch`），
   * 这里只负责写后刷新。与整文件操作同样走 `withProjectPath`：
   * 递增写代数 → 中断写前发起的旧查询 → 强制重载工作区，卡片状态才不会停在写之前。
   */
  async function stageHunkItem(id: string, patch: string, opts?: { worktreeCheck?: boolean }) {
    await withProjectPath(id, (path) => manager.stageHunk(path, patch, opts))
  }

  async function unstageHunkItem(id: string, patch: string) {
    await withProjectPath(id, (path) => manager.unstageHunk(path, patch))
  }

  async function discardHunkItem(id: string, patch: string) {
    await withProjectPath(id, (path) => manager.discardHunk(path, patch))
  }

  async function discardFile(id: string, file: string, staged: boolean, status: string) {
    const project = requireProject(projects, id)
    await manager.discardFile(resolveValidPath(project), file, staged, status)
    // 丢弃是写操作：写后重载由调用方（useGitHandlers 的流水线）发起，这里只负责递增写代数
    scheduler.markWrite(id)
  }

  /** 批量丢弃（全部 / 选中）：一次写锁 + 分组命令，与文件数无关 */
  async function discardFiles(id: string, files: DiscardTarget[]) {
    if (files.length === 0) return
    const project = requireProject(projects, id)
    await manager.discardFiles(resolveValidPath(project), files)
    scheduler.markWrite(id)
  }

  async function doCommit(id: string, message: string): Promise<string> {
    const project = requireProject(projects, id)
    return pipeline.runLocalPipeline(id, "commit", i18n.commit ?? "提交", COMMIT_STAGE_PLAN, async (stepper) => {
      committing.value[id] = true
      try {
        stepper.step("commitWrite")
        const result = await manager.commit(resolveValidPath(project), message)
        // 立即失效推送状态缓存，防止 loadPushStatus 完成前的智能跳过用到陈旧的 ahead=0
        manager.invalidatePushStatusCache(id)
        // 写完成：写后重载必须基于提交之后的状态，不得复用提交之前发起的在飞查询
        scheduler.markWrite(id)
        // doCommit 不经过卡片 log 脏标记（卡片工作区刷新由这里直接驱动），
        // 但提交分析/报告等历史快照必须收到明确的历史版本变化。
        scheduler.recordRepoChange(id, ["history"])
        // 强制重查推送状态：提交改变了 ahead 计数，ensure 语义会因已有缓存而跳过；
        // 工作区与分支名未变，复用缓存分支名避免再次 rev-parse
        const branch = workingTrees.value[id]?.branch
        stepper.step("refreshState")
        await Promise.all([
          reloadWorkingTreeAfterWrite(id),
          loadPushStatus(id, branch ? { branch, force: true } : { force: true }),
        ])
        return result
      } finally {
        delete committing.value[id]
      }
    })
  }

  /**
   * 把暂存内容并入最近一次提交（message 为空保留原提交信息）。
   * 与 doCommit 同口径：先失效 ahead 缓存，再递增写代数并强制重查工作区与推送状态；
   * amend 改写的是 HEAD 本身，提交日志/统计必须一并失效。
   */
  async function amendCommit(id: string, message: string): Promise<void> {
    const project = requireProject(projects, id)
    await manager.amendCommit(resolveValidPath(project), message.trim() || null)
    manager.invalidatePushStatusCache(id)
    scheduler.markWrite(id)
    const branch = workingTrees.value[id]?.branch
    await Promise.all([
      reloadWorkingTreeAfterWrite(id),
      loadPushStatus(id, branch ? { branch, force: true } : { force: true }),
    ])
    bumpCardRefresh(id, "log", "logStats")
  }

  /**
   * 撤销上一次写操作（日志驱动）：commit 用 soft 退出提交，merge/reset 用 hard 回到操作前。
   * 成功后与提交同口径刷新工作区/推送状态，并让卡片重载历史与分支。
   */
  async function undoLastOp(id: string): Promise<UndoOutcome> {
    const project = requireProject(projects, id)
    const outcome = await manager.undoLastOp(resolveValidPath(project))
    // 撤销同样是写操作：先递增写代数，再发起写后重载
    scheduler.markWrite(id)
    const branch = workingTrees.value[id]?.branch
    await Promise.all([
      reloadWorkingTreeAfterWrite(id),
      loadPushStatus(id, branch ? { branch, force: true } : { force: true }),
    ])
    bumpCardRefresh(id, "log", "branches", "stash", "reflog", "graph", "branchCompare")
    return outcome
  }

  async function generateCommitMsg(id: string): Promise<CommitMsgResult> {
    const project = findProject(projects, id)
    if (!project) { return { message: NO_DIFF_COMMIT_MESSAGE, source: "heuristic", fallback: "no-diff" } }
    return manager.generateCommitMessage(resolveValidPath(project))
  }

  /** 深度生成提交信息（读取暂存区完整 diff，输出标题行 + 改动要点） */
  async function deepGenerateCommitMsg(id: string): Promise<CommitMsgResult> {
    const project = findProject(projects, id)
    if (!project) { return { message: NO_DIFF_COMMIT_MESSAGE, source: "heuristic", fallback: "no-diff" } }
    return manager.generateCommitMessageDeep(resolveValidPath(project))
  }

  // ── Stash 操作 ──

  async function withProjectPathStash(
    id: string,
    fn: (path: string) => Promise<void>,
    opts?: { plan?: readonly PipelineStageKey[], label?: string },
  ) {
    const plan = opts?.plan ?? STASH_STAGE_PLAN
    await pipeline.runLocalPipeline(
      id, "stash", opts?.label ?? i18n.stashSave ?? "暂存变更", plan,
      async (stepper) => {
        acquireFlag(stashLoading.value, id)
        try {
          // 变更类操作统一抛错（而非静默跳过），由调用方的 handleGitOp 展示错误
          const project = requireProject(projects, id)
          stepper.step(plan[0])
          await fn(resolveValidPath(project))
          // Stash 列表已下沉卡片，操作后经脏标记通知重载；
          // 写代数先递增，保证下面的工作区重载不复用 stash 之前发起的查询
          scheduler.markWrite(id)
          stepper.step(plan[plan.length - 1])
          bumpCardRefresh(id, "stash")
          await reloadWorkingTreeAfterWrite(id)
        } finally {
          releaseFlag(stashLoading.value, id)
        }
      },
    )
  }

  async function doStashSave(id: string, message?: string) {
    await withProjectPathStash(id, (path) => manager.stashSave(path, message), {
      label: i18n.stashSave ?? "暂存变更",
    })
  }

  async function doStashPop(id: string, index: number) {
    await withProjectPathStash(id, (path) => manager.stashPop(path, index), {
      label: i18n.stashRestore ?? "恢复 Stash",
    })
  }

  async function doStashApply(id: string, index: number) {
    await withProjectPathStash(id, (path) => manager.stashApply(path, index), {
      label: i18n.stashApply ?? "应用 Stash",
    })
  }

  async function doStashDrop(id: string, index: number) {
    await withProjectPathStash(id, (path) => manager.stashDrop(path, index), {
      plan: STASH_DROP_STAGE_PLAN,
      label: i18n.stashDropTitle ?? "删除 Stash",
    })
  }

  async function generateStashDesc(id: string): Promise<string> {
    const project = findProject(projects, id)
    if (!project) return ""
    return manager.generateStashDescription(resolveValidPath(project))
  }

  // ── 缓存清理 ──

  /** 删除项目时清理全部关联缓存（含进行中操作标记与远程进度/输出；推送缓存由 manager.removeProject 失效） */
  function clearProjectCache(id: string) {
    scheduler.clearProject(id)
    delete committing.value[id]
    delete stashLoading.value[id]
    remote.clearProject(id)
    pipeline.clearProject(id)
  }

  // ── 远程推送/拉取（委托 useRemoteProgress）──
  const remote = useRemoteProgress(manager, projects, {
    // 推送/拉取改变了 ahead/behind：强制重查，避免复用在飞旧查询
    loadPushStatus: (id: string) => loadPushStatus(id, { force: true }),
    safeTimeout,
    i18n,
    pipeline,
  })

  onUnmounted(() => {
    pendingTimers.forEach(clearTimeout)
    pendingTimers.clear()
    pipeline.dispose()
  })

  return {
    // 远程进度（来自 useRemoteProgress）
    pushProgress: remote.pushProgress,
    getPushStatus: remote.getPushStatus,
    isPushing: remote.isPushing,
    pushOutputs: remote.pushOutputs,
    pullProgress: remote.pullProgress,
    isPulling: remote.isPulling,
    pullOutputs: remote.pullOutputs,
    pushToAll: remote.pushToAll,
    classifyPushRejections: remote.classifyPushRejections,
    retryRejectedRemotes: remote.retryRejectedRemotes,
    forcePushToAll: remote.forcePushToAll,
    pushSingle: remote.pushSingle,
    pullSingle: remote.pullSingle,
    smartPullSingle: remote.smartPullSingle,
    pullBehindTargets: remote.pullBehindTargets,
    cancelPush: remote.cancelPush,
    clearRemoteOutput: remote.clearOutput,
    // 操作流水线（卡片内阶段动画）
    opPipelines: pipeline.opPipelines,
    globalPipelines: pipeline.globalPipelines,
    allPipelines: pipeline.allPipelines,
    stageHistory: pipeline.stageHistory,
    lastFailures: pipeline.lastFailures,
    runLocalPipeline: pipeline.runLocalPipeline,
    runGlobalPipeline: pipeline.runGlobalPipeline,
    // 本地状态
    pushStatuses,
    workingTrees,
    committing,
    stashLoading,
    // 查询调度器（单飞/新鲜度/脏标记唯一权威，卡片经 provide 注入消费）
    scheduler,
    // 卡片自持数据脏标记（下沉数据的父层写入通道）
    bumpCardRefresh,
    // 加载
    loadPushStatus,
    loadWorkingTree,
    loadProjectGitStatus,
    loadStatsData,
    ensureProjectStatus,
    refreshProjectStatus,
    switchBranch,
    deleteBranch,
    createBranch,
    renameBranch,
    setBranchUpstream,
    previewMerge,
    mergeBranch,
    continueMerge,
    cherryPickCommit,
    revertCommit,
    searchCommits,
    listCompareRefs,
    compareRefs,
    compareFile,
    // 工作区
    stageItem,
    stageAllItems,
    getStagedOverview,
    unstageItem,
    unstageAllItems,
    stageHunkItem,
    unstageHunkItem,
    discardHunkItem,
    discardFile,
    discardFiles,
    doCommit,
    amendCommit,
    undoLastOp,
    generateCommitMsg,
    deepGenerateCommitMsg,
    // Stash
    doStashSave,
    doStashPop,
    doStashApply,
    doStashDrop,
    generateStashDesc,
    // 清理
    clearProjectCache,
  }
}
