// gitPush 平台、状态、文件变更的元数据常量（独立模块，切断 types/index ↔ GitPushManager 循环引用）
import type { FileChangeStatus, GitProject, RemoteSyncKind } from "./storage"

/** 自建 Gitea 站点的原默认地址；设置里留空或存储值无效时回退到这里 */
export const DEFAULT_GITEA_SITE_URL = "http://kaigitea.s.3q.hair/"

// ── 远程平台元数据（共享常量）──
export const PLATFORM_META = [
  {
    key: "github" as const,
    icon: "mdi:github",
    label: "GitHub",
    remoteProp: "githubRemote" as const,
    urlProp: "githubUrl" as const,
    webUrl: "https://github.com",
  },
  {
    key: "gitee" as const,
    icon: "mdi:git",
    label: "Gitee",
    remoteProp: "giteeRemote" as const,
    urlProp: "giteeUrl" as const,
    webUrl: "https://gitee.com",
  },
  {
    key: "gitea" as const,
    icon: "mdi:tea",
    label: "Gitea",
    remoteProp: "giteaRemote" as const,
    urlProp: "giteaUrl" as const,
    webUrl: DEFAULT_GITEA_SITE_URL,
  },
  {
    key: "cnb" as const,
    icon: "mdi:cloud-braces",
    label: "CNB",
    remoteProp: "cnbRemote" as const,
    urlProp: "cnbUrl" as const,
    webUrl: "https://cnb.cool",
  },
]

export type PlatformKey = typeof PLATFORM_META[number]["key"]

// ── 文件变更状态元数据（icon + 文案键；模块层零文案，文案由视图层经 utils 的 fileStatusText 解析）──
export const FILE_STATUS_META: Record<FileChangeStatus, { icon: string, titleKey: string }> = {
  modified: { icon: "~", titleKey: "fileStatusModified" },
  added: { icon: "+", titleKey: "fileStatusAdded" },
  deleted: { icon: "−", titleKey: "fileStatusDeleted" },
  renamed: { icon: "forward", titleKey: "fileStatusRenamed" },
  untracked: { icon: "?", titleKey: "fileStatusUntracked" },
  copied: { icon: "⇋", titleKey: "fileStatusCopied" },
  unmerged: { icon: "warning", titleKey: "fileStatusUnmerged" },
}

// ── 远程平台精简视图（PLATFORM_META 投影，供卡片 + 状态栏使用）──
export const REMOTES = PLATFORM_META.map((pm) => ({
  key: pm.key,
  icon: pm.icon,
  label: pm.label,
  remoteProp: pm.remoteProp,
}))

// ── 统计视图类型（useGitStats 产出 / StatsPanel 消费的共享形状）──
/** 远程覆盖率统计 */
export interface RemoteCoverage {
  github: number
  gitee: number
  gitea: number
  cnb: number
  multiple: number
}

/** 推送状态统计 */
export interface PushStatusStats {
  ahead: number
  behind: number
  synced: number
  noRemote: number
}

/** 工作区变更计数（未提交项目 / 待处理项目 / 待处理表格行共用） */
export interface ChangeCounts {
  staged: number
  unstaged: number
  untracked: number
}

/** 单远程待推送/待拉取计数（统计视图与待处理表格共用同一形状） */
export interface RemoteAheadCount {
  key: PlatformKey
  ahead: number
}

/** 单远程待拉取计数（统计视图与待处理表格共用同一形状） */
export interface RemoteBehindCount {
  key: PlatformKey
  behind: number
}

/** 待处理项目的远程同步计数（列表「需同步」与统计表格行共用） */
export interface RemoteSyncTotals {
  aheadByRemote: RemoteAheadCount[]
  totalAhead: number
  behindByRemote: RemoteBehindCount[]
  totalBehind: number
}

/** 有未提交变更的项目项 */
export interface UncommittedItem extends ChangeCounts {
  project: GitProject
}

/**
 * 待处理项目（需要推送 + 需要拉取 + 有未提交变更 的合并视图）。
 *
 * 「需同步」列表视图直接取其中 `totalAhead > 0 || totalBehind > 0` 的子集，
 * 不再维护独立的待推送 / 待拉取集合与类型，避免同一批 ahead/behind 被两个数组各存一份。
 */
export interface PendingProjectItem extends RemoteSyncTotals, ChangeCounts {
  project: GitProject
}

/** 平台配置状态明细项 */
export interface PlatformStatusItem {
  /** 仅引用 id/name/path，避免完整 GitProject 导致类型依赖链循环 */
  project: Pick<GitProject, "id" | "name" | "path">
  github: boolean
  gitee: boolean
  gitea: boolean
  cnb: boolean
  missingCount: number
}

// ── 仓库链接一致性校验（useRepoLinkAudit 产出 / 平台配置状态卡片消费）──
/** 单平台比对状态：一致 / 不一致 / 仅配置链接 / 仅存在远程 / 两者皆无 */
export type RepoLinkAuditState = "match" | "mismatch" | "linkOnly" | "remoteOnly" | "none"

/** 单项目单平台的校验单元格（link/remoteUrl 保留原文供 tooltip 排错） */
export interface RepoLinkAuditCell {
  key: PlatformKey
  state: RepoLinkAuditState
  /** 手动配置的仓库链接原文（未配置为空串） */
  link: string
  /** 实际检测到的远程 URL 原文（无该平台远程为空串） */
  remoteUrl: string
}

/** 单项目校验行 */
export interface RepoLinkAuditRow {
  id: string
  name: string
  path: string
  /** 路径无效或 git 检测失败 */
  error: boolean
  cells: RepoLinkAuditCell[]
  /** 存在 mismatch/linkOnly/remoteOnly 或 error */
  hasIssue: boolean
}

// ── 统计视图表格视图模型（StatsTable 骨架 + 各区块行插槽消费）──
/** 表格行最小形状：StatsTable 只负责 id/name/path 与可选错误后缀，其余列由插槽渲染 */
export interface StatsTableRow {
  id: string
  name: string
  path: string
  /** 名称后缀标注（如审计「路径无效或检测失败」；空串不渲染） */
  nameSuffix?: string
}

/** 待处理项目表格行视图（PendingProjectsSection 消费） */
export interface PendingProjectRowView extends StatsTableRow, RemoteSyncTotals, ChangeCounts {}

/** 平台单元格视图（icon 为空串时渲染占位符 -） */
export interface PlatformTableCellView {
  key: PlatformKey
  /** hover 提示原文（状态名 / 链接与远程 URL 原文等，由调用方预计算） */
  title: string
  /** 图标名（空串 = 渲染占位符 -） */
  icon: string
  /** 图标颜色修饰类（如 gps-platform-ok / gps-audit-mismatch） */
  iconCls?: string
}

/** 平台矩阵表格行视图（项目名 + 平台单元格序列） */
export interface PlatformTableRowView extends StatsTableRow {
  cells: PlatformTableCellView[]
}

/** 统计面板聚合视图（单对象 prop，消除 useGitStats → useGitPush → index.vue → StatsPanel 四层透传的字段遗漏风险） */
export interface StatsView {
  projectCount: number
  remoteCoverage: RemoteCoverage
  pushStatusStats: PushStatusStats
  /** 待处理项目（已在 useGitStats 中合并排序） */
  pendingProjects: PendingProjectItem[]
  /** 有未提交变更的项目数（仅供总览卡片展示） */
  uncommittedCount: number
  /** 收藏项目数（总览卡片） */
  starredCount: number
  /** 已归档项目数（总览卡片） */
  archivedCount: number
  /** 平台配置状态明细（每个项目的 GitHub/Gitee/Gitea/CNB 是否已配置） */
  platformStatusProjects: PlatformStatusItem[]
}

/** 面板头部物理视图（列表/统计/提交分析/统计报告/仓库清理/流水线关系图）。
 * 规则检查与行数排行是统计中心顶部一级 Tab，但物理上复用 analysis 抓取/缓存容器，故不另设 PanelView。
 * 与 ViewMode（列表内筛选模式 all/needsSync/...）语义不同 */
export type PanelView = "list" | "stats" | "analysis" | "report" | "repoclean" | "pipeline"

// ── 提交分析视图（useCommitAnalysis 产出 / CommitAnalysisPanel 消费）──

/** 单条提交分析条目（跨项目合并的提交流最小形状） */
export interface CommitAnalysisEntry {
  projectId: string
  projectName: string
  /** 完整 hash（40 位，与 CommitLogEntry.hash 同口径；列表短展示由 UI 层截取） */
  hash: string
  message: string
  author: string
  /** ISO 时间戳（git %aI 输出，new Date 可直接解析） */
  date: string
  /** 是否 merge 提交（父提交数 > 1；规则检查豁免，不判违规） */
  isMerge?: boolean
}

/**
 * git log 全量抓取的保护上限：「all」实际按 `-n 5000` 执行（大仓库全量输出可能超 10MB maxBuffer 直接 reject）。
 * 概览 KPI 与截断提示共用此常量，避免文案与实际命令漂移。
 */
export const COMMIT_LOG_ALL_LIMIT = 5000

/** Conventional Commits 类型（提交内容分析分类，other 兜底无前缀提交；与 storage.ts 的 CommitType 提交模板类型语义不同） */
export type CommitAnalysisType =
  | "feat" | "fix" | "docs" | "refactor" | "perf" | "style"
  | "test" | "build" | "ci" | "chore" | "other"

/** 提交类型元数据（labelKey 对应 i18n 键 commitTypeFeat 等；提交类型按钮与规则提示共用同一份文案口径） */
export const COMMIT_ANALYSIS_TYPE_META: Record<CommitAnalysisType, { labelKey: string }> = {
  feat: { labelKey: "commitTypeFeat" },
  fix: { labelKey: "commitTypeFix" },
  docs: { labelKey: "commitTypeDocs" },
  refactor: { labelKey: "commitTypeRefactor" },
  perf: { labelKey: "commitTypePerf" },
  style: { labelKey: "commitTypeStyle" },
  test: { labelKey: "commitTypeTest" },
  build: { labelKey: "commitTypeBuild" },
  ci: { labelKey: "commitTypeCi" },
  chore: { labelKey: "commitTypeChore" },
  other: { labelKey: "commitTypeOther" },
}

// ── 提交规则检查（useCommitAnalysis 产出 / CommitRuleCheckPanel 消费）──

/** 提交信息不合规原因（Conventional Commits 规则 + GitHub 建议，type 限 COMMIT_TYPE_VALUES 中的值） */
export type CommitRuleReasonKey =
  | "whitespace"
  | "missingType"
  | "invalidType"
  | "invalidScope"
  | "invalidScopeFormat"
  | "badSeparator"
  | "emptySubject"
  | "notChinese"
  | "subjectEndsWithPeriod"
  | "subjectTooShort"
  | "missingBlankLine"
  | "subjectNotCapitalized"
  | "wipSubject"
  | "bodyLineTooLong"
  | "reasoningLeak"

/**
 * 提交规则原因元数据。
 * labelKey = 简短标签（表格/徽章内展示，如"scope 格式非法"）；
 * descKey = 一句话说明（悬停提示，讲清"为什么判违规 + 怎么改"，如"scope 仅允许小写字母、数字、连字符"）。
 */
export const COMMIT_RULE_REASON_META: Record<CommitRuleReasonKey, { labelKey: string, descKey: string }> = {
  whitespace: { labelKey: "ruleCheckReasonWhitespace", descKey: "ruleCheckReasonWhitespaceDesc" },
  missingType: { labelKey: "ruleCheckReasonMissingType", descKey: "ruleCheckReasonMissingTypeDesc" },
  invalidType: { labelKey: "ruleCheckReasonInvalidType", descKey: "ruleCheckReasonInvalidTypeDesc" },
  invalidScope: { labelKey: "ruleCheckReasonInvalidScope", descKey: "ruleCheckReasonInvalidScopeDesc" },
  invalidScopeFormat: { labelKey: "ruleCheckReasonInvalidScopeFormat", descKey: "ruleCheckReasonInvalidScopeFormatDesc" },
  badSeparator: { labelKey: "ruleCheckReasonBadSeparator", descKey: "ruleCheckReasonBadSeparatorDesc" },
  emptySubject: { labelKey: "ruleCheckReasonEmptySubject", descKey: "ruleCheckReasonEmptySubjectDesc" },
  notChinese: { labelKey: "ruleCheckReasonNotChinese", descKey: "ruleCheckReasonNotChineseDesc" },
  subjectEndsWithPeriod: { labelKey: "ruleCheckReasonEndsWithPeriod", descKey: "ruleCheckReasonEndsWithPeriodDesc" },
  subjectTooShort: { labelKey: "ruleCheckReasonSubjectTooShort", descKey: "ruleCheckReasonSubjectTooShortDesc" },
  missingBlankLine: { labelKey: "ruleCheckReasonMissingBlankLine", descKey: "ruleCheckReasonMissingBlankLineDesc" },
  subjectNotCapitalized: { labelKey: "ruleCheckReasonNotCapitalized", descKey: "ruleCheckReasonNotCapitalizedDesc" },
  wipSubject: { labelKey: "ruleCheckReasonWipSubject", descKey: "ruleCheckReasonWipSubjectDesc" },
  bodyLineTooLong: { labelKey: "ruleCheckReasonBodyLineTooLong", descKey: "ruleCheckReasonBodyLineTooLongDesc" },
  reasoningLeak: { labelKey: "ruleCheckReasonReasoningLeak", descKey: "ruleCheckReasonReasoningLeakDesc" },
}

/** 提交规则可配置项（规则引擎纯函数的显式配置注入，不依赖模块级状态） */
export interface CommitRuleConfig {
  /** 描述最短字数（冒号后 subject 少于此值判违规；设置弹窗可自定义） */
  minSubjectLength: number
  /** 可选规则：描述首字母大写（仅描述以小写英文字母开头判违规，中文开头天然合规） */
  requireCapitalizedSubject: boolean
  /** 可选规则：WIP 临时提交检测（描述以 wip/todo/fixme/tbd 开头判违规） */
  detectWipSubject: boolean
  /**
   * 可选规则：scope 格式校验（scope 仅允许小写字母、数字、连字符，如 `hid-helper`）。
   * 关闭后任意 scope 写法（含大写、下划线、中文、带点/斜杠）均不判违规——仅保留"scope 为空"的校验。
   * 默认关闭：该规则偏严格（`feat(HidHelper)` 这类驼峰写法很常见），交由用户按团队习惯自行开启。
   * 详细说明见 i18n 键 ruleCheckOptScopeFormatHint（设置项下方提示）。
   */
  scopeFormatEnabled: boolean
  /** 可选规则：正文行长限制开关（多行消息 body 每行超限判违规） */
  bodyLineLimitEnabled: boolean
  /** 正文单行最大字符数（bodyLineLimitEnabled 开启时生效） */
  maxBodyLineLength: number
  /**
   * 可选规则：AI 分析过程泄漏检测（描述像模型的分析/思考而不是提交标题时判违规）。
   * 只认「不可能是人写的」明显特征：分析口癖开头（让我分析/首先/We need…）、描述内再出现 type: 前缀、
   * 标题超过 100 字符、英文单词 ≥8 且汉字 ≤8。默认开启，误伤时可在设置里关闭。
   * 生成链路的确定性拒绝（normalizeCommitMessageFormat）与一键提交闸门共用本开关。
   */
  detectReasoningLeak: boolean
  /** AI 生成提交信息时送入的 diff 上下文字符预算（按文件分块分配，设置弹窗可自定义） */
  diffContextBudget: number
}

/** 提交规则默认配置（描述过短阈值 10 字 + 可选规则默认值 + diff 上下文预算 10000 字符） */
export const DEFAULT_COMMIT_RULE_CONFIG: CommitRuleConfig = {
  minSubjectLength: 10,
  requireCapitalizedSubject: true,
  detectWipSubject: true,
  // scope 格式校验默认关闭：`feat(HidHelper)` / `feat(用户模块)` 等写法普遍且无害，
  // 默认开启会把大量正常提交判为违规（用户反馈"scope 格式非法"即源于此），故改为按需开启
  scopeFormatEnabled: false,
  bodyLineLimitEnabled: true,
  maxBodyLineLength: 72,
  detectReasoningLeak: true,
  diffContextBudget: 10000,
}

/** 从规则检查偏好读取规则配置（旧数据缺字段时逐字段回退默认值） */
export function readCommitRuleConfig(prefs: RuleCheckPrefs): CommitRuleConfig {
  return {
    minSubjectLength: prefs.minSubjectLength ?? DEFAULT_COMMIT_RULE_CONFIG.minSubjectLength,
    requireCapitalizedSubject: prefs.requireCapitalizedSubject ?? DEFAULT_COMMIT_RULE_CONFIG.requireCapitalizedSubject,
    detectWipSubject: prefs.detectWipSubject ?? DEFAULT_COMMIT_RULE_CONFIG.detectWipSubject,
    scopeFormatEnabled: prefs.scopeFormatEnabled ?? DEFAULT_COMMIT_RULE_CONFIG.scopeFormatEnabled,
    bodyLineLimitEnabled: prefs.bodyLineLimitEnabled ?? DEFAULT_COMMIT_RULE_CONFIG.bodyLineLimitEnabled,
    maxBodyLineLength: prefs.maxBodyLineLength ?? DEFAULT_COMMIT_RULE_CONFIG.maxBodyLineLength,
    detectReasoningLeak: prefs.detectReasoningLeak ?? DEFAULT_COMMIT_RULE_CONFIG.detectReasoningLeak,
    diffContextBudget: prefs.diffContextBudget ?? DEFAULT_COMMIT_RULE_CONFIG.diffContextBudget,
  }
}

/** 单条不合规提交（提交信息 + 命中原因） */
export interface CommitRuleViolation extends CommitAnalysisEntry {
  /** 不合规原因 */
  reason: CommitRuleReasonKey
}

/** 提交信息修正目标（规则检查违规项与提交日志条目共用，reason 仅规则检查场景提供） */
export type CommitFixTarget = Pick<CommitAnalysisEntry, "projectId" | "projectName" | "hash" | "message"> & {
  /** 违规原因（提交日志场景无此字段） */
  reason?: CommitRuleReasonKey
  /** 是否 merge 提交（修正弹窗据此阻止保存；来自提交日志的 merge 提交仍可打开查看但不可修正） */
  isMerge?: boolean
}

/** 提交规则检查聚合统计（含违规列表，供提交规则检查面板消费） */
export interface CommitRuleCheckStats {
  /** 检查的提交总数 */
  totalCommits: number
  /** 不合规提交数 */
  violationCount: number
  /** 合规提交数 */
  compliantCount: number
  /** 各原因计数（降序） */
  byReason: { reason: CommitRuleReasonKey, count: number }[]
  /** 不合规提交列表（按日期降序） */
  violations: CommitRuleViolation[]
}

/** 提交规则检查偏好（上次选中的过滤项目 + 规则配置，持久化到 git-push-rulecheck-prefs；空串 = 全部项目） */
export interface RuleCheckPrefs {
  /** 选中的项目 ID（"" = 全部项目） */
  projectId: string
  /** 描述最短字数（"描述过短"规则阈值，缺省回退 DEFAULT_COMMIT_RULE_CONFIG.minSubjectLength） */
  minSubjectLength?: number
  /** 描述首字母大写开关（缺省回退默认值 true） */
  requireCapitalizedSubject?: boolean
  /** WIP 临时提交检测开关（缺省回退默认值 true） */
  detectWipSubject?: boolean
  /** scope 格式校验开关（缺省回退默认值 false = 不校验 scope 字符集） */
  scopeFormatEnabled?: boolean
  /** 正文行长限制开关（缺省回退默认值 true） */
  bodyLineLimitEnabled?: boolean
  /** 正文单行最大字符数（缺省回退 DEFAULT_COMMIT_RULE_CONFIG.maxBodyLineLength） */
  maxBodyLineLength?: number
  /** AI 分析过程泄漏检测开关（缺省回退默认值 true） */
  detectReasoningLeak?: boolean
  /** AI 生成提交信息的 diff 上下文字符预算（缺省回退 DEFAULT_COMMIT_RULE_CONFIG.diffContextBudget） */
  diffContextBudget?: number
}

/** 提交信息修正偏好（上次选择的提交时间策略，持久化到 git-push-commitfix-prefs） */
export interface CommitFixPrefs {
  /** true = 保留原始提交时间，false = 按当前时间提交 */
  preserveDate: boolean
}

/** 删除历史提交偏好（是否删除前自动备份，持久化到 git-push-dropcommit-prefs） */
export interface DropCommitPrefs {
  /** true = 删除前创建 bundle 全量备份，false = 跳过备份直接删除（仅 reflog 可恢复） */
  autoBackup: boolean
}

/**
 * 项目代码行数排行条目。
 *
 * 口径说明：本项目排行已从「增删增量排行」调整为「存量规模 + 生命周期」视图
 * （列表不再展示新增/删除/净增），故不再继承 LineRankBase。
 * 排序与占比一律以 totalLines（存量）为准。
 */
export interface ProjectLineRankItem {
  id: string
  name: string
  /** 当前项目实际总行数（存量，git ls-files + 逐文件行数统计；旧缓存无此字段时为 undefined，渲染时降级 0） */
  totalLines?: number
  /** 仓库首次提交时间（ISO %aI，历史根；"项目新建日期"口径；空串 = 空仓库/未取到） */
  firstCommit?: string
  /** 最后一次提交时间（ISO %aI，HEAD 提交时间；"最后修改"口径；空串 = 无提交） */
  lastCommit?: string
}

/** 提交分析聚合视图（单对象 prop，与 StatsView 同模式） */
export interface CommitAnalysisStats {
  /** 跨项目提交总数 */
  totalCommits: number
  /** 全部项目数 */
  projectCount: number
  /** 成功抓取提交的项目数 */
  analyzedCount: number
  /** 抓取失败的项目数（路径无效/git 失败） */
  failedCount: number
  /** 跨项目合并的原始条目 */
  entries: CommitAnalysisEntry[]
}

/** 提交分析结果缓存（持久化到插件存储，进入视图直接复用上次结果，避免每次重跑 git log） */
export interface CommitAnalysisCache {
  /**
   * 每项目抓取条数（"all" = 全部提交）。
   * 条数选择器已移除，新缓存恒为 "all"；数字分支只出现在旧版本缓存里，
   * 加载时据此判定「口径不完整」并触发一次全量重跑。
   */
  commitCount: number | "all"
  /** 上次分析完成时间（ISO，面板展示"上次分析"文案） */
  analyzedAt: string
  /** 抓取失败的项目数 */
  failedCount: number
  /** 跨项目合并的提交条目 */
  entries: CommitAnalysisEntry[]
  /** 项目代码行数排行（随缓存持久化，切换视图复用） */
  projectLineRanking: ProjectLineRankItem[]
  /** 达到抓取上限的项目 id（旧缓存无此字段按空数组兜底；仅供概览截断提示） */
  truncatedProjectIds?: string[]
  /** per-project 分析时的 HEAD hash（缓存新鲜度判定；旧缓存无此字段时不做判定，下次全量分析补齐） */
  heads?: Record<string, string>
}

/**
 * 行数统计全量汇总（基于全量项目数据独立累加，供顶部汇总卡片展示）。
 *
 * 只保留存量口径：列表已移除新增/删除/净增，汇总卡片同步移除「总新增/总删除/总净增」，
 * 改为「项目数 / 文件数 / 当前总行数」三个存量指标。
 */
export interface LineStatsSummary {
  /** 纳入统计的项目数 */
  projectCount: number
  /** 纳入统计的已跟踪文件数（所有项目合计） */
  fileCount: number
  /** 当前工作区已跟踪文件总行数（存量口径，所有项目合计） */
  totalLines: number
}

/** 失败原因分类 → i18n 标签键（弹窗与统计共用同一映射；新增分类必须在此登记） */
export const FETCH_FAILURE_KIND_KEYS = {
  /** 本地路径不存在（多设备未配置该机路径 / 盘符或目录已变更） */
  pathMissing: "fetchFailReasonPathMissing",
  /** 目录存在但不是 Git 仓库（指向了非仓库目录或仓库子目录被移动） */
  notRepo: "fetchFailReasonNotRepo",
  /** 仓库已初始化但没有任何提交（git log 退出码非 0，属合法空数据但命令层报错） */
  noCommits: "fetchFailReasonNoCommits",
  /** git 命令超时（大仓库/网络盘，execFile 以 SIGTERM 终止子进程） */
  timeout: "fetchFailReasonTimeout",
  /** Git 环境不可用（未安装 git / PATH 缺失 / 非 Electron 环境） */
  gitUnavailable: "fetchFailReasonGitUnavailable",
  /** 仓库所有权校验失败（git 2.35+ safe.directory，常见于其他用户创建的目录） */
  dubiousOwner: "fetchFailReasonDubiousOwner",
  /** index.lock 残留（上一次超时被硬终止，后续写操作全部失败） */
  lock: "fetchFailReasonLock",
  /** 其他未归类错误（原因文本保留原始报错供排查） */
  other: "fetchFailReasonOther",
} as const

/** 项目抓取失败原因分类（由标签键映射推导，保证分类与 i18n 键一一对应） */
export type FetchFailureKind = keyof typeof FETCH_FAILURE_KIND_KEYS

/** 单项目抓取失败明细（失败项目名 + 本次使用路径 + 分类与原始报错，供失败明细弹窗展示） */
export interface ProjectFetchFailure {
  /** 项目 id */
  projectId: string
  /** 项目名（项目删除后由加载侧按有效项目过滤剔除） */
  projectName: string
  /** 本次实际使用的本地路径（resolveValidPath 解析结果；路径无效时即失败路径） */
  path: string
  /** 失败原因分类 */
  kind: FetchFailureKind
  /** 原始报错文本（git stderr / 路径信息，保留完整排查细节） */
  reason: string
}

/** 行数统计独立缓存（与提交分析缓存解耦，独立持久化到 git-push-line-stats-cache） */
export interface LineStatsCache {
  /** 上次分析完成时间（ISO，面板展示"上次分析"文案） */
  analyzedAt: string
  /** 抓取失败的项目数 */
  failedCount: number
  /** 抓取失败项目明细（旧缓存无此字段时按空数组兜底，仅有计数可展示） */
  failures?: ProjectFetchFailure[]
  /** 项目代码行数排行（按总行数降序） */
  projectLineRanking: ProjectLineRankItem[]
  /** 选中的文件扩展名过滤（空数组 = 不过滤所有文件，持久化恢复上次选择） */
  selectedExtensions: string[]
  /** 全量汇总（旧缓存无此字段时由排行降级累加） */
  summary?: LineStatsSummary
}

/** 热力分级方式：auto=按当前范围内非零日的分位数自适应；fixed=固定阈值 HEAT_LEVEL_THRESHOLDS */
export type CommitHeatScaleMode = "auto" | "fixed"

/**
 * 热力指标口径：格子的深浅统计什么。
 * 三者都来自同一次 commit log 抓取（entries 已含 author / projectId），切换不额外跑 git。
 */
export type CommitHeatMetric = "commits" | "projects" | "authors"

/** 热力指标元数据（labelKey = 图例/设置文案，unitKey = 格子 tooltip 的量词） */
export const COMMIT_HEAT_METRIC_META: Record<CommitHeatMetric, { labelKey: string, unitKey: string }> = {
  commits: { labelKey: "analysisHeatMetricCommits", unitKey: "analysisHeatUnitCommits" },
  projects: { labelKey: "analysisHeatMetricProjects", unitKey: "analysisHeatUnitProjects" },
  authors: { labelKey: "analysisHeatMetricAuthors", unitKey: "analysisHeatUnitAuthors" },
}

/** 热力格子密度：compact=12px（一屏更宽）/ normal=14px（大屏更舒适） */
export type CommitHeatDensity = "compact" | "normal"

/**
 * 热力格子粒度：一个格子代表多久。
 * 由显示范围跨度自动决定（见 utils.resolveHeatGranularity），不开放给用户设置——
 * 跨度越长格子必须越粗，否则 200 周 × 12px 直接把面板撑成横向长条且失去可读性。
 */
export type CommitHeatGranularity = "day" | "week" | "month"

/**
 * 趋势图粒度：在热力粒度之上增加「季度 / 年」。
 * 热力图最粗只到月（年 × 12 月矩阵可读），而趋势图在多年跨度下若仍按月
 * 会出现几十根柱挤成一排，故单独提供更粗的两档（见 utils.resolveTrendGranularity）。
 */
export type CommitTrendGranularity = CommitHeatGranularity | "quarter" | "year"

/** 各粒度下单格的折算天数（仅用于固定阈值的量级折算与文案，非精确历法换算） */
export const HEAT_BUCKET_DAYS: Record<CommitHeatGranularity, number> = {
  day: 1,
  week: 7,
  month: 30,
}

/** 热力格子边长（px，随密度档位）：网格列宽/行高、格子尺寸、图例色块共用同一来源 */
export const HEAT_CELL_SIZES: Record<CommitHeatDensity, number> = {
  compact: 12,
  normal: 14,
}

/**
 * 显示范围预设（非年份）：
 * - "lastWeek"：本周（起点跟随「每周第一天」设置，周一或周日 00:00 至今）
 * - "lastMonth"：最近一个月（30 天，含今天）
 * - "last3Months"：最近三个月（90 天，含今天）
 * - "lastYear"：最近一年（365 天，含今天）
 * - "all"：全部有提交的年份（起始日取已分析条目中最早一天，无条目回退最近一年）
 */
export type AnalysisRangePreset = "lastWeek" | "lastMonth" | "last3Months" | "lastYear" | "all"

/** 范围预设顺序（下拉选项顺序：由近及远；工具条与设置表单共用一份，避免两处顺序/文案漂移） */
export const ANALYSIS_RANGE_PRESETS = ["lastWeek", "lastMonth", "last3Months", "lastYear", "all"] as const satisfies readonly AnalysisRangePreset[]

/** 字符串是否范围预设（Select 回传字符串：非预设即视为年份） */
export function isAnalysisRangePreset(v: string): v is AnalysisRangePreset {
  return (ANALYSIS_RANGE_PRESETS as readonly string[]).includes(v)
}

/** 显示范围取值：预设或指定年份 */
export type AnalysisRange = AnalysisRangePreset | number

/** 提交排行显示条数：前 10 / 前 30 / 全部（"all" 不截断） */
export type AnalysisRankLimit = 10 | 30 | "all"

/** 排行条数可选项（顺序即控件顺序：由少到全） */
export const ANALYSIS_RANK_LIMITS = [10, 30, "all"] as const satisfies readonly AnalysisRankLimit[]

/** 提交分析显示设置（热力图视图配置，持久化到 git-push-analysis-view） */
export interface CommitAnalysisViewSettings {
  /**
   * 显示范围：
   * - 预设（本周 / 最近一个月 / 最近三个月 / 最近一年 / 全部），见 AnalysisRangePreset
   * - number：单个年份（过去年份=该年全年；今年=1-1 至今）
   */
  range: AnalysisRange
  /** 每周第一天（与 Date.getDay 一致）：1=周一, 0=周日 */
  weekStart: 0 | 1
  /** 热力主色（#RRGGBB，格子由主色按等级加透明度渲染） */
  color: string
  /**
   * 热力分级方式（旧数据缺该字段时按默认 auto 兜底）。
   * auto 解决「多项目合并后固定阈值 1/3/6/12 让大片格子顶到最高级、颜色失去分辨率」。
   */
  heatScale: CommitHeatScaleMode
  /** 热力指标口径（旧数据缺该字段时按默认 commits 兜底） */
  heatMetric: CommitHeatMetric
  /** 热力格子密度（旧数据缺该字段时按默认 compact 兜底） */
  heatDensity: CommitHeatDensity
  /** 概览统计口径是否排除 merge 提交（缺省 false；仅影响概览各区块，规则检查不受影响） */
  excludeMerges?: boolean
  /** 项目/作者排行显示条数（缺省 all：不截断；旧数据缺该字段时同样按 all 兜底） */
  rankLimit?: AnalysisRankLimit
}

/** 热力等级阈值（固定档）：0 次 → level 0；≥1 / ≥3 / ≥6 / ≥12 次 → level 1~4（提交粒度，区别于 statistics 的文档操作阈值） */
export const HEAT_LEVEL_THRESHOLDS = [0, 1, 3, 6, 12] as const

/**
 * 提交分析星期短名 i18n 键（数组下标 = Date.getDay）。
 * 热力图按 weekStart 排序表头与生成 tooltip 时查表，集中一份避免漂移。
 */
export const ANALYSIS_WEEKDAY_KEYS = [
  "analysisWdSun", "analysisWdMon", "analysisWdTue", "analysisWdWed",
  "analysisWdThu", "analysisWdFri", "analysisWdSat",
] as const

/** 提交分析月份短名 i18n 键（数组下标 = 月份 0~11，热力图月份标签使用） */
export const ANALYSIS_MONTH_KEYS = [
  "analysisMonthJan", "analysisMonthFeb", "analysisMonthMar", "analysisMonthApr",
  "analysisMonthMay", "analysisMonthJun", "analysisMonthJul", "analysisMonthAug",
  "analysisMonthSep", "analysisMonthOct", "analysisMonthNov", "analysisMonthDec",
] as const

/** 项目列表视图模式（单一事实源，ViewMode 联合类型由此推导） */
export const VIEW_MODES = ["all", "needsSync", "uncommitted", "starred", "archived"] as const
export type ViewMode = typeof VIEW_MODES[number]

/** 卡片布局：detailed = 全部展开（现状）；accordion = 手风琴（一次只展开一张） */
export type CardLayout = "detailed" | "accordion"

/** 远程同步状态分类 → 共享 Tag 的 variant（远程状态徽章与手风琴摘要共用；空分类由调用方兜底） */
export const REMOTE_SYNC_VARIANT: Record<Exclude<RemoteSyncKind, "">, "primary" | "warning" | "danger" | "success"> = {
  ahead: "primary",
  behind: "warning",
  diverged: "danger",
  synced: "success",
  // 状态检查失败：用 warning 而不是 danger —— 它表达「未知/待确认」，不是确定的同步冲突
  error: "warning",
}

/** 智能视图模式元数据（i18n 标签键 + 图标），Record<ViewMode> 保证键与联合类型编译期对齐 */
export const VIEW_MODE_META: Record<ViewMode, { labelKey: string, icon: string }> = {
  all: { labelKey: "viewModeAll", icon: "mdi:view-grid-outline" },
  // 推送与拉取合并为一个入口：只要有任一方向差异即命中，方向由卡片 ↑/↓ 徽章表达
  needsSync: { labelKey: "viewModeNeedsSync", icon: "mdi:swap-vertical" },
  uncommitted: { labelKey: "viewModeUncommitted", icon: "mdi:source-branch" },
  starred: { labelKey: "viewModeStarred", icon: "mdi:star" },
  archived: { labelKey: "viewModeArchived", icon: "mdi:archive-outline" },
}

// ── 仓库清理视图（RepoCleanOps 产出 / RepoCleanPanel 消费）──

/**
 * 大文件锚定来源：
 * "local" = 本地分支/标签可达；"remote" = 仅远程跟踪引用可达；"other" = 其他引用（stash 等）。
 * 抽成命名类型，Ops 赋值与 UI 映射共用一套字面量，避免两处各写一份联合类型。
 */
export type RepoBlobAnchor = "local" | "remote" | "other"

/** 单个大文件 blob 条目（可达对象扫描聚合） */
export interface RepoBlobItem {
  /** blob 完整 hash */
  hash: string
  /** 最后出现的路径（rev-list --objects 输出；树对象无路径，blob 均有） */
  path: string
  /** 字节大小 */
  size: number
  /**
   * 锚定来源（BFG 清理后残留诊断）：
   * "local" = 本地分支/标签可达（正常状态）；
   * "remote" = 仅被远程跟踪引用（refs/remotes/*）锚定 → 远端仍保留旧历史或存在未重写的远程分支；
   * "other" = 被其他引用（stash 等）锚定
   *
   * 三态显式必填：原实现用「不赋值 = local」反推，UI 必须再写一遍 `!anchor` 判定，
   * 两处各维护一份口径。现在 Ops 赋值、UI 只负责映射文案/样式。
   */
  anchor: RepoBlobAnchor
  /**
   * 首次引入时间（ISO）。该内容第一次被提交进历史的时间；
   * 时间轴属附加信息，git log 超时/输出超限时会缺失（undefined）。
   */
  firstSeenAt?: string
  /** 最后变更时间（ISO）：该内容最后一次被提交的时间（blob 无自身 mtime，以引入提交为准） */
  lastChangedAt?: string
  /** 引入过该内容的提交数（同一提交内多路径同内容只算一次） */
  touchCount?: number
  /** 是否仍在 HEAD 最新提交的树里（BFG 默认保护 HEAD：命中即本轮清不掉，需先提交删除） */
  inHead?: boolean
}

/** blob 时间轴摘要（`git log --raw` 解析产物，epoch 秒） */
export interface BlobTimeSummary {
  /** 首次引入该内容的提交时间（epoch 秒） */
  firstEpoch: number
  /** 最后一次引入该内容的提交时间（epoch 秒） */
  lastEpoch: number
  /** 引入过该内容的提交数 */
  count: number
}

/**
 * 远端分支相对本地同名分支的位置（BFG 清理后的残留诊断 + 清理前的远端新鲜度校验）：
 * "synced" = 两边 sha 相同；"behind" = 远端跟踪引用是本地分支的祖先（正常的未推送提交）；
 * "ahead" = 本地分支是远端跟踪引用的祖先（本地落后：远端有本地未包含的提交，
 *          清理后强推会覆盖它们——必须先拉取合并，见 utils/repoClean 的 remoteFreshness）；
 * "diverged" = 两边分叉（BFG 重写后远端仍是旧历史就是这一态；上一轮清理未强推时也属正常）；
 * "remote-only" = 本地没有同名分支。
 */
export type RepoRemoteRefState = "synced" | "behind" | "ahead" | "diverged" | "remote-only"

/** 一条远端跟踪引用（`refs/remotes/<remote>/<branch>`）的覆盖状态（已排除各远程的 HEAD 符号引用） */
export interface RepoRemoteRef {
  /** git remote 名（如 github / gitea） */
  remote: string
  /** 分支短名（可含 `/`） */
  branch: string
  state: RepoRemoteRefState
  /** 本地同名分支 sha（空串 = 本地没有该分支） */
  localSha: string
  /** 远端跟踪引用 sha */
  remoteSha: string
}

/** 仓库体检扫描结果（体积汇总 + 可达大文件 Top N） */
export interface RepoScanResult {
  /** .git 打包体积（count-objects size-pack，字节） */
  packSize: number
  /** 全部对象总数（count-objects count + in-pack） */
  objectCount: number
  /**
   * 当前分支/标签/远程引用可达的对象数（`rev-list --objects --all` 行数）。
   *
   * 与 objectCount 之差 = 只被 reflog（或真悬空）持有的对象：强推/重写历史后，
   * 旧的远端跟踪引用 tip 会一直躺在 `refs/remotes/*` 的 reflog 里，`git gc` 不会删，
   * 于是「打包体积很大、大文件列表却是空的」。UI 用这个差值解释口径并提供回收入口。
   */
  reachableObjectCount: number
  /**
   * 大文件展示列表（体积降序）：全部可达的超阈值 blob，不设固定上限；
   * 超阈值条目不足 50 条时用最大的非超阈值 blob 补足到 50 行（保留浏览兜底）。
   */
  topBlobs: RepoBlobItem[]
  /** 超过阈值的可达 blob 数 */
  oversizedCount: number
  /** 超过阈值 blob 的累计字节（含 Top N 之外的） */
  oversizedBytes: number
  /** 扫描完成时间（ISO） */
  scannedAt: string
  /**
   * 远端残留分支（仅 diverged / remote-only）：解释「为什么清理后还有远程引用」。
   * 最多保留 20 条，完整条数见 remoteStaleCount；无远端或全部同步时省略。
   */
  remoteStale?: RepoRemoteRef[]
  /** 远端残留分支完整条数（remoteStale 被截断时用） */
  remoteStaleCount?: number
}

/** 全部项目体检：单个项目的状态 */
export type RepoBatchScanStatus = "pending" | "scanning" | "ok" | "empty" | "error" | "canceled"

/** 全部项目体检的扫描深度：quick = 只读一条 count-objects；deep = 完整对象枚举 */
export type RepoBatchScanMode = "quick" | "deep"

/**
 * 仓库占用快照（快筛产物）：只来自 `git count-objects -v`，不枚举对象。
 *
 * 为什么单独成类型而不并进 RepoScanResult：快筛与详细体检是两级数据，
 * 快筛行可能只有它、没有 Top N 明细；两者字段生命周期不同，混在一起会让
 * 「未分析」被误读成「没有大文件」。
 */
export interface RepoFootprint {
  /** .git 打包体积（size-pack，字节） */
  packSize: number
  /** 松散对象体积（size，字节；gc 前可能很大） */
  looseSize: number
  /** .git 总占用 = packSize + looseSize */
  gitBytes: number
  /** 对象总数（count + in-pack） */
  objectCount: number
  /** 测量完成时间（ISO） */
  scannedAt: string
}

/** 全部项目体检：持久化摘要（不存大文件明细，避免多项目明细膨胀） */
export interface RepoBatchScanSummary {
  packSize: number
  objectCount: number
  oversizedCount: number
  oversizedBytes: number
  /** 最大可达 blob 的路径（无则空串） */
  topBlobPath: string
  /** 最大可达 blob 的字节数（无则 0） */
  topBlobSize: number
  scannedAt: string
  /**
   * 该行扫描时使用的大文件阈值（MB）。
   *
   * 必须逐行保存：批量体检跑到一半改阈值、或之后只重扫单个项目时，最后一行是新口径、
   * 其余行还是旧口径；只用 cache 顶层的 thresholdMb 会把整轮误标成新口径。
   * 旧缓存没有该字段，加载时回退到 cache.thresholdMb。
   */
  thresholdMb: number
}

/** 全部项目体检：运行时行（`result` 只在本次会话保留，供下钻直接展示，不落盘） */
export interface RepoBatchScanRow {
  projectId: string
  name: string
  path: string
  status: RepoBatchScanStatus
  error?: string
  /** 快筛占用（快速模式写；详细模式可能沿用上一轮同路径的快筛结果） */
  footprint?: RepoFootprint
  /**
   * 公共对象库目录（归一化分组键）：worktree / 共享克隆命中同一值时，
   * 合计占用只计一次。旧缓存没有该字段，按「每个项目各一份」处理。
   */
  commonDir?: string
  summary?: RepoBatchScanSummary
  result?: RepoScanResult
}

/** 全部项目体检缓存（跨会话恢复摘要；阈值变化时由 UI 标记过期） */
export interface RepoBatchScanCache {
  /** 本轮体检完成时间（ISO；空串 = 无缓存） */
  scannedAt: string
  /** 本轮使用的阈值（MB），与当前偏好不一致时提示重扫 */
  thresholdMb: number
  /**
   * 逐行数据：`summary` 与 `footprint` 至少有一个。
   * 旧缓存只有 `summary`；新增字段全部可选，旧文件可直接读。
   */
  rows: Array<{
    projectId: string
    name: string
    path: string
    summary?: RepoBatchScanSummary
    footprint?: RepoFootprint
    /** 公共对象库目录（可选；旧缓存没有，恢复后合计按项目逐个相加） */
    commonDir?: string
  }>
}

/** 仓库清理视图偏好（上次选中项目 + 大文件阈值，持久化到 git-push-repoclean-prefs） */
export interface RepoCleanPrefs {
  /** 上次选中的项目 ID（空串 = 取项目列表第一个） */
  projectId: string
  /** 大文件阈值（MB，默认 10） */
  thresholdMb: number
  /** 体检前自动 fetch --prune 全部远程（默认关：体检本身离线，联网属于额外副作用） */
  autoPruneRemote: boolean
}

/** BFG 前置检查结果（向导检查页展示 + cleanRepo 执行前判定共用同一份口径） */
export interface BfgPreflight {
  /** 仓库处于 rebase 中断状态（必须先把 rebase 处理完） */
  rebaseStuck: boolean
  /** 工作区有未提交变更（清理前必须先提交或 stash） */
  dirty: boolean
  /**
   * HEAD 处于 detached 状态（有提交但不在任何分支上）。
   * BFG 只重写引用，detached HEAD 指向的旧提交不会被改写 —— 清理等于对当前检出不生效。
   */
  detached: boolean
  /** 浅克隆仓库（BFG 需要完整历史，shallow 仓库会直接失败） */
  shallow: boolean
  /** Java 运行时可用 */
  javaOk: boolean
  /** Java 版本串（如 openjdk 17.0.2） */
  javaVersion: string
  /** Java 主版本号（0 = 解析失败；BFG 1.15 要求 >= 11，见 BFG_MIN_JAVA_MAJOR） */
  javaMajor: number
  /** 实际解析的 java 可执行文件路径 */
  javaPath: string
  /** bfg.jar 已就绪（文件存在） */
  jarOk: boolean
  /** jar 实际路径 */
  jarPath: string
}

/** BFG 清理计划（向导弹窗表单产出，RepoCleanOps 组装为 bfg 命令行参数） */
export interface BfgCleanPlan {
  /** 清理大于此值的 blob（MB；0 = 不启用 → --strip-blobs-bigger-than） */
  stripBiggerThanMb: number
  /** 按名删除文件 glob（文件名匹配非路径；多值合并为 {g1,g2} → --delete-files） */
  deleteFileGlobs: string[]
  /** 按名删除文件夹 glob（多值合并 → --delete-folders） */
  deleteFolderGlobs: string[]
  /** 敏感文本替换规则（每行一条："原文" 或 "原文==>替换值" 或 "regex:..."，写临时文件 → --replace-text） */
  replaceRules: string[]
}

/** BFG 清理执行选项（向导策略页的勾选项 → cleanRepo 行为，与清理策略本身无关） */
export interface BfgCleanOptions {
  /**
   * true = 跳过清理前的 bundle 全量备份（缺省 false：一定会先备份）。
   *
   * 默认必须备份：cleanRepo 回写成功后会就地 `reflog expire --expire=now --all` + `gc --prune=now`，
   * 跳过备份等于放弃唯一的本地恢复点（远端未强推前还能从远端重新克隆补救）。
   */
  skipBackup?: boolean
}

/** 敏感信息扫描带入向导的脱敏摘要（界面只展示 samples；原文只在 secretReplaceRules 里） */
export interface RepoCleanWizardSecretSummary {
  /** 命中总条数 */
  total: number
  /** 可自动文本替换的条数 */
  replaceCount: number
  /** 按名称删除的敏感文件数 */
  deleteCount: number
  /** 仍出现在 HEAD 最新提交里的条数（BFG 保护 HEAD，本轮清不掉） */
  inHeadCount: number
  /** 前几条脱敏样例（label = 规则中文名，masked = 脱敏值） */
  samples: Array<{ label: string, masked: string }>
  /**
   * 给用户核对的逐项摘要（同样只含脱敏值）。
   * 原文仍只在 secretReplaceRules / deleteFileGlobs 中，模板不得读取它们。
   */
  items?: Array<{
    label: string
    masked: string
    action: "replace" | "deleteFile"
    /** 用户自定义的替换结果；原文不可见，也不存在这里 */
    replacement?: string
    occurrences?: number
    inHead?: boolean
  }>
}

/** 打开 BFG 向导时的预填参数（行内删除 / 推荐计划 / 敏感信息；缺省沿用向导默认） */
export interface RepoCleanWizardPreset {
  /** 按名称删除的 glob（行内删除 = 该文件文件名） */
  deleteFileGlobs?: string[]
  /** 产物目录规则带入的 BFG `--delete-folders` 目录名（任意层级同名目录整目录删除） */
  deleteFolderGlobs?: string[]
  /** 来源文件完整路径（仅用于提示同名连带删除，不参与匹配） */
  fromPath?: string
  /** 批量来源文件完整路径（>1 时向导展示多文件提示；不参与匹配） */
  fromPaths?: string[]
  /** 来源文件是否仍在 HEAD（提前提示需先删除并提交） */
  fromInHead?: boolean
  /** 阈值清理档位（0 = 关闭；行内删除/敏感信息带入时关闭，避免顺带清掉其它大文件） */
  stripBiggerThanMb?: number
  /**
   * 敏感信息扫描带入的 BFG `--replace-text` 规则（**含明文**）。
   * 只允许在 startClean 时并入清理计划，禁止渲染到模板/日志/持久化。
   */
  secretReplaceRules?: string[]
  /** 敏感信息扫描摘要（界面只展示这里的脱敏样例与计数） */
  secretSummary?: RepoCleanWizardSecretSummary
  /** 敏感信息入口：清理完成后回到敏感信息页复查，而不是跳去大文件页 */
  fromSecretScan?: boolean
}

/**
 * BFG 清理后的远端覆盖情况（强推与收尾之后实测，结果页状态与「完成」确认共用）。
 *
 * 为什么不再用「其它本地分支数 / 标签数」：那两个数字既看不到远端独有分支，
 * 也无法判断远端到底是否已经指向重写后的历史 —— 正是「强推完成、重扫仍显示远程引用」的根源。
 */
export interface BfgRemoteCoverage {
  /** 当前分支名（空串 = detached） */
  currentBranch: string
  /** 全部 refs/remotes/<remote>/<branch>（已排除各远程的 HEAD 符号引用） */
  refs: RepoRemoteRef[]
  /**
   * state 为 diverged / remote-only 的项：远端可能仍是旧历史。
   * 刻意不含 "ahead"：本地落后不是「清理后待强推」，而是「清理前必须先拉取合并」，
   * 由向导检查页单独阻断（见 utils/repoClean 的 remoteFreshness）。
   */
  stale: RepoRemoteRef[]
  /** 本地标签名（强推不推 tag，只列出供用户决定是否手动推送） */
  tags: string[]
}

/** 清理后「目标文件仍在 HEAD 最新提交」的复查结果 */
export interface BfgHeadResidue {
  /** 命中的文件数 */
  count: number
  /** 命中样例（最多若干条，供 UI 悬停查看） */
  sample: string[]
  /**
   * true = 复查命令本身失败（超时 / 空仓库 / 输出异常），count 无意义。
   * 不能把「查不了」当成「HEAD 很干净」——那恰是用户最需要知道的失败。
   */
  unavailable?: boolean
}

/** BFG 运行期错误汇总（退出码可能仍为 0：出现即代表可能有对象没写进 mirror，建议重跑） */
export interface BfgOutputWarning {
  /** 命中的错误行数（去重后） */
  count: number
  /** 错误样例（截断到前若干条，供 UI 悬停查看） */
  sample: string[]
}

/** 强推后收尾阶段单个远程 `fetch --prune` 的失败记录（其余远程与 gc 继续执行） */
export interface BfgFetchError {
  /** 远程名（git remote 输出） */
  remote: string
  /** 原始错误消息 */
  error: string
}

/** BFG 清理结果（前后体积 + 备份路径 + 各阶段耗时） */
export interface BfgCleanResult {
  /** 清理前 .git 体积（字节） */
  sizeBefore: number
  /**
   * 清理后 .git 体积（字节）。
   *
   * 语义是「用户最终看到的体积」：`cleanRepo` 在本地重写完成后**初测**，
   * 强推收尾（fetch --prune + gc）后由向导调用 `measureRepoSize` 重测并回填 ——
   * 因为收尾前 `refs/remotes` 仍指旧历史，此时测得的体积几乎不降。
   */
  sizeAfter: number
  /**
   * 备份 bundle 文件路径（git clone <bundle> 可恢复）。
   *
   * 空串 = 用户在向导里取消勾选「清理前自动备份」，本次刻意不生成备份；
   * 结果页据此切换成「未创建备份」的危险提示，而不是渲染一条空路径。
   */
  backupPath: string
  /** 各阶段耗时（ms，键为 backup/mirror/bfg/gc/sync） */
  durations: Record<string, number>
  /**
   * BFG 运行期错误（stdout/stderr 里的 ERROR 与异常行）。
   *
   * BFG 内部对象写盘失败（典型：Windows 杀软占住 %TEMP% 里的新对象）时**仍以退出码 0 结束**，
   * 只看退出码会把「历史可能没重写完」当成成功；这里交给结果页显式提示「排除杀软后重跑」。
   * null = 没有命中错误行。
   */
  warnings: BfgOutputWarning | null
  /**
   * BFG 没有改写任何提交（输出 `No refs to update - no dirty commits found`）。
   *
   * 这种情形退出码仍是 0：不单独识别就会把「规则没命中 / 目录名大小写不匹配」
   * 显示成清理成功。true = 历史与体积实际未变化。
   */
  noop: boolean
  /**
   * 引用已事务性回写成功之后的收尾失败（重置工作区 / 清理临时引用 / 本地 gc / 复测体积）。
   *
   * 这些步骤失败时不能把整轮 reject：历史已经改写，报成「清理失败」会诱导用户重复清理，
   * 而父面板也不会重扫，界面继续显示旧数字。故降级为告警带回结果页，由用户手动补齐。
   * 缺省 = 全部收尾步骤成功。
   */
  postCleanWarnings?: string[]
}

// ── 敏感信息扫描（SecretScanOps 产出 / RepoCleanPanel 消费）──

/** 敏感信息严重度（界面徽章与排序口径） */
export type SecretSeverity = "critical" | "high" | "medium"

/** 敏感信息分类（界面标签文案的映射键） */
export type SecretCategory = "cloud" | "vcs" | "ai" | "database" | "privateKey" | "credential" | "sensitiveFile" | "other"

/** 命中项处置方式：文本替换 / 按名删除 / 手动处理 */
export type SecretFindingAction = "replace" | "deleteFile" | "manual"

/** 扫描范围：全部历史 / 最近 N 个提交 */
export type SecretScanScope = "all" | "recent"

/** 默认只把未处理项列为待处理 / 不论标记全部展示（两种都仍由扫描器检查历史） */
export type SecretScanViewMode = "pending" | "all"

/** 人对命中的判断：不是清理成功的自动回执，也不代表密钥已经失效 */
export type SecretResolutionKind = "cleaned" | "falsePositive"

/**
 * 一条持久化的人工标记。
 *
 * 只存不可逆标识、出现位置摘要与时间，不存命中值、脱敏值、上下文或路径片段：
 * 标记只用来折叠“已经确认过、且之后没有变化”的命中。
 */
export interface SecretResolution {
  kind: SecretResolutionKind
  /** 全部出现位置集合的摘要；与新扫描不一致时该标记不再隐藏命中 */
  evidence: string
  /** 标记时间（ISO） */
  markedAt: string
  /** 标记时的扫描范围（只用于说明，不参与隐藏判定） */
  scope: SecretScanScope
}

/** 本地敏感信息标记库（按规范化后的本地仓库路径归属） */
export interface SecretResolutionStore {
  version: 1
  /** 每次增删标记后更新；用于让全部项目排行知道自己的摘要已过期 */
  revision: string
  repos: Record<string, Record<string, SecretResolution>>
}

/** 本地 HMAC 密钥（与标记分开存储；不导出，不进入项目配置） */
export interface SecretResolutionKey {
  version: 1
  secret: string
}

/** 命中位置（界面最多展示 5 条；完整次数看 occurrences） */
export interface SecretFindingLocation {
  path: string
  /** 新文件行号（文件级规则为 0） */
  line: number
  commit: string
  commitSubject: string
  /** 提交时间（ISO） */
  committedAt: string
}

/**
 * 单条敏感信息命中。
 *
 * 安全约束：`masked` 才是允许渲染的字段。`replaceRule` / `deleteFileGlob` 可能含明文，
 * 只允许交给 BFG 向导构造清理计划；禁止写进模板、console、storage、缓存与导出数据。
 */
export interface SecretFinding {
  /** 去重后的稳定 id（规则 + 原始值的指纹） */
  id: string
  /** 规则 id（对应 utils/secretRules 的 SECRET_RULES） */
  ruleId: string
  category: SecretCategory
  severity: SecretSeverity
  /** 脱敏后的展示值 */
  masked: string
  /** 首次命中路径 */
  path: string
  /** 首次命中行号（文件级规则为 0） */
  line: number
  /** 首次命中提交 hash */
  commit: string
  commitSubject: string
  author: string
  /** 首次命中提交时间（ISO） */
  committedAt: string
  /** 命中次数（提交+路径+行 去重后的总数） */
  occurrences: number
  /** 位置样例（最多 5 条，含首次） */
  locations: SecretFindingLocation[]
  /**
   * 首次命中的行内容上下文（命中值已替换为 masked）。
   * 用于「点开看具体内容」时判断误报，同时不把完整密钥带到界面。
   */
  context?: string
  /** 命中内容仍在 HEAD 最新提交里（BFG 默认保护 HEAD，本轮清不掉） */
  inHead?: boolean
  action: SecretFindingAction
  /** BFG `--replace-text` 规则（含明文；仅允许交给向导） */
  replaceRule?: string
  /** BFG `--delete-files` 的按名删除 glob（仅允许交给向导） */
  deleteFileGlob?: string
  /**
   * 本次扫描计算的本地匹配标识（HMAC，不用于展示）。
   * 与 `id` 不同：`id` 只用于本次聚合，持久标记必须用它避免弱指纹碰撞误隐藏。
   */
  resolutionKey?: string
  /** 本次扫描所见全部位置（非仅前 5 条）的摘要；缺失时不允许按标记隐藏 */
  evidence?: string
}

/** 敏感信息扫描选项 */
export interface SecretScanOptions {
  /** 扫描范围（默认 all） */
  scope?: SecretScanScope
  /** recent 范围的提交数（默认 2000） */
  recentCommits?: number
  /** 命中上限（默认 300；达到后提前中止并标记 limitReached） */
  maxFindings?: number
  /**
   * 本地随机密钥（十六进制）。传入时扫描器为每条命中计算 HMAC 匹配标识；
   * 不传仍能正常扫描，但本轮结果不能创建持久标记。
   */
  markerKey?: string
}

/** 扫描进度（phase 供界面显示「统计范围 / 扫描 / 复查 HEAD」） */
export interface SecretScanProgress {
  phase: "count" | "scan" | "head"
  /** 已扫描提交数 */
  scannedCommits: number
  /** 总提交数（0 = 尚未取到） */
  totalCommits: number
  /** 已发现条数 */
  findings: number
}

/** 敏感信息扫描结果 */
export interface SecretScanResult {
  findings: SecretFinding[]
  scannedCommits: number
  totalCommits: number
  /** 本轮扫描范围 */
  scope: SecretScanScope
  /** 是否因 recent 范围只扫了部分提交 */
  truncated: boolean
  /** 是否因命中上限提前中止 */
  limitReached: boolean
  /** 仓库没有任何提交 */
  empty: boolean
  /** 因单行超长（压缩 bundle 等）而跳过的行数；非 0 时界面提示“可能有遗漏” */
  skippedLongLines?: number
  /** 跳过的二进制文件数（不做内容匹配；路径级规则仍生效） */
  skippedBinaryFiles?: number
  /** 单个文件新增内容超过上限而停止匹配的文件数；非 0 时界面提示“可能有遗漏” */
  skippedLargeFiles?: number
  /** 耗时（毫秒） */
  durationMs: number
  /** 完成时间（ISO） */
  scannedAt: string
}

/** 全部项目敏感信息扫描：单项目状态 */
export type SecretScanBatchStatus = "pending" | "scanning" | "ok" | "error" | "canceled"

/** 全部项目敏感信息扫描：单项目摘要（可持久化；不含任何密钥原文） */
export interface SecretScanProjectSummary {
  projectId: string
  name: string
  path: string
  status: SecretScanBatchStatus
  /** 完成时间（ISO；未完成/失败为空） */
  scannedAt: string
  /** 本轮扫描范围 */
  scope: SecretScanScope
  /** 命中总数 */
  total: number
  /** 各严重度命中数 */
  critical: number
  high: number
  medium: number
  /** 仍出现在 HEAD 的命中数 */
  inHead: number
  /** 按本地标记折叠后的待处理数；旧缓存没有这个字段，必须重扫后才能按待处理展示 */
  pending?: number
  pendingCritical?: number
  pendingHigh?: number
  pendingMedium?: number
  pendingInHead?: number
  /** 证据仍匹配的已清理 / 误报数（只存数字） */
  cleaned?: number
  falsePositive?: number
  /** 结果是否被 recent 范围截断 */
  truncated: boolean
  /** 是否因命中上限提前中止 */
  limitReached: boolean
  /** 超长行跳过数 */
  skippedLongLines: number
  /** 失败原因（status=error 时） */
  error?: string
}

/** 全部项目敏感信息扫描缓存（跨会话恢复摘要，不落任何密钥原文） */
export interface SecretScanBatchCache {
  /** 本轮完成时间（ISO；空串 = 无缓存） */
  scannedAt: string
  /** 本轮使用的范围 */
  scope: SecretScanScope
  rows: SecretScanProjectSummary[]
  /** 生成这份摘要时的本地标记版本；与当前不一致说明摘要已过期 */
  resolutionRevision?: string
}

/** BFG 运行时路径覆盖偏好（空串 = 自动探测/默认缓存路径，持久化到 git-push-bfg-prefs） */
export interface BfgPrefs {
  /** 自定义 java 可执行文件路径（空 = JAVA_HOME → PATH 自动探测） */
  javaPath: string
  /** 自定义 bfg.jar 路径（空 = 插件数据目录 bin/ 下自动管理） */
  jarPath: string
}
