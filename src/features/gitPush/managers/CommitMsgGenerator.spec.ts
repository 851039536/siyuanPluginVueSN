// src/features/gitPush/managers/CommitMsgGenerator.spec.ts — AI 提交信息生成的特征测试
//
// 这些用例的作用是「锁住现有行为」，不是验收新功能：
// - 四条生成路径（暂存区常规 / 暂存区深度 / 修正常规 / 修正深度）在什么条件下调用 AI、
//   提示词里必须出现哪些段落、降级时返回什么；
// - 之所以要锁：后续重构会把四条路径收成一段共用实现、把提示词搬到纯函数模块，
//   没有这层断言就只能靠人眼比 prompt 文本，改错一处（比如漏掉「失败时仍用启发式」）
//   在类型检查里完全看不出来。
// 断言尽量只校验「关键片段」而不是整段提示词，避免无关文案调整就把测试打红。
import type { CommitRuleConfig } from "../types/meta"
import type { FileChange, WorkingTreeInfo } from "../types/storage"
import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { DEFAULT_COMMIT_RULE_CONFIG } from "../types/meta"
import { CommitMsgGenerator } from "./CommitMsgGenerator"

// callAI 与供应商配置都要被替换：前者发起网络请求，后者读宿主 settings。
const { callAIMock, getApiConfigMock } = vi.hoisted(() => ({
  callAIMock: vi.fn(),
  getApiConfigMock: vi.fn(),
}))

vi.mock("@/utils/aiApi", () => ({
  callAI: callAIMock,
  getApiConfigFromPlugin: getApiConfigMock,
}))

/** 固定一份「能过校验」的 AI 输出，避免每条用例各写一份 */
const VALID_SUBJECT = "feat: 新增导出报表为 PDF 文件的功能支持"
const VALID_DEEP = `feat: 新增导出报表为 PDF 文件的功能支持

- 新增导出按钮与格式选择
- 补充导出失败提示与重试入口
- 补充样式与文案`

/** 两文件改动的 --stat 输出（最后一行是汇总行，启发式会丢掉它） */
const STAT_TEXT = [
  " src/foo.ts  | 2 ++",
  " src/bar.vue | 3 +--",
  " 2 files changed, 3 insertions(+), 2 deletions(-)",
].join("\n")

const FULL_DIFF = [
  "diff --git a/src/foo.ts b/src/foo.ts",
  "index 1111111..2222222 100644",
  "--- a/src/foo.ts",
  "+++ b/src/foo.ts",
  "@@ -1 +1 @@",
  "-const a = 1",
  "+const a = 2",
].join("\n")

interface SetupOptions {
  /** --stat 输出（空串 = 暂存区无改动） */
  stat?: string
  stagedDiff?: string
  stagedFiles?: FileChange[]
  commitContext?: string
  commitFiles?: FileChange[]
  workingTree?: WorkingTreeInfo
  ruleConfig?: CommitRuleConfig
  /** 空串模拟「未配置 AI 密钥」 */
  apiKey?: string
}

function setup(options: SetupOptions = {}) {
  const ruleConfig = options.ruleConfig ?? { ...DEFAULT_COMMIT_RULE_CONFIG }
  const execGit = vi.fn(async (_cwd: string, args: string[]) => {
    if (args.includes("--stat=200")) return options.stat ?? ""
    return ""
  })
  const worktreeOps = {
    getStagedDiff: vi.fn(async () => options.stagedDiff ?? ""),
    getStagedFiles: vi.fn(async () => options.stagedFiles ?? []),
    getCommitDeepContext: vi.fn(async () => options.commitContext ?? ""),
    getCommitFiles: vi.fn(async () => options.commitFiles ?? []),
    getWorkingTreeStatus: vi.fn(async () => options.workingTree ?? ({
      branch: "main",
      files: [],
      stagedCount: 0,
      unstagedCount: 0,
      untrackedCount: 0,
      hasChanges: false,
    } satisfies WorkingTreeInfo)),
  }
  const storage = { getCommitRuleConfig: vi.fn(async () => ruleConfig) }

  getApiConfigMock.mockReturnValue({
    provider: "deepseek",
    model: "deepseek-v4-flash",
    apiKey: options.apiKey ?? "test-key",
    customEndpoint: "",
    enableThinking: false,
  })

  const generator = new CommitMsgGenerator(
    {} as never,
    { execGit } as never,
    worktreeOps as never,
    storage as never,
  )
  return {
    generator,
    execGit,
    worktreeOps,
    storage,
  }
}

function lastCallAI(): { prompt: string, options: Record<string, unknown> } {
  const [prompt, , options] = callAIMock.mock.calls[callAIMock.mock.calls.length - 1] as [string, unknown, Record<string, unknown>]
  return {
    prompt,
    options,
  }
}

beforeEach(() => {
  callAIMock.mockReset()
  getApiConfigMock.mockReset()
})

describe("generateCommitMessage（暂存区常规生成）", () => {
  it("暂存区无改动：不调用 AI，返回 no-diff 且不回填消息", async () => {
    const { generator, execGit } = setup({ stat: "" })
    const result = await generator.generateCommitMessage("/repo")

    expect(callAIMock).not.toHaveBeenCalled()
    expect(execGit).toHaveBeenCalledTimes(1)
    // 空串 = 不回填：占位消息会立刻被提交规则判违规，观感像「生成失败」
    expect(result).toEqual({
      message: "",
      source: "heuristic",
      fallback: "no-diff",
    })
  })

  it("未配置密钥：按 --stat 文件清单降级，不读完整 diff", async () => {
    const { generator, execGit } = setup({
      stat: STAT_TEXT,
      apiKey: "",
    })
    const result = await generator.generateCommitMessage("/repo")

    expect(callAIMock).not.toHaveBeenCalled()
    // 只有 --stat 那一次调用：Key 缺失时不应再为完整 diff 付一次 git 进程
    expect(execGit).toHaveBeenCalledTimes(1)
    expect(result).toEqual({
      message: "chore: 更新 foo.ts、bar.vue 相关改动",
      source: "heuristic",
      fallback: "no-key",
    })
  })

  it("有密钥：提示词含文件清单与 diff，AI 结果经规范化后返回 ai", async () => {
    callAIMock.mockResolvedValue(`  ${VALID_SUBJECT}。  `)
    const { generator } = setup({
      stat: STAT_TEXT,
      stagedDiff: FULL_DIFF,
    })
    const result = await generator.generateCommitMessage("/repo")

    const {
      prompt,
      options,
    } = lastCallAI()
    expect(prompt).toContain("变更文件清单（含各文件增删行数）：")
    expect(prompt).toContain(STAT_TEXT)
    expect(prompt).toContain("各文件改动内容（diff，超长文件已截断）：")
    expect(prompt).toContain(FULL_DIFF)
    expect(options.systemPrompt).toContain("只输出一行")
    expect(options.temperature).toBe(0.1)
    expect(options.maxTokens).toBe(200)
    expect(options.enableThinking).toBe(false)
    // 首尾空白与句号都被 normalize 掉，type 保持小写
    expect(result).toEqual({
      message: VALID_SUBJECT,
      source: "ai",
    })
  })

  it("AI 调用失败：api-error 降级并带 detail，消息仍来自启发式", async () => {
    callAIMock.mockRejectedValue(new Error("API请求失败: 401 Invalid API Key"))
    const { generator } = setup({
      stat: STAT_TEXT,
      stagedDiff: FULL_DIFF,
    })
    const result = await generator.generateCommitMessage("/repo")

    expect(result).toMatchObject({
      message: "chore: 更新 foo.ts、bar.vue 相关改动",
      source: "heuristic",
      fallback: "api-error",
      detail: "API请求失败: 401 Invalid API Key",
    })
  })

  it("AI 输出不合规：invalid-format 降级", async () => {
    callAIMock.mockResolvedValue("更新了一些东西")
    const { generator } = setup({
      stat: STAT_TEXT,
      stagedDiff: FULL_DIFF,
    })
    const result = await generator.generateCommitMessage("/repo")

    expect(result).toMatchObject({
      message: "chore: 更新 foo.ts、bar.vue 相关改动",
      source: "heuristic",
      fallback: "invalid-format",
    })
  })

  it("AI 把分析过程当答案吐出来：reasoning-leak 降级，散文不会被当成提交信息", async () => {
    callAIMock.mockResolvedValue("让我分析这些改动。这是一个 git push 功能的 AI 提交信息生成重构")
    const { generator } = setup({
      stat: STAT_TEXT,
      stagedDiff: FULL_DIFF,
    })
    const result = await generator.generateCommitMessage("/repo")

    // 与 invalid-format 分开：前者该重试/换模型，后者只需按规则改文案
    expect(result).toMatchObject({
      message: "chore: 更新 foo.ts、bar.vue 相关改动",
      source: "heuristic",
      fallback: "reasoning-leak",
    })
  })

  it("AI 返回非字符串（网关结构化 content）：按 invalid-format 降级而不是记成 api-error", async () => {
    callAIMock.mockResolvedValue([
      { type: "text", text: VALID_SUBJECT },
    ])
    const { generator } = setup({
      stat: STAT_TEXT,
      stagedDiff: FULL_DIFF,
    })
    const result = await generator.generateCommitMessage("/repo")

    expect(result).toMatchObject({
      source: "heuristic",
      fallback: "invalid-format",
    })
  })

  it("完整 diff 读不到：退回 --stat 继续生成，而不是谎报「无改动」", async () => {
    callAIMock.mockResolvedValue(VALID_SUBJECT)
    const { generator } = setup({
      stat: STAT_TEXT,
      // worktreeOps.getStagedDiff 失败语义就是空串（内部已记录原因）
      stagedDiff: "",
    })
    const result = await generator.generateCommitMessage("/repo")

    const { prompt } = lastCallAI()
    expect(prompt).toContain(STAT_TEXT)
    expect(result).toEqual({
      message: VALID_SUBJECT,
      source: "ai",
    })
  })
})

describe("generateCommitMessageDeep（暂存区深度生成）", () => {
  const stagedFiles: FileChange[] = [
    {
      path: "src/foo.ts",
      status: "modified",
      staged: true,
    },
    {
      path: "src/new.ts",
      status: "renamed",
      staged: true,
      oldPath: "src/old.ts",
    },
  ]

  it("有密钥：完整 diff + name-status 清单进提示词，输出多行格式", async () => {
    callAIMock.mockResolvedValue(VALID_DEEP)
    const { generator, worktreeOps } = setup({
      stat: STAT_TEXT,
      stagedDiff: FULL_DIFF,
      stagedFiles,
    })
    const result = await generator.generateCommitMessageDeep("/repo")

    expect(worktreeOps.getStagedDiff).toHaveBeenCalledWith("/repo")
    const {
      prompt,
      options,
    } = lastCallAI()
    expect(prompt).toContain("输出格式（多行）")
    expect(prompt).toContain("变更文件清单：")
    expect(prompt).toContain("- src/foo.ts（modified）")
    // 重命名要保留「旧 → 新」，否则 AI 看不出是改名而非增删
    expect(prompt).toContain("- src/old.ts → src/new.ts（renamed）")
    expect(prompt).toContain("变更统计（含各文件增删行数）：")
    expect(prompt).toContain(FULL_DIFF)
    expect(options.systemPrompt).toContain("- ")
    expect(options.temperature).toBe(0.2)
    expect(options.maxTokens).toBe(600)
    expect(result).toEqual({
      message: VALID_DEEP,
      source: "ai",
    })
  })

  it("未配置密钥：不读暂存区 diff 与文件清单，直接启发式降级", async () => {
    const { generator, worktreeOps } = setup({
      stat: STAT_TEXT,
      apiKey: "",
    })
    const result = await generator.generateCommitMessageDeep("/repo")

    expect(callAIMock).not.toHaveBeenCalled()
    expect(worktreeOps.getStagedDiff).not.toHaveBeenCalled()
    expect(worktreeOps.getStagedFiles).not.toHaveBeenCalled()
    expect(result).toMatchObject({
      message: "chore: 更新 foo.ts、bar.vue 相关改动",
      source: "heuristic",
      fallback: "no-key",
    })
  })

  it("AI 调用失败：api-error 降级并带 detail", async () => {
    callAIMock.mockRejectedValue(new Error("AI 请求超时，请检查网络或稍后重试"))
    const { generator } = setup({
      stat: STAT_TEXT,
      stagedDiff: FULL_DIFF,
      stagedFiles,
    })
    const result = await generator.generateCommitMessageDeep("/repo")

    expect(result).toMatchObject({
      source: "heuristic",
      fallback: "api-error",
      detail: "AI 请求超时，请检查网络或稍后重试",
    })
  })
})

describe("generateCommitFix（修正常规）", () => {
  const currentMessage = "更新了登录接口相关逻辑"

  it("未配置密钥：用启发式修正原信息，不读提交 diff", async () => {
    const { generator, worktreeOps } = setup({ apiKey: "" })
    const result = await generator.generateCommitFix("/repo", "abc1234", currentMessage)

    expect(callAIMock).not.toHaveBeenCalled()
    expect(worktreeOps.getCommitDeepContext).not.toHaveBeenCalled()
    expect(result).toEqual({
      message: "chore: 更新了登录接口相关逻辑",
      source: "heuristic",
      fallback: "no-key",
    })
  })

  it("取不到提交 diff：no-diff 降级但保留启发式修正结果", async () => {
    const { generator } = setup({ commitContext: "" })
    const result = await generator.generateCommitFix("/repo", "abc1234", currentMessage)

    expect(callAIMock).not.toHaveBeenCalled()
    expect(result).toEqual({
      message: "chore: 更新了登录接口相关逻辑",
      source: "heuristic",
      fallback: "no-diff",
    })
  })

  it("有密钥：提示词含原提交信息、文件清单与完整 diff，单行约束", async () => {
    callAIMock.mockResolvedValue(VALID_SUBJECT)
    const { generator, worktreeOps } = setup({
      commitContext: `${FULL_DIFF}\n`,
      commitFiles: [{
        path: "src/foo.ts",
        status: "modified",
        staged: false,
      }],
    })
    const result = await generator.generateCommitFix("/repo", "abc1234", currentMessage)

    expect(worktreeOps.getCommitDeepContext).toHaveBeenCalledWith("/repo", "abc1234", 10000)
    const {
      prompt,
      options,
    } = lastCallAI()
    expect(prompt).toContain("输出格式：只输出一行")
    expect(prompt).toContain(`原提交信息：${currentMessage}`)
    expect(prompt).toContain("- src/foo.ts（modified）")
    expect(prompt).toContain("完整改动内容（diff）：")
    expect(options.maxTokens).toBe(100)
    expect(options.temperature).toBe(0.1)
    expect(result).toEqual({
      message: VALID_SUBJECT,
      source: "ai",
    })
  })
  it("AI 返回分析过程：reasoning-leak 降级，启发式修正结果仍可直接提交", async () => {
    callAIMock.mockResolvedValue("让我分析这次提交。首先看 diff，然后总结改动要点")
    const { generator } = setup({
      commitContext: FULL_DIFF,
      commitFiles: [],
    })
    const result = await generator.generateCommitFix("/repo", "abc1234", currentMessage)

    expect(result).toMatchObject({
      message: "chore: 更新了登录接口相关逻辑",
      source: "heuristic",
      fallback: "reasoning-leak",
    })
  })
})

describe("deepAnalyzeCommitFix（修正深度分析）", () => {
  it("有密钥：多行提示词 + 完整 diff，返回标题行与要点", async () => {
    callAIMock.mockResolvedValue(VALID_DEEP)
    const { generator } = setup({
      commitContext: FULL_DIFF,
      commitFiles: [],
    })
    const result = await generator.deepAnalyzeCommitFix("/repo", "abc1234", "更新了登录接口相关逻辑")

    const {
      prompt,
      options,
    } = lastCallAI()
    expect(prompt).toContain("输出格式（多行）")
    expect(prompt).toContain("原提交信息：更新了登录接口相关逻辑")
    expect(prompt).toContain(FULL_DIFF)
    expect(options.maxTokens).toBe(600)
    expect(options.temperature).toBe(0.2)
    expect(result).toEqual({
      message: VALID_DEEP,
      source: "ai",
    })
  })

  it("有密钥但取不到 diff：no-diff 降级", async () => {
    const { generator } = setup({ commitContext: "" })
    const result = await generator.deepAnalyzeCommitFix("/repo", "abc1234", "更新了登录接口相关逻辑")

    expect(callAIMock).not.toHaveBeenCalled()
    expect(result).toMatchObject({
      source: "heuristic",
      fallback: "no-diff",
    })
  })
})
