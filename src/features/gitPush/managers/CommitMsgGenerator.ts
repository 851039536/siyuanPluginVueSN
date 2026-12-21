// AI 提交信息与 stash 描述生成（含启发式降级）
//
// 四个生成入口（暂存区常规 / 暂存区深度 / 修正常规 / 修正深度）只差「取什么上下文」与
// 「用哪套提示词、多长的 token 上限」，其余（Key 短路、读规则、调 AI、规范化、降级、
// 日志）完全同构，统一收敛到 runAiCommitMsg，避免四份实现各自漂移 —— 历史上就出现过
// 「一处补了 detail、另一处仍压成同一句话」的不一致。
//
// 本类只负责编排与取数：提示词在 utils/commitPrompt，启发式在 utils/commitHeuristic，
// 输出规范化在 commitRuleChecker，三者都是可单测的纯函数。
import type { Plugin } from "siyuan"
import type { AiApiConfig, AiCallOptions } from "@/utils/aiApi"
import type { CommitRuleConfig } from "../types/meta"
import type { CommitMsgResult } from "../types/commitMsg"
import type { CommitTemplate, FileChange, GitPushStorage } from "../types/storage"
import { callAI, getApiConfigFromPlugin } from "@/utils/aiApi"
import { getErrorMessage } from "@/utils/stringUtils"
import { fixCommitMessageHeuristically, looksLikeAiReasoning, normalizeCommitMessageFormat } from "../commitRuleChecker"
import { NO_DIFF_COMMIT_MESSAGE } from "../types/commitMsg"
import { buildDiffContext } from "../utils"
import { saveStrict } from "../utils/strictSave"
import {
  buildCommitFixPrompt,
  buildCommitFixPromptDeep,
  buildStagedCommitPrompt,
  buildStagedCommitPromptDeep,
} from "../utils/commitPrompt"
import { buildHeuristicCommitMessage } from "../utils/commitHeuristic"
import { buildWorktreeDiffArgs } from "../utils/gitDiffArgs"
import type { GitExecutor } from "./GitExecutor"
import type { WorktreeOps } from "./WorktreeOps"

export type { CommitAiFallbackReason, CommitMsgResult } from "../types/commitMsg"

/** 单条 AI 请求的完整入参（规则配置随请求走，规范化与提示词同源，不再各读一次） */
interface AiCommitRequest {
  prompt: string
  options: AiCallOptions
  aiConfig: AiApiConfig
  ruleConfig: CommitRuleConfig
}

/**
 * 一次生成尝试的前置结果：
 * - no-diff：没有可分析的改动（不是故障）
 * - no-key：未配置密钥，直接给启发式消息
 * - ai：上下文齐备，可以调用
 */
type LoadOutcome =
  | { kind: "no-diff", message: string }
  | { kind: "no-key", message: string }
  | { kind: "ai", heuristic: string, request: AiCommitRequest }

/** 日志里只需前 N 字摘要（AI 输出与错误各一处，避免整段响应/提示词撑爆控制台） */
function snippet(text: string, max = 200): string {
  return text.length > max ? text.slice(0, max) : text
}

export class CommitMsgGenerator {
  private plugin: Plugin
  private executor: GitExecutor
  private worktreeOps: WorktreeOps
  private storage: GitPushStorage

  constructor(plugin: Plugin, executor: GitExecutor, worktreeOps: WorktreeOps, storage: GitPushStorage) {
    this.plugin = plugin
    this.executor = executor
    this.worktreeOps = worktreeOps
    this.storage = storage
  }

  /** 读取用户配置的提交规则（统一走 storage 入口；prompt 与生成后校验共用同一口径） */
  private async getRuleConfig(): Promise<CommitRuleConfig> {
    return this.storage.getCommitRuleConfig()
  }

  /** 当前 AI 供应商配置（未配置 Key 时调用方据此短路；集中一处取，避免各调用点重复拼前置） */
  private getAiConfig(): AiApiConfig {
    return getApiConfigFromPlugin(this.plugin)
  }

  /**
   * 四个生成入口的共用骨架：取前置 → （no-diff / no-key 短路）→ 调 AI →
   * 确定性规范化 → 按原因降级。任何分支都返回结构化结果、不抛错。
   *
   * @param label 场景名，只用于日志（"提交信息生成" / "深度提交信息生成" …）
   * @param placeholder 读取改动失败时回填的占位消息（无改动语义）
   * @param load 读取前置上下文；抛错按「取不到改动」处理并记录真实原因
   */
  private async runAiCommitMsg(options: {
    label: string
    placeholder: string
    load: () => Promise<LoadOutcome>
  }): Promise<CommitMsgResult> {
    let outcome: LoadOutcome
    try {
      outcome = await options.load()
    } catch (e: unknown) {
      // 旧实现这里是裸 catch：git 取数失败被压成「暂存区没有改动」，用户与日志都看不到真因
      console.warn(`[gitPush] AI ${options.label}读取改动失败，按无改动处理:`, getErrorMessage(e))
      return {
        message: options.placeholder,
        source: "heuristic",
        fallback: "no-diff",
      }
    }

    if (outcome.kind === "no-diff") {
      return {
        message: outcome.message,
        source: "heuristic",
        fallback: "no-diff",
      }
    }
    if (outcome.kind === "no-key") {
      return {
        message: outcome.message,
        source: "heuristic",
        fallback: "no-key",
      }
    }

    try {
      const result = await callAI(outcome.request.prompt, outcome.request.aiConfig, outcome.request.options)
      // 兼容网关返回结构化 content（数组/对象）：非字符串一律按「输出不合规」降级，
      // 而不是让 result.trim 抛 TypeError 被记成 api-error（那会把用户引向排查网络）
      const trimmed = typeof result === "string" ? result.trim() : ""
      // AI 输出先做确定性规范化（type 小写、scope 规范化、去句号、补空行），规范化后仍违规才降级启发式
      const normalized = normalizeCommitMessageFormat(trimmed, outcome.request.ruleConfig)
      if (normalized) {
        return {
          message: normalized,
          source: "ai",
        }
      }
      // 「模型把分析过程当答案吐出来」与「输出格式不规范」要分开报：前者该重试/换模型，
      // 后者只需按规则改文案。判定与校验同源（looksLikeAiReasoning → checkCommitRule 的 reasoningLeak），
      // 所以这里的 fallback 与用户看到的违规原因不会互相打脸。
      const leaked = looksLikeAiReasoning(trimmed, outcome.request.ruleConfig)
      console.warn(`[gitPush] AI ${options.label}未返回有效提交格式，降级启发式:`, snippet(trimmed, 80))
      return {
        message: outcome.heuristic,
        source: "heuristic",
        fallback: leaked ? "reasoning-leak" : "invalid-format",
      }
    } catch (e: unknown) {
      console.error(`[gitPush] AI ${options.label}失败:`, e)
      return {
        message: outcome.heuristic,
        source: "heuristic",
        fallback: "api-error",
        detail: snippet(getErrorMessage(e)),
      }
    }
  }

  /** 暂存区变更的文件清单（--stat=200 拓宽输出宽度，避免长路径被中间省略导致清单不完整） */
  private readStagedStat(projectPath: string): Promise<string> {
    return this.executor.execGit(projectPath, buildWorktreeDiffArgs({
      staged: true,
      statWidth: 200,
    }))
  }

  /**
   * 根据暂存区差异自动生成提交信息（单行）
   *
   * @param projectPath 项目绝对路径
   * @returns 生成结果；AI 不可用时降级为启发式，**永不抛错**
   */
  async generateCommitMessage(projectPath: string): Promise<CommitMsgResult> {
    return this.runAiCommitMsg({
      label: "提交信息生成",
      placeholder: NO_DIFF_COMMIT_MESSAGE,
      load: async () => {
        const statText = await this.readStagedStat(projectPath)
        if (!statText) {
          return {
            kind: "no-diff",
            message: NO_DIFF_COMMIT_MESSAGE,
          }
        }

        const ruleConfig = await this.getRuleConfig()
        const heuristic = buildHeuristicCommitMessage(statText, ruleConfig)
        const aiConfig = this.getAiConfig()
        if (!aiConfig.apiKey) {
          return {
            kind: "no-key",
            message: heuristic,
          }
        }

        // 完整 diff 是补充信息：读不到（超 maxBuffer / git 报错）时退回 --stat 继续生成。
        // 旧实现把这种情况整体判成「无改动」，用户看到的是「暂存区没有改动」这句假话。
        const fullDiff = await this.worktreeOps.getStagedDiff(projectPath)
        const diffContext = fullDiff ? buildDiffContext(fullDiff, ruleConfig.diffContextBudget) : statText

        return {
          kind: "ai",
          heuristic,
          request: {
            ...buildStagedCommitPrompt({
              ruleConfig,
              statText,
              diffContext,
            }),
            aiConfig,
            ruleConfig,
          },
        }
      },
    })
  }

  /**
   * 深度生成提交信息：读取暂存区完整 diff，让 AI 理解实际改动后输出「标题行 + 改动要点」多行信息。
   * 与 generateCommitMessage 的差异仅在上下文与输出格式（对照 deepAnalyzeCommitFix 之于 generateCommitFix）：
   * - 上下文：按文件分块分配 diffContextBudget（大文件按 hunk 均匀采样），而非仅 --stat 摘要
   * - 输出：标题行 + 空行 + 3~6 条 "- " 中文要点，便于直接提交多改动维度的内容
   * 无 API Key / AI 失败 / 输出不合规时降级启发式单行（与普通生成同源，不返回空串）。
   *
   * @param projectPath 项目绝对路径
   * @returns 生成结果；失败一律降级，**永不抛错**
   */
  async generateCommitMessageDeep(projectPath: string): Promise<CommitMsgResult> {
    return this.runAiCommitMsg({
      label: "深度提交信息生成",
      placeholder: NO_DIFF_COMMIT_MESSAGE,
      load: async () => {
        const statText = await this.readStagedStat(projectPath)
        if (!statText) {
          return {
            kind: "no-diff",
            message: NO_DIFF_COMMIT_MESSAGE,
          }
        }

        const aiConfig = this.getAiConfig()
        const ruleConfig = await this.getRuleConfig()
        const heuristic = buildHeuristicCommitMessage(statText, ruleConfig)
        if (!aiConfig.apiKey) {
          return {
            kind: "no-key",
            message: heuristic,
          }
        }

        const fullDiff = await this.worktreeOps.getStagedDiff(projectPath)
        const diffContext = fullDiff ? buildDiffContext(fullDiff, ruleConfig.diffContextBudget) : statText
        const fileListSection = this.buildCommitFileListSection(await this.worktreeOps.getStagedFiles(projectPath))

        return {
          kind: "ai",
          heuristic,
          request: {
            ...buildStagedCommitPromptDeep({
              ruleConfig,
              statText,
              diffContext,
              fileListSection,
            }),
            aiConfig,
            ruleConfig,
          },
        }
      },
    })
  }

  /** 构建提交/修正场景的变更文件清单段（name-status 列表，diff 因配额省略时兜底文件维度信息），空清单返回空串 */
  private buildCommitFileListSection(files: FileChange[]): string {
    if (files.length === 0) { return "" }
    const lines = files.map((f) => {
      const path = f.oldPath ? `${f.oldPath} → ${f.path}` : f.path
      // 状态写机器可读 id（提示词不参与 i18n，避免依赖展示层元数据）
      return `- ${path}（${f.status}）`
    })
    return `变更文件清单：\n${lines.join("\n")}\n\n`
  }

  /**
   * 根据原提交信息 + 完整 diff 实际改动，生成符合提交规则的单行修正提交信息（降级启发式）
   *
   * @param projectPath 项目绝对路径
   * @param hash 目标提交
   * @param currentMessage 原提交信息（AI 不可用时按启发式修正它）
   * @returns 生成结果；取不到 diff 时退化为对原信息的确定性修正
   */
  async generateCommitFix(projectPath: string, hash: string, currentMessage: string): Promise<CommitMsgResult> {
    return this.runAiCommitMsg({
      label: "提交信息修正",
      placeholder: NO_DIFF_COMMIT_MESSAGE,
      load: async () => {
        const aiConfig = this.getAiConfig()
        const ruleConfig = await this.getRuleConfig()
        const heuristic = fixCommitMessageHeuristically(currentMessage, ruleConfig)
        if (!aiConfig.apiKey) {
          return {
            kind: "no-key",
            message: heuristic,
          }
        }

        // 与深度分析同源：读取完整 diff 理解实际改动，仅输出格式不同（单行 vs 多行）；diff 按文件分块分配预算
        const diffContext = await this.worktreeOps.getCommitDeepContext(projectPath, hash, ruleConfig.diffContextBudget)
        if (!diffContext) {
          return {
            kind: "no-diff",
            message: heuristic,
          }
        }
        const fileListSection = this.buildCommitFileListSection(await this.worktreeOps.getCommitFiles(projectPath, hash))

        return {
          kind: "ai",
          heuristic,
          request: {
            ...buildCommitFixPrompt({
              ruleConfig,
              currentMessage,
              diffContext,
              fileListSection,
            }),
            aiConfig,
            ruleConfig,
          },
        }
      },
    })
  }

  /**
   * 深度分析修正：基于完整 diff 补丁让 AI 理解实际改动，生成贴合改动的修正提交信息（降级启发式）
   *
   * @param projectPath 项目绝对路径
   * @param hash 目标提交
   * @param currentMessage 原提交信息（AI 不可用时按启发式修正它）
   * @returns 标题行 + 要点；失败时退化为对原信息的确定性修正
   */
  async deepAnalyzeCommitFix(projectPath: string, hash: string, currentMessage: string): Promise<CommitMsgResult> {
    return this.runAiCommitMsg({
      label: "深度提交信息修正",
      placeholder: NO_DIFF_COMMIT_MESSAGE,
      load: async () => {
        const aiConfig = this.getAiConfig()
        const ruleConfig = await this.getRuleConfig()
        const heuristic = fixCommitMessageHeuristically(currentMessage, ruleConfig)
        if (!aiConfig.apiKey) {
          return {
            kind: "no-key",
            message: heuristic,
          }
        }

        const diffContext = await this.worktreeOps.getCommitDeepContext(projectPath, hash, ruleConfig.diffContextBudget)
        if (!diffContext) {
          return {
            kind: "no-diff",
            message: heuristic,
          }
        }
        const fileListSection = this.buildCommitFileListSection(await this.worktreeOps.getCommitFiles(projectPath, hash))

        return {
          kind: "ai",
          heuristic,
          request: {
            ...buildCommitFixPromptDeep({
              ruleConfig,
              currentMessage,
              diffContext,
              fileListSection,
            }),
            aiConfig,
            ruleConfig,
          },
        }
      },
    })
  }

  /** AI 生成 stash 描述（失败静默回退文件名摘要：这条路径不阻塞保存） */
  async generateStashDescription(projectPath: string): Promise<string> {
    const wt = await this.worktreeOps.getWorkingTreeStatus(projectPath)
    if (!wt.hasChanges) return ""
    const names = wt.files.slice(0, 8).map((f) => f.path.split("/").pop() || f.path).join("、")
    const more = wt.files.length > 8 ? `等${wt.files.length}个文件` : ""
    const desc = `${wt.files.length}个文件: ${names}${more}`

    const aiConfig = this.getAiConfig()
    if (!aiConfig.apiKey) {
      return desc
    }

    try {
      const result = await callAI(
        `根据以下 git 工作区变更的文件，推断改动意图，生成一条不超过 12 个字的简短描述。只返回描述本身，不要解释。\n示例：README.md → "更新README文档"；index.ts+types.ts → "重构类型定义"；App.vue+style.css → "调整页面布局和样式"；package.json → "更新依赖配置"\n变更文件：${names}${more}`,
        aiConfig,
        { temperature: 0.5, maxTokens: 40 },
      )
      const t = typeof result === "string" ? result.trim() : ""
      return t.length > 0 ? t : desc
    } catch (e: unknown) {
      // 降级是预期路径（只影响描述质量），但要留下可查线索：否则「生成不出描述」永远查不到原因
      console.warn("[gitPush] AI stash 描述生成失败，回退文件名摘要:", getErrorMessage(e))
      return desc
    }
  }

  // ── 提交信息模板 ──

  async getCommitTemplates(): Promise<CommitTemplate[]> {
    return this.storage.commitTemplates.loadOrDefault()
  }

  async saveCommitTemplates(templates: CommitTemplate[]): Promise<void> {
    await saveStrict(this.storage.commitTemplates, templates, "git-push-commit-templates")
  }
}
