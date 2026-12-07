// 仓库清理共享常量：大文件阈值档位 + BFG 五步工作流定义
//
// 为什么独立成文件：阈值档位原先在工具栏与清理向导各写一份 `[1,5,10,50,100]`，
// 五步流程的 key 在 RepoCleanOps 的 `RepoCleanStep` 与向导的 `STEPS` 各写一份，
// 靠注释约束「改一边记得改另一边」。收敛到一处后，新增档位/步骤只改这里。
// 本文件只放常量与类型，不 import 任何运行时模块，Ops 侧可以安全地 `import type`。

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
 * BFG `--delete-files` 无法安全表达的文件名原因：
 * "empty" = 空路径；"glob-meta" = 文件名含 glob 元字符；"separator" = 含 `{}` 或逗号。
 */
export type BlobGlobRejectReason = "empty" | "glob-meta" | "separator"

/**
 * BFG 按名匹配使用的是 glob 语法，字面文件名里的 `* ? [ ] \` 会被当成通配符。
 * 不拒绝它们就可能「删错文件」或「明明选了却没删」——比直接禁用危险得多。
 */
const BFG_GLOB_META_RE = /[*?[\]\\]/
/** 会破坏 BFG 多值合并 `{a,b}` 或本应用逗号拆分的字符（含全角逗号） */
const BFG_GLOB_SEPARATOR_RE = /[{},，]/

/** 批量删除计划上限（Top N 默认 50，这里只防手改/未来扩容把命令行撑爆） */
export const BFG_DELETE_GLOB_LIMIT = 200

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
