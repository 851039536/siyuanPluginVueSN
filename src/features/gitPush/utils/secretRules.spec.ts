// 敏感信息规则引擎单测（纯函数）：每条规则的正/负样本、脱敏、占位符过滤、熵、BFG 规则边界
import { describe, expect, it } from "vitest"
import {
  SECRET_FILE_RULES,
  SECRET_RULES,
  buildDeleteGlob,
  buildReplaceRule,
  downgradeSeverity,
  isLikelyFixturePath,
  isPlaceholderValue,
  maskSecret,
  matchSecretLine,
  matchSecretPath,
  normalizeSecretValue,
  secretFingerprint,
  shannonEntropy,
} from "./secretRules"

/**
 * 拼接构造敏感样本：完整的厂商令牌字面量会被 GitHub 推送保护（GH013）等外部扫描器
 * 当成真实凭据拦下，拆成片段后运行时拼接，值与直接写字面量完全一致，规则断言不受影响。
 */
const fake = (...parts: string[]): string => parts.join("")

const GH_TOKEN = fake("ghp_", "abcdefghijklmnopqrstuvwxyz0123456789")
const GH_TOKEN_ALT = fake("ghp_", "zyxwvutsrqponmlkjihgfedcba9876543210")
const PEM_HEADER = fake("-----BEGIN RSA ", "PRIVATE KEY-----")

/** 行级样本：规则 id → 能命中的一行 */
const LINE_SAMPLES: Record<string, string> = {
  awsAccessKey: fake("const key = 'AKIA", "ABCDEFGHIJKLMNOP'"),
  awsSecretKey: "aws_secret_access_key = A1b2C3d4A1b2C3d4A1b2C3d4A1b2C3d4A1b2C3d4",
  githubToken: `GITHUB_TOKEN=${GH_TOKEN}`,
  gitlabToken: fake("token: glpat-", "abcdefghijklmnopqrst"),
  googleApiKey: `key = "AIza${"a".repeat(35)}"`,
  slackToken: fake("slack = xoxb-", "1234567890-abcdefghij"),
  stripeKey: `stripe = sk_live_${"a".repeat(24)}`,
  openAiKey: `OPENAI_API_KEY=sk-proj-${"a".repeat(24)}`,
  aliyunAccessKey: `aliyun = LTAI${"a".repeat(16)}`,
  tencentSecretId: `tencent = AKID${"a".repeat(32)}`,
  privateKeyPem: PEM_HEADER,
  jwt: fake("auth = eyJhbGciOiJIUzI1NiJ9", ".eyJzdWIiOiIxMjM0NTY3ODkwIn0", ".dozjgNryP4J3jVmNHl0w5N"),
  urlCredentials: fake("remote = https://alice:", "s3cretPass@github.com/repo.git"),
  authorizationHeader: "Authorization: Bearer abcdefghijklmnop",
  npmToken: fake("//registry.npmjs.org/:_authToken=", "npm_abcdefghijklmnop"),
  wechatAppSecret: "appsecret = 0123456789abcdef0123456789abcdef",
  genericCredential: 'password = "Hunter2Secret"',
}

describe("secretRules：行级规则", () => {
  it("每条规则都能命中自己的样本（防止规则写了但 prefilter 不匹配而静默失效）", () => {
    for (const rule of SECRET_RULES) {
      const sample = LINE_SAMPLES[rule.id]
      expect(sample, `缺少 ${rule.id} 的正样本`).toBeTruthy()
      expect(rule.prefilter.test(sample), `${rule.id} 的 prefilter 不命中正样本`).toBe(true)
      expect(rule.pattern.test(sample), `${rule.id} 的 pattern 不命中正样本`).toBe(true)
    }
  })

  it("每个样本都能被 matchSecretLine 报出对应规则", () => {
    for (const [ruleId, sample] of Object.entries(LINE_SAMPLES)) {
      const matches = matchSecretLine(sample)
      expect(matches.some((m) => m.ruleId === ruleId), `${ruleId} 未被报出：${sample}`).toBe(true)
    }
  })

  it("通用口令赋值：短值/普通值报 genericCredential，长且高熵报 highEntropy", () => {
    const normal = matchSecretLine('password = "Hunter2Secret"')
    expect(normal.find((m) => m.ruleId === "genericCredential")).toBeTruthy()

    const random = matchSecretLine('api_key = "aB3xK9mQ2pR7tY5vW8zN4cL6"')
    expect(random.some((m) => m.ruleId === "highEntropy")).toBe(true)
    expect(random.some((m) => m.ruleId === "genericCredential")).toBe(false)
  })

  it("具体厂商规则命中时，不再重复产出同值的通用命中", () => {
    const fakeSecret = "A1b2C3d4A1b2C3d4A1b2C3d4A1b2C3d4A1b2C3d4"
    const matches = matchSecretLine(`aws_secret_access_key = ${fakeSecret}`)
    expect(matches.filter((m) => m.raw === fakeSecret)).toHaveLength(1)
  })

  it("AWS 官方文档示例密钥（公开、不可用）不报", () => {
    expect(isPlaceholderValue("AKIAIOSFODNN7EXAMPLE")).toBe(true)
    expect(isPlaceholderValue("wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY")).toBe(true)
    expect(matchSecretLine("const key = 'AKIAIOSFODNN7EXAMPLE'")).toHaveLength(0)
    expect(matchSecretLine("aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY")).toHaveLength(0)
  })

  it("占位符 / 环境变量读取 / 示例值不报", () => {
    const lines = [
      'password = "changeme"',
      'token = "${TOKEN}"',
      "api_key = process.env.API_KEY",
      'secret = "xxxxxx"',
      'password = "your-password"',
      'token = "test-token"',
      "password = ref(\"\")",
      "remote = https://user:pass@host/repo.git",
      "credentials: current.credentials",
      "token: string",
      "token = ++scanToken",
    ]
    for (const line of lines) expect(matchSecretLine(line), line).toHaveLength(0)
  })

  it("占位符判定不误伤真实值", () => {
    expect(isPlaceholderValue("Hunter2Secret")).toBe(false)
    expect(isPlaceholderValue("changeme")).toBe(true)
    expect(isPlaceholderValue("${TOKEN}")).toBe(true)
    expect(isPlaceholderValue("process.env.API_KEY")).toBe(true)
    expect(isPlaceholderValue("x".repeat(6))).toBe(true)
  })

  it("清理工具写入的脱敏标记不算新泄露（BFG ***REMOVED***）", () => {
    expect(isPlaceholderValue("***REMOVED***")).toBe(true)
    expect(isPlaceholderValue("***REDACTED***")).toBe(true)
    expect(isPlaceholderValue("***x***")).toBe(false) // 不认识的星号包裹值仍报

    const line = "\"server=10.0.0.1;uid=app;pwd=***REMOVED***;character set=utf8;\""
    expect(matchSecretLine(line)).toHaveLength(0)
  })

  it("normalizeSecretValue 去引号与尾标点，但保留 base64 的 =", () => {
    expect(normalizeSecretValue('"abc123=="')).toBe("abc123==")
    expect(normalizeSecretValue("'token',")).toBe("token")
  })
})

describe("secretRules：脱敏", () => {
  it("普通令牌只保留首 4 + 尾 4，不泄漏完整值", () => {
    const raw = GH_TOKEN
    const masked = maskSecret(raw, "githubToken")
    expect(masked).toBe(`${raw.slice(0, 4)}…${raw.slice(-4)}`)
    expect(masked).not.toContain(raw)
    expect(masked.length).toBeLessThan(raw.length)
  })

  it("短值只留前 2 位", () => {
    expect(maskSecret("abc12345")).toBe("ab***")
  })

  it("命中行上下文只截局部，且把命中值替换成脱敏值", () => {
    const raw = GH_TOKEN
    const line = `export const GITHUB_TOKEN = "${raw}" // 这是提交里的真实内容`
    const match = matchSecretLine(line).find((item) => item.ruleId === "githubToken")
    expect(match).toBeTruthy()
    expect(match?.context).toContain(match?.masked)
    expect(match?.context).not.toContain(raw)
    expect(match?.context).toContain("GITHUB_TOKEN")
  })

  it("同一行多个命中时，每条上下文都会遮住其它命中值", () => {
    const line = `A=${GH_TOKEN} B=${GH_TOKEN_ALT}`
    const matches = matchSecretLine(line)
    expect(matches.length).toBeGreaterThanOrEqual(1)
    for (const match of matches) {
      expect(match.context).not.toContain(GH_TOKEN)
      expect(match.context).not.toContain(GH_TOKEN_ALT)
    }
  })

  it("URL 凭据整段脱敏；PEM 不展示内容", () => {
    expect(maskSecret(fake("https://alice:", "s3cretPass@example.com/repo.git"), "urlCredentials"))
      .toBe("https://***@example.com/repo.git")
    expect(maskSecret(PEM_HEADER, "privateKeyPem")).toBe("PRIVATE KEY")
  })
})

describe("secretRules：文件级规则", () => {
  it("SSH 私钥 / .env / 凭据文件 / 证书按名命中", () => {
    expect(matchSecretPath("home/user/.ssh/id_rsa")?.ruleId).toBe("sshKeyFile")
    expect(matchSecretPath(".env")?.ruleId).toBe("envFile")
    expect(matchSecretPath("config/.env.local")?.ruleId).toBe("envFile")
    expect(matchSecretPath(".git-credentials")?.ruleId).toBe("credentialFile")
    expect(matchSecretPath(".npmrc")).toBeNull()
    expect(matchSecretPath("certs/server.pem")?.ruleId).toBe("keyMaterialFile")
  })

  it(".env 模板不算敏感文件；普通文件不命中", () => {
    expect(matchSecretPath(".env.example")).toBeNull()
    expect(matchSecretPath("src/index.ts")).toBeNull()
  })

  it("文件规则表非空且每条都有文案键", () => {
    expect(SECRET_FILE_RULES.length).toBeGreaterThan(0)
    for (const rule of SECRET_FILE_RULES) expect(rule.labelKey).toMatch(/^secretRule/)
  })
})

describe("secretRules：去重指纹 / BFG 规则生成 / 路径降级", () => {
  it("同规则同值指纹稳定，不同规则或不同值不同", () => {
    expect(secretFingerprint("githubToken", "ghp_x")).toBe(secretFingerprint("githubToken", "ghp_x"))
    expect(secretFingerprint("githubToken", "ghp_x")).not.toBe(secretFingerprint("githubToken", "ghp_y"))
    expect(secretFingerprint("githubToken", "ghp_x")).not.toBe(secretFingerprint("gitlabToken", "ghp_x"))
  })

  it("替换规则生成：普通值可用，破坏 BFG 语法的值降级为 null", () => {
    expect(buildReplaceRule("ghp_abc")).toBe("ghp_abc==>***REMOVED***")
    expect(buildReplaceRule("a==>b")).toBeNull()
    expect(buildReplaceRule("regex:foo")).toBeNull()
    expect(buildReplaceRule("line1\nline2")).toBeNull()
  })

  it("删除 glob 只用 basename；含逗号/花括号会破坏多值合并，降级为 null", () => {
    expect(buildDeleteGlob("dir/id_rsa")).toBe("id_rsa")
    expect(buildDeleteGlob("dir/a,b")).toBeNull()
    expect(buildDeleteGlob("dir/a{b}")).toBeNull()
  })

  it("测试/示例路径判定与严重度降级", () => {
    expect(isLikelyFixturePath("src/foo.spec.ts")).toBe(true)
    expect(isLikelyFixturePath("tests/fixtures/key.txt")).toBe(true)
    expect(isLikelyFixturePath("src/app.ts")).toBe(false)
    expect(downgradeSeverity("critical")).toBe("high")
    expect(downgradeSeverity("high")).toBe("medium")
  })

  it("高熵值判定能区分随机串与普通单词", () => {
    expect(shannonEntropy("aB3xK9mQ2pR7tY5vW8zN4cL6")).toBeGreaterThan(3.5)
    expect(shannonEntropy("aaaaaaaaaaaaaaaaaaaaaaaa")).toBeLessThan(1)
  })
})
