// gitPush 卡片依赖注入契约（index.vue provide，ListView/卡片 inject，消除中间人 props/emits）
import type { InjectionKey, Ref } from "vue"
import type { GitPushManager } from "../GitPushManager"
import type { DiffHunkAction } from "./diff"
import type { CompareFileDiff, CompareOptions, CompareSummary } from "../managers/CompareOps"
import type { CompareRef } from "../utils/compareRefs"
import type { CommitRuleConfig, PlatformKey } from "./meta"
import type { OpPipelineLane } from "./pipeline"
import type { ProjectQueryScheduler } from "./queryScheduler"
import type {
  CommitLogEntry,
  CommitTemplate,
  DiscardTarget,
  GitProject,
  ProjectCategory,
  PushOutputEntry,
  PushStatusInfo,
  RemoteSyncView,
  TerminalEntry,
  WorkingTreeSummary,
} from "./storage"

/** 跨卡片共享数据（原 ProjectCard props 的静态/共享类，index.vue 持有） */
export interface CardSharedData {
  i18n: Record<string, any>
  categories: Ref<ProjectCategory[]>
  /** 收藏正在保存的项目（id → 目标值）；写入完成前按钮保持加载态并拒绝重复点击 */
  starSaving: Map<string, boolean>
  detectedTerminals: Ref<TerminalEntry[]>
  commitTemplates: Ref<CommitTemplate[]>
  /** 提交信息草稿（按项目 id；仅会话内存 —— 手风琴折叠/切分类卸载面板时不丢失） */
  commitDrafts: Ref<Record<string, string>>
  /**
   * 当前提交规则配置（提交分析面板加载、设置弹窗保存后更新）。
   * 工作区提交表单的实时校验与一键提交闸门都用它，避免与 AI 生成侧（读 storage）口径不一致。
   */
  commitRuleConfig: Ref<CommitRuleConfig>
  searchQuery: Ref<string>
  /** Compare / 创建 PR 深链基线分支（默认 main，设置弹窗可改） */
  compareBaseBranch: Ref<string>
  /** 推送/提交成功结果的自动关闭秒数；0 = 不自动关闭。错误结果不受它控制。 */
  successAutoCloseSeconds: Ref<number>
}

/** 父层响应式 Record（原 props 的切片类，卡片经 useCardServices 派生单项目值） */
export interface CardRecordData {
  pushStatuses: Ref<Record<string, PushStatusInfo>>
  workingTrees: Ref<Record<string, WorkingTreeSummary>>
  committing: Ref<Record<string, boolean>>
  /** 引用计数（>0 视为 loading），防并发同类操作先完成者提前清除标志 */
  stashLoading: Ref<Record<string, number>>
  pushOutputs: Ref<Record<string, PushOutputEntry[]>>
  pullOutputs: Ref<Record<string, PushOutputEntry[]>>
  /** 操作流水线（运行中 lane；终态后由 composable 自动清理） */
  opPipelines: Ref<Record<string, OpPipelineLane[]>>
  commitOutputs: Ref<Record<string, string>>
  /** 提交成功输出的倒计时令牌（仅真正的成功写入；错误/校验提示没有令牌） */
  commitSuccessTokens: Ref<Record<string, number>>
  /** 提交信息生成状态：generating = 常规生成中，deepGenerating = 深度生成中（互斥）；seq 为生成序号（见 useGeneratedMsgSync） */
  generatingMsgs: Ref<Record<string, { generating: boolean, deepGenerating: boolean, text: string, seq: number }>>
  /** 引用计数（>0 视为 loading） */
  gitOpLoading: Ref<Record<string, number>>
  genStashDescLoading: Ref<Record<string, boolean>>
  /** 外部生成的 stash 描述文案（按项目 id 分槽，与 genStashDescLoading 同域） */
  generatedStashMsg: Ref<Record<string, string>>
  tagPushLoading: Ref<Record<string, string>>
  /** 引用计数（>0 视为 loading） */
  remoteStatusLoading: Ref<Record<string, number>>
  /** 单平台刷新：`项目id:平台key` → 引用计数（>0 视为 loading；只转被点那一行） */
  remotePlatformLoading: Ref<Record<string, number>>
  /** 引用计数（>0 视为 loading） */
  refreshingWorkingTree: Ref<Record<string, number>>
}

/** 派生函数（原函数 props，来自 usePushStatusView / useGitPush） */
export interface CardDerivedFns {
  getPushStatus: (id: string, key: string) => string | undefined
  isPulling: (id: string, key?: string) => boolean
  isPushing: (id: string) => boolean
  /** 一次派生远程同步视图（分类 + 徽章文案） */
  remoteView: (id: string, key: string) => RemoteSyncView
  needsPushFor: (id: string, key: string) => boolean
  /** 当前分支本身是否有待推送提交（强推入口用；needsPush 可能来自其它分支） */
  currentBranchNeedsPush: (id: string) => boolean
}

/** 卡片操作函数（原 40+ emits 对应的 handler 集群，index.vue 提供） */
export interface CardOps {
  toggleStar: (id: string) => void
  switchBranch: (id: string, branch: string) => Promise<void>
  /** 删除本地分支（force=true 时强制删除未合并分支） */
  deleteBranch: (id: string, branch: string, force?: boolean) => Promise<void>
  /** 新建分支（可指定起始点 / 创建后切换） */
  createBranch: (id: string, name: string, opts?: { start?: string, checkout?: boolean }) => Promise<void>
  /** 重命名分支（当前分支改名后调度器缓存同步更新） */
  renameBranch: (id: string, oldName: string, newName: string) => Promise<void>
  /** 设置上游分支（远程跟踪 ref 必须已存在） */
  setBranchUpstream: (id: string, branch: string, remote: string, remoteBranch?: string) => Promise<void>
  /** 预览合并（只读）：返回是否支持预览与冲突路径 */
  previewMerge: (id: string, ref: string) => Promise<{ supported: boolean, conflicts: string[] }>
  /** 把分支合并进当前分支（--no-ff；冲突时返回冲突列表，由弹窗引导解决） */
  handleMergeBranch: (id: string, ref: string, message?: string) => Promise<{ merged: boolean, conflicts: string[] }>
  /** 冲突解决后完成合并提交（带二次确认） */
  handleContinueMerge: (id: string) => void
  /** 列出可选的本地 / 远程跟踪 ref（只读；排除符号引用） */
  listCompareRefs: (id: string) => Promise<CompareRef[]>
  /** 对比两个 ref（只读）：提交列表 + 文件清单 + merge-base + 方向计数 */
  compareRefs: (id: string, base: string, target: string, opts?: CompareOptions) => Promise<CompareSummary>
  /** 对比单个文件的补丁 */
  compareFile: (id: string, base: string, target: string, file: string, opts?: CompareOptions) => Promise<CompareFileDiff>
  /** 拣选提交到当前分支（冲突时返回冲突文件） */
  cherryPickCommit: (id: string, hash: string) => Promise<{ applied: boolean, conflicts: string[] }>
  /** 还原提交（冲突时返回冲突文件） */
  revertCommit: (id: string, hash: string) => Promise<{ applied: boolean, conflicts: string[] }>
  /** 搜索提交（只读；至少一个条件） */
  searchCommits: (id: string, query: {
    message?: string
    author?: string
    since?: string
    until?: string
    pickaxe?: string
    maxCount?: number
  }) => Promise<{ commits: CommitLogEntry[], truncated: boolean }>
  handleRemove: (project: GitProject) => void
  openEditDialog: (project: GitProject) => void
  openMarkdownPreview: (project: GitProject, fileName: string) => void
  openProjectGitConfig: (id: string) => void
  /** 在项目目录打开指定终端（useTerminalLaunch 提供） */
  handleOpenTerminal: (path: string, terminal: TerminalEntry) => void
  /** 刷新工作区；opts.force 缺省 true（手动/写后刷新），自动触发传 false 以复用调度器单飞 */
  handleRefreshWorkingTree: (id: string, opts?: { force?: boolean }) => Promise<void>
  handleRefreshRemoteStatus: (id: string) => void
  /** 只刷新指定平台（只 fetch 该平台的远程，其它平台保持上次快照） */
  refreshRemotePlatform: (id: string, key: PlatformKey) => Promise<void>
  handleGitOp: (label: string, fn: () => Promise<void>, id: string) => Promise<void>
  stageItem: (id: string, file: string) => Promise<void>
  unstageItem: (id: string, file: string) => Promise<void>
  /** 按代码块操作：patch 由审阅流按当前 diff 重建，丢弃带二次确认；partial = 仅选中部分行 */
  handleHunkAction: (id: string, file: string, action: DiffHunkAction, patch: string, partial?: boolean) => Promise<void>
  stageAllItems: (id: string) => Promise<void>
  unstageAllItems: (id: string) => Promise<void>
  handleCommit: (id: string, msg: string) => Promise<void>
  /** 把暂存内容并入最近一次提交（带二次确认；message 为空保留原提交信息） */
  handleAmend: (id: string, msg: string) => Promise<void>
  handleGenerateMsg: (id: string) => void
  /** 深度生成提交信息（读取暂存区完整 diff，输出多行标题 + 改动要点） */
  handleDeepGenerateMsg: (id: string) => void
  /** 一键暂存并提交（全部暂存 → 自动生成提交信息 → 校验通过后提交） */
  handleStageGenerateCommit: (id: string) => Promise<void>
  clearOutput: (id: string) => void
  /** 关闭推送/拉取结果面板（清除该操作的输出记录；运行中不生效） */
  clearRemoteOutput: (id: string, action: "push" | "pull") => void
  handleDiscard: (id: string, file: string, staged: boolean, status: string) => void
  /** 批量丢弃（全部 / 选中）：一次写锁 + 分组命令，确认与冲突过滤在 handler 内完成 */
  handleDiscardMany: (id: string, files: DiscardTarget[]) => void
  handleStashConfirmMsg: (id: string, msg: string) => void
  handleGenStashDesc: (id: string) => void
  handleStashPop: (id: string, index: number) => void
  handleStashApply: (id: string, index: number) => void
  handleStashDrop: (id: string, index: number) => void
  handleCreateTag: (id: string, name: string, message?: string, commitRef?: string) => void
  handlePushTag: (id: string, tag: string, remoteName?: string) => void
  handleDeleteTag: (id: string, tag: string) => void
  handleResolveConflict: (id: string, file: string, strategy: "theirs" | "ours") => void
  handleAbortMerge: (id: string) => void
  confirmPullSingle: (id: string, key: PlatformKey) => void
  /** 判断拉取前置确认（fetch 后判断：内容一致则合并保留提交，仅旧副本才对对齐，有独有提交则不动） */
  confirmSmartPull: (id: string, key: PlatformKey) => void
  pushSingle: (id: string, key: PlatformKey) => Promise<{ ok: boolean, stdout: string, stderr: string, canceled?: boolean, durationMs?: number }>
  /** 同步完成后只重推原先被拒的远程 */
  retryRejectedRemotes: (id: string, keys: PlatformKey[]) => Promise<void>
  /** 多个已确认落后的远程：并行取分支、串行快进工作区 */
  pullBehindTargets: (id: string, keys: PlatformKey[]) => Promise<Record<string, any>>
  pushToAll: (id: string) => Promise<Record<string, any>>
  handleForcePushToAll: (id: string) => void
  cancelPush: (id: string) => void
  /** 卡片首次展开/点击时补齐项目状态（ensure 语义 + 最小间隔节流，防首屏批量后立刻重刷同一项目） */
  ensureProjectStatus: (id: string) => Promise<void>
  /**
   * 项目状态显式刷新（refresh 语义 + 最小间隔节流）。
   * `minIntervalMs` 缺省 2s；卡片「进入可见详情」用更大的间隔，避免详细模式下整批卡片同时重查。
   */
  refreshProjectStatus: (id: string, opts?: { minIntervalMs?: number }) => Promise<void>
  openRepoWebUrl: (url: string) => void
  openLocalPath: (path: string) => void
}

/** 卡片可直接调用的父层服务（按分组注入，消除中间人 props/emits 透传） */
export interface CardServices {
  /** Git 操作门面（卡片经 manager 直取自持数据，不再走父层 Record 切片） */
  manager: GitPushManager
  /** 更新项目元信息并同步父层项目列表（useProjectCrud 版本，含 patchProject 本地同步） */
  updateProjectMeta: (id: string, patch: Partial<Pick<GitProject, "name">>) => Promise<GitProject | null>
  /** 项目查询调度器（单飞/新鲜度/脏标记唯一权威；卡片经此重载自持数据与查询状态） */
  scheduler: ProjectQueryScheduler
  /** 提交日志加载后同步项目最近活动时间（原 useGitOps.loadCommitLog 的副作用） */
  recordCommitActivity: (id: string, isoTime: string) => Promise<void>
  /** 跨卡片共享数据 */
  shared: CardSharedData
  /** 父层响应式 Record（卡片经 useCardServices 派生单项目值） */
  records: CardRecordData
  /** 派生函数 */
  derived: CardDerivedFns
  /** 卡片操作函数集群 */
  ops: CardOps
}

export const CARD_SERVICES_KEY: InjectionKey<CardServices> = Symbol("gitPushCardServices")
