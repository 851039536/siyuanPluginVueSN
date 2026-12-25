// Git 项目持久化存储与类型定义
import type { Plugin } from "siyuan"
import type { BfgPrefs, CardLayout, CommitAnalysisCache, CommitAnalysisViewSettings, CommitFixPrefs, CommitRuleConfig, DropCommitPrefs, LineStatsCache, PlatformKey, RepoBatchScanCache, RepoCleanPrefs, RuleCheckPrefs, SecretResolutionKey, SecretResolutionStore, SecretScanBatchCache } from "./meta"
import { DEFAULT_COMMIT_RULE_CONFIG, readCommitRuleConfig } from "./meta"
import type { IndexMeta } from "./indexCache"
import { DEFAULT_INDEX_MAX_COMMITS, DEFAULT_INDEX_META } from "./indexCache"
import type { ConsistencyCache } from "./consistency"
import { EMPTY_CONSISTENCY_CACHE } from "./consistency"
import type { CodeReportData, CodeReportPrefs } from "./report"
import { DEFAULT_REPORT_PREFS } from "./report"
import type { ProbeConfig } from "./probeConfig"
import { DEFAULT_PROBE_CONFIG } from "./probeConfig"
import { DEFAULT_SUCCESS_AUTO_CLOSE_SECONDS } from "./feedbackPrefs"
import { DEFAULT_REMOTE_CHECK_PLATFORMS } from "./remoteCheckPlatforms"
import type { PushProfile } from "./pushProfile"
import { PluginStorage } from "@/utils/pluginStorage"
import { TypedStorage } from "@/utils/typedStorage"
import { saveStrict } from "../utils/strictSave"

/** 未分组分类的 ID（魔法字符串收敛为单一常量） */
export const UNGROUPED_ID = "__ungrouped__"

/** Git 并发数允许范围（设置弹窗输入与 GitExecutor 钳位的单一数据源） */
export const GIT_CONCURRENCY_MIN = 1
/**
 * 并发上限（设置面板可调范围与之对齐）。
 *
 * 为什么从 10 提到 16：下方 DEFAULT_GIT_CONCURRENCY 的历史实测（`git log -n1`，当年拐点在 10）
 * 在装有 360 EDR 的开发机上**已不成立** —— EDR 拦截进程创建使每次 git 调用固定 ~500ms~1s，
 * 此时瓶颈完全在「进程创建排队」而非 CPU/磁盘，更高并发反而线性摊薄总耗时。
 * 该机复测（20 个项目并行 `git status --porcelain`，每档 3 轮取中位数）：
 *
 * | 并发 | status 中位数 | log -n1 中位数 |
 * |------|--------------|---------------|
 * | 10   | 6711ms       | 5861ms        |
 * | 16   | 6174ms       | 4777ms        |
 * | 24   | 5641ms       | —             |
 *
 * 取 16 而非 24：24 虽中位数更低，但极差达 1.3s（4432~5746ms）波动明显；
 * 16 的收益（status -8%、log -18%）稳定且代价可控。
 *
 * ⚠️ 这是**上限**不是默认值，用户的既有保存值不受影响；仅在设置面板中放宽可选范围。
 * ⚠️ 在无杀软/Defender 正常的环境下，拐点可能仍在 10 附近，更高并发未必更快 ——
 *    但上限放宽不会改变默认行为，只给重 I/O 重扫描环境留出调优空间。
 */
export const GIT_CONCURRENCY_MAX = 16

/**
 * 默认 git 并发数。
 *
 * 为什么从 3 提到 10：git 调用耗时的绝对主体是**子进程创建**（本机实测单次
 * `git log -n1` ≈ 290ms，其中进程启动占绝大部分），CPU 占用很低、主要是 IO 等待，
 * 因此并发是可观的杠杆。真机实测（同一仓库跑 30 次 `git log -n1`）：
 *
 * | 并发 | 总耗时 | 相对并发 3 |
 * |------|--------|-----------|
 * | 3 | 4.48s | 1.00x |
 * | 6 | 3.82s | 0.85x |
 * | 10 | **3.35s** | **0.75x** |
 * | 12 | 3.52s | 0.79x（回落） |
 * | 16 | 3.83s | 0.86x（更差） |
 *
 * 10 是**该实测环境下**的拐点：再高会因 OS 进程创建争抢与磁盘饱和反噬。
 * ⚠️ 该结论依赖「每次 git 调用约 290ms 且 CPU 有一定占比」的前提。在安装了 EDR/
 *    实时扫描类安全软件的环境中，进程创建被拦截放大到 500ms~1s，拐点会右移
 *    （见 GIT_CONCURRENCY_MAX 上方注释的复测数据）。
 *    因此默认值仍取 10（保守、对多数环境最优），但上限已放宽到 16 供此类环境调优。
 *
 * 端到端（30 项目 × 2 次调用）：并发 3 → 21.2s，并发 10 → 12.9s（快 39%）。
 */
export const DEFAULT_GIT_CONCURRENCY = 10

/**
 * 默认并发数变更前的历史值（迁移用）。
 *
 * 老版本默认就是 3，且**无法区分**「用户从没改过（存的是 3）」与「用户主动设成 3」——
 * 两者在存储里都是数字 3。为避免覆盖用户显式选择，迁移只在
 * **该键从未被写过**时才生效（见 migrateGitConcurrency），而不是「值等于 3 就改」。
 */
export const LEGACY_GIT_CONCURRENCY = 3

/**
 * 并发数默认值迁移标记。
 *
 * 语义：该标记**存在**即表示「已跑过一次性迁移」。
 * - 标记存在 → 什么都不做（不覆盖用户任何选择，包括后续手动改回 3）
 * - 标记不存在 → 视情况迁移一次，然后写入标记
 *
 * 为什么需要标记而不是只看并发值：一次性迁移必须**幂等且只用一次**。
 * 若只按「存储里还是旧默认值」判断，用户主动把并发设回 3 后，
 * 下次启动又会被改回 10——这正是必须避免的「覆盖用户设置」。
 */
export const GIT_CONCURRENCY_MIGRATION_VERSION = 1

/** 将 git 并发数整数化并钳位到允许范围 */
export function clampGitConcurrency(n: number): number {
  const num = Math.round(Number(n) || GIT_CONCURRENCY_MIN)
  return Math.max(GIT_CONCURRENCY_MIN, Math.min(GIT_CONCURRENCY_MAX, num))
}

/** Git 网络命令超时允许范围（秒，设置弹窗输入与 GitExecutor 钳位的单一数据源） */
export const NETWORK_TIMEOUT_MIN = 30
export const NETWORK_TIMEOUT_MAX = 600
/** 网络命令默认超时（秒）：大仓库弱网络 120s 偏短，默认放宽到 240s */
export const DEFAULT_NETWORK_TIMEOUT = 240

/** 将网络超时（秒）整数化并钳位到允许范围 */
export function clampNetworkTimeout(n: number): number {
  const num = Math.round(Number(n) || DEFAULT_NETWORK_TIMEOUT)
  return Math.max(NETWORK_TIMEOUT_MIN, Math.min(NETWORK_TIMEOUT_MAX, num))
}

/** Git 本地命令超时允许范围（秒，设置弹窗输入与 GitExecutor 钳位的单一数据源） */
export const LOCAL_TIMEOUT_MIN = 10
export const LOCAL_TIMEOUT_MAX = 600
/** 本地命令默认超时（秒）：提交/日志/status 等纯本地命令，默认 60s（原硬编码 30s 放宽） */
export const DEFAULT_LOCAL_TIMEOUT = 60

/** 将本地超时（秒）整数化并钳位到允许范围 */
export function clampLocalTimeout(n: number): number {
  const num = Math.round(Number(n) || DEFAULT_LOCAL_TIMEOUT)
  return Math.max(LOCAL_TIMEOUT_MIN, Math.min(LOCAL_TIMEOUT_MAX, num))
}

/** 提交描述最短字数允许范围（设置弹窗输入与规则检查钳位的单一数据源） */
export const MIN_SUBJECT_LENGTH_MIN = 1
export const MIN_SUBJECT_LENGTH_MAX = 100

/** 将描述最短字数整数化并钳位到允许范围 */
export function clampMinSubjectLength(n: number): number {
  const num = Math.round(Number(n) || DEFAULT_COMMIT_RULE_CONFIG.minSubjectLength)
  return Math.max(MIN_SUBJECT_LENGTH_MIN, Math.min(MIN_SUBJECT_LENGTH_MAX, num))
}

/** 提交正文单行最大字符数允许范围（设置弹窗输入与规则检查钳位的单一数据源） */
export const BODY_LINE_LENGTH_MIN = 1
export const BODY_LINE_LENGTH_MAX = 500

/** 将正文单行最大字符数整数化并钳位到允许范围 */
export function clampMaxBodyLineLength(n: number): number {
  const num = Math.round(Number(n) || DEFAULT_COMMIT_RULE_CONFIG.maxBodyLineLength)
  return Math.max(BODY_LINE_LENGTH_MIN, Math.min(BODY_LINE_LENGTH_MAX, num))
}

/** AI 生成提交信息的 diff 上下文字符预算允许范围（设置弹窗输入钳位的单一数据源） */
export const DIFF_CONTEXT_BUDGET_MIN = 1000
export const DIFF_CONTEXT_BUDGET_MAX = 50000

/** 将 diff 上下文字符预算整数化并钳位到允许范围 */
export function clampDiffContextBudget(n: number): number {
  const num = Math.round(Number(n) || DEFAULT_COMMIT_RULE_CONFIG.diffContextBudget)
  return Math.max(DIFF_CONTEXT_BUDGET_MIN, Math.min(DIFF_CONTEXT_BUDGET_MAX, num))
}

/** 内置终端条目（Windows 平台探测，useTerminalLaunch 持有；cmds → knownPaths 依次尝试） */
export interface TerminalEntry {
  name: string
  icon: string
  /** PATH 上的候选命令名（依次探测可用性） */
  cmds: string[]
  /** 已知安装路径候选（环境变量展开后 fs.existsSync 检测，如 Git Bash / CMD） */
  knownPaths?: string[]
  /** 控制台类 shell 经 `cmd /c start` 拉起新窗口（detached 直启控制台程序不分配窗口，会静默失败） */
  startWrapped?: boolean
  /** 以 cwd 方式传入项目目录（而非把目录拼进启动参数） */
  useCwd?: boolean
  /** 由项目目录生成启动参数（startWrapped 时为 shell 自身参数） */
  buildArgs: (path: string) => string[]
}

/** 项目映射条目 */
export interface GitProject {
  /** 唯一标识（时间戳生成） */
  id: string
  /** 项目名称 */
  name: string
  /** 项目绝对路径 */
  path: string
  /** 分类 ID（默认 UNGROUPED_ID） */
  categoryId: string
  /** GitHub 远程名称（自动检测） */
  githubRemote?: string
  /** GitHub 远程 URL */
  githubUrl?: string
  /** Gitee 远程名称（自动检测） */
  giteeRemote?: string
  /** Gitee 远程 URL */
  giteeUrl?: string
  /** Gitea 远程名称（自建实例，自动检测） */
  giteaRemote?: string
  /** Gitea 远程 URL */
  giteaUrl?: string
  /** CNB (cnb.cool) 远程名称（自动检测） */
  cnbRemote?: string
  /** CNB 远程 URL */
  cnbUrl?: string
  /** 添加时间 */
  addedAt: number
  /** 多标签（自由文本，用于横向聚合筛选） */
  tags?: string[]
  /** 收藏/置顶（排序优先级最高） */
  starred?: boolean
  /** 归档（默认隐藏，需 toggle 显示） */
  archived?: boolean
  /** 最后活动时间（ISO，由最近提交时间持久化，首屏直接读取展示） */
  lastActivity?: string
  /** 项目备注（编辑弹窗可填，展开面板可显示） */
  note?: string
  /** 多设备本地路径列表（不含主路径 path），用于跨电脑适配 */
  localPaths?: string[]
  /** 路径 → 设备电脑名映射（可选标注，键为路径原文；旧数据无此字段，向后兼容） */
  pathDevices?: Record<string, string>
  /**
   * 绑定的推送账号 ID。
   * 空串 / 未设置 = 跟随全局默认账号；PUSH_PROFILE_SYSTEM_ID = 强制使用系统 Git 配置；
   * 其他值 = 指定账号（账号已删除时回退全局默认，不阻断操作）。
   */
  pushProfileId?: string
}

/**
 * 可直接整体覆盖的项目元信息字段。
 * 收藏不走这里：它由独立的明确目标值写入，避免整表单旧快照把新收藏覆盖掉。
 */
export type ProjectMetaPatch = Partial<Pick<GitProject,
  | "path" | "tags" | "archived" | "note" | "name"
  | "githubUrl" | "giteeUrl" | "giteaUrl" | "cnbUrl"
  | "localPaths" | "pathDevices" | "pushProfileId"
>>

/** 新增项目时的多设备路径附加信息（备选路径 + 设备名映射） */
export interface ProjectPathExtras {
  /** 备选本地路径（不含主路径） */
  localPaths?: string[]
  /** 路径 → 设备电脑名映射（仅保留非空标注） */
  pathDevices?: Record<string, string>
}

/** 代码统计报告结果缓存（持久化到 git-push-report-cache，进入视图秒开上次结果后由索引增量刷新替换） */
export interface ReportCacheEntry {
  /** 缓存对应的项目 id（与当前选中项目不一致时不展示，避免张冠李戴） */
  projectId: string
  /** 缓存对应的时间范围 */
  range: string
  /** 报告生成时间（ISO，即 report.generatedAt） */
  generatedAt: string
  /** 报告聚合数据（null = 尚未生成过，模型层零 i18n 快照） */
  report: CodeReportData | null
}

/** 项目分类 */
export interface ProjectCategory {
  id: string
  name: string
  color: string
  order: number
}

/** GitHub/Gitee/Gitea/CNB 远程信息 */
export interface GitRemoteInfo {
  /** 远程名称（如 origin, github, gitee） */
  name: string
  /** 远程 URL */
  url: string
  /** 是否是 GitHub */
  isGithub: boolean
  /** 是否是 Gitee */
  isGitee: boolean
  /** 是否是 Gitea（自建 Git 服务） */
  isGitea: boolean
  /** 是否是 CNB (cnb.cool) */
  isCnb: boolean
}

/** 单个远程的推送状态 */
export interface RemotePushStatus {
  /** 本地超前远程的提交数（需要推送） */
  ahead: number
  /** 本地落后远程的提交数（需要拉取） */
  behind: number
  /** 远程分支是否不存在（尚未推送过） */
  noUpstream: boolean
  /** 错误信息（如命令执行失败） */
  error?: string
}

/**
 * 远程同步状态的视图分类（徽章配色与文案判据的唯一真源；空串 = 尚无状态）。
 *
 * `error` 是独立分类：状态检查失败（路径回退 / 命令失败）时**不能**静默归为
 * `synced`，否则卡片与被过滤的统计视图都会把「查不到」当成「已同步」。
 */
export type RemoteSyncKind = "ahead" | "behind" | "diverged" | "synced" | "error" | ""

/** 单个远程的同步视图（分类 + 徽章文案；一次派生，避免调用方重复查找） */
export interface RemoteSyncView {
  kind: RemoteSyncKind
  label: string
  /** 错误详情（仅 kind === "error"；供徽章 tooltip 使用） */
  message?: string
}

/** 项目推送状态汇总 */
export interface PushStatusInfo {
  /** 当前分支名 */
  branch: string
  /** 各远程推送状态（key 为远程名，如 github/gitee） */
  remotes: Record<string, RemotePushStatus>
  /**
   * 是否存在待推送的本地提交：当前分支 ahead > 0，或（all 模式）任一本分支还有独有提交。
   * 空仓库 && noUpstream 时为 false。
   */
  needsPush: boolean
  /**
   * 「全部分支」模式下由「其它本地分支」贡献的待推送（仅当前分支无待推送时才会计算）。
   * 用于 UI 区分「当前分支 ↑N」与「其他分支有提交待推」；head 模式恒不设置。
   */
  needsPushAny?: boolean
}

/**
 * 「远程差异」中的单个文件（相对 merge-base 归因到远程侧 / 本地侧）。
 *
 * 两侧改动的集合来自 `git diff --numstat <merge-base> <tip>`：`remoteAdd/remoteDel` 与
 * `localAdd/localDel` 互不替代——同一文件可能两侧都改过（`overlaps` 组），此时两组字段都有值。
 * 行数缺失（undefined）表示该侧确实没改这个文件，而不是「改了 0 行」。
 */
export interface DivergedFileChange {
  /** 相对仓库根的文件路径 */
  path: string
  /** 远程侧相对 merge-base 的新增行数（undefined = 远程未改此文件） */
  remoteAdd?: number
  /** 远程侧相对 merge-base 的删除行数 */
  remoteDel?: number
  /** 本地侧相对 merge-base 的新增行数（undefined = 本地未改此文件） */
  localAdd?: number
  /** 本地侧相对 merge-base 的删除行数 */
  localDel?: number
  /** 任一侧为二进制（git numstat 输出 `-`），此时行数记 0，不展示假增删 */
  binary?: boolean
}

/** 一侧文件级改动的汇总规模（文件数 / 新增行 / 删除行） */
export interface DivergedDiffStat {
  files: number
  add: number
  del: number
}

/**
 * 「远程差异提交」中的一条提交，附带该提交自身的改动规模。
 *
 * `risky` 的口径是「该提交改动的文件命中双方都改过的文件集合」，不是「必然冲突」：
 * 同一文件不同区域改动仍可自动合并，因此 UI 文案固定为「可能冲突」。
 * merge 提交在 `git log --numstat` 中没有 diff 行，规模字段保持 undefined（宁缺毋滥）。
 */
export interface DivergedCommitEntry extends CommitLogEntry {
  /** 该提交改动的文件数（受 `--no-renames` 影响：重命名按删+增各算一个） */
  fileCount?: number
  /** 该提交的新增行数 */
  add?: number
  /** 该提交的删除行数 */
  del?: number
  /** 改动了双方都修改过的文件：合并时可能冲突 */
  risky?: boolean
  /**
   * 与对方是否存在「改动内容等价」的提交（patch-id 比对，忽略 hash / 提交信息）。
   *
   * 三态：true = 有等价改动；false = 已比对且没有；undefined = 未比对或该提交不在
   * 比对窗口内（此时 UI 不得宣称「内容不同」，宁可不表态）。
   */
  contentEquivalent?: boolean
}

/**
 * 「远程差异提交」明细（远程与本地两侧各自独有的提交 + 文件级归因）。
 *
 * 数据源是本地 `refs/remotes/*`（上一次 fetch 的结果），**不发网络请求**：
 * 卡片徽章只显示 ↑N / ↓N 时，用户无法知道远程到底提交了什么；本结构交给弹窗展开明细。
 * 文件级字段（mergeBase / *Changes / *DiffStat）是增量信息：取数失败时降级为空，
 * 不影响提交列表与计数的可用性。
 */
export interface DivergedCommitsInfo {
  /** 当前分支名（detached HEAD / 空仓库为空串） */
  branch: string
  /** 平台对应的远程名（如 origin）；该平台未配置远程时为空串 */
  remoteName: string
  /** 远程跟踪引用短名（如 origin/main）；远程分支尚不存在时为空串 */
  remoteRef: string
  /**
   * 展开明细时远程跟踪 ref 指向的提交 sha（空串 = ref 不存在）。
   * 合并前用它核对 ref 是否被并发 fetch 更新，避免合并进用户没看到的提交。
   */
  remoteSha?: string
  /** 远程有、本地 HEAD 没有的提交（新 → 旧，至多 limit 条） */
  remoteOnly: DivergedCommitEntry[]
  /** 本地 HEAD 有、远程没有的提交（新 → 旧，至多 limit 条） */
  localOnly: DivergedCommitEntry[]
  /** 两侧提交总数（不受明细条数上限影响） */
  remoteTotal: number
  localTotal: number
  /**
   * 远程独有提交是否超过明细上限（总数 > limit）。
   *
   * 不用 `remoteTotal > remoteOnly.length` 反推：明细取数失败时列表为空，
   * 会被误判成「被截断」并给出「仅显示最近 0 条」的假建议。
   */
  remoteTruncated?: boolean
  /**
   * 两侧的最近共同祖先（空串 = 无法取到）。
   * 仅远程领先时等于本地 HEAD，仅本地领先时等于远程 ref，分叉时才是真正的分叉点。
   */
  mergeBase?: string
  /** 两侧没有共同祖先（历史被重写 / 仓库重建）：普通 merge 会被 git 拒绝 */
  noCommonBase?: boolean
  /** 仅远程改动的文件（不包含双方都改的，避免同一文件在两组里各出现一次） */
  remoteChanges: DivergedFileChange[]
  /** 仅本地改动的文件 */
  localChanges: DivergedFileChange[]
  /** 双方都改动过的文件（合并时可能冲突；按 path 去重，两侧行数都带） */
  overlaps: DivergedFileChange[]
  /** 远程侧全部文件改动的汇总（含 overlaps） */
  remoteDiffStat?: DivergedDiffStat
  /** 本地侧全部文件改动的汇总（含 overlaps） */
  localDiffStat?: DivergedDiffStat
  /**
   * 文件级对比失败原因（超时 / 仓库损坏 / 缓冲区溢出）。
   * 与 error 区分：整窗仍可用，只是没有文件归因，UI 显示降级说明而不是空表。
   */
  compareError?: string
  /**
   * patch-id 内容比对是否成功执行。
   * false/undefined 时 UI 不显示「内容一致 / 内容不同」结论（取数失败不等于内容不同）。
   */
  contentCompareDone?: boolean
  /** 读取失败原因（项目不存在 / 无 HEAD / git 报错）；此时列表为空 */
  error?: string
}

/** Conventional Commit 类型常量（单一数据源） */
export const COMMIT_TYPE_VALUES = ["feat", "fix", "chore", "docs", "style", "refactor", "test"] as const
export type CommitType = typeof COMMIT_TYPE_VALUES[number]

/** 文件变更状态 */
export type FileChangeStatus = "modified" | "added" | "deleted" | "renamed" | "untracked" | "copied" | "unmerged"

/** 工作区单个文件变更 */
export interface FileChange {
  /** 文件路径（相对仓库根目录） */
  path: string
  /** 变更类型 */
  status: FileChangeStatus
  /** 是否已在暂存区（index） */
  staged: boolean
  /** 重命名前的路径（仅 status=renamed 时） */
  oldPath?: string
  /** 工作区侧是否也存在改动（porcelain Y 位）；与 staged 同时为 true 表示暂存区与工作区各有一份差异 */
  unstaged?: boolean
}

/**
 * 批量丢弃目标：只携带丢弃判定所需的三要素。
 *
 * 刻意不直接复用 `FileChange`：丢弃逻辑不关心 oldPath / unstaged 等展示字段，
 * 收窄入参能防止上层把「UI 展示用的推断值」当成 git 的真实状态传下来。
 */
export type DiscardTarget = Pick<FileChange, "path" | "status" | "staged">

/**
 * 工作区状态摘要（折叠卡片 / 统计聚合 / 探测比较只需这些字段）。
 *
 * 与完整 `WorkingTreeInfo` 分离，避免把完整文件清单常驻到所有已加载项目：
 * 摘要体积固定，无变化比较为 O(1)，不随变更文件数增长。
 */
export interface WorkingTreeSummary {
  /** 当前分支 */
  branch: string
  /** 变更文件总数（含冲突文件；与完整明细 files.length 同口径） */
  fileCount: number
  /** 已暂存文件数 */
  stagedCount: number
  /** 未暂存文件数 */
  unstagedCount: number
  /** 未跟踪文件数 */
  untrackedCount: number
  /** 是否有任何变更 */
  hasChanges: boolean
  /** 是否存在未合并（冲突）文件 */
  hasConflicts: boolean
}

/** 工作区状态完整信息（摘要字段 + 文件明细；仅供展开/详情路径保留） */
export interface WorkingTreeInfo {
  /** 当前分支 */
  branch: string
  /** 全部变更文件列表 */
  files: FileChange[]
  /** 已暂存文件数 */
  stagedCount: number
  /** 未暂存文件数 */
  unstagedCount: number
  /** 未跟踪文件数 */
  untrackedCount: number
  /** 是否有任何变更 */
  hasChanges: boolean
}

/** 提交历史单条记录 */
export interface CommitLogEntry {
  /** 完整 hash（40 位，`git log --format=%H`；列表短展示由 UI 层截取） */
  hash: string
  /** 提交信息 */
  message: string
  /** 作者 */
  author: string
  /** 相对时间（如 "3 hours ago"） */
  relativeDate: string
  /** 绝对时间（ISO 格式） */
  date: string
  /** 是否 merge 提交（父提交数 > 1；规则检查豁免、修正弹窗阻止） */
  isMerge: boolean
  /** 父提交完整 hash 列表（根提交为空数组；merge 提交含多个）。日志读模型产出。 */
  parents?: string[]
  /** 引用装饰：HEAD / 本地分支 / 远程分支 / Tag（原始 `%D` 文本按 ", " 拆分）。 */
  refs?: string[]
}

/**
 * 单条提交的变更规模统计（git log --shortstat 派生，供 LOG Tab 行悬停提示展示）。
 * 注意：这是「该提交本身的改动量」——merge 提交按 git 约定不计入（无 shortstat 行），
 * 根提交正常统计；deltas 为 0 与「无统计」两种情形由 UI 区分（后者不展示提示）。
 */
export interface CommitStat {
  /** 变更文件数 */
  files: number
  /** 新增行数 */
  insertions: number
  /** 删除行数 */
  deletions: number
}

/**
 * 单条提交的精确时间（git 原始 ISO 8601 字符串，带时区）。
 * 提交日志的 date 只有作者时间且列表只展示到日；修正提交信息弹窗需要展示「具体的修改时间」，
 * 并区分作者时间与提交者时间：真正受「保留原始提交时间 / 按当前时间提交」影响的是提交者时间。
 */
export interface CommitTimeInfo {
  /** 作者时间（%aI）：内容最初编写时间，修正提交信息时保持不变 */
  author: string
  /** 提交者时间（%cI）：提交实际写入/修改时间，即时间策略里「原始提交时间」所指的值 */
  committer: string
}

/** 分支信息 */
export interface BranchInfo {
  /** 分支名（短名称） */
  name: string
  /** 是否为当前分支 */
  current: boolean
  /** 上游短名（如 `origin/main`）；未设置上游时不写该字段 */
  upstream?: string
}

/** 扫描到的 Git 仓库 */
export interface ScannedGitRepo {
  /** 目录名（用作项目名） */
  name: string
  /** 完整路径 */
  path: string
}

/** Stash 条目 */
export interface StashEntry {
  /** 序号（0=最近） */
  index: number
  /** 描述信息 */
  message: string
}

/** Tag 信息 */
export interface TagInfo {
  /** Tag 名称 */
  name: string
  /** 注解信息（annotated tag） */
  message?: string
  /** 创建日期（ISO） */
  date?: string
  /** Tag 指向的 commit hash（annotated tag 为解引用后的 commit，lightweight tag 即 object 本身） */
  hash?: string
}

/** 冲突文件信息 */
export interface ConflictFile {
  path: string
  status: "both-modified" | "added-by-us" | "added-by-them" | "deleted-by-us" | "deleted-by-them"
  /**
   * porcelain v1 的两位状态码（UU / AA / DU / UD / AU / UA / DD）。
   * 冲突处理弹窗据此提示「谁删了谁改了」，也决定整文件采用某侧是否可行。
   */
  code?: string
}

/**
 * 进行中的冲突操作类型（决定「终止」该用哪条命令，以及解决后是提交还是继续）。
 * `none` = 没有任何进行中的操作（但可能仍有 stash 恢复产生的冲突文件）。
 */
export type ConflictOpType = "merge" | "rebase" | "cherry-pick" | "revert" | "none"

/** 冲突详情（操作类型 + 冲突文件清单） */
export interface ConflictDetails {
  type: ConflictOpType
  files: ConflictFile[]
}


// ── Git 操作类型与远程输出 ──

/** 操作类型 */
export type GitOpAction = "push" | "pull" | "commit"

/** 推送/拉取单平台结构化输出（useRemoteProgress 产出，卡片 OutputPanel 消费） */
export interface PushOutputEntry {
  platform: PlatformKey
  label: string
  ok: boolean
  skipped: boolean
  /** 用户主动取消：与失败区分，不计入失败统计，也不触发 AI 失败分析 */
  canceled?: boolean
  duration: number
  summary: string
  fullStdout: string
  fullStderr: string
}

// ── 提交信息模板 ──

/** 提价信息模板 */
export interface CommitTemplate {
  id: string
  name: string
  pattern: string // 支持占位符 {branch} / {files}
  builtin?: boolean
}

const DEFAULT_TEMPLATES: CommitTemplate[] = [
  {
    id: "tpl-feat",
    name: "新功能",
    pattern: "feat: ",
    builtin: true,
  },
  {
    id: "tpl-fix",
    name: "修复",
    pattern: "fix: ",
    builtin: true,
  },
  {
    id: "tpl-chore",
    name: "杂项",
    pattern: "chore: ",
    builtin: true,
  },
  {
    id: "tpl-refactor",
    name: "重构",
    pattern: "refactor: ",
    builtin: true,
  },
  {
    id: "tpl-docs",
    name: "文档",
    pattern: "docs: ",
    builtin: true,
  },
]

const DEFAULT_PROJECTS: GitProject[] = []

/** 提交分析缓存默认值（entries 为空即视为未分析过） */
const DEFAULT_ANALYSIS_CACHE: CommitAnalysisCache = {
  commitCount: 100,
  analyzedAt: "",
  failedCount: 0,
  entries: [],
  projectLineRanking: [],
}

/** 行数统计独立缓存默认值（与提交分析缓存解耦，空排行即视为未分析过） */
const DEFAULT_LINE_STATS_CACHE: LineStatsCache = {
  analyzedAt: "",
  failedCount: 0,
  projectLineRanking: [],
  selectedExtensions: [],
}

/** 提交分析显示设置默认值（最近一年 + 周一起始 + GitHub 绿 + 自适应分级 + 提交数指标 + 紧凑密度 + 排行榜全量） */
export const DEFAULT_ANALYSIS_VIEW_SETTINGS: CommitAnalysisViewSettings = {
  range: "lastYear",
  weekStart: 1,
  color: "#2ea44f",
  heatScale: "auto",
  heatMetric: "commits",
  heatDensity: "compact",
  excludeMerges: false,
  rankLimit: "all",
}

/** 提交规则检查偏好默认值（默认过滤全部项目 + 规则配置全默认：过短阈值 10 字 + 可选规则全开） */
const DEFAULT_RULE_CHECK_PREFS: RuleCheckPrefs = { projectId: "", ...DEFAULT_COMMIT_RULE_CONFIG }

/** 提交信息修正偏好默认值（默认保留原始提交时间） */
const DEFAULT_COMMIT_FIX_PREFS: CommitFixPrefs = { preserveDate: true }

/** 删除历史提交偏好默认值（默认删除前自动备份，保持安全行为） */
const DEFAULT_DROP_COMMIT_PREFS: DropCommitPrefs = { autoBackup: true }

/** 仓库清理视图偏好默认值（默认取第一个项目 + 10MB 阈值） */
const DEFAULT_REPO_CLEAN_PREFS: RepoCleanPrefs = { projectId: "", thresholdMb: 10, autoPruneRemote: false }

/** 全部项目体检缓存默认值（空结果；scannedAt 为空表示从未跑过） */
const EMPTY_REPO_BATCH_CACHE: RepoBatchScanCache = { scannedAt: "", thresholdMb: 0, rows: [] }

/** 全部项目敏感信息扫描缓存默认值（不落任何密钥原文） */
const EMPTY_SECRET_SCAN_BATCH_CACHE: SecretScanBatchCache = { scannedAt: "", scope: "all", rows: [] }

/** 本地标记库默认值（不含任何密钥原文或哈希） */
const EMPTY_SECRET_RESOLUTION_STORE: SecretResolutionStore = { version: 1, revision: "", repos: {} }

/** 本地标记 HMAC 密钥默认值（首次标记/扫描时生成，与标记分开存放） */
const EMPTY_SECRET_RESOLUTION_KEY: SecretResolutionKey = { version: 1, secret: "" }

/** BFG 运行时路径覆盖默认值（空 = 自动探测 java + 默认缓存 jar） */
const DEFAULT_BFG_PREFS: BfgPrefs = { javaPath: "", jarPath: "" }

/** 推送账号默认值（空列表；默认账号 ID 空串 = 不套用任何账号） */
const DEFAULT_PUSH_PROFILES: PushProfile[] = []

/** 代码统计报告结果缓存默认值（无缓存时按 null 语义处理，见 useCodeReport） */
const DEFAULT_REPORT_CACHE: ReportCacheEntry = { projectId: "", range: "6m", generatedAt: "", report: null }

const DEFAULT_UNGROUPED: ProjectCategory = {
  id: UNGROUPED_ID,
  name: "未分组",
  color: "#888888",
  order: 0,
}

/** diff 查看偏好（跨弹窗持久化；layout 用内联联合避免 types 反向依赖 utils） */
export interface DiffViewPrefs {
  layout: "unified" | "split" | "auto"
  showLineNumbers: boolean
  onlyChanges: boolean
  wrap: boolean
}

/** diff 查看默认偏好（wrap 默认开，保持旧版恒换行行为） */
export const DEFAULT_DIFF_VIEW_PREFS: DiffViewPrefs = {
  layout: "auto",
  showLineNumbers: true,
  onlyChanges: false,
  wrap: true,
}

export class GitPushStorage {
  readonly projects: TypedStorage<GitProject[]>
  readonly categories: TypedStorage<ProjectCategory[]>
  readonly gitConcurrency: TypedStorage<number>
  /** 网络命令超时（秒，GitExecutor 加载后转换为毫秒生效；默认 240s） */
  readonly networkTimeout: TypedStorage<number>
  /** 本地命令超时（秒，GitExecutor 加载后转换为毫秒生效；默认 60s） */
  readonly localTimeout: TypedStorage<number>
  /** 全局标签缓存（所有用过的标签，用于筛选条与输入建议） */
  readonly tags: TypedStorage<string[]>
  /** 提交信息模板 */
  readonly commitTemplates: TypedStorage<CommitTemplate[]>
  /** git 操作暂停状态（持久化） */
  readonly gitOpsPaused: TypedStorage<boolean>
  /** 是否显示已归档项目（持久化） */
  readonly showArchived: TypedStorage<boolean>
  /** 推送分支模式：all=全部分支, head=仅当前分支（持久化） */
  readonly pushBranchMode: TypedStorage<"all" | "head">
  /** 卡片布局：detailed=全部展开, accordion=手风琴（一次只展开一张，持久化） */
  readonly cardLayout: TypedStorage<CardLayout>
  /** 紧凑密度：隐藏 Markdown / 标签 / 备注 / 活动时间等次要信息行（持久化） */
  readonly cardCompact: TypedStorage<boolean>
  /** 推送/提交成功结果自动关闭秒数；0 = 不自动关闭（错误结果永不自动关闭） */
  readonly successAutoCloseSeconds: TypedStorage<number>
  /** Compare / 创建 PR 深链的基线分支（默认 main；仓库默认分支为 master 时可改） */
  readonly compareBaseBranch: TypedStorage<string>
  /**
   * 自建 Gitea 站点地址（空串 = 使用默认地址）。
   * 只影响平台官网入口与 Gitea 远程识别；不会自动改写项目 giteaUrl 或 git remote。
   */
  readonly giteaSiteUrl: TypedStorage<string>
  /** diff 查看偏好（布局 / 行号 / 仅改动 / 换行） */
  readonly diffPrefs: TypedStorage<DiffViewPrefs>
  /** 提交分析结果缓存（跨会话复用，进入分析视图直接展示上次结果，手动重新分析后更新） */
  readonly commitAnalysisCache: TypedStorage<CommitAnalysisCache>
  /** 行数统计独立缓存（与提交分析缓存解耦，进入行数统计视图直接复用上次结果） */
  readonly lineStatsCache: TypedStorage<LineStatsCache>
  /** 提交分析显示设置（显示范围、每周第一天、格子主色、指标/密度/分级方式） */
  readonly commitAnalysisView: TypedStorage<CommitAnalysisViewSettings>
  /** 代码统计报告偏好（上次选中项目 + 时间范围，进入视图恢复选择） */
  readonly reportPrefs: TypedStorage<CodeReportPrefs>
  /** 远程与本地一致性分析结果缓存（跨会话复用，打开弹窗直接展示上次结果） */
  readonly consistencyCache: TypedStorage<ConsistencyCache>
  /** 提交规则检查偏好（上次选中的过滤项目，跨会话恢复选择） */
  readonly ruleCheckPrefs: TypedStorage<RuleCheckPrefs>
  /** 提交信息修正偏好（上次选择的提交时间策略，跨会话恢复选择） */
  readonly commitFixPrefs: TypedStorage<CommitFixPrefs>
  /**
   * 并发数默认值一次性迁移标记（见 GIT_CONCURRENCY_MIGRATION_VERSION）。
   * 存在即表示迁移已跑过；**默认 0 = 未迁移**。
   */
  readonly gitConcurrencyMigration: TypedStorage<number>
  /** 删除历史提交偏好（是否删除前自动备份，跨会话恢复选择） */
  readonly dropCommitPrefs: TypedStorage<DropCommitPrefs>
  /** 仓库清理视图偏好（上次选中项目 + 大文件阈值，跨会话恢复选择） */
  readonly repoCleanPrefs: TypedStorage<RepoCleanPrefs>
  /** 全部项目体检摘要缓存（跨会话恢复「哪些项目有大文件 / 谁最占空间」，明细 result 不落盘） */
  readonly repoCleanBatchCache: TypedStorage<RepoBatchScanCache>
  /** 全部项目敏感信息扫描摘要缓存（跨会话恢复排行；只存计数，不存密钥原文） */
  readonly secretScanBatchCache: TypedStorage<SecretScanBatchCache>
  /** 敏感信息人工标记（本地仓库归属；只存不可逆标识与出现位置摘要） */
  readonly secretResolutions: TypedStorage<SecretResolutionStore>
  /** 生成标记标识用的本地随机密钥（不导出，不进入任何项目配置） */
  readonly secretResolutionKey: TypedStorage<SecretResolutionKey>
  /** BFG 运行时路径覆盖（自定义 java / jar 路径，空 = 自动） */
  readonly bfgPrefs: TypedStorage<BfgPrefs>
  /** 代码统计报告结果缓存（进度视图秒开上次结果；数据新鲜度由本地提交索引的后台增量刷新保证） */
  readonly reportCache: TypedStorage<ReportCacheEntry>
  /** 本地提交索引元数据（每项目仓库身份/HEAD 判据与截断游标；大体积提交数据在插件数据目录的 NDJSON 中） */
  readonly indexMeta: TypedStorage<IndexMeta>
  /** 本地提交索引总开关（关闭后全部统计路径回退到直接跑 git，作为最终安全阀） */
  readonly indexEnabled: TypedStorage<boolean>
  /** 单项目索引提交条数上限（超出即标记截断并提示重建） */
  readonly indexMaxCommits: TypedStorage<number>
  /** 上次扫描导入使用的目录（下次打开弹窗预填，避免重复选择同一根目录） */
  readonly scanDir: TypedStorage<string>
  /** 上次扫描导入使用的目录列表（多路径；旧版单路径槽 scanDir 仍作迁移回退读取） */
  readonly scanDirs: TypedStorage<string[]>
  /** 实时探测配置（文件监听 / 工作区轮询 / 网络轮询三层，持久化） */
  readonly probeConfig: TypedStorage<ProbeConfig>
  /** 「需同步」后台远程检查只查哪些平台（默认全部；空/非法回落全部） */
  readonly remoteCheckPlatforms: TypedStorage<PlatformKey[]>
  /** 推送账号列表（令牌密文落盘，明文只在运行时内存中） */
  readonly pushProfiles: TypedStorage<PushProfile[]>
  /** 全局默认推送账号 ID（空串 = 不套用任何账号，使用系统 Git 配置） */
  readonly defaultPushProfileId: TypedStorage<string>

  constructor(plugin: Plugin) {
    const storage = new PluginStorage(plugin)
    this.projects = new TypedStorage(storage, "git-push-projects", DEFAULT_PROJECTS)
    this.categories = new TypedStorage(storage, "git-push-categories", [DEFAULT_UNGROUPED])
    this.gitConcurrency = new TypedStorage(storage, "git-push-concurrency", DEFAULT_GIT_CONCURRENCY)
    // 默认 0 = 未迁移（迁移完成后写入 GIT_CONCURRENCY_MIGRATION_VERSION）
    this.gitConcurrencyMigration = new TypedStorage(storage, "git-push-concurrency-migration", 0)
    this.networkTimeout = new TypedStorage(storage, "git-push-network-timeout", DEFAULT_NETWORK_TIMEOUT)
    this.localTimeout = new TypedStorage(storage, "git-push-local-timeout", DEFAULT_LOCAL_TIMEOUT)
    this.tags = new TypedStorage(storage, "git-push-tags", [])
    this.commitTemplates = new TypedStorage(storage, "git-push-commit-templates", DEFAULT_TEMPLATES)
    this.gitOpsPaused = new TypedStorage(storage, "git-push-ops-paused", false)
    this.showArchived = new TypedStorage(storage, "git-push-show-archived", false)
    this.pushBranchMode = new TypedStorage<"all" | "head">(storage, "git-push-branch-mode", "all")
    this.cardLayout = new TypedStorage<CardLayout>(storage, "git-push-card-layout", "detailed")
    this.cardCompact = new TypedStorage<boolean>(storage, "git-push-card-compact", false)
    this.successAutoCloseSeconds = new TypedStorage<number>(
      storage,
      "git-push-success-auto-close-seconds",
      DEFAULT_SUCCESS_AUTO_CLOSE_SECONDS,
    )
    this.compareBaseBranch = new TypedStorage(storage, "git-push-compare-base", "main")
    this.giteaSiteUrl = new TypedStorage(storage, "git-push-gitea-site-url", "")
    this.diffPrefs = new TypedStorage(storage, "git-push-diff-prefs", DEFAULT_DIFF_VIEW_PREFS)
    this.commitAnalysisCache = new TypedStorage(storage, "git-push-analysis-cache", DEFAULT_ANALYSIS_CACHE)
    this.lineStatsCache = new TypedStorage(storage, "git-push-line-stats-cache", DEFAULT_LINE_STATS_CACHE)
    this.commitAnalysisView = new TypedStorage(storage, "git-push-analysis-view", DEFAULT_ANALYSIS_VIEW_SETTINGS)
    this.reportPrefs = new TypedStorage(storage, "git-push-report-prefs", DEFAULT_REPORT_PREFS)
    this.consistencyCache = new TypedStorage(storage, "git-push-consistency-cache", EMPTY_CONSISTENCY_CACHE)
    this.ruleCheckPrefs = new TypedStorage(storage, "git-push-rulecheck-prefs", DEFAULT_RULE_CHECK_PREFS)
    this.commitFixPrefs = new TypedStorage(storage, "git-push-commitfix-prefs", DEFAULT_COMMIT_FIX_PREFS)
    this.dropCommitPrefs = new TypedStorage(storage, "git-push-dropcommit-prefs", DEFAULT_DROP_COMMIT_PREFS)
    this.repoCleanPrefs = new TypedStorage(storage, "git-push-repoclean-prefs", DEFAULT_REPO_CLEAN_PREFS)
    this.repoCleanBatchCache = new TypedStorage(storage, "git-push-repoclean-batch", EMPTY_REPO_BATCH_CACHE)
    this.secretScanBatchCache = new TypedStorage(storage, "git-push-secret-scan-batch", EMPTY_SECRET_SCAN_BATCH_CACHE)
    this.secretResolutions = new TypedStorage(storage, "git-push-secret-resolutions", EMPTY_SECRET_RESOLUTION_STORE)
    this.secretResolutionKey = new TypedStorage(storage, "git-push-secret-resolution-key", EMPTY_SECRET_RESOLUTION_KEY)
    this.bfgPrefs = new TypedStorage(storage, "git-push-bfg-prefs", DEFAULT_BFG_PREFS)
    this.reportCache = new TypedStorage(storage, "git-push-report-cache", DEFAULT_REPORT_CACHE)
    this.indexMeta = new TypedStorage(storage, "git-push-index-meta", DEFAULT_INDEX_META)
    this.indexEnabled = new TypedStorage(storage, "git-push-index-enabled", true)
    this.indexMaxCommits = new TypedStorage(storage, "git-push-index-max-commits", DEFAULT_INDEX_MAX_COMMITS)
    this.scanDir = new TypedStorage(storage, "git-push-scan-dir", "")
    this.scanDirs = new TypedStorage(storage, "git-push-scan-dirs", [])
    this.probeConfig = new TypedStorage(storage, "git-push-probe-config", DEFAULT_PROBE_CONFIG)
    this.remoteCheckPlatforms = new TypedStorage<PlatformKey[]>(
      storage,
      "git-push-remote-check-platforms",
      DEFAULT_REMOTE_CHECK_PLATFORMS,
    )
    this.pushProfiles = new TypedStorage(storage, "git-push-profiles", DEFAULT_PUSH_PROFILES)
    this.defaultPushProfileId = new TypedStorage(storage, "git-push-default-profile", "")
  }

  /**
   * 读取提交规则配置（规则偏好 → 规则配置，缺字段逐项回退默认值）。
   * 规则面板判定、AI 生成与两个修正弹窗共用此入口，避免各处重复组合 loadOrDefault + readCommitRuleConfig。
   */
  async getCommitRuleConfig(): Promise<CommitRuleConfig> {
    return readCommitRuleConfig(await this.ruleCheckPrefs.loadOrDefault())
  }

  async init(): Promise<void> {
    const cats = await this.categories.loadOrDefault()
    // 确保默认分类始终存在（严格保存：失败抛错，不谎报初始化完成）
    if (!cats.some((c) => c.id === UNGROUPED_ID)) {
      cats.unshift(DEFAULT_UNGROUPED)
      await saveStrict(this.categories, cats, "git-push-categories")
    }
    // 迁移旧项目：补 categoryId
    const projs = await this.projects.loadOrDefault()
    let needsSave = false
    for (const p of projs) {
      if (!p.categoryId) {
        p.categoryId = UNGROUPED_ID
        needsSave = true
      }
    }
    if (needsSave) await saveStrict(this.projects, projs, "git-push-projects")
    // 一次性迁移：并发数默认值 3 → 10
    await this.migrateGitConcurrency()
  }

  /**
   * 一次性迁移：把「旧默认并发 3」提升到新默认 10。
   *
   * 为什么需要迁移而不是直接改默认值：`loadOrDefault()` 是**已保存值优先**，
   * 老用户存储里若已有 3，改默认值对他们完全无效。但也不能无脑覆盖——
   * 「用户主动设成 3」与「从没设置过」在存储里都表现为数字 3。
   *
   * 判定策略（保守，只动「确定没被用户碰过」的情况）：
   * 1. 标记已存在 → 直接返回（幂等；用户之后手动改回 3 也不会再被改）
   * 2. 并发键**从未写入**（`load()` 返回 null）→ 无需迁移，新默认值自然生效，
   *    只写标记以便下次短路（覆盖「新装用户」与「从没进过设置面板的老用户」）
   * 3. 并发键存在且值等于旧默认 3 → 视为「沿用历史默认、从未自定义」，升到 10
   * 4. 其他任何值（用户主动选过 6/8 等，或已是 10）→ 保留原值，只写标记
   *
   * 已知局限：无法识别「用户主动选了 3」这一种情况（会被当成沿用默认而升到 10）。
   * 这是有意的取舍——3 恰是历史默认值，主动选它的概率远低于从未改过；
   * 且无论结果如何，用户之后仍可在设置面板改回，不会反复弹回（标记已落盘）。
   */
  private async migrateGitConcurrency(): Promise<void> {
    const done = await this.gitConcurrencyMigration.loadOrDefault()
    // 已迁移过：不覆盖用户的任何后续选择
    if (done >= GIT_CONCURRENCY_MIGRATION_VERSION) return

    // 关键：必须区分「键不存在」与「读取失败」。
    //
    // PluginStorage.load() 在**读取异常**时也返回 null，与「键不存在」无法区分。
    // 若把异常当成「从未设置」并落标记，而存储里其实还躺着旧默认 3，
    // 这次迁移就被永久跳过 —— 用户再也享受不到提升，且没有任何报错。
    // 故用 loadSafe()（返回判别联合）：读取失败时**不落标记**，下次启动重试。
    const probe = await this.gitConcurrency.loadSafe()
    if (!probe.ok) {
      console.warn("[gitPush] 并发数读取失败，本次跳过默认值迁移（下次启动重试）")
      return
    }
    const saved = probe.value
    if (saved === null) {
      // 键确实不存在：从未设置过，新默认值已生效，只落标记
      await this.gitConcurrencyMigration.save(GIT_CONCURRENCY_MIGRATION_VERSION)
      return
    }

    const num = typeof saved === "number" ? saved : Number(saved)
    // 非有限数（NaN/Infinity）视为数据损坏：既不提升也不落标记，下次启动重试。
    // 为什么必须拦：`Number({})` / `Number("abc")` 得到 NaN，若直接落标记，
    // 这个项目就永久停在「已迁移」状态且值从未被修正。
    if (!Number.isFinite(num)) {
      console.warn("[gitPush] 并发数存储值无效，本次跳过默认值迁移（下次启动重试）")
      return
    }
    // 仅当仍是历史默认值时才提升；其余值视为用户自定义，原样保留
    if (num === LEGACY_GIT_CONCURRENCY) {
      // 写入失败直接抛错到这里捕获并跳过落标记：若继续落标记，会出现
      // 「值为 3 + 标记说已迁移」的永久不一致——正是本迁移要避免的失效模式。
      try {
        await saveStrict(this.gitConcurrency, DEFAULT_GIT_CONCURRENCY, "git-push-concurrency")
      } catch {
        console.warn("[gitPush] 并发数升级写入失败，本次不落迁移标记（下次启动重试）")
        return
      }
      console.info(
        `[gitPush] 并发数默认值已从 ${LEGACY_GIT_CONCURRENCY} 升级到 ${DEFAULT_GIT_CONCURRENCY}`
        + `（实测分析速度提升约 39%）；如不满意可在设置面板调整。`,
      )
    }
    // 标记写入失败无妨：下次会重跑，此时值已非 3（或本就非 3），迁移天然幂等
    await this.gitConcurrencyMigration.save(GIT_CONCURRENCY_MIGRATION_VERSION)
  }
}
