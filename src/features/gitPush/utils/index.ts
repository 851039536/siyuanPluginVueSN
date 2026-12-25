// gitPush 工具函数汇聚入口（按域拆分到同名模块，导出面与拆分前一致；消费方仍从 "../utils" 导入）
// 域划分：project 项目与路径 / platform 平台与远程 / fileStatus 文件状态标记 / diffText 差异文本
//        gitOutput git 输出解析 / analysis 提交分析 / format 展示格式化 / metrics 指标计算
//        search 搜索高亮 / runtime 缓存与并发 / errors 失败分类 / pushProfile 推送账号环境

export {
  duplicateProjectMessage,
  findProjectByAnyPath,
  findProject,
  findProjectIndex,
  getAllProjectPathsForDedup,
  getCurrentDeviceName,
  gitUrlToWebUrl,
  normalizePathForDedup,
  openLocalPath,
  openRepoWebUrl,
  requireProject,
  resolveValidPath,
  resolveValidPathFromPaths,
  resolveValidPathWithSource,
  revealLocalPath,
  sortProjects,
} from "./project"

export {
  findPlatformRemote,
  getProjectRemoteName,
  getProjectRemoteNames,
  buildCompareUrl,
  hasAnyRemote,
  hasPlatformRemote,
  hasUnpushedCommits,
  isGiteaSiteHost,
  mayAttemptPush,
  normalizeGiteaSiteUrl,
  normalizeGitUrl,
  PLATFORM_FLAG_BY_KEY,
  platformWebUrl,
  platformLabel,
  resolveGiteaSiteUrl,
  resolveRemoteMapping,
  resolveRemotePlatform,
} from "./platform"

export {
  fileStatusIcon,
  fileStatusIconKey,
  fileStatusLetter,
  fileStatusText,
  fileStatusTitle,
  isIconFileStatus,
} from "./fileStatus"

export {
  buildDiffContext,
  countDiffStats,
  countRawDiffLines,
  detectBinaryDiff,
  diffCacheKey,
  DIFF_CONTEXT_LEVELS,
  DIFF_SIGN,
  isSamePatchMap,
  measureDiffText,
  nextDiffContext,
  pairChangeBlock,
  parseDiffLines,
} from "./diffText"
export type {
  DiffMeasure,
  DiffLine,
  DiffLineType,
  DiffSegment,
  ParseDiffOptions,
} from "./diffText"

export { filterOnlyChanges, isChangeLine, toSplitRows } from "./diffLayout"
export type { DiffLayout, DiffSplitRow } from "./diffLayout"

export { isSelectableLine, parsePatch } from "./patchModel"
export type { FilePatch, PatchHunk, PatchLine, PatchLineKind } from "./patchModel"
export { buildHunkPatch, buildSelectedPatch, selectHunkLines } from "./hunkPatch"
export type { LineSelection } from "./hunkPatch"

export {
  buildLogPatchArgs,
  buildNoIndexDiffArgs,
  buildShowPatchArgs,
  buildWorktreeDiffArgs,
  DIFF_SAFE_ARGS,
} from "./gitDiffArgs"
export type {
  LogPatchArgsOptions,
  ShowPatchArgsOptions,
  WorktreeDiffArgsOptions,
} from "./gitDiffArgs"

export { createSemaphore } from "./semaphore"
export type { Semaphore } from "./semaphore"
export { loadLatestAtVersion } from "./versionedRequest"

export {
  parseAheadBehind,
  parseBranches,
  parseChangesetDiff,
  parseCherryMark,
  parseCommitFiles,
  parseCommitLog,
  parseCommitNumstatZ,
  parseCommitShortStat,
  parseCommitShortStats,
  parseNumstatZ,
  parseStashList,
  parseWorktreeStatus,
  parseWorktreeStatusV2,
} from "./gitOutput"
export type {
  CherryMarkParse,
  CommitNumstat,
  NumstatEntry,
  WorktreeStatusParse,
  WorktreeStatusV2Parse,
} from "./gitOutput"

export {
  attachCommitStats,
  buildRemoteDiffAdvice,
  markContentEquivalence,
  pairDivergedCommits,
  splitDivergedFiles,
} from "./remoteCompare"
export type { DivergedCommitPairRow, DivergedFileGroups, RemoteDiffAdvice } from "./remoteCompare"

export { DIFF_AUTO_MAX_CHANGED_LINES, shouldAutoLoadDiff } from "./diffPolicy"
export { normalizeDiffViewPrefs } from "./diffPrefs"
export { isReviewScopeAvailable, reconcileScopeOverrides } from "./reviewScope"
export { planMissingDiffRequests } from "./reviewRequestPlan"
export type { MissingDiffPlanOptions, MissingDiffRequest, ReviewScope } from "./reviewRequestPlan"
export {
  DEEP_COMMIT_FILE_THRESHOLD,
  DEEP_COMMIT_LINE_THRESHOLD,
  shouldUseDeepCommitMessage,
  summarizeCommitSize,
} from "./commitMessagePolicy"
export type { CommitSizeSummary } from "./commitMessagePolicy"

export {
  buildDayCountMap,
  buildHeatBucketCell,
  buildHeatBuckets,
  buildHeatMetricMap,
  buildProjectSeries,
  computeHeatThresholds,
  filterAnalysisEntries,
  filterEntriesByRange,
  fixedHeatThresholds,
  formatIsoDate,
  formatLocalDate,
  heatBucketKey,
  heatCellColor,
  heatCellTooltip,
  heatLevel,
  HEAT_GRANULARITY_DAY_MAX_DAYS,
  HEAT_GRANULARITY_WEEK_MAX_DAYS,
  inclusiveDays,
  isCommitLogTruncated,
  OTHER_PROJECT_COLOR,
  PROJECT_COMMIT_COLORS,
  rankByCountWithTotal,
  rankProjectsWithColors,
  resolveAnalysisRange,
  resolveAnalysisProjectCounts,
  resolveHeatGranularity,
  resolveTrendGranularity,
  TREND_GRANULARITY_MONTH_MAX_DAYS,
  TREND_GRANULARITY_QUARTER_MAX_DAYS,
  ruleReasonDesc,
  ruleReasonText,
  summarizeCommitRange,
  summarizeHeatRange,
  summarizeHeatStreak,
} from "./analysis"
export type { AnalysisEntryFilterOptions, CommitRangeSummary, DayCellOptions, HeatBucketCellView, HeatBucketSpan, HeatRangeSummary, ProjectCommitSeries, ProjectCommitSeriesItem, ProjectRankItem } from "./analysis"

export {
  activityLevel,
  analysisStatusText,
  buildYearOptions,
  DEFAULT_LOG_LIMIT,
  formatDate,
  formatDateTime,
  formatDateTimeSeconds,
  opSummary,
  relativeTime,
  statsStatusText,
} from "./format"

export {
  churnText,
  formatNet,
  formatSignedNet,
  splitPath,
} from "./reportFormat"

export {
  compareProjectLineRank,
  maxOf,
  netClass,
  withLineShare,
} from "./metrics"

export { highlightSegments } from "./search"
export type { HighlightSegment } from "./search"

export {
  acquireFlag,
  poolProcess,
  pruneRecordCache,
  releaseFlag,
} from "./runtime"

export {
  buildFileTreeRows,
  buildFlatPathRows,
  buildPathTreeRows,
  buildSectionedTreeRows,
  collectDirectoryPaths,
  filterFilesByQuery,
  filterPathsByQuery,
} from "./fileTree"
export type {
  FileTreeDirRow,
  FileTreeFileRow,
  FileTreeRow,
  FileTreeSectionId,
  FileTreeSectionRow,
  PathTreeDirRow,
  PathTreeFileRow,
  PathTreeRow,
} from "./fileTree"

export {
  classifyWorkspaceFile,
  IMAGE_PREVIEW_LIMIT,
  pickInitialWorkspaceFile,
  readWorkspaceFilePreviewAsync,
  readWorkspaceImageDataUrlAsync,
  resolveWorkspacePath,
  resolveWorkspaceRelative,
  TEXT_PREVIEW_LIMIT,
  workspaceFileIcon,
} from "./workspaceFile"
export type { WorkspaceFileKind, WorkspaceFilePreview } from "./workspaceFile"

export {
  classifyFetchFailure,
  fetchFailureReason,
  ProjectFetchError,
} from "./errors"

export {
  scanProjectScripts,
} from "./scriptScan"
export type { PackageJsonEntry, ScriptFileSet } from "./scriptScan"
export { createScriptOutputDecoder } from "./scriptDecode"
export type { ScriptOutputDecoder } from "./scriptDecode"
export { splitLogLinks } from "./logLinks"
export type { LogLinkSegment } from "./logLinks"
export { parseProjectTags } from "./projectForm"
export {
  buildPushProfileEnv,
  buildSshCommand,
  gitCommandName,
  isNetworkGitCommand,
  NETWORK_GIT_COMMANDS,
  normalizePathKey,
  normalizePushHost,
} from "./pushProfile"
export type { PushEnvBuildOptions, PushEnvBuildResult } from "./pushProfile"

export {
  buildDesktopTransferPayload,
  desktopTransferFileName,
  PROJECT_TRANSFER_SLOT_KEYS,
} from "./projectTransferExport"
export type {
  ProjectTransferPayload,
  ProjectTransferSlotKey,
  ProjectTransferSlots,
} from "./projectTransferExport"

export {
  filterCommitsByKeyword,
  matchesCommitKeyword,
} from "./commitFilter"
