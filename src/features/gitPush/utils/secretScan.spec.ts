// 敏感信息聚合/排序/清理载荷单测（纯函数）：去重、位置裁剪、上限、BFG 规则拼装
import { describe, expect, it } from "vitest"
import {
  SECRET_SCAN_MAX_LOCATIONS,
  SecretCollector,
  SecretScanCapReached,
  buildSecretCleanup,
  canCleanFinding,
  compareFindings,
  secretScopeOptions,
  secretSeverityVariant,
} from "./secretScan"
import type { SecretMatch } from "./secretRules"
import type { SecretFinding } from "../types/meta"

/**
 * 拼接构造敏感样本：完整令牌字面量会被 GitHub 推送保护（GH013）等外部扫描器拦下，
 * 拆成片段后运行时拼接，值与直接写字面量完全一致。
 */
const fake = (...parts: string[]): string => parts.join("")

const GH_TOKEN = fake("ghp_", "abcdefghijklmnopqrstuvwxyz0123456789")
const GH_TOKEN_Z = fake("ghp_", "z".repeat(38))
const GH_TOKEN_Y = fake("ghp_", "y".repeat(37))
const PEM_HEADER = fake("-----BEGIN RSA ", "PRIVATE KEY-----")

/** 构造一条匹配（默认 GitHub 令牌，可按需覆盖） */
function match(overrides: Partial<SecretMatch> = {}): SecretMatch {
  return {
    ruleId: "githubToken",
    category: "vcs",
    severity: "critical",
    labelKey: "secretRuleGithubToken",
    action: "replace",
    raw: GH_TOKEN,
    masked: "ghp_…6789",
    context: "",
    ...overrides,
  }
}

/** 构造一个位置 */
function loc(path = "src/a.ts", line = 3, commit = "aaa", committedAt = "2026-01-01T00:00:00.000Z") {
  return { path, line, commit, commitSubject: `c-${commit}`, author: "tester", committedAt }
}

describe("SecretCollector", () => {
  it("同规则同值只保留一条，累计次数与位置", () => {
    const collector = new SecretCollector()
    collector.add(match(), loc("src/a.ts", 3, "aaa"))
    collector.add(match(), loc("src/b.ts", 9, "bbb"))
    const findings = collector.findings()
    expect(findings).toHaveLength(1)
    expect(findings[0].occurrences).toBe(2)
    expect(findings[0].locations).toHaveLength(2)
    expect(findings[0].path).toBe("src/a.ts")
  })

  it("保留首次命中的行上下文（调用方已脱敏）", () => {
    const collector = new SecretCollector()
    collector.add(match({ context: 'GITHUB_TOKEN = "ghp_…6789"' }), loc())
    expect(collector.findings()[0].context).toBe('GITHUB_TOKEN = "ghp_…6789"')
  })

  it("不同值 / 不同规则分别成条", () => {
    const collector = new SecretCollector()
    collector.add(match(), loc())
    collector.add(match({ raw: GH_TOKEN_Z, masked: "ghp_…zzzz" }), loc())
    collector.add(match({ ruleId: "gitlabToken", category: "vcs", labelKey: "secretRuleGitlabToken", raw: fake("glpat-", "abcdefghijklmnopqrst") }), loc())
    expect(collector.findings()).toHaveLength(3)
  })

  it("位置样例最多保留上限，但次数继续累计", () => {
    const collector = new SecretCollector()
    for (let i = 0; i < SECRET_SCAN_MAX_LOCATIONS + 3; i++) {
      collector.add(match(), loc(`src/f${i}.ts`, i + 1, `c${i}`))
    }
    const finding = collector.findings()[0]
    expect(finding.occurrences).toBe(SECRET_SCAN_MAX_LOCATIONS + 3)
    expect(finding.locations).toHaveLength(SECRET_SCAN_MAX_LOCATIONS)
  })

  it("首次命中取更早的提交（不依赖喂入顺序）", () => {
    const collector = new SecretCollector()
    collector.add(match({ context: "new context" }), loc("src/new.ts", 1, "new", "2026-06-01T00:00:00.000Z"))
    collector.add(match({ context: "old context" }), loc("src/old.ts", 2, "old", "2024-01-01T00:00:00.000Z"))
    const finding = collector.findings()[0]
    expect(finding.commit).toBe("old")
    expect(finding.committedAt).toBe("2024-01-01T00:00:00.000Z")
    expect(finding.path).toBe("src/old.ts")
    // 上下文必须与顶部展示的路径/提交同源（不能出现「路径是 A、命中行来自 B」）
    expect(finding.context).toBe("old context")
  })

  it("测试/示例路径先出现、生产路径后出现时，严重度升回真实级别", () => {
    const collector = new SecretCollector()
    collector.add(match({ severity: "critical" }), loc("tests/fixtures/a.ts", 1, "aaa"))
    collector.add(match({ severity: "critical" }), loc("src/a.ts", 2, "bbb"))
    const finding = collector.findings()[0]
    expect(finding.severity).toBe("critical")
  })

  it("达到上限后返回 false 并标记 limitReached", () => {
    const collector = new SecretCollector(1)
    expect(collector.add(match(), loc())).toBe(true)
    expect(collector.add(match({ raw: GH_TOKEN_Y }), loc())).toBe(false)
    expect(collector.limitReached).toBe(true)
    expect(collector.findings()).toHaveLength(1)
  })

  it("测试/示例路径命中严重度降一级", () => {
    const collector = new SecretCollector()
    collector.add(match(), loc("tests/fixtures/a.ts"))
    collector.add(match({ raw: GH_TOKEN_Z }), loc("src/a.ts"))
    const findings = collector.findings()
    const fixture = findings.find((f) => f.path.startsWith("tests/"))
    const normal = findings.find((f) => f.path === "src/a.ts")
    expect(fixture?.severity).toBe("high")
    expect(normal?.severity).toBe("critical")
  })

  it("命中哨兵是一个 Error（manager 用 instanceof 判断）", () => {
    expect(new SecretScanCapReached()).toBeInstanceOf(Error)
  })
})

describe("清理载荷与排序", () => {
  it("manual / 破坏 BFG 语法的值不会进入清理计划", () => {
    const collector = new SecretCollector()
    collector.add(match({ ruleId: "privateKeyPem", category: "privateKey", action: "manual", raw: PEM_HEADER }), loc())
    collector.add(match({ raw: "a==>b" }), loc())
    const findings = collector.findings()
    expect(findings.every((f) => f.action === "manual")).toBe(true)
    expect(buildSecretCleanup(findings)).toEqual({ replaceRules: [], deleteFileGlobs: [] })
  })

  it("文件级命中生成按名删除 glob", () => {
    const collector = new SecretCollector()
    collector.add(match({ ruleId: "envFile", category: "sensitiveFile", action: "deleteFile", raw: ".env", masked: ".env" }), loc(".env", 0))
    const [finding] = collector.findings()
    expect(finding.action).toBe("deleteFile")
    expect(finding.deleteFileGlob).toBe(".env")
    expect(canCleanFinding(finding)).toBe(true)
  })

  it("buildSecretCleanup 对规则去重", () => {
    const findings: SecretFinding[] = [
      { id: "1", ruleId: "githubToken", category: "vcs", severity: "critical", masked: "x", path: "a", line: 1, commit: "c1", commitSubject: "", author: "", committedAt: "", occurrences: 1, locations: [], action: "replace", replaceRule: "x==>***REMOVED***" },
      { id: "2", ruleId: "githubToken", category: "vcs", severity: "critical", masked: "x", path: "b", line: 2, commit: "c2", commitSubject: "", author: "", committedAt: "", occurrences: 1, locations: [], action: "replace", replaceRule: "x==>***REMOVED***" },
    ]
    expect(buildSecretCleanup(findings).replaceRules).toEqual(["x==>***REMOVED***"])
  })

  it("排序：严重度 → 次数 → 最近时间", () => {
    const base: Omit<SecretFinding, "id" | "severity" | "occurrences" | "committedAt" | "path"> = {
      ruleId: "githubToken", category: "vcs", masked: "x", line: 1, commit: "c", commitSubject: "", author: "", locations: [], action: "replace",
    }
    const findings: SecretFinding[] = [
      { ...base, id: "1", severity: "medium", occurrences: 9, committedAt: "2026-01-01", path: "a" },
      { ...base, id: "2", severity: "critical", occurrences: 1, committedAt: "2025-01-01", path: "b" },
      { ...base, id: "3", severity: "critical", occurrences: 3, committedAt: "2025-01-01", path: "c" },
    ]
    expect([...findings].sort(compareFindings).map((f) => f.id)).toEqual(["3", "2", "1"])
  })

  it("严重度 → Tag variant", () => {
    expect(secretSeverityVariant("critical")).toBe("danger")
    expect(secretSeverityVariant("high")).toBe("warning")
    expect(secretSeverityVariant("medium")).toBe("secondary")
  })
})

describe("secretScopeOptions（扫描范围选项）", () => {
  it("两档选项共用文案真源：recent 带上「最近 N 个提交」的数字", () => {
    const options = secretScopeOptions({
      repoCleanSecretScopeAll: "全部历史",
      repoCleanSecretScopeRecent: "最近 {0} 个提交",
    })
    expect(options).toEqual([
      { value: "all", label: "全部历史" },
      { value: "recent", label: "最近 2000 个提交" },
    ])
  })
})