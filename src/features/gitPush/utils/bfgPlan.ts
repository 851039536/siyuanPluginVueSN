// 清理计划 → BFG 命令行参数（纯函数）
//
// 为什么单独成文件：参数拼装是「计划字段」与「BFG 实际收到什么」之间唯一的契约，
// 也是最容易被 UI 改动悄悄破坏的地方（例如目录名大小写）。独立出来才能用纯单测锁住。
import type { BfgCleanPlan } from "../types/meta"

/**
 * 依据清理计划组装 bfg 命令行参数。
 *
 * 多 glob 合并为单值 `{g1,g2}`：BFG 的 file/folder matcher 是单值 glob 语义，
 * 花括号逗号列表是 BFG 作者给出的多值写法（单个 `{x}` 同样有效）。
 *
 * 大小写：`--delete-files` / `--delete-folders` 都区分大小写（BFG 1.15 实测），
 * 调用方必须传入与仓库一致的写法；这里不做任何大小写归一。
 *
 * @param plan 清理计划（阈值 / 文件 glob / 目录 glob / 替换规则）
 * @param replaceRulesFile `--replace-text` 的临时文件路径（仅 plan.replaceRules 非空时需要）
 * @returns 不含 jar/仓库路径的 bfg 参数列表
 */
export function buildBfgArgs(plan: BfgCleanPlan, replaceRulesFile?: string): string[] {
  const args: string[] = []
  if (plan.stripBiggerThanMb > 0) args.push("--strip-blobs-bigger-than", `${plan.stripBiggerThanMb}M`)
  if (plan.deleteFileGlobs.length > 0) args.push("--delete-files", `{${plan.deleteFileGlobs.join(",")}}`)
  if (plan.deleteFolderGlobs.length > 0) args.push("--delete-folders", `{${plan.deleteFolderGlobs.join(",")}}`)
  if (plan.replaceRules.length > 0 && replaceRulesFile) args.push("--replace-text", replaceRulesFile)
  return args
}
