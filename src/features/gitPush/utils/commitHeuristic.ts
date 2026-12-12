// 提交信息启发式生成（纯函数）
//
// 这是 AI 不可用时的确定性兜底：没有密钥、调用失败、输出不合规都落到这里。
// 之所以从 CommitMsgGenerator 抽出来：它是唯一「不依赖网络与 git」的产出路径，
// 必须能单独单测 —— 尤其是「降级消息本身也要过提交规则」这条。
//
// 关键约束（第三轮修正的问题）：兜底消息必须是**可直接提交**的合规消息。
// 旧实现产出 `chore: foo.ts`，无中文描述、且低于默认最短字数，被自家校验判违规，
// 一键提交因此直接中止 —— 用户看到的是「生成失败」，实际是兜底消息不合规。
import type { CommitRuleConfig } from "../types/meta"
import { DEFAULT_COMMIT_RULE_CONFIG } from "../types/meta"
import { checkCommitRule } from "../commitRuleChecker"
import { NO_DIFF_COMMIT_MESSAGE } from "../types/commitMsg"

/** 补足最短字数用的中文尾句（按需追加，直到过校验或覆盖到规则上限） */
const LENGTH_PADDING = "，补充相关说明与配套调整"

/** 极端配置（最短字数接近上限）下的兜底描述：本身足够长且全是中文 */
const GENERIC_SUBJECT = "更新暂存区改动内容并补充配套调整与相关文档说明"

/**
 * 从 `git diff --stat` 输出推断一条**符合当前提交规则**的提交信息。
 *
 * @param statText `git diff --cached --stat=<width>` 的原始输出（最后一行是汇总行，会被丢弃）
 * @param config 提交规则配置（决定最短字数等阈值；缺省用默认配置）
 * @returns `type: 中文描述`；无法解析出文件时返回空串（无改动语义，调用方不回填）
 */
export function buildHeuristicCommitMessage(
  statText: string,
  config: CommitRuleConfig = DEFAULT_COMMIT_RULE_CONFIG,
): string {
  const lines = statText.split("\n").filter(Boolean)
  const files = lines.slice(0, -1).map((l) => l.split("|")[0]?.trim()).filter(Boolean)
  if (files.length === 0) { return NO_DIFF_COMMIT_MESSAGE }

  const type = inferType(files)
  const fileList = files.slice(0, 3).map((f) => f.split("/").pop() || f).join("、")
  const more = files.length > 3 ? ` 等 ${files.length} 个文件` : ""

  // 描述统一以中文动词开头：既满足「描述必须含中文」，也不会触发「首字母小写」规则
  const candidates = [
    `更新 ${fileList}${more} 相关改动`,
    `更新 ${fileList}${more} 相关改动内容`,
    GENERIC_SUBJECT,
  ]
  for (const subject of candidates) {
    const message = `${type}: ${subject}`
    if (checkCommitRule(message, config) === null) { return message }
  }

  // 用户把最短字数调到接近上限时，按规则阈值继续补足（纯中文尾句，不会破坏其他规则）
  let subject = GENERIC_SUBJECT
  const minLength = config.minSubjectLength
  while (subject.length < minLength) {
    subject += LENGTH_PADDING
  }
  return `${type}: ${subject}`
}

/** 按文件路径特征判断 conventional commit type（命中顺序即优先级，无匹配默认 chore） */
function inferType(files: string[]): string {
  const allPaths = files.join(" ").toLowerCase()
  if (files.some((f) => /\.(test|spec)\./i.test(f))) return "test"
  if (files.some((f) => /\.(css|scss|less|style)/i.test(f))) return "style"
  if (allPaths.includes("fix") || allPaths.includes("bug")) return "fix"
  if (allPaths.includes("readme") || allPaths.includes("doc")) return "docs"
  if (allPaths.includes("refactor") || allPaths.includes("rename")) return "refactor"
  if (allPaths.includes(".d.ts") || allPaths.includes("types/")) return "refactor"
  if (files.length >= 5) return "feat"
  return "chore"
}
