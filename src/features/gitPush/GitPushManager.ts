// Git 推送任务管理门面：组合各领域协作者（managers/），对外暴露统一 API
import type { Plugin } from "siyuan"
import type { App } from "vue"
import type { LineStatsStore } from "./managers/LineStatsStore"
import type { AllPlatformResult, PushRejectionResult, RemoteOpResult } from "./managers/RemoteOps"
import type { RepoScanStage } from "./managers/RepoCleanOps"
import type { RepoCleanStep } from "./utils/repoClean"
import type { FileDiffResult } from "./types/diff"
import type { RemoteCheckOutcome } from "./types/queryScheduler"
import type { RemoteOpOptions } from "./types/pipeline"
import type { RefSyncSnapshot } from "./types/gitRefs"
import type { RefLogEntry } from "./types/reflog"
import type { ResetMode, UndoOutcome } from "./types/undo"
import type { GiteaSiteUpdatePlan, GiteaSiteUpdateResult } from "./types/giteaSiteUpdate"
import type { NumstatCommit } from "./reportMetrics"
import type {
  BfgCleanOptions,
  BfgCleanPlan,
  BfgCleanResult,
  BfgFetchError,
  BfgHeadResidue,
  BfgPreflight,
  BfgRemoteCoverage,
  PlatformKey,
  RepoFootprint,
  RepoScanResult,
  SecretScanOptions,
  SecretScanResult,
} from "./types/meta"
import type { ProbeConfig } from "./types/probeConfig"
import type { PushProfileInput, PushProfileView } from "./types/pushProfile"
import { GIT_CONFIG_ENV_MIN_MAJOR, GIT_CONFIG_ENV_MIN_MINOR } from "./types/pushProfile"
import type {
  BranchInfo,
  CommitLogEntry,
  CommitStat,
  CommitTimeInfo,
  CommitTemplate,
  ConflictFile,
  ConflictDetails,
  ConflictOpType,
  DiscardTarget,
  DivergedCommitsInfo,
  GitProject,
  GitRemoteInfo,
  ProjectCategory,
  ProjectMetaPatch,
  ProjectPathExtras,
  PushStatusInfo,
  ScannedGitRepo,
  StashEntry,
  TagInfo,
  WorkingTreeInfo,
} from "./types/storage"
import type { AiApiConfig } from "@/utils/aiApi"
import type { DockAppHandle } from "@/utils/vueAppHelper"
import {
  openTab,
  openWindow,
} from "siyuan"
import {
  createApp,
  h,
} from "vue"
import { getApiConfigFromPlugin } from "@/utils/aiApi"
import { getNodeFsPathOs } from "@/utils/nodeModules"
import { getWorkspaceDir } from "@/api"
import { createVueDockApp } from "@/utils/vueAppHelper"
import { reportOperation, runLoggedOperation } from "@/utils/operationLog"
import type { OperationLogFact, OperationLogRunHooks, OperationLogSpec } from "@/utils/operationLog"
import { clearMarkdownScanCacheFor } from "./composables/useMarkdownFiles"
import GitPushPanel from "./index.vue"
import { BfgOps } from "./managers/BfgOps"
import { CommitIndex } from "./managers/CommitIndex"
import { CommitMsgGenerator } from "./managers/CommitMsgGenerator"
import type { CommitMsgResult } from "./managers/CommitMsgGenerator"
import { GitExecutor } from "./managers/GitExecutor"
import { loadIndexedCommitLog, logIndexCall } from "./managers/IndexedCommitLogOps"
import type { IndexedCommitLogResult } from "./managers/IndexedCommitLogOps"
import { createIndexIo } from "./managers/indexDir"
import { scanProjectLineStats as runLineStatsScan } from "./managers/LineStatsScanOps"
import type { LineStatsScanResult } from "./managers/LineStatsScanOps"
import {
  openLineStatsStore,
} from "./managers/LineStatsStore"
import { ProjectStore } from "./managers/ProjectStore"
import { ProjectCloneOps } from "./managers/ProjectCloneOps"
import type { CloneAndAddProjectInput } from "./managers/ProjectCloneOps"
import { ProjectWriteLock } from "./managers/ProjectWriteLock"
import type { ProjectClonePhase } from "./types/projectAdd"
import { PushProfileStore } from "./managers/PushProfileStore"
import { RemoteOps } from "./managers/RemoteOps"
import { RepoCleanOps } from "./managers/RepoCleanOps"
import { SecretScanOps } from "./managers/SecretScanOps"
import type { SecretScanCallbacks } from "./managers/SecretScanOps"
import { RepoOps } from "./managers/RepoOps"
import { GiteaSiteOps } from "./managers/GiteaSiteOps"
import { ReportOps } from "./managers/ReportOps"
import { BackupOps } from "./managers/BackupOps"
import { UndoOps } from "./managers/UndoOps"
import { WriteJournal, journalLabel, parsePreWriteState } from "./managers/WriteJournal"
import type { PreWriteState } from "./managers/WriteJournal"
import { scriptSessions } from "./managers/ScriptSessionStore"
import { SmartPullOps } from "./managers/SmartPullOps"
import { WorktreeOps } from "./managers/WorktreeOps"
import { BranchOps } from "./managers/BranchOps"
import { MergeOps } from "./managers/MergeOps"
import { CompareOps } from "./managers/CompareOps"
import { FileHistoryOps } from "./managers/FileHistoryOps"
import { CommitApplyOps } from "./managers/CommitApplyOps"
import { CommitSearchOps } from "./managers/CommitSearchOps"
import { RebaseOps } from "./managers/RebaseOps"
import type { CreateBranchOptions } from "./managers/BranchOps"
import type { MergePreview, MergeStartResult } from "./managers/MergeOps"
import type { CompareFileDiff, CompareOptions, CompareSummary } from "./managers/CompareOps"
import type { CompareRef } from "./utils/compareRefs"
import type { FileBlameResult, FileHistoryResult, FilePatchResult } from "./managers/FileHistoryOps"
import type { CommitApplyResult } from "./managers/CommitApplyOps"
import type { CommitSearchQuery, CommitSearchResult } from "./managers/CommitSearchOps"
import type { RebaseSelection } from "./utils/rebasePlan"
import {
  clampIndexMaxCommits,
  INDEX_META_VERSION,
} from "./types/indexCache"
import { clampProbeConfig } from "./types/probeConfig"
import { clampSuccessAutoCloseSeconds } from "./types/feedbackPrefs"
import { clampRemoteCheckPlatforms } from "./types/remoteCheckPlatforms"
import { GitPushStorage } from "./types/storage"
import {
  buildDesktopTransferPayload,
  buildPushProfileEnv,
  getCurrentDeviceName,
  poolProcess,
} from "./utils"
import type { ProjectTransferPayload } from "./utils/projectTransferExport"
import { saveStrict } from "./utils/strictSave"
import { normalizeScanDirs, resolveSavedScanDirs } from "./utils/scanImport"
import { isCanceledError } from "./utils/errors"
import {
  summarizeAllRemoteResult,
  summarizeBfgCleanResult,
  summarizeSingleRemoteResult,
} from "./utils/operationLogSummary"
import type { RemoteWriteLogSummary } from "./utils/operationLogSummary"

/** 索引状态查询的并发上限（旧 meta 回填需数一遍 NDJSON 行数；限流压住设置面板打开时的 IO 峰值） */
const INDEX_STATUS_LOAD_CONCURRENCY = 4

/** 自定义 Tab 模型实例的最小结构（init 回调的 this） */
interface TabCustom {
  element?: Element
}

/** 独立窗口自定义页签类型 */
export const GIT_PUSH_TAB_TYPE = "git-push-tab"

/** 模块级重复注册防护：多窗口场景下每个渲染进程只注册一次 */
let tabRegistered = false

export class GitPushManager {
  private plugin: Plugin
  storage: GitPushStorage
  private executor: GitExecutor
  private store: ProjectStore
  /** 从链接克隆并首次添加项目（与编辑弹窗「并入已有项目」分开） */
  private projectCloneOps: ProjectCloneOps
  /** 推送账号（全局默认 + 项目绑定；git 子进程环境解析的数据源） */
  private pushProfiles: PushProfileStore
  /** Git 是否支持 GIT_CONFIG_COUNT（≥2.31）；null = 尚未探测 */
  private gitConfigEnvSupported: boolean | null = null
  /** 在途版本探测 Promise（并发的网络命令共享同一次探测结果） */
  private gitVersionProbe: Promise<boolean> | null = null
  /** 令牌因 Git 版本过低被跳过时只告警一次 */
  private warnedTokenSkipped = false
  private remoteOps: RemoteOps
  private smartPullOps: SmartPullOps
  private worktreeOps: WorktreeOps
  private branchOps: BranchOps
  private mergeOps: MergeOps
  private compareOps: CompareOps
  private fileHistoryOps: FileHistoryOps
  private repoOps: RepoOps
  private commitApplyOps: CommitApplyOps
  private commitSearchOps: CommitSearchOps
  /** 交互式变基（F16：线性区间重排 / squash / fixup / reword / drop） */
  private rebaseOps: RebaseOps
  private commitMsgGen: CommitMsgGenerator
  private reportOps: ReportOps
  /** BFG 运行时层（Java 探测 + jar 下载 + 进程执行） */
  private bfgOps: BfgOps
  /** 破坏性操作前的 bundle 备份（BFG / reset 共用） */
  private backupOps: BackupOps
  /** 撤销 / reset / reflog（F6） */
  private undoOps: UndoOps
  /** 仓库清理编排（体检扫描 + BFG 五步工作流） */
  private repoCleanOps: RepoCleanOps
  /** 敏感信息扫描（只读历史遍历，结果不落盘） */
  private secretScanOps: SecretScanOps
  /** 项目级写锁：git 写操作（本地写 + push/pull）按项目路径串行，防 index.lock 竞争 */
  private writeLock = new ProjectWriteLock()
  /** Gitea 换址后的项目链接/git remote 扫描与迁移（用户确认后才写入） */
  private giteaSiteOps: GiteaSiteOps
  /** 独立窗口页签 Vue app 与容器（addTab 承载） */
  private tabApp: App | null = null
  private tabContainer: HTMLElement | null = null
  /**
   * Dock 面板卸载句柄（createVueDockApp 返回）。
   *
   * 必须由 manager 持有并在 destroy() 中调用：`addDock` 的 destroy 回调只在 Dock 移除时触发，
   * 而插件卸载路径不会等待该回调，面板内探测链（定时器 + fs.watch）会随之泄漏。
   */
  private dockHandle: DockAppHandle | null = null
  /**
   * gitdir 解析缓存（projectPath → { dir }）。
   *
   * 探测层为每个项目重建 `.git` 监听时要付一次 `rev-parse --absolute-git-dir`（~250ms/进程）。
   * 缓存到 manager 后，独立页签/浮动窗口重开时不再重复付这份进程成本；
   * 5 分钟 TTL 与探测层周期性重建同口径，项目路径变更时按 path 键自然失效。
   */
  private gitDirCache = new Map<string, { dir: string, at: number }>()
  /** 同 path 的解析在途 Promise（并发调用共享一次 rev-parse，避免重建时 N 路并发进程） */
  private gitDirPending = new Map<string, Promise<string>>()
  /**
   * 已销毁标记。
   *
   * destroy() 之后必须阻止「异步链路恢复后再初始化」：getIndex/getLineStatsStore 的
   * await 期间若发生卸载，旧实现会把新建的实例重新写回字段（commitIndex/lineStatsStoreInit），
   * 于是刚释放的内存与缓存被重新创建且再无人回收。
   */
  private destroyed = false
  /**
   * 本地提交索引（延迟构造：目录解析需 await 工作空间路径，而构造函数不能是 async）。
   * null = 尚未初始化或索引不可用（此时全部统计路径回退到直接跑 git）。
   */
  private commitIndex: CommitIndex | null = null
  /** 索引初始化 Promise（并发调用共享同一次初始化，失败只告警一次） */
  private indexInit: Promise<CommitIndex | null> | null = null
  /**
   * 写操作日志初始化 Promise（撤销功能的唯一线索；与索引共用数据目录，
   * 但不受 indexEnabled 影响，失败返回 null 且下次调用重试）。
   */
  private writeJournalInit: Promise<WriteJournal | null> | null = null

  /**
   * 行数统计 JSON 存储（延迟构造，理由同 commitIndex）。
   * 只经 getLineStatsStore() 访问；初始化 Promise 缓存见 lineStatsStoreInit。
   */
  /** 行数存储初始化 Promise（并发调用共享同一次初始化） */
  private lineStatsStoreInit: Promise<LineStatsStore | null> | null = null

  constructor(plugin: Plugin) {
    this.plugin = plugin
    this.storage = new GitPushStorage(plugin)
    this.executor = new GitExecutor(this.storage)
    this.store = new ProjectStore(
      this.storage,
      this.executor,
      () => this.storage.giteaSiteUrl.loadOrDefault(),
    )
    this.pushProfiles = new PushProfileStore(this.storage)
    this.remoteOps = new RemoteOps(this.executor, this.store, this.storage, this.writeLock)
    this.smartPullOps = new SmartPullOps(this.executor, this.store, this.writeLock)
    this.worktreeOps = new WorktreeOps(this.executor)
    this.branchOps = new BranchOps(this.executor)
    this.mergeOps = new MergeOps(this.executor)
    this.compareOps = new CompareOps(this.executor)
    this.fileHistoryOps = new FileHistoryOps(this.executor)
    this.repoOps = new RepoOps(this.executor)
    this.giteaSiteOps = new GiteaSiteOps(this.store, this.repoOps, this.writeLock)
    this.projectCloneOps = new ProjectCloneOps(this.repoOps, this.store)
    this.commitApplyOps = new CommitApplyOps(this.executor, this.repoOps)
    this.commitSearchOps = new CommitSearchOps(this.executor)
    this.rebaseOps = new RebaseOps(this.executor, this.worktreeOps)
    this.commitMsgGen = new CommitMsgGenerator(plugin, this.executor, this.worktreeOps, this.storage)
    this.reportOps = new ReportOps(this.executor)
    this.bfgOps = new BfgOps(plugin, { load: () => this.storage.bfgPrefs.loadOrDefault() })
    this.backupOps = new BackupOps(this.executor, async () => {
      const workspaceRoot = await getWorkspaceDir()
      if (!workspaceRoot) throw new Error("无法获取工作区路径，无法创建备份")
      const node = getNodeFsPathOs()
      if (!node) throw new Error("Node 环境不可用")
      return node.path.join(workspaceRoot, "data", "storage", "petal", plugin.name)
    })
    this.undoOps = new UndoOps(this.executor, this.backupOps)
    this.repoCleanOps = new RepoCleanOps(this.executor, this.bfgOps, this.worktreeOps, this.backupOps)
    this.secretScanOps = new SecretScanOps(this.executor)
    this.registerTabModel()
  }

  // ── 本地提交索引（跨会话增量刷新的核心；不可用时全部路径自动回退直接跑 git）──

  /**
   * 获取索引实例（首次调用解析目录并构造；失败返回 null 且只告警一次）。
   * 索引关闭（indexEnabled=false）时同样返回 null，使所有调用方走旧路径。
   *
   * 失败时**清空缓存的初始化 Promise**：否则一次瞬时失败（启动期 dataDir 尚未就绪、
   * 目录短暂不可写）会把 `indexInit` 永久钉死为 null，导致整个会话都用不上索引，
   * 且 `setIndexEnabled(true)` / `clearIndex()` 都无法恢复。清空后下次调用会重试。
   */
  async getIndex(): Promise<CommitIndex | null> {
    if (this.destroyed) return null
    if (!(await this.storage.indexEnabled.loadOrDefault())) return null
    if (this.indexInit) return this.indexInit
    const init = (async () => {
      try {
        const io = await createIndexIo(this.plugin)
        if (!io) {
          console.warn("[gitPush] 无法确定插件数据目录，本地提交索引已禁用（统计将直接扫描 git）")
          return null
        }
        const meta = await this.storage.indexMeta.loadOrDefault()
        return new CommitIndex(io, meta)
      } catch (e) {
        console.warn("[gitPush] 本地提交索引初始化失败，已回退直接扫描 git", e)
        return null
      }
    })()
    this.indexInit = init
    const index = await init
    // 卸载竞态：await 期间已 destroy → 不能把新实例写回字段，直接丢弃并释放
    if (this.destroyed) {
      index?.dispose()
      return null
    }
    // 初始化失败（null）不保留缓存，允许后续调用重新尝试；成功则保持缓存复用
    if (!index && this.indexInit === init) this.indexInit = null
    this.commitIndex = index
    return index
  }

  /**
   * 获取写操作日志（首次调用解析目录并构造；不可用返回 null 且下次调用重试）。
   *
   * 与 `getIndex` 的差别：不受 `indexEnabled` 影响 —— 索引是可选加速，写日志是撤销功能的
   * 唯一线索，两者生命周期独立；只共用同一个目录。
   */
  async getWriteJournal(): Promise<WriteJournal | null> {
    if (this.destroyed) return null
    if (this.writeJournalInit) return this.writeJournalInit
    const init = (async () => {
      const io = await createIndexIo(this.plugin)
      return io ? new WriteJournal(io) : null
    })().catch((e) => {
      console.warn("[gitPush] 写操作日志初始化失败，将不记录撤销线索", e)
      return null
    })
    this.writeJournalInit = init
    const journal = await init
    // 卸载竞态：await 期间已 destroy → 丢弃实例并允许下次重建
    if (this.destroyed) {
      this.writeJournalInit = null
      return null
    }
    // 初始化失败不钉死缓存，允许后续（如目录暂时不可用恢复后）重试
    if (!journal && this.writeJournalInit === init) this.writeJournalInit = null
    return journal
  }

  /**
   * 采集写操作前的状态快照。
   *
   * 只发两条本地只读命令（并行）：`log -1` 取 HEAD 与装饰（当前分支），`reflog -1` 取上一条
   * reflog 说明。任一失败都退化为空串，不阻断主操作 —— 撤销线索缺一条优于提交失败。
   */
  private async capturePreWriteState(projectPath: string): Promise<PreWriteState> {
    const read = (args: string[]) => this.executor.execGit(projectPath, args).catch(() => "")
    const [logRaw, reflogRaw] = await Promise.all([
      read(["log", "-1", "--format=%H%x00%D"]),
      read(["reflog", "show", "-1", "--format=%gD%x00%gs"]),
    ])
    return parsePreWriteState(logRaw, reflogRaw)
  }

  /** 日志按项目隔离：优先项目 id，项目未登记（直接以路径调用）时退回路径 */
  private async journalKeyFor(projectPath: string): Promise<string> {
    try {
      return (await this.store.findProjectByPath(projectPath))?.id ?? projectPath
    } catch {
      return projectPath
    }
  }

  /**
   * 获取行数统计 JSON 存储（首次调用构造；不可用返回 null 且只告警一次）。
   *
   * 失败时**清空缓存的初始化 Promise**：与 getIndex 同理，一次瞬时读取失败
   * 不应把 `lineStatsStoreInit` 永久钉死为 null。
   */
  async getLineStatsStore(): Promise<LineStatsStore | null> {
    if (this.destroyed) return null
    if (this.lineStatsStoreInit) return this.lineStatsStoreInit
    const init = (async () => {
      try {
        const store = await openLineStatsStore(this.plugin)
        if (!store) {
          console.warn("[gitPush] 行数统计存储不可用，行数扫描将每次全量重算（功能不受影响，仅较慢）")
        }
        return store
      } catch (e) {
        console.warn("[gitPush] 行数统计存储初始化失败，已回退全量重算", e)
        return null
      }
    })()
    this.lineStatsStoreInit = init
    const store = await init
    // 卸载竞态：await 期间已 destroy → 不写回缓存（内存态随实例回收即可）
    if (this.destroyed) return null
    // 失败不保留缓存，允许后续调用重新尝试；成功则保持复用
    if (!store && this.lineStatsStoreInit === init) this.lineStatsStoreInit = null
    return store
  }

  /** 索引元数据持久化（索引写盘后由调用方触发；失败仅告警，不影响本次统计结果——
   *  索引是纯缓存，下次启动会按 HEAD 判据重建，meta 槽写失败不推翻已算出的统计） */
  async persistIndexMeta(): Promise<void> {
    if (!this.commitIndex) return
    try {
      await saveStrict(this.storage.indexMeta, {
        version: INDEX_META_VERSION,
        projects: this.commitIndex.getProjectMetas(),
      }, "git-push-index-meta")
    } catch (e) {
      console.warn("[gitPush] 索引元数据持久化失败", e)
    }
  }

  /** 清空本地提交索引（设置面板「重建索引」/ 排障用） */
  async clearIndex(): Promise<void> {
    const index = await this.getIndex()
    if (!index) return
    await index.clearAll()
    await this.persistIndexMeta()
  }

  /** 索引开关（关闭后统计路径回退直接跑 git；保存失败抛错，不谎报已切换） */
  async setIndexEnabled(on: boolean): Promise<void> {
    await saveStrict(this.storage.indexEnabled, on, "git-push-index-enabled")
  }

  /** 读取索引开关 */
  async isIndexEnabled(): Promise<boolean> {
    return this.storage.indexEnabled.loadOrDefault()
  }

  /** 单项目索引提交上限（设置项，超出即标记截断） */
  async getIndexMaxCommits(): Promise<number> {
    return clampIndexMaxCommits(await this.storage.indexMaxCommits.loadOrDefault())
  }

  /** 设置单项目索引提交上限（钳位后持久化；下次扫描生效；保存失败抛错） */
  async setIndexMaxCommits(n: number): Promise<void> {
    await saveStrict(this.storage.indexMaxCommits, clampIndexMaxCommits(n), "git-push-index-max-commits")
  }

  // ── 行数统计（存量行数 + 仓库生命周期，增量扫描 + JSON 缓存复用）──

  /**
   * 扫描单项目的存量行数（增量）与生命周期时间。
   *
   * 性能设计（本机实测单次 git 调用 ≈ 300–500ms，几乎全是进程创建开销，
   * 故**减少调用次数**比减少数据量更有效）：
   * - 生命周期快照：`getRepoLifecycle` 用 **2 次** git 调用拿齐 HEAD oid / 末次提交 / 根提交；
   * - `HEAD oid` 未变 → **直接读内存缓存返回**，不再跑 ls-files、不再 statSync；
   * - HEAD 变了 → `git ls-files`（1 次）+ 逐文件 statSync 比对，只重读变化文件。
   *
   * 失效判据只用 `project.id + HEAD oid`（不再比较 gitdir）：正是为了省掉
   * `rev-parse --absolute-git-dir` 这次调用。
   *
   * 生命周期时间：
   * - `firstCommit`（新建日期）：历史根时间，`rev-list --max-parents=0` 一次拿到；
   *   只要非空就永久复用（根提交不会因新提交改变）。
   * - `lastCommit`（最后修改）：HEAD 提交时间，随 `log -n1` 一并返回，零额外调用。
   *
   * @param project 目标项目（取其 id / name / 路径）
   * @param shouldInclude 扩展名过滤谓词（只影响 totalLines 合计，不影响缓存内容）
   * @param forceRescan 忽略缓存强制重算（详情弹窗「刷新」用）
   */
  async scanProjectLineStats(
    project: GitProject,
    shouldInclude: (path: string) => boolean,
    forceRescan = false,
  ): Promise<LineStatsScanResult> {
    return runLineStatsScan(project, shouldInclude, forceRescan, {
      getLineStatsStore: () => this.getLineStatsStore(),
      reportOps: this.reportOps,
    })
  }

  /** 清理已删除项目的行数统计数据（项目列表变化后调用，防数据无界增长） */
  async pruneLineStats(keepIds: string[]): Promise<void> {
    const store = await this.getLineStatsStore()
    if (!store) return
    try {
      await store.pruneProjects(keepIds)
    } catch (e) {
      console.warn("[gitPush] 清理行数统计数据失败", e)
    }
  }

  /** 清空全部行数统计缓存（设置面板「重建索引」/ 排障用；下次分析全量重算） */
  async clearLineStats(): Promise<void> {
    const store = await this.getLineStatsStore()
    if (!store) return
    try {
      await store.pruneProjects([])
    } catch (e) {
      console.warn("[gitPush] 清空行数统计缓存失败", e)
    }
  }

  /**
   * 索引状态摘要（设置面板展示：目录 + 已索引项目数 + 各项目提交数与截断标记）。
   *
   * 提交条数走 `getCommitCountWithoutLoading`：优先读 meta.commitCount，**不再逐项目
   * `ensureLoaded`**。原实现为展示条数把每个项目的完整提交/文件历史读进内存，且段一旦载入
   * 就常驻到 invalidate/clearAll —— 打开一次设置面板即可让数十个项目段常驻，
   * 单项目两万提交叠加可达数百 MB，与「看报告」同时进行时长会话内存持续偏高。
   *
   * 旧 meta 缺 commitCount 时该方法会数一遍 NDJSON 行数并回填 meta（一次性，不驻留内存）。
   * 单项目读取失败（文件损坏/被删）按 0 呈现，不让整个状态查询失败。
   * 并发仍经 poolProcess 限流：旧 meta 回填要读盘，避免一次 N 路 IO。
   */
  async getIndexStatus(): Promise<{ dir: string, projects: Array<{ projectId: string, commits: number, complete: boolean, analyzedAt: string }> }> {
    const index = await this.getIndex()
    if (!index) {
      return {
        dir: "",
        projects: [],
      }
    }
    const metas = index.getProjectMetas()
    const projects: Array<{ projectId: string, commits: number, complete: boolean, analyzedAt: string }> = []
    // 结果按 metas 原序写入（poolProcess 的 index 即原数组下标），保持展示顺序稳定
    await poolProcess(metas, INDEX_STATUS_LOAD_CONCURRENCY, async (p, i) => {
      let commits = 0
      try {
        commits = await index.getCommitCountWithoutLoading(p.projectId)
      } catch {
        // 单项目读取失败不影响其余项目（文件被删/损坏时按 0 展示）
      }
      projects[i] = {
        projectId: p.projectId,
        commits,
        complete: p.complete,
        analyzedAt: p.analyzedAt,
      }
    })
    return {
      dir: index.getDir(),
      projects,
    }
  }

  async init() {
    if (this.destroyed) return
    await this.storage.init()
    await this.pushProfiles.load()
    await this.executor.loadGitConcurrency()
    await this.executor.loadNetworkTimeout()
    await this.executor.loadLocalTimeout()
    await this.remoteOps.loadPushBranchMode()
    // 账号环境按项目路径解析：push/pull/fetch/tag 等全部 go through execGit，无需逐调用点传参
    this.executor.setEnvResolver((cwd, args) => this.resolveGitEnv(cwd, args))
    // 卸载竞态：await 期间插件可能已被卸载（onunload → destroy）。此时再挂 Dock 会创建一个
    // 无人再销毁的 Vue app + 探测链，正是本次要消除的泄漏类型。
    if (this.destroyed) return
    const i18n = this.getPanelI18n()

    this.dockHandle = createVueDockApp(this.plugin, GitPushPanel, {
      icon: "iconGitPush",
      title: i18n.title || "Git 推送",
      type: "git-push-dock",
      width: 420,
      i18n,
      extraProps: {
        manager: this,
      },
    })
  }

  /**
   * 插件卸载 / 禁用时的统一销毁。
   *
   * 清理顺序刻意如此：先停探测侧入口（Dock 面板 unmount → 组件 onUnmounted → gitProbe.destroy），
   * 再销毁执行器与写锁，最后释放索引/行数统计内存缓存——避免「已卸载但探测链仍在跑」的窗口期。
   * 历史实现只清 writeLock/executor/tab，遗漏 Dock 面板与索引，导致插件重载后
   * 旧探测链继续 spawn git（详见 docs/gitPush-memory-cpu-review.md §L1/L2）。
   */
  destroy() {
    // 先置标记：阻断 init/getIndex/getLineStatsStore 的异步恢复路径（见字段注释）
    this.destroyed = true
    this.dockHandle?.unmount()
    this.dockHandle = null
    this.unmountTabPanel()
    this.writeLock.destroy()
    this.executor.setEnvResolver(null)
    this.executor.destroy()
    // bfg 是 BfgOps 自己 spawn 的 java 进程，不在 executor 的 activeProcesses 里：
    // 卸载/禁用时必须单独 kill，否则它会继续写临时目录里的 mirror。
    this.bfgOps.cancelActive()
    // 杀掉托管中的脚本会话进程（dev server 等长驻脚本关弹窗不杀，但卸载必须清，防孤儿）
    scriptSessions.destroyAll()
    // 释放行数统计存储的内存缓存（JSON 槽无文件句柄需要关闭）
    this.lineStatsStoreInit = null
    // 释放提交索引内存段（segments/fileLinesByProject 只增不减，见 §L2）
    this.commitIndex?.dispose()
    this.commitIndex = null
    this.indexInit = null
    // 写日志无长驻句柄，只需丢弃缓存的初始化结果
    this.writeJournalInit = null
    this.gitDirCache.clear()
    this.gitDirPending.clear()
  }

  // ── 独立窗口承载（addTab + openTab + openWindow 官方 API）──

  /** 注册独立窗口自定义页签模型（addTab 需同步注册，构造时调用） */
  private registerTabModel() {
    if (tabRegistered) return
    tabRegistered = true

    const self = this
    const init = function (this: TabCustom) {
      if (this.element) {
        self.mountTabPanel(this.element as HTMLElement)
      }
    }
    const destroy = () => {
      self.unmountTabPanel()
    }

    this.plugin.addTab({
      type: GIT_PUSH_TAB_TYPE,
      init: init as () => void,
      destroy,
    })
  }

  /** 挂载 Vue 面板到独立页签容器（容器补全局基准字号类 + 全高，与 createVueDockApp 一致） */
  private mountTabPanel(element: HTMLElement) {
    this.unmountTabPanel()
    const container = document.createElement("div")
    container.classList.add("vp-dock-root")
    container.style.height = "100%"
    container.style.overflow = "hidden"
    this.tabContainer = container
    element.appendChild(container)
    this.tabApp = createApp({
      setup: () => () => h(GitPushPanel as any, {
        i18n: this.getPanelI18n(),
        plugin: this.plugin,
        manager: this,
        mode: "tab",
      }),
    })
    this.tabApp.mount(container)
  }

  private unmountTabPanel() {
    if (this.tabApp) {
      this.tabApp.unmount()
      this.tabApp = null
    }
    if (this.tabContainer) {
      this.tabContainer.remove()
      this.tabContainer = null
    }
  }

  /** 打开独立浮动窗口：先创建/聚焦主窗口页签，再移入浮动窗口（关闭浮动窗口页签自动移回主窗口） */
  async openFloating(): Promise<void> {
    const tab = await this.openTabInMainWindow()
    if (!tab) return
    try {
      openWindow({
        width: 1280,
        height: 800,
        tab,
      })
    } catch (error) {
      console.error("[GitPush] openWindow failed, tab stays in main window:", error)
    }
  }

  /** 在主窗口创建/聚焦页签，返回 Tab（供移入浮动窗口）；失败返回 null */
  private async openTabInMainWindow() {
    try {
      const title = this.getPanelI18n().title || "Git 推送"
      return await openTab({
        app: this.plugin.app,
        custom: {
          id: `${this.plugin.name}${GIT_PUSH_TAB_TYPE}`,
          icon: "iconGitPush",
          title,
        },
        position: "right",
      })
    } catch (error) {
      console.error("[GitPush] openTab failed:", error)
      return null
    }
  }

  /** 面板 i18n 提取（gitPush 嵌套键存在则用之，否则回退到根 i18n） */
  private getPanelI18n(): Record<string, any> {
    const pluginI18n = (this.plugin.i18n as Record<string, any>) || {}
    return pluginI18n.gitPush || pluginI18n
  }

  // ── 操作日志（仅高层写动作入口；底层 git 命令/状态探测/刷新不记）──
  //
  // 共享约定（docs/参考/operation-log.md）：
  // - 每个门面写方法只记一条最终结果，保留原返回值/异常与控制流；
  // - target 只放项目名（解析不到才退回安全路径），不记远程 URL；
  // - 提交说明、文件内容、冲突文本、补丁原文、原始 stderr 均不进入日志；
  // - 远程/清理失败一律使用本模块安全 i18n 文案，不把原始错误透传进记录。

  /** 日志用 i18n 文案（缺键时回退到中文兜底，避免把 undefined 写入记录）。 */
  private logText(key: string, fallback: string): string {
    try {
      const value = this.getPanelI18n()[key]
      return typeof value === "string" && value ? value : fallback
    } catch {
      return fallback
    }
  }

  /** 日志 target：优先项目名；解析失败退回路径，且绝不影响业务操作。 */
  private async logTargetForPath(projectPath: string): Promise<string> {
    try {
      const project = await this.store.findProjectByPath(projectPath)
      const name = project?.name?.trim()
      if (name) return name
    } catch { /* 项目名解析失败时退回路径 */ }
    return projectPath
  }

  /** 日志 target：按项目 id 取项目名（其次路径）；项目不存在时省略 target。 */
  private async logTargetById(id: string): Promise<string | undefined> {
    try {
      const project = await this.store.getProjectById(id)
      return project?.name?.trim() || project?.path || undefined
    } catch {
      return undefined
    }
  }

  /** 包装一次本地写动作：runLoggedOperation 原样返回/抛出，记录失败不阻断业务。 */
  private runWriteLog<R>(
    spec: Omit<OperationLogSpec, "module" | "trigger">,
    work: () => Promise<R>,
    hooks?: OperationLogRunHooks<R>,
  ): Promise<R> {
    return runLoggedOperation({ module: "gitPush", trigger: "user", ...spec }, work, hooks)
  }

  /** 把远程结果计数转为安全事实（只放数量，不放远程名/URL/输出）。 */
  private remoteSummaryFacts(summary: RemoteWriteLogSummary): OperationLogFact[] {
    const facts: OperationLogFact[] = [
      { label: this.logText("logFactRemotes", "远程数"), value: String(summary.executed) },
      { label: this.logText("logFactSucceeded", "成功"), value: String(summary.succeeded) },
    ]
    if (summary.failed > 0) {
      facts.push({ label: this.logText("logFactFailed", "失败"), value: String(summary.failed) })
    }
    if (summary.canceled > 0) {
      facts.push({ label: this.logText("logFactCanceled", "已取消"), value: String(summary.canceled) })
    }
    return facts
  }

  /**
   * 包装一次远程写动作（push/pull）。
   * 这类接口以结果对象（而非抛出）表示失败/取消/部分成功，因此用 reportOperation 精确分类：
   * - 没有真实执行任何远程（全跳过/前置拒绝）→ 不记录；
   * - 失败/部分失败只写安全 i18n 文案，不把含远程 URL 的 stderr 带入日志。
   */
  private async runRemoteWriteLog<R extends RemoteOpResult | AllPlatformResult>(
    spec: { action: string, title: string, target?: string, facts?: OperationLogFact[] },
    work: () => Promise<R>,
    summarize: (result: R) => RemoteWriteLogSummary | null,
    failMessage: string,
    partialMessage: string,
  ): Promise<R> {
    const startedAt = Date.now()
    const entrySpec: OperationLogSpec = {
      module: "gitPush",
      trigger: "user",
      action: spec.action,
      title: spec.title,
      target: spec.target,
      facts: spec.facts,
    }
    try {
      const result = await work()
      try {
        const summary = summarize(result)
        if (summary) {
          reportOperation(entrySpec, {
            outcome: summary.outcome,
            facts: this.remoteSummaryFacts(summary),
            durationMs: Math.max(0, Date.now() - startedAt),
            error: summary.outcome === "failed"
              ? failMessage
              : summary.outcome === "partial" ? partialMessage : undefined,
          })
        }
      } catch (logError) {
        console.error("[operationLog] 记录远程写操作结果失败（已忽略）:", logError)
      }
      return result
    } catch (error) {
      try {
        const canceled = isCanceledError(error)
        reportOperation(entrySpec, {
          outcome: canceled ? "cancelled" : "failed",
          ...(canceled ? {} : { error: failMessage }),
          durationMs: Math.max(0, Date.now() - startedAt),
        })
      } catch (logError) {
        console.error("[operationLog] 记录远程写操作异常失败（已忽略）:", logError)
      }
      throw error
    }
  }

  /** 撤销日志里的写操作类型 → 安全显示文案（不写原始记录/提交说明）。 */
  private undoOpLabel(op: string): string {
    if (op === "commit") return this.logText("logUndoOpCommit", "提交")
    if (op === "reset") return this.logText("logUndoOpReset", "重置")
    if (op === "merge") return this.logText("logUndoOpMerge", "合并")
    return this.logText("logUndoOpOther", "其他操作")
  }

  // ── 执行器（并发上限 / 网络超时 / 取消）──

  getGitConcurrency(): number { return this.executor.getGitConcurrency() }

  async setGitConcurrency(n: number): Promise<void> { return this.executor.setGitConcurrency(n) }

  /** 获取网络命令超时（秒，供设置面板显示） */
  getNetworkTimeout(): number { return this.executor.getNetworkTimeout() }

  /** 设置网络命令超时（秒）并持久化 */
  async setNetworkTimeout(n: number): Promise<void> { return this.executor.setNetworkTimeout(n) }

  /** 获取本地命令超时（秒，供设置面板显示） */
  getLocalTimeout(): number { return this.executor.getLocalTimeout() }

  /** 设置本地命令超时（秒）并持久化 */
  async setLocalTimeout(n: number): Promise<void> { return this.executor.setLocalTimeout(n) }

  // ── 推送账号（多账号认证 + 提交身份覆盖；不改写任何 .gitconfig）──

  /** 账号视图列表（不含令牌明文） */
  async getPushProfileViews(): Promise<PushProfileView[]> {
    await this.pushProfiles.load()
    return this.pushProfiles.getViews()
  }

  /** 全局默认账号 ID（空串 = 不套用，使用系统 Git 配置） */
  async getDefaultPushProfileId(): Promise<string> {
    await this.pushProfiles.load()
    return this.pushProfiles.getDefaultId()
  }

  /** 全局默认账号显示名（空串 = 系统 Git 配置） */
  async getDefaultPushProfileLabel(): Promise<string> {
    await this.pushProfiles.load()
    return this.pushProfiles.getDefaultLabel()
  }

  /** 新建或更新账号（令牌留空且主机已存在时保留原密文） */
  async savePushProfile(input: PushProfileInput): Promise<PushProfileView> {
    await this.pushProfiles.load()
    return this.pushProfiles.saveProfile(input)
  }

  /** 删除账号，并清空仍绑定它的项目（避免项目停留在失效绑定上） */
  async deletePushProfile(id: string): Promise<void> {
    await this.pushProfiles.load()
    const projects = await this.store.getProjects()
    const affected = projects.filter((p) => p.pushProfileId === id)
    await this.pushProfiles.deleteProfile(id)
    for (const p of affected) {
      await this.updateProjectMeta(p.id, { pushProfileId: "" })
    }
  }

  /** 设置全局默认账号（空串 = 不套用；不存在的 ID 视为清空） */
  async setDefaultPushProfileId(id: string): Promise<void> {
    await this.pushProfiles.load()
    await this.pushProfiles.setDefaultId(id)
  }

  /** Git 是否支持 GIT_CONFIG_COUNT（null = 尚未探测过；false 时令牌凭据不生效） */
  getGitConfigEnvSupported(): boolean | null {
    return this.gitConfigEnvSupported
  }

  /** 主动探测 Git 版本（设置面板展示令牌可用性；无项目时用进程工作目录） */
  async checkGitConfigEnvSupport(): Promise<boolean> {
    if (this.gitConfigEnvSupported !== null) return this.gitConfigEnvSupported
    const projects = await this.store.getProjects()
    const cwd = projects[0]?.path || process.cwd()
    return this.ensureGitConfigEnvSupported(cwd)
  }

  /**
   * 解析 git 子进程账号环境（GitExecutor 注入的 resolver）。
   * 顺序：项目路径 → 项目绑定（或全局默认）→ 环境变量。
   *
   * ⚠️ 这里**不能**因为「版本探测在途」就直接返回 undefined：探测期间启动的并发命令
   * （多远程推送 / 批量刷新 / 预检并行 ls-remote）会因此丢掉令牌与提交身份，表现为
   * 「第一次推送部分平台 401/403，重试就好」。`ensureGitConfigEnvSupported` 会让它们
   * 等待同一个在途 Promise；探测命令自身靠 `skipEnvResolver` 跳过本方法，故不会递归。
   */
  private async resolveGitEnv(cwd: string, args: string[]): Promise<Record<string, string> | undefined> {
    if (this.destroyed || !this.pushProfiles.hasAny()) return undefined
    const project = await this.store.findProjectByPath(cwd)
    if (!project) return undefined
    const profile = this.pushProfiles.resolveForProject(project)
    if (!profile) return undefined
    const configEnvSupported = profile.credentials.length > 0
      ? await this.ensureGitConfigEnvSupported(cwd)
      : true
    const { env, skippedCredentialHosts } = buildPushProfileEnv(profile, args, { configEnvSupported })
    if (skippedCredentialHosts.length && !this.warnedTokenSkipped) {
      this.warnedTokenSkipped = true
      console.warn(
        `[gitPush] 当前 Git 版本低于 ${GIT_CONFIG_ENV_MIN_MAJOR}.${GIT_CONFIG_ENV_MIN_MINOR}，`
        + `账号令牌凭据不会生效（${skippedCredentialHosts.join(", ")}）；提交身份仍生效，升级 Git 后自动恢复`,
      )
    }
    return Object.keys(env).length > 0 ? env : undefined
  }

  /** 探测 Git 是否支持 GIT_CONFIG_COUNT（≥2.31）；探测失败不缓存，下次网络操作重试 */
  private async ensureGitConfigEnvSupported(cwd: string): Promise<boolean> {
    if (this.gitConfigEnvSupported !== null) return this.gitConfigEnvSupported
    // 并发的网络命令共享同一次探测：先到的发起探测、后到的等结果。
    // 否则「推送所有待推送项目」这类并发场景下，探测期间启动的推送拿不到结论，
    // 会把令牌当「版本过低」静默跳过，回退到系统凭据 —— 可能用错账号推送且无任何报错。
    if (this.gitVersionProbe) return this.gitVersionProbe
    const probe = (async () => {
      try {
        // 探测命令跳过账号环境解析：它本身就是环境解析的前置，走 resolver 会等待自己
        const out = await this.executor.execGit(
          cwd,
          ["--version"],
          undefined,
          undefined,
          undefined,
          { skipEnvResolver: true },
        )
        const match = out.match(/(\d+)\.(\d+)/)
        if (!match) return false
        const major = Number(match[1])
        const minor = Number(match[2])
        const supported = major > GIT_CONFIG_ENV_MIN_MAJOR
          || (major === GIT_CONFIG_ENV_MIN_MAJOR && minor >= GIT_CONFIG_ENV_MIN_MINOR)
        this.gitConfigEnvSupported = supported
        return supported
      } catch {
        return false
      }
    })()
    this.gitVersionProbe = probe
    try {
      return await probe
    } finally {
      if (this.gitVersionProbe === probe) this.gitVersionProbe = null
    }
  }

  /**
   * 上次扫描导入使用的目录列表。
   * 新版多路径槽读取失败/为空时回退旧版单路径槽（`git-push-scan-dir`），避免升级后丢失预填。
   */
  async getScanDirs(): Promise<string[]> {
    const saved = await this.storage.scanDirs.loadOrDefault()
    const legacy = await this.storage.scanDir.loadOrDefault()
    return resolveSavedScanDirs(saved, legacy)
  }

  /**
   * 记录本次扫描目录并持久化，供下次打开导入弹窗预填。
   * 走严格保存：失败抛错由上层提示，不得静默丢弃本次扫描目录记录。
   * 空行与规范化后重复的目录在这里再滤一遍，保证落盘的是实际要扫描的目录。
   */
  async setScanDirs(dirs: string[]): Promise<void> {
    await saveStrict(this.storage.scanDirs, normalizeScanDirs(dirs), "git-push-scan-dirs")
  }

  // ── 实时探测配置（三层：文件监听 / 工作区轮询 / 网络轮询）──

  /** 读取实时探测配置（逐字段钳位兜底，容忍旧版本或手改的存储内容） */
  async getProbeConfig(): Promise<ProbeConfig> {
    return clampProbeConfig(await this.storage.probeConfig.loadOrDefault())
  }

  /** 保存实时探测配置（归一化后落盘，保证内存与磁盘口径一致；保存失败抛错） */
  async setProbeConfig(config: Partial<ProbeConfig>): Promise<void> {
    await saveStrict(this.storage.probeConfig, clampProbeConfig(config), "git-push-probe-config")
  }

  // ── 操作反馈显示（推送/提交成功结果的自动关闭秒数）──

  /** 读取成功结果自动关闭秒数；旧版本无键时回落 5 秒，越界/非法值统一钳位 */
  async getSuccessAutoCloseSeconds(): Promise<number> {
    return clampSuccessAutoCloseSeconds(await this.storage.successAutoCloseSeconds.loadOrDefault())
  }

  /** 保存归一化后的秒数；落盘失败抛错，由设置入口提示并保持内存一致 */
  async setSuccessAutoCloseSeconds(seconds: number): Promise<void> {
    await saveStrict(
      this.storage.successAutoCloseSeconds,
      clampSuccessAutoCloseSeconds(seconds),
      "git-push-success-auto-close-seconds",
    )
  }

  /** 读取「需同步」后台检查的平台白名单（缺省/非法回落全部平台） */
  async getRemoteCheckPlatforms(): Promise<PlatformKey[]> {
    return clampRemoteCheckPlatforms(await this.storage.remoteCheckPlatforms.loadOrDefault())
  }

  /** 保存「需同步」后台检查的平台白名单（归一化后落盘；保存失败抛错） */
  async setRemoteCheckPlatforms(platforms: PlatformKey[]): Promise<void> {
    await saveStrict(this.storage.remoteCheckPlatforms, clampRemoteCheckPlatforms(platforms), "git-push-remote-check-platforms")
  }

  cancelOp(id: string, action?: "push" | "pull"): void { return this.executor.cancelOp(id, action) }

  // ── 项目 / 分类 / 标签 CRUD（ProjectStore）──

  async getProjects(): Promise<GitProject[]> { return this.store.getProjects() }

  async getProjectById(id: string): Promise<GitProject | undefined> { return this.store.getProjectById(id) }

  invalidateProjectCache(): void { return this.store.invalidateProjectCache() }

  async addProject(name: string, path: string, categoryId?: string, tags?: string[], extras?: ProjectPathExtras): Promise<GitProject> {
    // 入库前路径校验：存在性 + 是目录 + 是 git 仓库（此前坏路径项目可静默入库，卡片呈"正常空态"假象）
    const nodeModules = getNodeFsPathOs()
    if (nodeModules) {
      const { fs } = nodeModules
      let isDir = false
      try { isDir = fs.existsSync(path) && fs.statSync(path).isDirectory() } catch { /* 视同不存在 */ }
      if (!isDir) throw new Error(`路径不存在或不是目录：${path}`)
    }
    if (!(await this.worktreeOps.checkIsGitRepo(path))) {
      throw new Error(`不是 Git 仓库（缺少 .git）：${path}`)
    }
    return this.store.addProject(name, path, categoryId, tags, extras)
  }

  async removeProject(id: string): Promise<void> {
    // 删除项目后清掉它的 gitdir 缓存与 Markdown 扫描缓存，避免已删项目条目常驻内存
    const project = await this.store.getProjectById(id)
    const paths = project ? [project.path, ...(project.localPaths || [])] : []
    await this.store.removeProject(id)
    // 项目删除后撤销线索一并失效：清掉其日志文件，避免索引目录留下无主记录
    const journal = await this.getWriteJournal()
    await journal?.clear(id)
    // 项目删除后卡片消失，运行中的脚本会话将失去停止入口，必须一并结束
    scriptSessions.stopByProject(id)
    // 智能跳过缓存独立于 store，删除后一并失效，避免残留旧 ahead
    this.remoteOps.invalidatePushStatusCache(id)
    for (const p of paths) {
      this.invalidateGitDirCache(p)
      clearMarkdownScanCacheFor(p)
    }
    // 派生数据（提交索引段 / 行数统计行 / 报告缓存）不会因为项目列表变化自动消失，必须显式清理：
    // 索引段只有攒满 INDEX_MAX_PROJECT_SEGMENTS 才被动淘汰，行数行要等下一次完整分析才 prune，
    // 否则删掉的项目会在磁盘上长期留一份完整历史（大仓库可达数十 MB）。
    await this.purgeProjectDerivedData(id)
  }

  /**
   * 清理「按项目 id 建立」的派生数据（删除项目后调用）。
   *
   * 每一步失败只告警、不向上抛：项目本身已经删掉了，清理失败不该让删除操作报错；
   * 下次分析 / 重建索引仍有兜底路径。
   *
   * 不在此处改写提交分析缓存（`commitAnalysisCache`）：它的 entries / projectLineRanking /
   * truncatedProjectIds 由使用侧按「现存项目 id」过滤（useCommitAnalysis 载入时已做），
   * 在这里重写会与视图的整份快照写入互覆盖。
   */
  private async purgeProjectDerivedData(id: string): Promise<void> {
    // 提交索引：段文件（commits/files/fileLines）+ meta 条目 + 内存段，由 invalidate 一次清干净
    try {
      const index = await this.getIndex()
      if (index) {
        await index.invalidate(id)
        // CommitIndex 自己落的 meta.json 已更新，storage 槽位里的副本还需同步，
        // 否则下次启动会按旧 meta 认为「该项目仍有索引」，把空段当有效缓存。
        await this.persistIndexMeta()
      }
    } catch (e) {
      console.warn("[gitPush] 清理已删项目的提交索引失败", e)
    }
    // 行数统计：缓存项按「现存项目 id」反选删除，与完整分析后的 prune 同一入口
    try {
      const keepIds = (await this.store.getProjects()).map((p) => p.id)
      await this.pruneLineStats(keepIds)
    } catch (e) {
      console.warn("[gitPush] 清理已删项目的行数统计失败", e)
    }
    // 报告缓存是「单槽单项目」结构：命中的正是被删项目时整条清空（完整报告体量最大，留着纯占空间）
    try {
      const cache = await this.storage.reportCache.loadOrDefault()
      if (cache.projectId === id) {
        await saveStrict(this.storage.reportCache, { projectId: "", range: cache.range, generatedAt: "", report: null }, "git-push-report-cache")
      }
    } catch (e) {
      console.warn("[gitPush] 清理已删项目的报告缓存失败", e)
    }
  }

  async updateProjectMeta(id: string, patch: ProjectMetaPatch): Promise<GitProject | null> {
    // 路径类字段变更后必须失效 gitdir 缓存：否则探测层会继续监听旧目录（最长 5 分钟 TTL）
    const pathFieldsChanged = patch.path !== undefined || patch.localPaths !== undefined
    const before = pathFieldsChanged ? await this.store.getProjectById(id) : undefined
    const updated = await this.store.updateProjectMeta(id, patch)
    if (pathFieldsChanged) {
      // 路径已变：旧路径算出的 ahead/behind 不可复用
      this.remoteOps.invalidatePushStatusCache(id)
      const paths = new Set<string>([
        ...(before ? [before.path, ...(before.localPaths || [])] : []),
        ...(updated ? [updated.path, ...(updated.localPaths || [])] : []),
        ...(patch.path ? [patch.path] : []),
        ...(patch.localPaths || []),
      ])
      for (const p of paths) {
        this.invalidateGitDirCache(p)
        clearMarkdownScanCacheFor(p)
      }
    }
    return updated
  }

  async setStarred(id: string, starred: boolean): Promise<GitProject | null> { return this.store.setStarred(id, starred) }

  async appendTag(id: string, tag: string): Promise<GitProject | null> { return this.store.appendTag(id, tag) }

  async removeTag(id: string, tag: string): Promise<GitProject | null> { return this.store.removeTag(id, tag) }

  async recordLastActivity(id: string, isoTime: string): Promise<void> { return this.store.recordLastActivity(id, isoTime) }

  async getAllTags(): Promise<string[]> { return this.store.getAllTags() }

  async refreshRemotes(id: string, path?: string): Promise<GitProject | null> {
    const updated = await this.store.refreshRemotes(id, path)
    // 远程名/平台归属可能已变，旧推送状态不再可信
    if (updated) this.remoteOps.invalidatePushStatusCache(id)
    return updated
  }

  async applyRemotes(id: string, remotes: GitRemoteInfo[]): Promise<GitProject | null> {
    const updated = await this.store.applyRemotes(id, remotes)
    if (updated) this.remoteOps.invalidatePushStatusCache(id)
    return updated
  }

  /**
   * Gitea 站点换址：只读扫描仍指向旧站点的项目链接与 git remote。
   * 不改任何数据；返回的计划交给用户确认后由 applyGiteaSiteUpdates 执行。
   */
  async scanGiteaSiteUpdates(oldSiteUrl: string, newSiteUrl: string): Promise<GiteaSiteUpdatePlan> {
    return this.giteaSiteOps.scan(oldSiteUrl, newSiteUrl)
  }

  /** 执行用户确认的 Gitea 换址计划；远程地址已变的项目会按当前值复核后跳过 */
  async applyGiteaSiteUpdates(plan: GiteaSiteUpdatePlan): Promise<GiteaSiteUpdateResult> {
    const result = await this.giteaSiteOps.apply(plan)
    for (const id of result.updatedProjectIds) this.remoteOps.invalidatePushStatusCache(id)
    return result
  }

  async detectRemotes(projectPath: string): Promise<GitRemoteInfo[]> { return this.store.detectRemotes(projectPath) }

  /** 与 detectRemotes 相同，但检测失败抛错（链接一致性校验需要区分失败与无远程） */
  async detectRemotesStrict(projectPath: string): Promise<GitRemoteInfo[]> { return this.store.detectRemotesStrict(projectPath) }

  async getCategories(): Promise<ProjectCategory[]> { return this.store.getCategories() }

  async addCategory(name: string, color?: string): Promise<ProjectCategory> { return this.store.addCategory(name, color) }

  async updateCategory(id: string, data: Partial<Pick<ProjectCategory, "name" | "color">>): Promise<void> {
    return this.store.updateCategory(id, data)
  }

  async deleteCategory(id: string): Promise<void> { return this.store.deleteCategory(id) }

  async moveProject(projectId: string, categoryId: string): Promise<void> { return this.store.moveProject(projectId, categoryId) }

  // ── 远程网络操作（RemoteOps）──

  getPushBranchMode(): "all" | "head" { return this.remoteOps.getPushBranchMode() }

  async setPushBranchMode(mode: "all" | "head"): Promise<void> { return this.remoteOps.setPushBranchMode(mode) }

  async pushToAll(id: string, opts?: RemoteOpOptions): Promise<AllPlatformResult> {
    const target = await this.logTargetById(id)
    return this.runRemoteWriteLog(
      { action: "push", title: this.logText("logPushTitle", "推送远程"), target },
      () => this.remoteOps.pushToAll(id, opts),
      summarizeAllRemoteResult,
      this.logText("logPushFailed", "推送失败，请查看推送输出"),
      this.logText("logPushPartial", "部分远程推送失败，请查看推送输出"),
    )
  }

  /** 推送被拒后的只读分类（只探测被拒远程；失败/超时保留原推送错误） */
  async classifyPushRejections(
    id: string,
    opts?: { timeoutMs?: number, keys?: PlatformKey[] },
  ): Promise<PushRejectionResult> {
    return this.remoteOps.classifyPushRejections(id, opts)
  }

  async forcePushToAll(id: string, opts?: RemoteOpOptions): Promise<AllPlatformResult> {
    const target = await this.logTargetById(id)
    return this.runRemoteWriteLog(
      { action: "push", title: this.logText("logForcePushTitle", "强制推送远程"), target },
      () => this.remoteOps.forcePushToAll(id, opts),
      summarizeAllRemoteResult,
      this.logText("logPushFailed", "推送失败，请查看推送输出"),
      this.logText("logPushPartial", "部分远程推送失败，请查看推送输出"),
    )
  }

  /** 强制推送指定本地分支到全部远程（BFG 清理后同步其余被重写分支） */
  async forcePushBranchesToAll(id: string, branches: string[], opts?: RemoteOpOptions): Promise<AllPlatformResult> {
    const target = await this.logTargetById(id)
    return this.runRemoteWriteLog(
      {
        action: "push",
        title: this.logText("logForcePushTitle", "强制推送远程"),
        target,
        facts: branches.length > 0
          ? [{ label: this.logText("logFactBranches", "分支数"), value: String(branches.length) }]
          : undefined,
      },
      () => this.remoteOps.forcePushBranchesToAll(id, branches, opts),
      summarizeAllRemoteResult,
      this.logText("logPushFailed", "推送失败，请查看推送输出"),
      this.logText("logPushPartial", "部分远程推送失败，请查看推送输出"),
    )
  }

  async pushSingle(id: string, target: PlatformKey, opts?: RemoteOpOptions): Promise<RemoteOpResult> {
    const logTarget = await this.logTargetById(id)
    return this.runRemoteWriteLog(
      { action: "push", title: this.logText("logPushTitle", "推送远程"), target: logTarget },
      () => this.remoteOps.pushSingle(id, target, opts),
      summarizeSingleRemoteResult,
      this.logText("logPushFailed", "推送失败，请查看推送输出"),
      this.logText("logPushPartial", "部分远程推送失败，请查看推送输出"),
    )
  }

  async pullSingle(id: string, target: PlatformKey, opts?: RemoteOpOptions): Promise<RemoteOpResult> {
    const logTarget = await this.logTargetById(id)
    return this.runRemoteWriteLog(
      { action: "pull", title: this.logText("logPullTitle", "拉取远程更新"), target: logTarget },
      () => this.remoteOps.pullSingle(id, target, opts),
      summarizeSingleRemoteResult,
      this.logText("logPullFailed", "拉取失败，请查看拉取输出"),
      this.logText("logPullPartial", "部分远程拉取失败，请查看拉取输出"),
    )
  }

  /**
   * 「远程差异提交」明细：远程有本地没有 / 本地有远程没有的提交（只读，不联网）。
   * 供卡片远程徽章点击后的弹窗展示，也是分叉时「合并远程提交」的决策依据。
   */
  async getDivergedCommits(
    id: string,
    target: PlatformKey,
    limit?: number,
  ): Promise<DivergedCommitsInfo> {
    return this.remoteOps.getDivergedCommits(id, target, limit)
  }

  /**
   * 分叉处置：把远程跟踪分支合并进当前分支（`merge --no-ff --no-edit`，保留双方历史）。
   * 冲突不回退：MERGE_HEAD 已建立，交由卡片冲突区块处理（失败结果带 `conflicts: true`）。
   */
  async mergeRemoteIntoCurrent(
    id: string,
    target: PlatformKey,
    opts?: { expectedRemoteSha?: string },
  ): Promise<RemoteOpResult & { conflicts?: boolean }> {
    return this.remoteOps.mergeRemoteIntoCurrent(id, target, opts)
  }

  /** 判断拉取：内容与远端完全一致时合并（保留双方提交）；确认本地提交均为远端旧副本时，强制对齐远程（不建备份分支） */
  async smartPullSingle(
    id: string,
    target: PlatformKey,
    opts?: RemoteOpOptions,
  ): Promise<RemoteOpResult> {
    const logTarget = await this.logTargetById(id)
    return this.runRemoteWriteLog(
      { action: "pull", title: this.logText("logSmartPullTitle", "判断拉取远程更新"), target: logTarget },
      () => this.smartPullOps.smartPullSingle(id, target, opts),
      summarizeSingleRemoteResult,
      this.logText("logPullFailed", "拉取失败，请查看拉取输出"),
      this.logText("logPullPartial", "部分远程拉取失败，请查看拉取输出"),
    )
  }

  /** 多个已确认落后的远程：并行取分支、串行快进工作区 */
  async pullBehindTargets(
    id: string,
    keys: PlatformKey[],
    opts?: RemoteOpOptions,
  ): Promise<AllPlatformResult> {
    const logTarget = await this.logTargetById(id)
    return this.runRemoteWriteLog(
      { action: "pull", title: this.logText("logPullTitle", "拉取远程更新"), target: logTarget },
      () => this.smartPullOps.pullBehindTargets(id, keys, opts),
      summarizeAllRemoteResult,
      this.logText("logPullFailed", "拉取失败，请查看拉取输出"),
      this.logText("logPullPartial", "部分远程拉取失败，请查看拉取输出"),
    )
  }

  /** fetch 项目远程（可限定远程名：只刷新指定平台的入口）；failures 为失败的远程数，updated 为本轮是否真有 ref 变动 */
  async fetchAllForProject(
    id: string,
    opts?: { timeoutMs?: number, signal?: AbortSignal, remotes?: string[] },
  ): Promise<{
    fetched: string[]
    errors: string[]
    failures: number
    updated: boolean
    errorEntries: { remote: string, error: string }[]
  }> {
    return this.remoteOps.fetchAllForProject(id, opts)
  }

  /**
   * 后台「需同步」检查：项目内远程经全局任务池并行，只 fetch 当前分支
   *（不传 --prune、不拉 tag/子模块）。返回值含失败/无法判定平台数及逐远程结论。
   */
  async fetchCurrentBranchForProject(
    id: string,
    opts?: { timeoutMs?: number, signal?: AbortSignal, branch?: string, remotes?: string[] },
  ): Promise<{ failures: number, unknown: number, updated: boolean, remoteOutcomes: RemoteCheckOutcome[] }> {
    return this.remoteOps.fetchCurrentBranchForProject(id, opts)
  }

  /** 按路径 fetch 指定远程（--prune 可选，支持取消），供一致性分析使用 */
  async fetchRemoteAt(cwd: string, remoteName: string, opts?: { prune?: boolean, signal?: AbortSignal }): Promise<void> {
    return this.remoteOps.fetchRemoteAt(cwd, remoteName, opts)
  }

  /** 列出全部远程跟踪分支短名（如 origin/main），供一致性比对 */
  async getRemoteTrackingRefs(projectPath: string): Promise<string[]> {
    return this.worktreeOps.getRemoteTrackingRefs(projectPath)
  }

  /**
   * 一次 `for-each-ref` 取齐本地分支 + 远程跟踪 ref（含 sha），供一致性分析比对。
   * `remoteNames` 用于把 `refs/remotes/<remote>/<branch>` 正确切分（两者都可能含斜杠）。
   */
  async getRefSnapshot(projectPath: string, remoteNames: string[]): Promise<RefSyncSnapshot> {
    return this.worktreeOps.getRefSnapshot(projectPath, remoteNames)
  }

  /** 计算 localBranch 相对 remoteRef 的领先/落后提交数（左=remote→behind，右=local→ahead） */
  async countAheadBehind(projectPath: string, remoteRef: string, localBranch: string): Promise<{ ahead: number, behind: number }> {
    return this.worktreeOps.countAheadBehind(projectPath, remoteRef, localBranch)
  }

  /** 检查各远程推送状态（仅比对本地跟踪 ref，不发起网络请求；需 fetch 后重查请走远程刷新管线） */
  async checkPushStatus(id: string, opts?: { branch?: string }): Promise<PushStatusInfo> {
    return this.remoteOps.checkPushStatus(id, opts)
  }

  /** 失效推送状态缓存（commit 后调用，防止智能跳过误判） */
  invalidatePushStatusCache(id: string): void {
    this.remoteOps.invalidatePushStatusCache(id)
  }

  // ── 工作区本地操作（WorktreeOps；写操作经项目级写锁串行，防 index.lock 竞争）──

  async getWorkingTreeStatus(projectPath: string, opts?: { branch?: string }): Promise<WorkingTreeInfo> {
    return this.worktreeOps.getWorkingTreeStatus(projectPath, opts)
  }

  /**
   * 获取文件差异。`status` 为可选提示（如 "untracked"），命中时走单进程快速路径；
   * `context` 为展开折叠条时的上下文行数（`-U<n>`，缺省 3 行）。
   */
  async getFileDiff(projectPath: string, file: string, staged = false, status?: string, context = 0): Promise<string> {
    return this.worktreeOps.getFileDiff(projectPath, file, staged, status, context)
  }

  /** 同 getFileDiff，但带取数状态（二进制 / 超限 / 失败与「无差异」区分） */
  async getFileDiffResult(projectPath: string, file: string, staged = false, status?: string, context = 0): Promise<FileDiffResult> {
    return this.worktreeOps.getFileDiffResult(projectPath, file, staged, status, context)
  }

  /**
   * 一次取回整个变更集的补丁并按文件切分（审阅流用；单进程覆盖全部 tracked 变更）。
   * 未跟踪文件不在结果中，调用方对缺失路径回退 getFileDiff。
   * 取数失败（git 报错 / 超 maxBuffer）返回 `null`，与「变更集为空」区分。
   */
  async getChangesetDiff(projectPath: string, staged = false): Promise<Record<string, string> | null> {
    return this.worktreeOps.getChangesetDiff(projectPath, staged)
  }

  /** 变更集规模概览（仅整包补丁失败后用于决定按文件加载门槛） */
  async getChangesetOverview(projectPath: string, staged = false) {
    return this.worktreeOps.getChangesetOverview(projectPath, staged)
  }

  async stageFile(projectPath: string, file: string): Promise<void> {
    return this.writeLock.runExclusive(projectPath, () => this.worktreeOps.stageFile(projectPath, file))
  }

  async stageAll(projectPath: string): Promise<void> {
    return this.writeLock.runExclusive(projectPath, () => this.worktreeOps.stageAll(projectPath))
  }

  async unstageFile(projectPath: string, file: string): Promise<void> {
    return this.writeLock.runExclusive(projectPath, () => this.worktreeOps.unstageFile(projectPath, file))
  }

  async unstageAll(projectPath: string): Promise<void> {
    return this.writeLock.runExclusive(projectPath, () => this.worktreeOps.unstageAll(projectPath))
  }

  async discardFile(projectPath: string, file: string, staged: boolean, status: string): Promise<void> {
    const target = await this.logTargetForPath(projectPath)
    return this.runWriteLog(
      {
        action: "discard",
        title: this.logText("logDiscardTitle", "丢弃本地更改"),
        target,
        facts: [{ label: this.logText("logFactFile", "文件"), value: file }],
      },
      () => this.writeLock.runExclusive(projectPath, () => this.worktreeOps.discardFile(projectPath, file, staged, status)),
      {
        classifyError: () => ({
          outcome: "failed" as const,
          error: this.logText("logDiscardFailed", "丢弃更改未完成，请查看 Git 面板中的错误提示"),
        }),
      },
    )
  }

  /**
   * 批量丢弃（全部 / 选中）：整批共用一次写锁，内部按操作分组成最多三条 git 命令。
   * 与 `discardFile` 同语义，只是把「每文件 1~2 个进程」摊平成「整批 3 个进程」。
   */
  async discardFiles(projectPath: string, files: DiscardTarget[]): Promise<void> {
    const run = () => this.writeLock.runExclusive(projectPath, () => this.worktreeOps.discardFiles(projectPath, files))
    // 空批次不产生任何实际写入，按「无事可做不记」保持原语义直接返回
    if (files.length === 0) return run()
    // 含未解决冲突时 worktreeOps 在任何写命令之前整批拒绝（校验失败不记），直接透传原异常
    if (files.some((f) => f.status === "unmerged")) return run()
    const target = await this.logTargetForPath(projectPath)
    return this.runWriteLog(
      {
        action: "discard",
        title: this.logText("logDiscardTitle", "丢弃本地更改"),
        target,
        facts: [{ label: this.logText("logFactFiles", "文件数"), value: String(files.length) }],
      },
      run,
      {
        classifyError: () => ({
          outcome: "failed" as const,
          error: this.logText("logDiscardFailed", "丢弃更改未完成，请查看 Git 面板中的错误提示"),
        }),
      },
    )
  }

  /** 按代码块暂存（hunk/行级补丁由渲染层用 buildHunkPatch 重建后传入） */
  async stageHunk(projectPath: string, patch: string, opts?: { worktreeCheck?: boolean }): Promise<void> {
    return this.writeLock.runExclusive(projectPath, () => this.worktreeOps.stageHunk(projectPath, patch, opts))
  }

  /** 按代码块取消暂存（对 index 反向应用） */
  async unstageHunk(projectPath: string, patch: string): Promise<void> {
    return this.writeLock.runExclusive(projectPath, () => this.worktreeOps.unstageHunk(projectPath, patch))
  }

  /** 按代码块丢弃未暂存改动（只动工作区，不动 index） */
  async discardHunk(projectPath: string, patch: string): Promise<void> {
    const target = await this.logTargetForPath(projectPath)
    return this.runWriteLog(
      { action: "discard", title: this.logText("logDiscardTitle", "丢弃本地更改"), target },
      () => this.writeLock.runExclusive(projectPath, () => this.worktreeOps.discardHunk(projectPath, patch)),
      {
        classifyError: () => ({
          outcome: "failed" as const,
          error: this.logText("logDiscardFailed", "丢弃更改未完成，请查看 Git 面板中的错误提示"),
        }),
      },
    )
  }

  /** 可用于对比的本地 / 远程跟踪 ref（只读；排除 origin/HEAD 等符号引用） */
  async listCompareRefs(projectPath: string): Promise<CompareRef[]> {
    return this.compareOps.listCompareRefs(projectPath)
  }

  /** 对比两个 ref：提交列表 + 文件差异清单（只读，三点 diff） */
  async compareRefs(
    projectPath: string,
    base: string,
    target: string,
    opts?: CompareOptions,
  ): Promise<CompareSummary> {
    return this.compareOps.compareRefs(projectPath, base, target, opts)
  }

  /** 对比单个文件的补丁 */
  async compareFile(
    projectPath: string,
    base: string,
    target: string,
    file: string,
    opts?: CompareOptions,
  ): Promise<CompareFileDiff> {
    return this.compareOps.compareFile(projectPath, base, target, file, opts)
  }

  /** 文件的提交历史（--follow 跟随重命名；只读） */
  async listFileHistory(projectPath: string, filePath: string, maxCount?: number): Promise<FileHistoryResult> {
    return this.fileHistoryOps.listFileHistory(projectPath, filePath, maxCount)
  }

  /** 文件逐行归属（只读） */
  async blameFile(projectPath: string, filePath: string, maxLines?: number): Promise<FileBlameResult> {
    return this.fileHistoryOps.blameFile(projectPath, filePath, maxLines)
  }

  /** 某个历史提交对该文件的改动补丁（path 必须是该提交中的路径） */
  async filePatch(projectPath: string, hash: string, filePath: string): Promise<FilePatchResult> {
    return this.fileHistoryOps.filePatch(projectPath, hash, filePath)
  }

  /** 预览合并（只读，不改工作区） */
  async previewMerge(projectPath: string, ref: string): Promise<MergePreview> {
    return this.mergeOps.previewMerge(projectPath, ref)
  }

  /** 把 ref 合并进当前分支（--no-ff；冲突时返回冲突列表而不是抛错） */
  async mergeBranch(projectPath: string, ref: string, message?: string): Promise<MergeStartResult> {
    return this.writeLock.runExclusive(projectPath, () => this.mergeOps.mergeBranch(projectPath, ref, message))
  }

  /** 冲突解决后完成合并提交 */
  async continueMerge(projectPath: string, message?: string): Promise<string> {
    const target = await this.logTargetForPath(projectPath)
    return this.runWriteLog(
      { action: "conflict.continue", title: this.logText("continueMerge", "继续合并"), target },
      () => this.writeLock.runExclusive(projectPath, () => this.mergeOps.continueMerge(projectPath, message)),
      {
        classifyError: () => ({
          outcome: "failed" as const,
          error: this.logText("logConflictContinueFailed", "继续冲突操作未完成，请查看 Git 面板中的错误提示"),
        }),
      },
    )
  }

  /** 把暂存内容并入最近一次提交（message 为空则保留原提交信息） */
  async amendCommit(projectPath: string, message: string | null): Promise<string> {
    return this.writeLock.runExclusive(projectPath, () => this.worktreeOps.amendCommit(projectPath, message))
  }

  /**
   * 提交，并在提交成功后补一条写操作日志（撤销提交用，见 F6）。
   *
   * 采集必须在锁内（否则并发写会把 headBefore 采到别人操作后的状态）；
   * 落盘在锁外（写日志是旁路，不占用写队列），且 `record` 内部吞掉一切失败。
   * 日志不可用（目录解析失败）时整条旁路跳过，不为一条线索白付两次 git 进程。
   */
  async commit(projectPath: string, message: string): Promise<string> {
    const target = await this.logTargetForPath(projectPath)
    return this.runWriteLog(
      { action: "commit", title: this.logText("logCommitTitle", "提交更改"), target },
      async () => {
        const journal = await this.getWriteJournal()
        if (!journal) {
          return this.writeLock.runExclusive(projectPath, () => this.worktreeOps.commit(projectPath, message))
        }
        const { hash, before } = await this.writeLock.runExclusive(projectPath, async () => {
          const before = await this.capturePreWriteState(projectPath)
          const hash = await this.worktreeOps.commit(projectPath, message)
          return { hash, before }
        })
        // 空仓库首个提交没有 headBefore，撤销语义不成立，不入账
        if (before.headBefore) {
          await journal.record(await this.journalKeyFor(projectPath), {
            op: "commit",
            ...before,
            label: journalLabel(message),
          })
        }
        return hash
      },
      {
        classifyError: () => ({
          outcome: "failed" as const,
          error: this.logText("logCommitFailed", "提交未完成，请查看 Git 面板中的错误提示"),
        }),
      },
    )
  }

  /** 读取 reflog（最新在前，供 Reflog 浏览器恢复丢失提交） */
  async listReflog(projectPath: string, limit = 100): Promise<RefLogEntry[]> {
    return this.undoOps.listReflog(projectPath, limit)
  }

  /**
   * 显式重置到指定提交（soft / mixed / hard）。
   * hard 会丢暂存与工作区改动，服务层先备份；操作本身在写锁内执行，
   * 日志采集在锁内、落盘在锁外（与 commit 同一口径）。
   */
  async resetTo(projectPath: string, mode: ResetMode, ref: string): Promise<{ backupPath?: string }> {
    const journal = await this.getWriteJournal()
    const key = await this.journalKeyFor(projectPath)
    const { result, before } = await this.writeLock.runExclusive(projectPath, async () => {
      const before = journal ? await this.capturePreWriteState(projectPath) : undefined
      const result = await this.undoOps.reset(projectPath, mode, ref)
      return { result, before }
    })
    if (journal && before?.headBefore) {
      await journal.record(key, {
        op: "reset",
        ...before,
        label: `重置(${mode}) 到 ${ref.length > 10 ? `${ref.slice(0, 10)}…` : ref}`,
      })
    }
    this.remoteOps.invalidatePushStatusCache(key)
    // reset 会把分支指针移到别处：丢弃的提交必须从索引里清掉
    await this.invalidateCommitIndexAfterRewrite(projectPath)
    return result
  }

  /**
   * 撤销写操作日志中的最后一条操作。
   * 取日志与 git 写入都在写锁内：锁外先读会拿到「已被后续写操作取代」的旧记录。
   * 不写入撤销日志（WriteJournal）本身 —— 否则撤销会变成可再撤销的操作，用户连点两下就回到原点；
   * 操作审计日志（operationLog）仍会在门面入口记一条撤销动作。
   */
  async undoLastOp(projectPath: string): Promise<UndoOutcome> {
    const target = await this.logTargetForPath(projectPath)
    return this.runWriteLog(
      { action: "undo", title: this.logText("logUndoTitle", "撤销上次写操作"), target },
      async () => {
        const journal = await this.getWriteJournal()
        if (!journal) throw new Error("写操作日志不可用，无法撤销")
        const key = await this.journalKeyFor(projectPath)
        const { outcome, op } = await this.writeLock.runExclusive(projectPath, async () => {
          const [entry] = await journal.list(key, 1)
          const outcome = await this.undoOps.undo(projectPath, entry)
          return { outcome, op: entry?.op ?? null }
        })
        this.remoteOps.invalidatePushStatusCache(key)
        // 撤销会重写历史（reset/commit 回滚）：索引随之作废
        await this.invalidateCommitIndexAfterRewrite(projectPath)
        return { op, ...outcome }
      },
      {
        classifyResult: (outcome) => ({
          facts: outcome.op
            ? [{ label: this.logText("logFactUndoneOp", "已撤销操作"), value: this.undoOpLabel(outcome.op) }]
            : [],
        }),
        classifyError: () => ({
          outcome: "failed" as const,
          error: this.logText("logUndoFailed", "撤销未完成，请查看 Git 面板中的错误提示"),
        }),
      },
    )
  }

  async switchBranch(projectPath: string, branch: string): Promise<string> {
    return this.writeLock.runExclusive(projectPath, () => this.worktreeOps.switchBranch(projectPath, branch))
  }

  /** 删除本地分支（force=true 时强制删除未合并分支；写锁与切换/提交等写操作互斥） */
  async deleteBranch(projectPath: string, branch: string, force = false): Promise<string> {
    const target = await this.logTargetForPath(projectPath)
    return this.runWriteLog(
      {
        action: "branch.delete",
        title: this.logText("logBranchDeleteTitle", "删除分支"),
        target,
        facts: [{ label: this.logText("logFactBranch", "分支"), value: branch }],
      },
      () => this.writeLock.runExclusive(projectPath, () => this.worktreeOps.deleteBranch(projectPath, branch, force)),
      {
        classifyError: () => ({
          outcome: "failed" as const,
          error: this.logText("logBranchDeleteFailed", "删除分支未完成，请查看 Git 面板中的错误提示"),
        }),
      },
    )
  }

  /** 新建分支（可选起始点 / 创建后切换；校验与脏工作区守卫在 BranchOps） */
  async createBranch(projectPath: string, name: string, opts?: CreateBranchOptions): Promise<string> {
    const target = await this.logTargetForPath(projectPath)
    const branch = name.trim()
    return this.runWriteLog(
      {
        action: "branch.create",
        title: this.logText("logBranchCreateTitle", "新建分支"),
        target,
        facts: branch ? [{ label: this.logText("logFactBranch", "分支"), value: branch }] : [],
      },
      () => this.writeLock.runExclusive(projectPath, () => this.branchOps.createBranch(projectPath, name, opts)),
      {
        classifyError: () => ({
          outcome: "failed" as const,
          error: this.logText("logBranchCreateFailed", "新建分支未完成，请查看 Git 面板中的错误提示"),
        }),
      },
    )
  }

  /** 重命名分支（detached HEAD 与重名在此拒绝） */
  async renameBranch(projectPath: string, oldName: string, newName: string): Promise<void> {
    return this.writeLock.runExclusive(projectPath, () => this.branchOps.renameBranch(projectPath, oldName, newName))
  }

  /** 设置上游分支（远程跟踪 ref 必须已存在） */
  async setBranchUpstream(
    projectPath: string,
    branch: string,
    remote: string,
    remoteBranch?: string,
  ): Promise<void> {
    return this.writeLock.runExclusive(
      projectPath,
      () => this.branchOps.setBranchUpstream(projectPath, branch, remote, remoteBranch),
    )
  }

  async stashSave(projectPath: string, message?: string): Promise<void> {
    return this.writeLock.runExclusive(projectPath, () => this.worktreeOps.stashSave(projectPath, message))
  }

  async stashList(projectPath: string): Promise<StashEntry[]> { return this.worktreeOps.stashList(projectPath) }

  async stashPop(projectPath: string, index = 0): Promise<void> {
    return this.writeLock.runExclusive(projectPath, () => this.worktreeOps.stashPop(projectPath, index))
  }

  async stashApply(projectPath: string, index = 0): Promise<void> {
    return this.writeLock.runExclusive(projectPath, () => this.worktreeOps.stashApply(projectPath, index))
  }

  async stashDrop(projectPath: string, index = 0): Promise<void> {
    return this.writeLock.runExclusive(projectPath, () => this.worktreeOps.stashDrop(projectPath, index))
  }

  async getCommitLog(projectPath: string, count: number | "all" = 30): Promise<CommitLogEntry[]> {
    return this.worktreeOps.getCommitLog(projectPath, count)
  }

  /** 当前 HEAD hash（提交分析缓存新鲜度判定；失败/空仓库返回空串表示未知） */
  async getHeadOid(projectPath: string): Promise<string> {
    return this.worktreeOps.getHeadOid(projectPath)
  }

  /**
   * 获取**单条**提交的变更规模（文件数/增删行数），供 LOG Tab 行悬停提示按需取。
   * @returns merge / 空改动提交返回 null；git 失败抛出（卡片呈现「读取失败」并允许重试）
   */
  async getCommitShortStat(projectPath: string, hash: string): Promise<CommitStat | null> {
    return this.worktreeOps.getCommitShortStat(projectPath, hash)
  }

  /** 解析某次提交涉及的文件变更列表（提交日志行内查看提交文件用） */
  async getCommitFiles(projectPath: string, hash: string) {
    return this.worktreeOps.getCommitFiles(projectPath, hash)
  }

  /** 一次取回整次提交的补丁并按文件切分（提交审阅流用；失败 / 超限返回 null） */
  async getCommitChangesetDiff(projectPath: string, hash: string): Promise<Record<string, string> | null> {
    return this.worktreeOps.getCommitChangesetDiff(projectPath, hash)
  }

  /** 提交变更集规模概览（整包补丁取数失败后决定按文件加载门槛） */
  async getCommitChangesetOverview(projectPath: string, hash: string) {
    return this.worktreeOps.getCommitChangesetOverview(projectPath, hash)
  }

  /** 获取某次提交对指定文件的补丁（提交文件弹窗内点击查看修改差异用） */
  async getCommitFilePatch(projectPath: string, hash: string, filePath: string) {
    return this.worktreeOps.getCommitFilePatch(projectPath, hash, filePath)
  }

  /**
   * 提交内单文件补丁及状态（二进制 / 超限 / 失败与无差异区分）。
   * context = 展开折叠条的上下文行数；oldPath 仅重命名 / 复制时传（git 需同时拿旧、新路径才输出 rename）。
   */
  async getCommitFilePatchResult(
    projectPath: string,
    hash: string,
    filePath: string,
    context = 0,
    oldPath = "",
  ): Promise<FileDiffResult> {
    return this.worktreeOps.getCommitFilePatchResult(projectPath, hash, filePath, context, oldPath)
  }

  async getBranches(projectPath: string): Promise<BranchInfo[]> { return this.worktreeOps.getBranches(projectPath) }

  async getBranch(projectPath: string): Promise<string> { return this.worktreeOps.getBranch(projectPath) }

  async getHeadHash(projectPath: string): Promise<string> { return this.worktreeOps.getHeadHash(projectPath) }

  async checkIsGitRepo(projectPath: string): Promise<boolean> { return this.worktreeOps.checkIsGitRepo(projectPath) }

  /** 解析 gitdir 绝对路径（.git 文件监听定位用；失败返回空串） */
  async getGitDir(projectPath: string): Promise<string> { return this.worktreeOps.getGitDir(projectPath) }

  /**
   * 带 5 分钟 TTL 缓存的 gitdir 解析（探测层建 .git 监听用）。
   *
   * 单次 `rev-parse --absolute-git-dir` ≈ 250ms 进程费；独立页签/浮动窗口重开时
   * 探测层会为全部项目重建监听，不缓存就每次重付 N 次进程。
   * 5 分钟与探测层的周期性重建同口径；失败结果不缓存（允许重试）。
   * 同 path 的在途请求共享同一 Promise：重建时 N 路并发调用只产生 1 次进程。
   */
  async getGitDirCached(projectPath: string): Promise<string> {
    if (this.destroyed) return ""
    const GIT_DIR_CACHE_TTL_MS = 5 * 60 * 1000
    const hit = this.gitDirCache.get(projectPath)
    if (hit && Date.now() - hit.at < GIT_DIR_CACHE_TTL_MS) return hit.dir
    const pending = this.gitDirPending.get(projectPath)
    if (pending) return pending
    const task = (async () => {
      try {
        const dir = await this.worktreeOps.getGitDir(projectPath)
        // 卸载竞态：destroy 期间的解析结果不再写入缓存
        if (dir && !this.destroyed) { this.gitDirCache.set(projectPath, {
          dir,
          at: Date.now(),
        })
        }
        return dir
      } finally {
        this.gitDirPending.delete(projectPath)
      }
    })()
    this.gitDirPending.set(projectPath, task)
    return task
  }

  /** 失效 gitdir 缓存（项目路径变更/删除后调用，避免监听落到旧目录） */
  invalidateGitDirCache(projectPath?: string): void {
    if (projectPath) this.gitDirCache.delete(projectPath)
    else this.gitDirCache.clear()
  }

  /** 仓库是否处于 rebase 中断状态（上次重写失败残留等，供修正弹窗给出准确提示） */
  async isInRebaseState(projectPath: string): Promise<boolean> { return this.worktreeOps.isInRebaseState(projectPath) }

  /** 是否 merge 提交（存在第二父；批量修正弹窗据此标记不可修正项） */
  async isMergeCommit(projectPath: string, hash: string): Promise<boolean> {
    return this.worktreeOps.isMergeCommit(projectPath, hash)
  }

  async rewriteCommitMessage(
    projectPath: string,
    hash: string,
    message: string,
    preserveDate = false,
    onProgress?: (current: number, total: number) => void,
  ): Promise<string> {
    const result = await this.writeLock.runExclusive(projectPath, () =>
      this.worktreeOps.rewriteCommitMessage(projectPath, hash, message, preserveDate, onProgress))
    // 改写后失效推送状态缓存（D6：与 commit 路径语义一致；调用方仅持有 path，按 path 反查项目 id）
    void this.invalidatePushStatusCacheByPath(projectPath)
    // 历史已改写：旧提交不再属于当前分支，索引必须整段作废（否则报告多算一条）
    await this.invalidateCommitIndexAfterRewrite(projectPath)
    return result
  }

  /** 按项目路径反查并失效推送状态缓存（rewriteCommitMessage 等只有 path 的调用方使用） */
  private async invalidatePushStatusCacheByPath(projectPath: string): Promise<void> {
    try {
      const projects = await this.store.getProjects()
      for (const p of projects) {
        if (p.path === projectPath || p.localPaths?.includes(projectPath)) {
          this.remoteOps.invalidatePushStatusCache(p.id)
        }
      }
    } catch { /* 缓存失效失败不影响主流程 */ }
  }

  /**
   * 历史改写后失效提交索引（集中一处，避免每个改写入口各写一遍而漏掉）。
   *
   * 为什么必须：索引只追加、`getLog` 整段返回；「命中已知 hash 即停」的增量策略在
   * amend / rebase / reset / drop / BFG 之后会把旧提交永久留在段里 —— amend 一次，
   * 代码报告里同一改动就算两遍（违反 AGENTS 硬性约定 7）。
   *
   * 这里只是**主动**失效（省掉下一次全量重建）；外部终端的改写由增量扫描里的
   * 「索引 HEAD 是否仍是当前 HEAD 祖先」兜底（见 IndexedCommitLogOps），两层互不替代。
   */
  private async invalidateCommitIndexAfterRewrite(projectPath: string): Promise<void> {
    try {
      const project = await this.store.findProjectByPath(projectPath)
      if (!project) return
      const index = await this.getIndex()
      if (!index) return
      await index.invalidate(project.id)
      // CommitIndex 自己落的 meta.json 已更新，storage 槽位里的副本同步一份，
      // 否则下次启动会按旧 meta 认为该项目仍有索引
      await this.persistIndexMeta()
    } catch (e) {
      console.warn("[gitPush] 失效提交索引失败，下次扫描将按祖先判定自动重建", e)
    }
  }

  /**
   * 删除指定历史提交（记录级删除、内容不变语义）：
   * 写锁串行 + 完成后失效推送状态缓存（与 rewriteCommitMessage 同模式）。
   */
  async dropCommit(projectPath: string, hash: string, onProgress?: (current: number, total: number) => void): Promise<string> {
    const result = await this.writeLock.runExclusive(projectPath, () =>
      this.worktreeOps.dropCommit(projectPath, hash, onProgress))
    // 历史重写后失效推送状态缓存（与 rewriteCommitMessage 语义一致）
    void this.invalidatePushStatusCacheByPath(projectPath)
    // 删除提交 = 历史改写：索引里的被删提交必须一起作废
    await this.invalidateCommitIndexAfterRewrite(projectPath)
    return result
  }

  /** 目标提交是否为当前 HEAD 的祖先（删除提交弹窗前置校验用；hash 支持短/完整） */
  async isAncestorOfHead(projectPath: string, hash: string): Promise<boolean> {
    return this.worktreeOps.isAncestorOfHead(projectPath, hash)
  }

  /**
   * 交互式变基（F16）：在 targetHash..HEAD 的线性区间内重排 / squash / fixup / reword / drop。
   *
   * 写锁串行；历史改写后失效推送状态缓存与提交索引（与 rewriteCommitMessage /
   * dropCommit 同口径，避免旧提交残留在报告与 ahead 计数里）。
   *
   * @param targetHash 区间最老提交（其父提交作为变基基准）
   * @param selection 用户选择，数组顺序即新顺序（oldest → newest）
   */
  async rebaseCommits(
    projectPath: string,
    targetHash: string,
    selection: RebaseSelection[],
    onProgress?: (current: number, total: number) => void,
  ): Promise<string> {
    const result = await this.writeLock.runExclusive(projectPath, () =>
      this.rebaseOps.run(projectPath, targetHash, selection, onProgress))
    void this.invalidatePushStatusCacheByPath(projectPath)
    await this.invalidateCommitIndexAfterRewrite(projectPath)
    return result
  }

  // ── 仓库元操作（RepoOps；写操作经项目级写锁串行）──

  async getTags(projectPath: string, limit = 10): Promise<TagInfo[]> { return this.repoOps.getTags(projectPath, limit) }

  async createTag(projectPath: string, name: string, message?: string, commitRef?: string): Promise<void> {
    return this.writeLock.runExclusive(projectPath, () => this.repoOps.createTag(projectPath, name, message, commitRef))
  }

  async deleteTag(projectPath: string, name: string): Promise<void> {
    return this.writeLock.runExclusive(projectPath, () => this.repoOps.deleteTag(projectPath, name))
  }

  async pushTag(projectPath: string, remoteName: string, tag: string): Promise<string> {
    return this.writeLock.runExclusive(projectPath, () => this.repoOps.pushTag(projectPath, remoteName, tag))
  }

  async getRemoteTags(projectPath: string, remoteName: string): Promise<string[]> {
    return this.repoOps.getRemoteTags(projectPath, remoteName)
  }

  async getConflictFiles(projectPath: string): Promise<ConflictFile[]> { return this.repoOps.getConflictFiles(projectPath) }

  async abortMerge(projectPath: string): Promise<void> {
    const target = await this.logTargetForPath(projectPath)
    return this.runWriteLog(
      { action: "conflict.abort", title: this.logText("abortMerge", "中止合并"), target },
      () => this.writeLock.runExclusive(projectPath, () => this.repoOps.abortMerge(projectPath)),
      {
        classifyError: () => ({
          outcome: "failed" as const,
          error: this.logText("logConflictAbortFailed", "终止冲突操作未完成，请查看 Git 面板中的错误提示"),
        }),
      },
    )
  }

  async resolveConflictFile(projectPath: string, file: string, strategy: "theirs" | "ours"): Promise<void> {
    const target = await this.logTargetForPath(projectPath)
    return this.runWriteLog(
      {
        action: "conflict.resolve",
        title: this.logText("logConflictResolveTitle", "解决冲突文件"),
        target,
        facts: [{ label: this.logText("logFactFile", "文件"), value: file }],
      },
      () => this.writeLock.runExclusive(projectPath, () => this.repoOps.resolveConflictFile(projectPath, file, strategy)),
      {
        classifyError: () => ({
          outcome: "failed" as const,
          error: this.logText("logConflictResolveFailed", "解决冲突未完成，请查看冲突解决面板中的错误提示"),
        }),
      },
    )
  }

  /** 冲突详情：进行中的操作类型 + 全部冲突文件（弹窗数据源；只读） */
  async getConflictDetails(projectPath: string): Promise<ConflictDetails> {
    return this.repoOps.getConflictDetails(projectPath)
  }

  /** 读取冲突文件原文（含冲突标记；只读）。binary/tooLarge 为真时界面降级为整文件选边 */
  async readConflictFile(
    projectPath: string,
    file: string,
  ): Promise<{ content: string, binary: boolean, tooLarge: boolean }> {
    return this.repoOps.readConflictFile(projectPath, file)
  }

  /** 写回按块解决后的内容并 `git add`（写锁内执行，路径越界会被拒绝） */
  async resolveConflictWithContent(projectPath: string, file: string, content: string): Promise<void> {
    const target = await this.logTargetForPath(projectPath)
    return this.runWriteLog(
      {
        action: "conflict.resolve",
        title: this.logText("logConflictResolveTitle", "解决冲突文件"),
        target,
        facts: [{ label: this.logText("logFactFile", "文件"), value: file }],
      },
      () => this.writeLock.runExclusive(projectPath, () => this.repoOps.writeConflictResolution(projectPath, file, content)),
      {
        classifyError: () => ({
          outcome: "failed" as const,
          error: this.logText("logConflictResolveFailed", "解决冲突未完成，请查看冲突解决面板中的错误提示"),
        }),
      },
    )
  }

  /** 删除型冲突（DU/UD/DD）按删除处理：`git rm -f` 后即视为已解决 */
  async removeConflictFile(projectPath: string, file: string): Promise<void> {
    const target = await this.logTargetForPath(projectPath)
    return this.runWriteLog(
      {
        action: "conflict.remove",
        title: this.logText("logConflictRemoveTitle", "接受删除冲突文件"),
        target,
        facts: [{ label: this.logText("logFactFile", "文件"), value: file }],
      },
      () => this.writeLock.runExclusive(projectPath, () => this.repoOps.removeConflictFile(projectPath, file)),
      {
        classifyError: () => ({
          outcome: "failed" as const,
          error: this.logText("logConflictResolveFailed", "解决冲突未完成，请查看冲突解决面板中的错误提示"),
        }),
      },
    )
  }

  /** 终止进行中的冲突操作（merge / rebase / cherry-pick / revert），返回被终止的类型 */
  async abortConflictOperation(projectPath: string): Promise<ConflictOpType> {
    const target = await this.logTargetForPath(projectPath)
    return this.runWriteLog(
      { action: "conflict.abort", title: this.logText("logConflictAbortTitle", "终止冲突操作"), target },
      () => this.writeLock.runExclusive(projectPath, () => this.repoOps.abortConflictOperation(projectPath)),
      {
        classifyError: () => ({
          outcome: "failed" as const,
          error: this.logText("logConflictAbortFailed", "终止冲突操作未完成，请查看 Git 面板中的错误提示"),
        }),
      },
    )
  }

  /** 冲突全部解决后继续当前操作（merge / rebase / cherry-pick / revert） */
  async continueConflictOperation(projectPath: string, message?: string): Promise<string> {
    const target = await this.logTargetForPath(projectPath)
    return this.runWriteLog(
      { action: "conflict.continue", title: this.logText("logConflictContinueTitle", "继续冲突操作"), target },
      () => this.writeLock.runExclusive(projectPath, () => this.repoOps.continueConflictOperation(projectPath, message)),
      {
        classifyError: () => ({
          outcome: "failed" as const,
          error: this.logText("logConflictContinueFailed", "继续冲突操作未完成，请查看 Git 面板中的错误提示"),
        }),
      },
    )
  }

  /** 拣选提交到当前分支（写锁内；冲突时返回冲突文件列表） */
  async cherryPick(projectPath: string, hash: string): Promise<CommitApplyResult> {
    return this.writeLock.runExclusive(projectPath, () => this.commitApplyOps.cherryPick(projectPath, hash))
  }

  /** 还原提交（写锁内；冲突时返回冲突文件列表） */
  async revertCommit(projectPath: string, hash: string): Promise<CommitApplyResult> {
    return this.writeLock.runExclusive(projectPath, () => this.commitApplyOps.revert(projectPath, hash))
  }

  /** 提交搜索（只读）：按信息 / 作者 / 时间 / 代码内容检索历史 */
  async searchCommits(projectPath: string, query: CommitSearchQuery): Promise<CommitSearchResult> {
    return this.commitSearchOps.searchCommits(projectPath, query)
  }

  // remote/config 写操作写 .git/config，与本地写操作（commit/stash 等）包同一把项目写锁，消除并发写竞争窗口
  async addRemote(projectPath: string, name: string, url: string): Promise<void> {
    return this.writeLock.runExclusive(projectPath, () => this.repoOps.addRemote(projectPath, name, url))
  }

  async removeRemote(projectPath: string, name: string): Promise<void> {
    return this.writeLock.runExclusive(projectPath, () => this.repoOps.removeRemote(projectPath, name))
  }

  async renameRemote(projectPath: string, oldName: string, newName: string): Promise<void> {
    return this.writeLock.runExclusive(projectPath, () => this.repoOps.renameRemote(projectPath, oldName, newName))
  }

  async getRemoteUrl(projectPath: string, name: string): Promise<string> { return this.repoOps.getRemoteUrl(projectPath, name) }

  async setRemoteUrl(projectPath: string, name: string, url: string): Promise<void> {
    return this.writeLock.runExclusive(projectPath, () => this.repoOps.setRemoteUrl(projectPath, name, url))
  }

  async cloneRepo(parentDir: string, url: string, onOutput?: (chunk: string) => void, signal?: AbortSignal): Promise<string> {
    return this.repoOps.cloneRepo(parentDir, url, onOutput, signal)
  }

  /**
   * 克隆远程仓库到 parentDir，并把新路径并入项目。
   *
   * 与弹窗生命周期解耦：关闭编辑弹窗不中断克隆，结果也不会因弹窗卸载而丢失。
   * 路径以持久化数据为准追加（不覆盖弹窗内未保存的路径草稿），按主路径是否为空决定写入位置。
   * 克隆失败抛错；路径持久化失败不抛错，以 persisted=false 返回（克隆目录已存在，由调用方提示）。
   */
  async cloneRepoToProject(
    projectId: string,
    parentDir: string,
    url: string,
    onOutput?: (chunk: string) => void,
    signal?: AbortSignal,
  ): Promise<{ path: string, persisted: boolean }> {
    const path = await this.repoOps.cloneRepo(parentDir, url, onOutput, signal)
    const project = await this.store.getProjectById(projectId)
    if (!project) return { path, persisted: false }
    const existing = [project.path, ...(project.localPaths || [])].filter(Boolean)
    if (existing.includes(path)) return { path, persisted: true }
    const device = getCurrentDeviceName()
    const pathDevices = device
      ? { ...(project.pathDevices || {}), [path]: device }
      : project.pathDevices
    const patch = project.path
      ? { localPaths: [...(project.localPaths || []), path], pathDevices }
      : { path, pathDevices }
    const updated = await this.updateProjectMeta(projectId, patch)
    return { path, persisted: !!updated }
  }

  /**
   * 从仓库链接克隆并新增项目。
   * 与编辑弹窗的 `cloneRepoToProject` 分开：这里没有现成项目可挂路径，只有克隆完成后
   * 才创建项目记录；预检、取消清理和落库失败时的提示由 ProjectCloneOps 统一处理。
   */
  async cloneAndAddProject(
    input: CloneAndAddProjectInput,
    onOutput?: (chunk: string) => void,
    onPhase?: (phase: ProjectClonePhase) => void,
  ): Promise<GitProject> {
    return this.projectCloneOps.cloneAndAddProject(input, onOutput, onPhase)
  }

  async getGitGlobalConfig(): Promise<string> { return this.repoOps.getGitGlobalConfig() }

  async setGitGlobalConfig(key: string, value: string): Promise<void> {
    return this.repoOps.setGitGlobalConfig(key, value)
  }

  async unsetGitGlobalConfig(key: string): Promise<void> {
    return this.repoOps.unsetGitGlobalConfig(key)
  }

  getGitConfigFilePath(): string { return this.repoOps.getGitConfigFilePath() }

  async getProjectGitConfig(projectPath: string): Promise<string> { return this.repoOps.getProjectGitConfig(projectPath) }

  async setProjectGitConfig(projectPath: string, key: string, value: string): Promise<void> {
    return this.writeLock.runExclusive(projectPath, () => this.repoOps.setProjectGitConfig(projectPath, key, value))
  }

  async unsetProjectGitConfig(projectPath: string, key: string): Promise<void> {
    return this.writeLock.runExclusive(projectPath, () => this.repoOps.unsetProjectGitConfig(projectPath, key))
  }

  async getProjectGitConfigFilePath(projectPath: string): Promise<string> { return this.repoOps.getProjectGitConfigFilePath(projectPath) }

  async scanForGitRepos(dirPaths: string | readonly string[]): Promise<ScannedGitRepo[]> { return this.repoOps.scanForGitRepos(dirPaths) }

  // ── AI 配置（统一入口 @/utils/aiApi，供卡片级 AI 分析弹窗读取超级面板设置）──

  getAiConfig(): AiApiConfig {
    return getApiConfigFromPlugin(this.plugin)
  }

  // ── AI 提交信息（CommitMsgGenerator）──

  async generateCommitMessage(projectPath: string): Promise<CommitMsgResult> {
    return this.commitMsgGen.generateCommitMessage(projectPath)
  }

  /** 深度生成提交信息：读取暂存区完整 diff 让 AI 生成「标题行 + 改动要点」多行信息 */
  async generateCommitMessageDeep(projectPath: string): Promise<CommitMsgResult> {
    return this.commitMsgGen.generateCommitMessageDeep(projectPath)
  }

  async generateCommitFix(projectPath: string, hash: string, currentMessage: string): Promise<CommitMsgResult> {
    return this.commitMsgGen.generateCommitFix(projectPath, hash, currentMessage)
  }

  /** 深度分析修正：基于完整 diff 让 AI 生成贴合实际改动的修正提交信息 */
  async deepAnalyzeCommitFix(projectPath: string, hash: string, currentMessage: string): Promise<CommitMsgResult> {
    return this.commitMsgGen.deepAnalyzeCommitFix(projectPath, hash, currentMessage)
  }

  /** 获取某次提交的完整原始提交信息（多行 body 原文，修正弹窗展示用） */
  async getCommitFullMessage(projectPath: string, hash: string): Promise<string> {
    return this.worktreeOps.getCommitFullMessage(projectPath, hash)
  }

  /** 读取单条提交的作者时间 / 提交者时间（修正提交信息弹窗展示具体修改时间用；失败返回 null） */
  async getCommitTimeInfo(projectPath: string, hash: string): Promise<CommitTimeInfo | null> {
    return this.worktreeOps.getCommitTimeInfo(projectPath, hash)
  }

  async generateStashDescription(projectPath: string): Promise<string> {
    return this.commitMsgGen.generateStashDescription(projectPath)
  }

  async getCommitTemplates(): Promise<CommitTemplate[]> { return this.commitMsgGen.getCommitTemplates() }

  async saveCommitTemplates(templates: CommitTemplate[]): Promise<void> {
    return this.commitMsgGen.saveCommitTemplates(templates)
  }

  /**
   * 构造「给 GitDesk 桌面端」的项目配置载荷。
   *
   * 与「数据管理 → 按模块导出」的 `ModuleExportPayload` v1 同形，但**只带 4 个项目槽位**：
   * 缓存槽（提交分析 / 行数 / 一致性 / 报告）桌面端不消费，带上会让文件从几十 KB 涨到 MB 级。
   * `pushProfileId` 在纯函数里剔除（账号令牌属敏感槽位，不跨仓传递）。
   */
  async buildProjectTransferPayload(): Promise<ProjectTransferPayload> {
    const [projects, categories, tags, templates] = await Promise.all([
      this.store.getProjects(),
      this.store.getCategories(),
      this.store.getAllTags(),
      this.commitMsgGen.getCommitTemplates(),
    ])
    return buildDesktopTransferPayload({
      projects,
      categories,
      tags,
      templates,
    })
  }

  // ── 代码统计报告（ReportOps：numstat 提交日志 + 首提交日期）──

  /** 获取 numstat 提交日志（供代码统计报告聚合；行数统计改用 getCommitStatsLog 单命令抓取；git 失败抛出错误） */
  async getNumstatLog(projectPath: string, since?: string, maxCount?: number): Promise<NumstatCommit[]> {
    return this.reportOps.getNumstatLog(projectPath, since, maxCount)
  }

  /** 获取带提交摘要的 numstat 日志（行数统计专用单命令抓取：hash/message/author/date + 每文件增删行；git 失败抛出错误） */
  async getCommitStatsLog(projectPath: string, maxCount?: number): Promise<NumstatCommit[]> {
    return this.reportOps.getCommitStatsLog(projectPath, maxCount)
  }

  /** 获取仓库已跟踪文件列表（git ls-files；行数统计「当前总行数」用；git 失败抛出错误） */
  async getTrackedFiles(projectPath: string): Promise<string[]> {
    return this.reportOps.getTrackedFiles(projectPath)
  }

  /** 获取工作区可见文件列表（已跟踪 + 未跟踪，排除 .gitignore；文件浏览器用；git 失败抛出错误） */
  async getWorkspaceFiles(projectPath: string): Promise<string[]> {
    return this.reportOps.getWorkspaceFiles(projectPath)
  }

  /** 获取文件最近 5 条提交的补丁内容（文件详情弹窗打开时按需懒取；since 限定统计范围；git 失败抛出错误） */
  async getFileHistoryPatch(projectPath: string, file: string, since?: string): Promise<string> {
    return this.reportOps.getFileHistoryPatch(projectPath, file, since)
  }

  // ── 索引驱动的统计抓取（本地提交索引：命中即零 git 扫描，未命中则增量补抓后落盘）──

  /**
   * 抓取项目的提交 numstat 数据（本地索引优先）。
   *
   * 三类结果（调用方据 `source` 区分数据新鲜度）：
   * - `index`   索引已覆盖请求范围 → 零 git 调用，直接返回
   * - `incremental` 本次增量补抓并已落盘 → 数据是最新的
   * - `git`     索引不可用/初始化失败 → 回退直接跑 git（行为与改造前一致）
   *
   * 每次调用都打印一行 `[gitPush][索引]` 日志（耗时 + 来源 + 扫描/复用条数），
   * 用于直接确认索引是否生效（不必靠手感判断快慢）；见 README「如何确认索引生效」。
   *
   * @param maxCount 仅取最近 N 条（与 git log -n 语义一致；0/undefined = 全部）
   * @param sinceDays 时间范围下界（相对天数，0 = 全部历史）
   * @param forceRebuild 忽略已有索引重新全量扫描（「重建索引」用）
   */
  async getIndexedCommitLog(
    project: GitProject,
    opts?: { maxCount?: number, sinceDays?: number, forceRebuild?: boolean },
  ): Promise<IndexedCommitLogResult> {
    return loadIndexedCommitLog(project, opts, {
      getIndex: () => this.getIndex(),
      reportOps: this.reportOps,
      getIndexMaxCommits: () => this.getIndexMaxCommits(),
      persistIndexMeta: () => this.persistIndexMeta(),
      logIndexCall,
    })
  }

  // ── 仓库清理（RepoCleanOps：体检扫描 + BFG 五步工作流）──

  /** 仓库体检：.git 体积汇总 + 可达大文件 Top N（纯 git，只读；onStage 供操作流水线展示真实命令） */
  async scanRepoObjects(
    projectPath: string,
    thresholdMb: number,
    onStage?: (stage: RepoScanStage) => void,
    signal?: AbortSignal,
  ): Promise<RepoScanResult> {
    return this.repoCleanOps.scan(projectPath, thresholdMb, { onStage, signal })
  }

  /**
   * 仓库占用快照（全部项目快筛）：每个仓库只读一条 count-objects，按 .git 占用排行。
   * 与 scanRepoObjects 两级配合：先快筛定位「谁最占空间」，再对单个项目做详细大文件分析。
   */
  async measureRepoFootprint(projectPath: string, signal?: AbortSignal): Promise<RepoFootprint> {
    return this.repoCleanOps.measureFootprint(projectPath, signal)
  }

  /** 仓库公共对象库目录（快筛按对象库去重；worktree/共享克隆见 RepoCleanOps.getGitCommonDir） */
  async getGitCommonDir(projectPath: string, signal?: AbortSignal): Promise<string> {
    return this.repoCleanOps.getGitCommonDir(projectPath, signal)
  }

  /**
   * BFG 清理后的远端覆盖情况（强推/收尾之后实测）。
   * 结果页用它判断「远端是否真的干净」，不再用「其它本地分支数」糊弄。
   */
  async getBfgRemoteCoverage(projectPath: string): Promise<BfgRemoteCoverage> {
    return this.repoCleanOps.getRemoteRefCoverage(projectPath)
  }

  /** 清理后复查「目标文件是否仍在 HEAD 最新提交里」（BFG 默认保护 HEAD，命中即本轮清不掉） */
  async getBfgHeadResidue(projectPath: string, plan: BfgCleanPlan): Promise<BfgHeadResidue | null> {
    return this.repoCleanOps.findPlanResidueInHead(projectPath, plan)
  }

  /** 测量仓库 .git 打包体积（强推收尾后刷新结果卡用） */
  async measureRepoSize(projectPath: string): Promise<number> {
    return this.repoCleanOps.measureRepoSize(projectPath)
  }

  /**
   * 回收未被引用的历史对象（reflog 过期 + gc --prune=now），返回前后打包体积。
   *
   * 体检的「打包体积」包含仅被 reflog（如强推前的远端跟踪引用旧值）持有的旧历史，
   * 而大文件列表只统计 refs 可达 blob；这是用户把空间真正要回来的唯一入口。
   * gc 会重写对象库，属写操作：与提交/推送同锁串行。refs 不变，无需失效推送状态缓存。
   */
  async reclaimRepoObjects(
    projectPath: string,
    signal?: AbortSignal,
  ): Promise<{ packSizeBefore: number, packSizeAfter: number }> {
    return this.writeLock.runExclusive(projectPath, () =>
      this.repoCleanOps.reclaimUnreachable(projectPath, signal))
  }

  /**
   * 敏感信息扫描：只读遍历可达提交的新增行（密钥/令牌/账号口令/敏感文件）。
   *
   * 与体检一样不取写锁；结果只驻留调用方内存，本方法不写 storage/行数缓存。
   * @param options 范围（全部历史 / 最近 N 个提交）与命中上限
   * @param callbacks.onProgress 进度（统计范围 → 扫描 → HEAD 复查）
   * @param signal 取消信号；取消时 reject("操作已取消")
   */
  async scanRepoSecrets(
    projectPath: string,
    options?: SecretScanOptions,
    callbacks?: SecretScanCallbacks,
    signal?: AbortSignal,
  ): Promise<SecretScanResult> {
    return this.secretScanOps.scan(projectPath, options, callbacks, signal)
  }

  /** 下载 bfg.jar 到插件数据目录（主源失败切备源；进度回调 0~100） */
  async downloadBfgJar(onProgress?: (pct: number) => void): Promise<string> {
    return this.bfgOps.downloadJar(onProgress)
  }

  /** 创建项目 bundle 全量备份（BFG 清理/删除历史提交等破坏性操作前调用；bfg 目录与 3 份轮换） */
  async createProjectBackup(projectPath: string): Promise<string> {
    return this.backupOps.createBackup(projectPath, "bfg")
  }

  /** 清空项目备份目录下全部 bundle 备份（删除历史提交弹窗内用户主动清理；返回清理份数） */
  async deleteProjectBackups(projectPath: string): Promise<number> {
    return this.backupOps.deleteBackups(projectPath, "bfg")
  }

  /** 获取项目备份目录路径（删除历史提交弹窗常驻操作条展示用） */
  async getProjectBackupDir(projectPath: string): Promise<string> {
    return this.backupOps.backupDirOf(projectPath, "bfg")
  }

  /**
   * BFG 前置检查（向导检查页与 cleanRepo 共用同一份判定，避免两处口径漂移）。
   * 只读：工作区状态 / rebase 残留 / Java / jar 就绪情况。
   */
  async preflightBfg(projectPath: string): Promise<BfgPreflight> {
    return this.repoCleanOps.preflight(projectPath)
  }

  /**
   * BFG 清理执行（备份→镜像→重写→压缩→回写；备份可由 options.skipBackup 跳过）。
   * 写锁串行 + 完成后失效推送状态缓存（与 rewriteCommitMessage 同模式）。
   */
  async runBfgClean(
    projectPath: string,
    plan: BfgCleanPlan,
    callbacks: {
      /** 只回传步骤标识：序号由 UI 的 STEPS 顺序推导 */
      onStep?: (step: RepoCleanStep) => void
      onOutput?: (chunk: string) => void
    } = {},
    signal?: AbortSignal,
    options?: BfgCleanOptions,
  ): Promise<BfgCleanResult> {
    const startedAt = Date.now()
    const target = await this.logTargetForPath(projectPath)
    const entrySpec: OperationLogSpec = {
      module: "gitPush",
      trigger: "user",
      action: "clean",
      title: this.logText("logCleanTitle", "清理仓库历史"),
      target,
    }
    // cleanRepo 的前置检查（工作区脏 / rebase 中断 / detached / shallow / Java / jar / 空计划）
    // 全部在第一个 onStep 之前抛出：未收到任何步骤说明尚未进入实际清理，按「校验失败不记」处理。
    let started = false
    const trackedCallbacks = {
      ...callbacks,
      onStep: (step: RepoCleanStep) => {
        started = true
        callbacks.onStep?.(step)
      },
    }
    try {
      const result = await this.writeLock.runExclusive(projectPath, () =>
        this.repoCleanOps.cleanRepo(projectPath, plan, trackedCallbacks, signal, options))
      // 历史重写后失效推送状态缓存（D6：与 rewriteCommitMessage 语义一致）
      void this.invalidatePushStatusCacheByPath(projectPath)
      // BFG 会重写整个历史：旧提交全部作废，索引必须重建
      await this.invalidateCommitIndexAfterRewrite(projectPath)
      try {
        const summary = summarizeBfgCleanResult(result)
        const facts: OperationLogFact[] = [
          {
            label: this.logText("logFactResult", "结果"),
            value: summary.noop
              ? this.logText("logResultNoop", "未命中清理项")
              : this.logText("logResultRewritten", "历史已重写"),
          },
        ]
        if (summary.warningCount > 0) {
          facts.push({ label: this.logText("logFactWarnings", "警告数"), value: String(summary.warningCount) })
        }
        reportOperation(entrySpec, {
          outcome: summary.outcome,
          facts,
          durationMs: Math.max(0, Date.now() - startedAt),
          error: summary.outcome === "partial"
            ? this.logText("logCleanPartial", "清理已完成但存在警告，请查看清理结果页")
            : undefined,
        })
      } catch (logError) {
        console.error("[operationLog] 记录清理结果失败（已忽略）:", logError)
      }
      return result
    } catch (error) {
      if (!started) throw error
      try {
        const canceled = isCanceledError(error, signal)
        reportOperation(entrySpec, {
          outcome: canceled ? "cancelled" : "failed",
          ...(canceled ? {} : { error: this.logText("logCleanFailed", "清理失败，请查看清理日志") }),
          durationMs: Math.max(0, Date.now() - startedAt),
        })
      } catch (logError) {
        console.error("[operationLog] 记录清理失败结果失败（已忽略）:", logError)
      }
      throw error
    }
  }

  /**
   * 体检「远程引用」复核：fetch --prune 全部远程，清掉远端已删除分支留下的本地跟踪引用。
   *
   * 体检本身是离线的，远端删除不会回写本地；只有 prune 才能让「远程引用」结论回到真实状态。
   * fetch 会写 refs/remotes，故与其它写操作同锁串行；完成后推送状态缓存过期。
   */
  async refreshRemoteTrackingRefs(
    projectPath: string,
    signal?: AbortSignal,
  ): Promise<{ fetchErrors: BfgFetchError[] }> {
    const result = await this.writeLock.runExclusive(projectPath, () =>
      this.repoCleanOps.pruneRemoteTrackingRefs(projectPath, { signal }))
    void this.invalidatePushStatusCacheByPath(projectPath)
    return result
  }

  /**
   * BFG 强推后收尾：fetch --prune 全部远程 + reflog 过期 + gc 物理清除本地残留
   * （远端仍存在的未重写分支不会被 prune，结果页用 getBfgRemoteCoverage 列出具体分支）
   */
  async finalizeBfgClean(
    projectPath: string,
    onOutput?: (chunk: string) => void,
    signal?: AbortSignal,
  ): Promise<{ fetchErrors: BfgFetchError[] }> {
    const result = await this.writeLock.runExclusive(projectPath, () =>
      this.repoCleanOps.finalizeBfgClean(projectPath, onOutput, signal))
    // 远程跟踪引用已同步，推送状态缓存随之过期
    void this.invalidatePushStatusCacheByPath(projectPath)
    return result
  }
}
