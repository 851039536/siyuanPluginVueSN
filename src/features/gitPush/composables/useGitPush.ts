// Git 推送领域 composable 聚合入口
import type { GitPushManager } from "../types"
import { useProjectCrud } from "./useProjectCrud"
import { useGitOps } from "./useGitOps"
import { useGitTagsConflicts } from "./useGitTagsConflicts"
import { useGitStats } from "./useGitStats"

/**
 * gitPush 功能的主 composable 入口。
 * 按职责分解为 4 个领域 composable：
 *   useProjectCrud    — 项目 CRUD、分类、标签、状态
 *   useGitOps         — 推送/拉取、工作区、暂存/提交、stash、远程
 *   useGitTagsConflicts — Tag 管理、冲突检测、提交模板、扫描导入
 *   useGitStats       — 统计视图 computed 属性
 */
export function useGitPush(manager: GitPushManager, i18n: Record<string, any>) {
  const projectCrud = useProjectCrud(manager)
  const gitOps = useGitOps(manager, projectCrud.projects, i18n)
  const tagsConflicts = useGitTagsConflicts(manager, projectCrud.projects)
  const stats = useGitStats(
    manager,
    projectCrud.projects,
    projectCrud.categories,
    gitOps.pushStatuses,
    gitOps.workingTrees,
  )

  /** 删除项目时同步清理所有关联缓存 */
  async function removeProject(id: string) {
    await projectCrud.removeProject(id)
    gitOps.clearProjectCache(id)
  }

  return {
    // ── 项目 CRUD ──
    projects: projectCrud.projects,
    categories: projectCrud.categories,
    allTags: projectCrud.allTags,
    starSaving: projectCrud.starSaving,
    loadProjects: projectCrud.loadProjects,
    addProject: projectCrud.addProject,
    addClonedProject: projectCrud.addClonedProject,
    removeProject,
    updateProjectMeta: projectCrud.updateProjectMeta,
    toggleStar: projectCrud.toggleStar,
    addCategory: projectCrud.addCategory,
    deleteCategory: projectCrud.deleteCategory,
    updateCategory: projectCrud.updateCategory,

    // ── Git 操作 ──
    pushProgress: gitOps.pushProgress,
    getPushStatus: gitOps.getPushStatus,
    isPushing: gitOps.isPushing,
    pushOutputs: gitOps.pushOutputs,
    isPulling: gitOps.isPulling,
    pullOutputs: gitOps.pullOutputs,
    // 操作流水线（远程真实进度 + 本地真实步骤）
    opPipelines: gitOps.opPipelines,
    globalPipelines: gitOps.globalPipelines,
    allPipelines: gitOps.allPipelines,
    stageHistory: gitOps.stageHistory,
    lastFailures: gitOps.lastFailures,
    runLocalPipeline: gitOps.runLocalPipeline,
    runGlobalPipeline: gitOps.runGlobalPipeline,
    pushStatuses: gitOps.pushStatuses,
    workingTrees: gitOps.workingTrees,
    committing: gitOps.committing,
    stashLoading: gitOps.stashLoading,
    // 查询调度器（单飞/新鲜度/脏标记唯一权威）
    scheduler: gitOps.scheduler,
    bumpCardRefresh: gitOps.bumpCardRefresh,
    loadPushStatus: gitOps.loadPushStatus,
    loadWorkingTree: gitOps.loadWorkingTree,
    loadProjectGitStatus: gitOps.loadProjectGitStatus,
    loadStatsData: gitOps.loadStatsData,
    ensureProjectStatus: gitOps.ensureProjectStatus,
    refreshProjectStatus: gitOps.refreshProjectStatus,
    switchBranch: gitOps.switchBranch,
    deleteBranch: gitOps.deleteBranch,
    createBranch: gitOps.createBranch,
    renameBranch: gitOps.renameBranch,
    setBranchUpstream: gitOps.setBranchUpstream,
    previewMerge: gitOps.previewMerge,
    mergeBranch: gitOps.mergeBranch,
    continueMerge: gitOps.continueMerge,
    cherryPickCommit: gitOps.cherryPickCommit,
    revertCommit: gitOps.revertCommit,
    searchCommits: gitOps.searchCommits,
    listCompareRefs: gitOps.listCompareRefs,
    compareRefs: gitOps.compareRefs,
    compareFile: gitOps.compareFile,
    stageItem: gitOps.stageItem,
    stageAllItems: gitOps.stageAllItems,
    getStagedOverview: gitOps.getStagedOverview,
    unstageItem: gitOps.unstageItem,
    unstageAllItems: gitOps.unstageAllItems,
    stageHunkItem: gitOps.stageHunkItem,
    unstageHunkItem: gitOps.unstageHunkItem,
    discardHunkItem: gitOps.discardHunkItem,
    discardFile: gitOps.discardFile,
    discardFiles: gitOps.discardFiles,
    doCommit: gitOps.doCommit,
    amendCommit: gitOps.amendCommit,
    undoLastOp: gitOps.undoLastOp,
    generateCommitMsg: gitOps.generateCommitMsg,
    deepGenerateCommitMsg: gitOps.deepGenerateCommitMsg,
    pushToAll: gitOps.pushToAll,
    classifyPushRejections: gitOps.classifyPushRejections,
    retryRejectedRemotes: gitOps.retryRejectedRemotes,
    forcePushToAll: gitOps.forcePushToAll,
    pushSingle: gitOps.pushSingle,
    pullSingle: gitOps.pullSingle,
    smartPullSingle: gitOps.smartPullSingle,
    pullBehindTargets: gitOps.pullBehindTargets,
    cancelPush: gitOps.cancelPush,
    clearRemoteOutput: gitOps.clearRemoteOutput,
    doStashSave: gitOps.doStashSave,
    doStashPop: gitOps.doStashPop,
    doStashApply: gitOps.doStashApply,
    doStashDrop: gitOps.doStashDrop,
    generateStashDesc: gitOps.generateStashDesc,

    // ── Tag + 冲突 + 模板 + 扫描 ──
    createTagOp: tagsConflicts.createTagOp,
    deleteTagOp: tagsConflicts.deleteTagOp,
    pushTagOp: tagsConflicts.pushTagOp,
    abortMergeOp: tagsConflicts.abortMergeOp,
    resolveConflictOp: tagsConflicts.resolveConflictOp,
    commitTemplates: tagsConflicts.commitTemplates,
    loadCommitTemplates: tagsConflicts.loadCommitTemplates,
    scanning: tagsConflicts.scanning,
    scanResults: tagsConflicts.scanResults,
    startScan: tagsConflicts.startScan,
    importScanResults: tagsConflicts.importScanResults,

    // ── 统计视图 ──
    gitConcurrency: stats.gitConcurrency,
    loadGitConcurrency: stats.loadGitConcurrency,
    setGitConcurrency: stats.setGitConcurrency,
    networkTimeout: stats.networkTimeout,
    loadNetworkTimeout: stats.loadNetworkTimeout,
    setNetworkTimeout: stats.setNetworkTimeout,
    localTimeout: stats.localTimeout,
    loadLocalTimeout: stats.loadLocalTimeout,
    setLocalTimeout: stats.setLocalTimeout,
    projectCount: stats.projectCount,
    needsSyncProjects: stats.needsSyncProjects,
    uncommittedProjects: stats.uncommittedProjects,
    statsView: stats.statsView,
    groupedProjects: stats.groupedProjects,
    starredProjects: stats.starredProjects,
  }
}
