// 仓库清理共享常量：大文件阈值档位 + BFG 五步工作流定义
//
// 为什么独立成文件：阈值档位原先在工具栏与清理向导各写一份 `[1,5,10,50,100]`，
// 五步流程的 key 在 RepoCleanOps 的 `RepoCleanStep` 与向导的 `STEPS` 各写一份，
// 靠注释约束「改一边记得改另一边」。收敛到一处后，新增档位/步骤只改这里。
// 本文件只放常量与类型，不 import 任何运行时模块，Ops 侧可以安全地 `import type`。

/** 大文件阈值档位（MB）：工具栏下拉与清理向导共用 */
export const REPO_CLEAN_THRESHOLD_MB = [1, 5, 10, 50, 100] as const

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

/** 单个步骤定义 */
export type RepoCleanStepDef = typeof REPO_CLEAN_STEPS[number]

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
 * 取 BFG `--delete-files` 用的文件名（BFG 按名字匹配，不是完整路径）。
 *
 * 含 `{ }` 或逗号会破坏 BFG 的花括号合并语法（`{a,b}`），这类文件名返回 null，
 * 调用方据此禁用它进入批量清理。git 路径分隔符恒为 `/`，不按 Windows 的 `\` 切。
 */
export function blobDeleteGlob(path: string): string | null {
  if (!path) return null
  const slash = path.lastIndexOf("/")
  const name = slash >= 0 ? path.slice(slash + 1) : path
  if (!name || /[{},]/.test(name)) return null
  return name
}
