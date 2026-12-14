// 提交信息提示词构造（纯函数，单一真源）
//
// 提示词原先直接内联在 CommitMsgGenerator 的四个方法里：改一处措辞要翻 400 行，且没法单测
// 「提示词里到底有没有带上规则描述 / 原提交信息 / 文件清单」。抽出来后：
// - 文本与迁移前逐字一致（行为不变，由 CommitMsgGenerator.spec 的片段断言兜底）；
// - 规则描述统一来自 buildCommitRulePrompt（与生成后校验同一口径）；
// - 输出规格（systemPrompt / temperature / maxTokens）与提示词放在一起，
//   避免「正文要求多行、systemPrompt 要求单行」这类两处各改一半的漂移。
import type { AiCallOptions } from "@/utils/aiApi"
import type { CommitRuleConfig } from "../types/meta"
import { buildCommitRulePrompt } from "../commitRuleChecker"

/** 一条 AI 请求的提示词与采样参数（供应商配置由调用方另行提供） */
export interface CommitPrompt {
  prompt: string
  options: AiCallOptions
}

/** 单行提交信息的输出约束（常规生成与常规修正共用） */
// 「第一个字符就是 type」把「不许先写一句自述」变成可执行约束：模型回
// 「让我分析这些改动。…」这类散文时（见 commitRuleChecker 顶部说明），这句是它最容易遵守的一条。
const SYSTEM_PROMPT_SINGLE_LINE = "输出要求：只输出一行 conventional commit 格式的提交信息，第一个字符就是 type。禁止输出解释、分析、思考过程或任何额外文字，不得以「让我分析」「首先」「We need」等自述开头。"

/** 多行（标题 + 要点）的输出约束（深度生成与深度修正共用） */
const SYSTEM_PROMPT_MULTI_LINE = "输出要求：第一行输出 conventional commit 格式的提交标题，空一行后输出 \"- \" 开头的中文改动要点列表。禁止输出解释、分析、思考过程、Markdown 代码块或任何额外内容，标题行不得以「让我分析」「首先」「We need」等自述开头。"

/** 暂存区常规生成：只喂 --stat 文件清单 + 分块 diff，要求单行 */
export function buildStagedCommitPrompt(input: {
  ruleConfig: CommitRuleConfig
  statText: string
  diffContext: string
}): CommitPrompt {
  const { ruleConfig, statText, diffContext } = input
  return {
    prompt: `请基于以下 Git 暂存区的实际改动，分析本次提交做了什么，生成一条最贴合实际改动的中文 conventional commit 信息。
输出格式：只输出一行，格式为 type(scope): 中文描述（${buildCommitRulePrompt(ruleConfig)}）
要求：
1. type 必须综合所有文件的改动判断，反映本次改动的主体性质，不要只依据单个文件
2. 描述概括本次提交的主要改动意图，涉及多个文件时提炼共同目的，不要罗列文件名
3. 只输出一行提交信息，不要输出分析、解释、Markdown 或任何别的内容

示例：refactor: 重构用户服务模块为策略模式提升扩展性
示例：fix: 修复订单列表分页加载时的空指针异常
示例：feat: 新增导出报表为 PDF 文件的功能支持

变更文件清单（含各文件增删行数）：
${statText}

各文件改动内容（diff，超长文件已截断）：
${diffContext}`,
    options: {
      systemPrompt: SYSTEM_PROMPT_SINGLE_LINE,
      temperature: 0.1,
      maxTokens: 200,
      enableThinking: false,
    },
  }
}

/** 暂存区深度生成：额外带 name-status 清单（含重命名来源），要求标题 + 3~6 条要点 */
export function buildStagedCommitPromptDeep(input: {
  ruleConfig: CommitRuleConfig
  statText: string
  diffContext: string
  /** name-status 清单段（空串表示无文件清单可用，直接省略该段） */
  fileListSection: string
}): CommitPrompt {
  const { ruleConfig, statText, diffContext, fileListSection } = input
  return {
    prompt: `请基于以下 Git 暂存区的实际改动内容（diff），深度分析本次提交做了什么，生成一条最贴合实际改动的中文 conventional commit 信息。
输出格式（多行）：
1. 第一行为标题行：type(scope): 中文描述（${buildCommitRulePrompt(ruleConfig)}）
2. 标题行必须空一行后，再输出 3~6 条改动要点，每条以 "- " 开头，概括本次提交的主要改动维度（如新增功能、修复问题、补充文案与样式、优化逻辑等）
3. type 必须综合所有文件的改动判断，反映本次改动的主体性质，不要只依据单个文件
4. 全部使用中文；要点仅用纯文本加 "- " 前缀，不要使用其他 Markdown 语法
5. 只输出上述格式的提交信息本身，不要输出分析过程、解释或任何其他内容

示例：
feat: 实现工作区变更的深度提交信息生成，包含：

- 暂存区 diff 按文件分块送入 AI 分析实际改动
- 新增深度生成入口，输出标题行与改动要点
- 补充多语言文案与文档说明

${fileListSection}变更统计（含各文件增删行数）：
${statText}

各文件改动内容（diff，超长文件已截断）：
${diffContext}`,
    options: {
      systemPrompt: SYSTEM_PROMPT_MULTI_LINE,
      temperature: 0.2,
      maxTokens: 600,
      enableThinking: false,
    },
  }
}

/** 修正常规：以原提交信息为参考、以 diff 为准，要求单行 */
export function buildCommitFixPrompt(input: {
  ruleConfig: CommitRuleConfig
  currentMessage: string
  diffContext: string
  fileListSection: string
}): CommitPrompt {
  const { ruleConfig, currentMessage, diffContext, fileListSection } = input
  return {
    prompt: `请基于以下某次 Git 提交的完整改动内容（diff），分析这次提交实际做了什么，生成一条最贴合实际改动的修正提交信息。
输出格式：只输出一行，格式为 type(scope): 中文描述（${buildCommitRulePrompt(ruleConfig)}）
要求：
1. 描述部分使用中文，概括本次提交的主要改动
2. 原提交信息仅供参考（可能不准确），以 diff 实际改动为准
3. 不要输出解释、分析、Markdown 或任何别的内容

示例：fix: 修复订单列表分页加载时的空指针异常

${fileListSection}原提交信息：${currentMessage}

完整改动内容（diff）：
${diffContext}`,
    options: {
      systemPrompt: SYSTEM_PROMPT_SINGLE_LINE,
      temperature: 0.1,
      maxTokens: 100,
      enableThinking: false,
    },
  }
}

/** 修正深度分析：以原提交信息为参考、以 diff 为准，要求标题 + 要点 */
export function buildCommitFixPromptDeep(input: {
  ruleConfig: CommitRuleConfig
  currentMessage: string
  diffContext: string
  fileListSection: string
}): CommitPrompt {
  const { ruleConfig, currentMessage, diffContext, fileListSection } = input
  return {
    prompt: `请基于以下某次 Git 提交的完整改动内容（diff），深度分析这次提交实际做了什么，生成一条最贴合实际改动的修正提交信息。
输出格式（多行）：
1. 第一行为标题行：type(scope): 中文描述（${buildCommitRulePrompt(ruleConfig)}）
2. 标题行必须空一行后，再输出 3~6 条改动要点，每条以 "- " 开头，概括本次提交的主要改动维度（如新增功能、修复问题、补充文案与样式、优化逻辑等）
3. 全部使用中文；要点仅用纯文本加 "- " 前缀，不要使用其他 Markdown 语法
4. 原提交信息仅供参考（可能不准确），以 diff 实际改动为准
5. 只输出上述格式的提交信息本身，不要输出分析过程、解释或任何其他内容

示例：
feat: 实现提交规则违规的批量修正功能，包含：

- 违规列表新增全选/批量修正入口与多选交互
- 新增批量修正弹窗，支持 AI 批量生成、逐条保存与进度展示
- 补充多语言文案与样式文件

${fileListSection}原提交信息：${currentMessage}

完整改动内容（diff）：
${diffContext}`,
    options: {
      systemPrompt: SYSTEM_PROMPT_MULTI_LINE,
      temperature: 0.2,
      maxTokens: 600,
      enableThinking: false,
    },
  }
}
