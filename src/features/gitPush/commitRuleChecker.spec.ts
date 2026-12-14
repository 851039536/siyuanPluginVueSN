// gitPush 提交规则纯函数单元测试
//
// 重点钉死"AI 生成 → 规则校验"这条链路的一致性：
// 1) prompt 必须覆盖校验中会判违规的规则（尤其默认开启的"首字母大写"，历史上被漏下发）；
// 2) 规范化必须按当前规则开关处理 scope（关闭时不得把中文 scope 改写成 "----"）；
// 3) AI 常见的包裹/换行/空行细节应被确定性修复，而不是整条丢弃。
import { describe, expect, it } from "vitest"
import {
  analyzeCommitRuleCompliance,
  buildCommitRulePrompt,
  checkCommitRule,
  fixCommitMessageHeuristically,
  looksLikeAiReasoning,
  normalizeCommitMessageFormat,
} from "./commitRuleChecker"
import { DEFAULT_COMMIT_RULE_CONFIG } from "./types/meta"

const DEFAULT = { ...DEFAULT_COMMIT_RULE_CONFIG }

describe("buildCommitRulePrompt", () => {
  it("默认配置下发最短字数、首字母大写、正文行长规则", () => {
    const prompt = buildCommitRulePrompt(DEFAULT)
    expect(prompt).toContain("描述不少于 10 个字")
    expect(prompt).toContain("不要以小写英文字母开头")
    expect(prompt).toContain("每行不超过 72 个字符")
    // scope 格式校验默认关闭，不应下发字符集约束
    expect(prompt).not.toContain("scope（可选）")
  })

  it("开关关闭的规则不下发，开启的规则下发", () => {
    const prompt = buildCommitRulePrompt({
      ...DEFAULT,
      requireCapitalizedSubject: false,
      scopeFormatEnabled: true,
      bodyLineLimitEnabled: false,
      detectReasoningLeak: false,
    })
    expect(prompt).not.toContain("不要以小写英文字母开头")
    expect(prompt).toContain("scope（可选）")
    expect(prompt).not.toContain("每行不超过")
    expect(prompt).not.toContain("禁止输出分析、思考或推理过程")
  })

  it("默认下发「禁止输出分析过程」的形状约束", () => {
    expect(buildCommitRulePrompt(DEFAULT)).toContain("禁止输出分析、思考或推理过程")
  })

  it("下发用户配置的最短字数而非默认值", () => {
    expect(buildCommitRulePrompt({ ...DEFAULT, minSubjectLength: 20 })).toContain("描述不少于 20 个字")
  })
})

describe("normalizeCommitMessageFormat", () => {
  it("首字母大写规则开启时修正小写英文开头（校验口径与 prompt 同步）", () => {
    const out = normalizeCommitMessageFormat("feat: update README 说明文档", DEFAULT)
    expect(out).toBe("feat: Update README 说明文档")
    expect(checkCommitRule(out, DEFAULT)).toBeNull()
  })

  it("首字母大写规则关闭时保留原描述", () => {
    const config = { ...DEFAULT, requireCapitalizedSubject: false }
    expect(normalizeCommitMessageFormat("feat: update README 说明文档", config))
      .toBe("feat: update README 说明文档")
  })

  it("scope 格式规则关闭时保留原 scope（不得改写成短横线）", () => {
    const out = normalizeCommitMessageFormat("feat(用户模块): 修复登录接口异常问题", DEFAULT)
    expect(out).toBe("feat(用户模块): 修复登录接口异常问题")
    expect(checkCommitRule(out, DEFAULT)).toBeNull()
  })

  it("scope 格式规则开启时规范化为小写连字符", () => {
    const config = { ...DEFAULT, scopeFormatEnabled: true }
    const out = normalizeCommitMessageFormat("feat(User_Module): 修复登录接口异常问题", config)
    expect(out).toBe("feat(user-module): 修复登录接口异常问题")
    expect(checkCommitRule(out, config)).toBeNull()
  })

  it("scope 格式规则开启且 scope 无法转换（全中文）时省略该 scope", () => {
    const config = { ...DEFAULT, scopeFormatEnabled: true }
    expect(normalizeCommitMessageFormat("feat(用户模块): 修复登录接口异常问题", config))
      .toBe("feat: 修复登录接口异常问题")
  })

  it("剥离 AI 偶发输出的 Markdown 代码块与成对引号", () => {
    expect(normalizeCommitMessageFormat("```git\nfeat: 修复登录接口异常问题\n```", DEFAULT))
      .toBe("feat: 修复登录接口异常问题")
    expect(normalizeCommitMessageFormat("\"feat: 修复登录接口异常问题\"", DEFAULT))
      .toBe("feat: 修复登录接口异常问题")
  })

  it("代码块后带寒暄/说明时只取代码块内容", () => {
    expect(normalizeCommitMessageFormat("```\nfeat: 修复登录接口异常问题\n```\n希望有帮助，如需调整请告诉我", DEFAULT))
      .toBe("feat: 修复登录接口异常问题")
  })

  it("丢弃 AI 写在提交信息前面的寒暄行", () => {
    expect(normalizeCommitMessageFormat("好的，以下是提交信息：\n\nfix: 修复订单列表分页加载异常", DEFAULT))
      .toBe("fix: 修复订单列表分页加载异常")
    // 多行要点在跳过寒暄后仍保留
    expect(normalizeCommitMessageFormat("以下是提交信息：\n\nfeat: 新增导出报表为 PDF 文件的功能支持\n\n- 要点一", DEFAULT))
      .toBe("feat: 新增导出报表为 PDF 文件的功能支持\n\n- 要点一")
  })

  it("没有前缀但描述本身合法时仍走关键词推断（不因寒暄逻辑改坏）", () => {
    expect(normalizeCommitMessageFormat("更新了登录接口相关逻辑", DEFAULT))
      .toBe("chore: 更新了登录接口相关逻辑")
  })

  it("标题与正文缺失空行时确定性补齐", () => {
    const out = normalizeCommitMessageFormat("feat: 修复登录接口异常问题\n- 要点一", DEFAULT)
    expect(out).toBe("feat: 修复登录接口异常问题\n\n- 要点一")
    expect(checkCommitRule(out, DEFAULT)).toBeNull()
  })

  it("CRLF 换行归一化为 LF", () => {
    expect(normalizeCommitMessageFormat("feat: 修复登录接口异常问题\r\n\r\n- 要点一", DEFAULT))
      .toBe("feat: 修复登录接口异常问题\n\n- 要点一")
  })

  it("正文行长超限时保留合规标题行（不整条丢弃）", () => {
    const longLine = `- ${"要点".repeat(60)}`
    const out = normalizeCommitMessageFormat(`feat: 修复登录接口异常问题\n\n${longLine}`, DEFAULT)
    expect(out).toBe("feat: 修复登录接口异常问题")
  })

  it("无法自动修正的违规仍返回空串（交回调用方降级）", () => {
    // WIP 描述：规范化无法判定删除后语义是否完整
    expect(normalizeCommitMessageFormat("feat: wip 修复登录接口异常问题", DEFAULT)).toBe("")
    // 非中文描述
    expect(normalizeCommitMessageFormat("feat: fix login crash issue", DEFAULT)).toBe("")
  })
})

// 形状判定：模型把分析过程当提交信息吐出来时，旧规则全都会放行
// （实测历史提交 d2f2df8 `feat: 让我分析这些改动。…` 就是这么入的库）。
// 这批用例同时锁「拦得住」与「不误伤」两侧：改阈值必须让两边同时说服。
describe("reasoningLeak（AI 分析过程检测）", () => {
  const check = (message: string) => checkCommitRule(message, DEFAULT)

  it("拦截把分析过程当标题的中文散文（历史提交 d2f2df8 原文）", () => {
    expect(check("feat: 让我分析这些改动。这是一个 git push 功能的 AI 提交信息生成重构"))
      .toBe("reasoningLeak")
  })

  it("拦截英文推理整段（只要夹一句中文示例，旧规则 notChinese 就放行了）", () => {
    const blob = `fix: We need answer only one line conventional commit Chinese. One file CardActionBar.vue. Changes: push button no longer disabled during pushing. Something like "fix(gitPush): 推送中仍可打开菜单并在首项提供取消推送入口"`
    expect(check(blob)).toBe("reasoningLeak")
  })

  it("拦截纯英文推理：报「分析过程」而不是「描述非中文」，用户才知道该重试或换模型", () => {
    expect(check("fix: We need answer only one line conventional commit Chinese")).toBe("reasoningLeak")
  })

  it("拦截描述内又起一个 type: 前缀的标题", () => {
    expect(check("fix: 修复取消推送入口 fix(gitPush): 修复菜单不可用")).toBe("reasoningLeak")
  })

  it("拦截超长标题（>100 字符，人写的标题到不了这个长度）", () => {
    expect(check(`fix: ${"修复登录接口异常问题".repeat(12)}`)).toBe("reasoningLeak")
  })

  it("不误伤「中文说明 + 少量英文标识符」的正常标题", () => {
    for (const message of [
      "fix: 修复 NAPI bridge 在 Electron 38 下 release 构建崩溃",
      "feat: 新增 ExportHelper 与 ImportHelper 双通道支持",
      "refactor: 提取 ruleCheck 规则判定",
      "docs: 更新 README 说明文档",
      "chore: 更新 https://example.com 链接说明",
      // 「分析/根据」只有搭配分析过程宾语才算口癖，正常功能描述不能误伤
      "feat: 分析面板支持按文件过滤",
      "feat: 根据配置生成导出报表",
    ]) {
      expect(check(message), message).toBeNull()
    }
  })

  it("开关关闭后回到旧口径（历史与手写不受新规则影响）", () => {
    const off = { ...DEFAULT, detectReasoningLeak: false }
    expect(checkCommitRule("feat: 让我分析这些改动。这是一个 git push 功能的 AI 提交信息生成重构", off))
      .toBeNull()
    expect(looksLikeAiReasoning("让我分析这些改动。", off)).toBe(false)
  })

  it("规范化阶段直接拒绝散文，且不再靠关键词猜 type 洗白", () => {
    const prose = "让我分析这些改动。这是一个 git push 功能的 AI 提交信息生成重构"
    expect(normalizeCommitMessageFormat(prose, DEFAULT)).toBe("")
    expect(fixCommitMessageHeuristically(prose, DEFAULT)).toBe("")
    expect(looksLikeAiReasoning(prose, DEFAULT)).toBe(true)
    expect(looksLikeAiReasoning("fix: We need answer only one line conventional commit Chinese", DEFAULT)).toBe(true)
  })
})

describe("analyzeCommitRuleCompliance", () => {
  const entry = (hash: string, message: string, isMerge = false) => ({
    projectId: "p1",
    projectName: "项目",
    hash,
    message,
    author: "kai",
    date: "2026-01-01T00:00:00Z",
    isMerge,
  })

  it("merge 提交豁免且不计入检查数（合规率分母不掺 merge）", () => {
    const stats = analyzeCommitRuleCompliance([
      entry("a", "feat: 新增登录接口功能并补充参数校验"),
      entry("b", "Merge branch 'dev'", true),
      entry("c", "更新"),
    ], DEFAULT)
    expect(stats.totalCommits).toBe(2)
    expect(stats.violationCount).toBe(1)
    expect(stats.compliantCount).toBe(1)
    expect(stats.violations.map((v) => v.hash)).toEqual(["c"])
  })

  it("把分析过程类提交计入 reasoningLeak（面板可统计、可批量修正）", () => {
    const stats = analyzeCommitRuleCompliance([
      entry("a", "feat: 让我分析这些改动。这是一个 git push 功能的 AI 提交信息生成重构"),
      entry("b", "feat: 新增登录接口功能并补充参数校验"),
    ], DEFAULT)
    expect(stats.byReason).toEqual([{ reason: "reasoningLeak", count: 1 }])
    expect(stats.violations.map((v) => v.hash)).toEqual(["a"])
  })
})

describe("fixCommitMessageHeuristically", () => {
  it("缺少 type 时按描述关键词推断并补全", () => {
    expect(fixCommitMessageHeuristically("更新了登录接口相关逻辑", DEFAULT))
      .toBe("chore: 更新了登录接口相关逻辑")
    expect(fixCommitMessageHeuristically("修复登录接口异常问题", DEFAULT))
      .toBe("fix: 修复登录接口异常问题")
  })

  it("非法 type / 纯英文描述返回空串", () => {
    expect(fixCommitMessageHeuristically("perf: 修复登录接口异常问题", DEFAULT)).toBe("")
    expect(fixCommitMessageHeuristically("update README docs", DEFAULT)).toBe("")
  })

  it("原多行信息合规时保留正文，缺空行时补齐", () => {
    expect(fixCommitMessageHeuristically("feat: 修复登录接口异常问题\n\n- 要点一", DEFAULT))
      .toBe("feat: 修复登录接口异常问题\n\n- 要点一")
    expect(fixCommitMessageHeuristically("feat: 修复登录接口异常问题\n- 要点一", DEFAULT))
      .toBe("feat: 修复登录接口异常问题\n\n- 要点一")
  })

  it("启发式结果始终通过当前规则校验", () => {
    const inputs = [
      "更新了登录接口相关逻辑。",
      "feat(User_Module): 修复登录接口异常问题",
      "feat: update README 说明文档",
    ]
    for (const input of inputs) {
      const fixed = fixCommitMessageHeuristically(input, { ...DEFAULT, scopeFormatEnabled: true })
      expect(checkCommitRule(fixed, { ...DEFAULT, scopeFormatEnabled: true }), `输入：${input}`).toBeNull()
    }
  })
})
