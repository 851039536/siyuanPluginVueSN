// 仓库清理共享常量与纯函数：阈值档位、BFG 五步、按名删除判定、排行汇总、不可达对象统计
//
// 为什么独立成文件：阈值档位原先在工具栏与清理向导各写一份 `[1,5,10,50,100]`，
// 五步流程的 key 在 RepoCleanOps 的 `RepoCleanStep` 与向导的 `STEPS` 各写一份，
// 靠注释约束「改一边记得改另一边」。收敛到一处后，新增档位/步骤只改这里。
// 本文件只放常量与纯函数，不 import 任何运行时模块，Ops 侧可以安全地 `import type`。
import type { BfgFetchError, BfgRemoteCoverage, RepoBatchScanRow, RepoRemoteRef } from "../types/meta"

/** 大文件阈值档位（MB）：工具栏下拉与清理向导共用 */
export const REPO_CLEAN_THRESHOLD_MB = [1, 5, 10, 50, 100] as const

/**
 * BFG 1.15 起要求的最低 Java 主版本。
 *
 * 依据：1.15.0 把 JGit 升到 6.10（JGit 6.x 要求 Java 11），1.14.0 及更早只要 Java 8。
 * 放在这里而不是 BfgOps：preflight、清理闸门与向导检查页三处都要用同一份数字。
 */
export const BFG_MIN_JAVA_MAJOR = 11

/**
 * BFG 五步工作流（顺序必须与 RepoCleanOps.cleanRepo 调 onStep 的顺序一致）。
 * 步骤序号由数组下标推导，UI 不再自己维护编号。
 *
 * 首步 backup 是可选步（向导可取消勾选「清理前自动备份」）：实际展示/执行的序列走 cleanStepsOf()。
 */
export const REPO_CLEAN_STEPS = [
  { key: "backup", labelKey: "bfgStepBackup" },
  { key: "mirror", labelKey: "bfgStepMirror" },
  { key: "bfg", labelKey: "bfgStepBfg" },
  { key: "gc", labelKey: "bfgStepGc" },
  { key: "sync", labelKey: "bfgStepSync" },
] as const

/** 清理工作流阶段标识（由 REPO_CLEAN_STEPS 派生，避免两处维护） */
export type RepoCleanStep = typeof REPO_CLEAN_STEPS[number]["key"]

/** 工作流步骤条目（key 供 onStep 回传匹配，labelKey 供 UI 取文案） */
export interface RepoCleanStepItem {
  key: RepoCleanStep
  labelKey: string
}

/**
 * 本次实际执行的步骤序列：跳过备份时把 `backup` 从步骤条里摘掉。
 *
 * 为什么不保留该步并标「已跳过」：向导的步骤序号由数组下标推导（当前第几步 / 哪些已完成），
 * 留一个永远不执行的步会让「进行中」落在错误的一格上，用户看到的是「备份正在跑」。
 * 执行侧（RepoCleanOps）与展示侧（向导）共用本函数，两边的序号口径才不会漂。
 */
export function cleanStepsOf(skipBackup: boolean): readonly RepoCleanStepItem[] {
  return skipBackup ? REPO_CLEAN_STEPS.filter((step) => step.key !== "backup") : REPO_CLEAN_STEPS
}

/**
 * 阈值下拉的候选值：档位固定，但持久化偏好可能是历史值/手改 JSON（不在档位内）。
 * 这时把当前值补进来，否则共享 Select 找不到匹配项会显示空白。
 */
export function thresholdOptionsOf(currentMb: number): number[] {
  if (REPO_CLEAN_THRESHOLD_MB.includes(currentMb as typeof REPO_CLEAN_THRESHOLD_MB[number])) {
    return [...REPO_CLEAN_THRESHOLD_MB]
  }
  return [...REPO_CLEAN_THRESHOLD_MB, currentMb].sort((a, b) => a - b)
}

/**
 * 排行行的空间口径：优先快筛总占用，其次详细体检的打包体积（旧缓存没有 footprint）。
 * 排序、量级条与汇总共用，避免多处各写一份 `?? 0`。
 */
export function batchRowSpace(row: Pick<RepoBatchScanRow, "footprint" | "summary">): number {
  return row.footprint?.gitBytes ?? row.summary?.packSize ?? 0
}

/**
 * 全部项目排行的汇总。
 *
 * `total` 按项目数、`gitBytes` 按公共对象库去重：worktree / 共享克隆指向同一份 objects，
 * 逐行相加会把同一份 pack 算 N 次。旧缓存没有 `commonDir`，退化为逐项目相加。
 */
export function summarizeBatchRows(rows: readonly RepoBatchScanRow[]): {
  total: number
  affected: number
  analyzed: number
  gitBytes: number
} {
  let total = 0
  let affected = 0
  let analyzed = 0
  let gitBytes = 0
  const countedStores = new Set<string>()
  for (const row of rows) {
    if (!row.footprint && !row.summary) continue
    total++
    const storeKey = row.commonDir ?? `project:${row.projectId}`
    if (!countedStores.has(storeKey)) {
      countedStores.add(storeKey)
      gitBytes += batchRowSpace(row)
    }
    if (!row.summary) continue
    analyzed++
    if (row.summary.oversizedCount > 0) affected++
  }
  return { total, affected, analyzed, gitBytes }
}

/**
 * 体检结果里的「不可达对象」构成：`objectCount - reachableObjectCount`。
 *
 * 用途是把「打包体积很大、大文件列表却没有大文件」讲清楚：packSize 是整个对象库
 * 压缩后的体积，列表只统计 refs 可达 blob；差值部分（reflog 保留的旧提交、真悬空对象）
 * 只有 reflog 过期 + gc 之后才会消失。
 *
 * 为什么 clamp 到 0：`--reference`/alternates 克隆时 rev-list 会走到本地对象库外的对象，
 * reachableObjectCount 可能大于本地 objectCount，此时差值意味着「无法判定」，不能显示成负数。
 * 缺字段（旧结果）按 0 处理，UI 据此隐藏整块说明。
 */
export function unreachableObjectStats(
  result: { objectCount: number, reachableObjectCount?: number } | null,
): { count: number, sharePct: number } {
  // null = 未扫描/扫描失败；缺字段 = 旧结果/未统计：差值无法判定，按 0 处理让 UI 整块隐藏，
  // 而不是显示成「全部不可达」。调用方不必再造 `{ objectCount: 0 }` 这类假对象。
  if (!result || result.reachableObjectCount === undefined) return { count: 0, sharePct: 0 }
  const count = Math.max(0, result.objectCount - result.reachableObjectCount)
  const sharePct = result.objectCount > 0 ? Math.round((count / result.objectCount) * 100) : 0
  return { count, sharePct }
}

/**
 * BFG `--delete-files` 无法安全表达的文件名原因：
 * "empty" = 空路径；"glob-meta" = 文件名含 glob 元字符；"separator" = 含 `{}` 或逗号。
 *
 * 只在本文件内作为 `blobDeleteGlobReason` 的返回类型使用：调用方只关心「有没有被拒」，
 * 需要区分类别时看函数返回的字符串，故不导出（避免多一份对外契约）。
 */
type BlobGlobRejectReason = "empty" | "glob-meta" | "separator"

/**
 * BFG 按名匹配使用的是 glob 语法，字面文件名里的 `* ? [ ] \` 会被当成通配符。
 * 不拒绝它们就可能「删错文件」或「明明选了却没删」——比直接禁用危险得多。
 */
const BFG_GLOB_META_RE = /[*?[\]\\]/
/** 会破坏 BFG 多值合并 `{a,b}` 或本应用逗号拆分的字符（含全角逗号） */
const BFG_GLOB_SEPARATOR_RE = /[{},，]/

/** 批量删除计划上限（Top N 默认 50，这里只防手改/未来扩容把命令行撑爆） */
export const BFG_DELETE_GLOB_LIMIT = 200

/**
 * 把清理计划里的文件名/目录名 glob 转成正则（只做名字匹配）。
 *
 * BFG 的 `--delete-files` / `--delete-folders` 匹配的是**名字**而不是完整路径，且**区分大小写**
 * （1.15 实测：小写 `library` 删不掉 `Library`）。这里刻意保留 `i` 标志：本函数只用于清理后
 * 「目标是否仍被 HEAD 引用」的复查，宁可多报残留让用户确认，也不要把实际仍在的文件漏报成干净。
 *
 * 有意只支持 `*` 与 `?`：调用方已按逗号拆过值，`{a,b}` 这类花括号语法进不来。
 */
export function blobNameMatcher(glob: string): RegExp {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")
  return new RegExp(`^${escaped}$`, "i")
}

/**
 * 拆分逗号分隔的 glob 输入（向导「按名称删除文件/文件夹」表单）。
 *
 * 中文输入法下常打出全角逗号，必须一起拆；去空、去重且保持输入顺序。
 * 只用于表单输入，不是 BFG 多值合并语法本身（合并见 `buildBfgArgs`）。
 */
export function splitGlobList(value: string): string[] {
  return [...new Set(value.split(/[,，]/).map((glob) => glob.trim()).filter(Boolean))]
}

/** 取文件名（git 路径分隔符恒为 `/`，不按 Windows 的 `\` 切） */
function blobBaseName(path: string): string {
  const slash = path.lastIndexOf("/")
  return slash >= 0 ? path.slice(slash + 1) : path
}

/**
 * 判断某个历史路径能否安全地转成 BFG 的按名删除 glob。
 *
 * @returns null = 可安全表达；否则是拒绝原因（调用方据此禁用按钮并说明）
 */
export function blobDeleteGlobReason(path: string): BlobGlobRejectReason | null {
  const name = blobBaseName(path)
  if (!name) return "empty"
  if (BFG_GLOB_META_RE.test(name)) return "glob-meta"
  if (BFG_GLOB_SEPARATOR_RE.test(name)) return "separator"
  return null
}

/**
 * 取 BFG `--delete-files` 用的文件名（BFG 按名字匹配，不是完整路径）。
 *
 * 含 glob 元字符、`{ }` 或逗号（全角也算）会破坏匹配/合并语法，这类文件名返回 null，
 * 调用方据此禁用它进入清理。语义与 secretRules 的敏感文件名规则共用这一份实现。
 */
export function blobDeleteGlob(path: string): string | null {
  return blobDeleteGlobReason(path) === null ? blobBaseName(path) : null
}

/**
 * 把多个历史路径合并成去重保序的 glob 列表（父面板「清理所选」入口）。
 *
 * @returns rejected = 无法安全表达的文件名（调用方应提示而不是静默丢弃）
 */
export function blobDeleteGlobs(paths: string[]): { globs: string[], rejected: string[] } {
  const globs: string[] = []
  const rejected: string[] = []
  const seen = new Set<string>()
  for (const path of paths) {
    const glob = blobDeleteGlob(path)
    if (!glob) {
      rejected.push(path)
      continue
    }
    if (seen.has(glob)) continue
    seen.add(glob)
    globs.push(glob)
  }
  return { globs: globs.slice(0, BFG_DELETE_GLOB_LIMIT), rejected }
}

/**
 * 远端引用展示名（`github/1.0.0.0`）。
 *
 * 大文件列表、清理向导、复核提示三处渲染同一形状，收敛到一处避免格式漂移。
 */
export function repoRemoteRefLabel(ref: Pick<RepoRemoteRef, "remote" | "branch">): string {
  return `${ref.remote}/${ref.branch}`
}

/**
 * 只保留「本应用会强推的远程」的 fetch 失败记录。
 *
 * 仓库里可能有本应用不负责的远程（如手配的 origin）：它们的 fetch 失败与清理结论无关，
 * 不能拿来把「远端已同步」判成未同步，也不能在关闭结果页时多弹一次确认。
 * `remote === "-"` 是整体失败（路径不可用等，不隶属任何远程），必须保留。
 *
 * @param errors 逐远程失败记录（`pruneRemoteTrackingRefs` / `finalizeBfgClean` 原样输出）
 * @param remotes 本应用配置的平台远程名；省略 = 不过滤
 */
export function filterFetchErrorsByRemotes(
  errors: readonly BfgFetchError[],
  remotes?: ReadonlySet<string>,
): BfgFetchError[] {
  if (!remotes) return [...errors]
  return errors.filter((error) => error.remote === "-" || remotes.has(error.remote))
}

/**
 * 按「远端相对本地」的位置把远端分支分成两类，供清理前的新鲜度闸门使用。
 *
 * 为什么只认这两类：
 * - `ahead`（本地落后）是硬风险：清理重写本地历史后强推，会把远端上本地没有的提交整段覆盖掉。
 *   而 `--force-with-lease` 在刷新过远程之后恰好会**放行**这种覆盖（期望值=远端当前值），
 *   所以「刷新远程」必须配套这次校验，否则刷新本身反而拆掉了原来的保护。
 * - `diverged`（双方各有独有提交）只告警：上一轮 BFG 清理尚未强推时就是这个状态，
 *   硬拦会让重复清理无法进行；是否保留远端那些提交交给用户判断。
 * - `behind`（远端落后）是正常的未推送提交，`synced` 无需处理，`remote-only` 本地无同名分支、
 *   本应用不会强推它，都不参与判定。
 *
 * @param coverage 远端覆盖度（null = 读取失败，返回空：无法确认时不在 UI 层硬拦）
 * @param remotes 只关心这些远程名（本应用会强推的远程）；省略 = 不按远程过滤
 */
export function remoteFreshness(
  coverage: BfgRemoteCoverage | null,
  remotes?: ReadonlySet<string>,
): { ahead: RepoRemoteRef[], diverged: RepoRemoteRef[] } {
  const ahead: RepoRemoteRef[] = []
  const diverged: RepoRemoteRef[] = []
  if (!coverage) return { ahead, diverged }
  // 空集合表示「本应用没有会强推的远程」：远端再新也不存在被覆盖的路径
  if (remotes && remotes.size === 0) return { ahead, diverged }
  for (const ref of coverage.refs) {
    if (remotes && !remotes.has(ref.remote)) continue
    if (ref.state === "ahead") ahead.push(ref)
    else if (ref.state === "diverged") diverged.push(ref)
  }
  return { ahead, diverged }
}
