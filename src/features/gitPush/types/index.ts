// gitPush 模块类型定义入口
import type { GitProject, ProjectCategory } from "./storage"

// ── 重导出管理器（运行时逻辑已迁移至 ../GitPushManager.ts）──
export { GitPushManager } from "../GitPushManager"

// ── 重导出存储类型与常量 ──
export type {
  BranchInfo,
  CommitLogEntry,
  CommitStat,
  CommitTimeInfo,
  CommitTemplate,
  CommitType,
  ConflictDetails,
  ConflictFile,
  ConflictOpType,
  DiffViewPrefs,
  DiscardTarget,
  DivergedCommitEntry,
  DivergedCommitsInfo,
  DivergedDiffStat,
  DivergedFileChange,
  FileChange,
  FileChangeStatus,
  GitOpAction,
  GitProject,
  GitRemoteInfo,
  ProjectCategory,
  ProjectMetaPatch,
  ProjectPathExtras,
  PushOutputEntry,
  PushStatusInfo,
  RemotePushStatus,
  RemoteSyncKind,
  RemoteSyncView,
  ScannedGitRepo,
  StashEntry,
  TagInfo,
  TerminalEntry,
  WorkingTreeInfo,
  WorkingTreeSummary,
} from "./storage"
export {
  BODY_LINE_LENGTH_MAX,
  BODY_LINE_LENGTH_MIN,
  clampDiffContextBudget,
  clampGitConcurrency,
  clampLocalTimeout,
  clampMaxBodyLineLength,
  clampMinSubjectLength,
  clampNetworkTimeout,
  COMMIT_TYPE_VALUES,
  DEFAULT_ANALYSIS_VIEW_SETTINGS,
  DEFAULT_DIFF_VIEW_PREFS,
  DEFAULT_LOCAL_TIMEOUT,
  DEFAULT_NETWORK_TIMEOUT,
  DIFF_CONTEXT_BUDGET_MAX,
  DIFF_CONTEXT_BUDGET_MIN,
  GIT_CONCURRENCY_MAX,
  GIT_CONCURRENCY_MIN,
  GitPushStorage,
  LOCAL_TIMEOUT_MAX,
  LOCAL_TIMEOUT_MIN,
  MIN_SUBJECT_LENGTH_MAX,
  MIN_SUBJECT_LENGTH_MIN,
  NETWORK_TIMEOUT_MAX,
  NETWORK_TIMEOUT_MIN,
  UNGROUPED_ID,
} from "./storage"

// ── 差异取数结果（二进制 / 超限 / 失败与「无差异」区分）──
export type {
  DiffHunkAction,
  DiffImagePair,
  DiffImageSide,
  DiffImageState,
  DiffStatus,
  FileDiffResult,
} from "./diff"

// ── AI 提交信息生成结果契约 ──
export { NO_DIFF_COMMIT_MESSAGE } from "./commitMsg"
export type { CommitAiFallbackReason, CommitMsgResult } from "./commitMsg"

// ── 推送账号（多账号认证 + 提交身份覆盖）──
export {
  DEFAULT_TOKEN_USERNAME,
  GIT_CONFIG_ENV_MIN_MAJOR,
  GIT_CONFIG_ENV_MIN_MINOR,
  PUSH_PROFILE_SYSTEM_ID,
} from "./pushProfile"
export type {
  PushProfile,
  PushProfileCredential,
  PushProfileCredentialView,
  PushProfileInput,
  PushProfileView,
  ResolvedPushCredential,
  ResolvedPushProfile,
} from "./pushProfile"

// ── 重导出卡片注入契约（provide/inject 消除中间人 props/emits）──
export { CARD_SERVICES_KEY } from "./cardServices"
export type {
  CardDerivedFns,
  CardOps,
  CardRecordData,
  CardServices,
  CardSharedData,
} from "./cardServices"

// ── 列表视图分组结构（useGitStats.groupedProjects / useProjectFilters.filteredGroups 元素同构）──
/** 分组：分类 + 该分类下的项目列表 */
export interface GroupedProject {
  category: ProjectCategory
  projects: GitProject[]
}

// ── 重导出元数据（来自 meta.ts，独立模块切断循环引用）──
export {
  ANALYSIS_MONTH_KEYS,
  ANALYSIS_RANK_LIMITS,
  ANALYSIS_WEEKDAY_KEYS,
  DEFAULT_COMMIT_RULE_CONFIG,
  FETCH_FAILURE_KIND_KEYS,
  PLATFORM_META,
  FILE_STATUS_META,
  REMOTES,
  REMOTE_SYNC_VARIANT,
  VIEW_MODE_META,
  VIEW_MODES,
  COMMIT_ANALYSIS_TYPE_META,
  COMMIT_HEAT_METRIC_META,
  HEAT_CELL_SIZES,
  HEAT_BUCKET_DAYS,
  COMMIT_RULE_REASON_META,
  HEAT_LEVEL_THRESHOLDS,
  readCommitRuleConfig,
} from "./meta"
export type { BfgCleanPlan, BfgCleanResult, BfgFetchError, BfgHeadResidue, BfgOutputWarning, BfgPreflight, BfgPrefs, BfgRemoteCoverage, RepoCleanWizardPreset, RepoCleanWizardSecretSummary, SecretCategory, SecretFinding, SecretFindingAction, SecretFindingLocation, SecretScanOptions, SecretScanProgress, SecretScanResult, SecretScanScope, SecretScanViewMode, SecretResolutionKind, SecretResolution, SecretResolutionStore, SecretResolutionKey, SecretSeverity, SecretScanBatchStatus, SecretScanProjectSummary, SecretScanBatchCache, RepoBatchScanCache, RepoBatchScanRow, RepoBatchScanStatus, RepoBatchScanSummary, RepoBatchScanMode, RepoFootprint, CardLayout, ChangeCounts, CommitAnalysisCache, CommitAnalysisEntry, CommitAnalysisStats, CommitAnalysisType, CommitAnalysisViewSettings, AnalysisRankLimit, CommitFixTarget, CommitHeatDensity, CommitHeatGranularity, CommitHeatMetric, CommitHeatScaleMode, CommitRuleCheckStats, CommitRuleConfig, CommitRuleReasonKey, CommitRuleViolation, CommitTrendGranularity, FetchFailureKind, LineStatsCache, LineStatsSummary, PanelView, PendingProjectItem, PendingProjectRowView, PlatformKey, PlatformStatusItem, PlatformTableCellView, PlatformTableRowView, ProjectFetchFailure, ProjectLineRankItem, PushStatusStats, RemoteAheadCount, RemoteBehindCount, RemoteCoverage, RemoteSyncTotals, RepoBlobAnchor, RepoBlobItem, RepoCleanPrefs, RepoRemoteRef, RepoRemoteRefState, RepoLinkAuditCell, RepoLinkAuditRow, RepoLinkAuditState, RepoScanResult, StatsTableRow, StatsView, UncommittedItem, ViewMode } from "./meta"

// ── 重导出查询调度契约（useProjectQueryScheduler 实现，queryScheduler.ts）──
export type {
  LoadProjectStatusOptions,
  LoadStatusOptions,
  ProjectQueryKind,
  ProjectQueryScheduler,
  ProjectStatusMode,
  RemoteCheckOutcome,
  RemoteRefreshDetail,
  RemoteRefreshOptions,
  RepoStateDomain,
  RepoStateRevisions,
  RunQueryOptions,
} from "./queryScheduler"
export { REMOTE_CHECK_FRESH_MS } from "./queryScheduler"
export {
  ALL_REMOTE_CHECK_PLATFORMS,
  clampRemoteCheckPlatforms,
  DEFAULT_REMOTE_CHECK_PLATFORMS,
} from "./remoteCheckPlatforms"

// ── 重导出撤销 / reset / reflog 类型（undo.ts / reflog.ts）──
export type { ResetMode, UndoOutcome, UndoResult } from "./undo"
export type { RefLogEntry } from "./reflog"

// ── 重导出实时探测配置（probeConfig.ts）──
export {
  clampProbeConfig,
  DEFAULT_PROBE_CONFIG,
  nextProbeInterval,
} from "./probeConfig"
export type {
  ProbeConfig,
  ProbeNetworkConfig,
  ProbePollConfig,
  ProbeWatchConfig,
} from "./probeConfig"

// ── 重导出本地提交索引类型与常量（来自 indexCache.ts）──
export {
  clampIndexMaxCommits,
  DEFAULT_INDEX_MAX_COMMITS,
  DEFAULT_INDEX_META,
  INDEX_META_VERSION,
} from "./indexCache"
export type {
  IndexedCommit,
  IndexedFileDelta,
  IndexedFileLines,
  IndexMeta,
  ProjectIndexMeta,
} from "./indexCache"

// ── 重导出代码统计报告类型与常量（来自 report.ts）──
export {
  DEFAULT_REPORT_PREFS,
  DEBT_SEVERITY_META,
  DEBT_SEVERITY_ORDER,
  HOTSPOT_LEVEL_META,
  HOTSPOT_LEVEL_ORDER,
  REPORT_CHART_COLORS,
  REPORT_RANGES,
  REPORT_RANGE_DAYS,
  REPORT_RANGE_LABEL_KEYS,
  WEEKDAY_LABEL_KEYS,
} from "./report"
export type { AuthorReportRow, CodeReportData, CodeReportPrefs, CommitRhythmStats, DailyCommitStat, DebtFileRow, DebtSeverity, FileStatRow, HotspotFileRow, HotspotLevel, HotspotLevelSummary, HourBucketStat, ReportRange, WeekdayStat } from "./report"

// ── 操作流水线类型（来自 pipeline.ts）──
export type {
  GitProgressStage,
  OpPipelineLane,
  PipelineOp,
  PipelineStageKey,
  PipelineStageState,
  PipelineStatus,
  RemoteOpOptions,
  RemoteProgressEvent,
} from "./pipeline"

// ── 重导出远程与本地一致性分析类型与常量（来自 consistency.ts）──
export {
  EMPTY_CONSISTENCY_CACHE,
  PROJECT_LIMIT_OPTIONS,
} from "./consistency"
export type {
  ConsistencyBranchRow,
  ConsistencyCache,
  ConsistencyProjectRow,
  ConsistencyState,
  ConsistencySummary,
  ProjectLimit,
} from "./consistency"
