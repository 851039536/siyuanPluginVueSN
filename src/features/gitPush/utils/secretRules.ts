// 敏感信息规则引擎（纯函数）：规则表 + 行/文件名匹配 + 脱敏 + 占位符过滤 + 熵
//
// 为什么单独成文件：规则是「口径」而不是「流程」，需要脱离 git 与 UI 单测；
// RepoCleanOps 只负责把日志流喂进来（见 managers/SecretScanOps）。
//
// 安全约束：这里产出的 raw 是明文，只允许进入 SecretFinder 的聚合与 BFG 规则生成，
// 绝不允许在 UI 渲染、console 打印或落盘；界面只消费 masked。
import type { SecretCategory, SecretFindingAction, SecretSeverity } from "../types/meta"
import { redactUrlCredentials } from "./redact"
import { blobDeleteGlob } from "./repoClean"

/** 单条行级规则 */
export interface SecretRule {
  /** 稳定规则 id（用于去重指纹与 i18n 文案键） */
  id: string
  category: SecretCategory
  severity: SecretSeverity
  /** 文案键（zh_CN.json 的 gitPush 分组） */
  labelKey: string
  action: SecretFindingAction
  /** 行级快速预筛：必须命中自身正样本（单测有护栏），否则规则会静默失效 */
  prefilter: RegExp
  /** 主匹配；默认取捕获组 1，没有捕获组时取整个匹配 */
  pattern: RegExp
  /** 取值捕获组下标（0 = 整个匹配） */
  valueGroup?: number
}

/** 文件级规则（按 basename 匹配，不逐行扫；适合私钥/凭据文件） */
export interface SecretFileRule {
  id: string
  category: SecretCategory
  severity: SecretSeverity
  labelKey: string
  action: "deleteFile"
  /** basename 判定（大小写不敏感由实现保证） */
  test: (basename: string) => boolean
}

/** 匹配结果（聚合前的中间形态） */
export interface SecretMatch {
  ruleId: string
  category: SecretCategory
  severity: SecretSeverity
  labelKey: string
  action: SecretFindingAction
  /** 明文（禁止展示/日志；仅供聚合与 BFG 规则生成） */
  raw: string
  /** 脱敏展示值 */
  masked: string
  /** 命中行上下文（同一行的其它密钥也会被替换成 masked；文件级命中为空串） */
  context: string
}

/** 高熵值单独成类：它和「普通口令赋值」共用匹配入口，但标签/严重度不同 */
const HIGH_ENTROPY_RULE: Pick<SecretRule, "id" | "category" | "severity" | "labelKey" | "action"> = {
  id: "highEntropy",
  category: "credential",
  severity: "medium",
  labelKey: "secretRuleHighEntropy",
  action: "replace",
}

/** 行级规则表（顺序即匹配顺序；具体厂商规则在前，通用规则在后） */
export const SECRET_RULES: readonly SecretRule[] = [
  {
    id: "awsAccessKey",
    category: "cloud",
    severity: "critical",
    labelKey: "secretRuleAwsAccessKey",
    action: "replace",
    prefilter: /(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}/,
    pattern: /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/,
    valueGroup: 0,
  },
  {
    id: "awsSecretKey",
    category: "cloud",
    severity: "critical",
    labelKey: "secretRuleAwsSecretKey",
    action: "replace",
    prefilter: /aws_secret_access_key/i,
    pattern: /aws_secret_access_key["']?\s*[:=]\s*["']?([A-Za-z0-9/+=]{40})\b/i,
    valueGroup: 1,
  },
  {
    id: "githubToken",
    category: "vcs",
    severity: "critical",
    labelKey: "secretRuleGithubToken",
    action: "replace",
    prefilter: /(?:gh[pousr]_|github_pat_)/,
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{22,255})\b/,
    valueGroup: 0,
  },
  {
    id: "gitlabToken",
    category: "vcs",
    severity: "critical",
    labelKey: "secretRuleGitlabToken",
    action: "replace",
    prefilter: /glpat-/,
    pattern: /\bglpat-[A-Za-z0-9_-]{20,}\b/,
    valueGroup: 0,
  },
  {
    id: "googleApiKey",
    category: "cloud",
    severity: "critical",
    labelKey: "secretRuleGoogleApiKey",
    action: "replace",
    prefilter: /AIza[0-9A-Za-z_-]{35}/,
    pattern: /\bAIza[0-9A-Za-z_-]{35}\b/,
    valueGroup: 0,
  },
  {
    id: "slackToken",
    category: "cloud",
    severity: "critical",
    labelKey: "secretRuleSlackToken",
    action: "replace",
    prefilter: /xox[baprs]-/,
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
    valueGroup: 0,
  },
  {
    id: "stripeKey",
    category: "cloud",
    severity: "critical",
    labelKey: "secretRuleStripeKey",
    action: "replace",
    prefilter: /(?:sk|rk)_live_/,
    pattern: /\b(?:sk|rk)_live_[0-9A-Za-z]{24,}\b/,
    valueGroup: 0,
  },
  {
    id: "openAiKey",
    category: "ai",
    severity: "critical",
    labelKey: "secretRuleOpenAiKey",
    action: "replace",
    prefilter: /sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/,
    pattern: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}\b/,
    valueGroup: 0,
  },
  {
    id: "aliyunAccessKey",
    category: "cloud",
    severity: "critical",
    labelKey: "secretRuleAliyunAccessKey",
    action: "replace",
    prefilter: /LTAI[0-9A-Za-z]{12,20}/,
    pattern: /\bLTAI[0-9A-Za-z]{12,20}\b/,
    valueGroup: 0,
  },
  {
    id: "tencentSecretId",
    category: "cloud",
    severity: "critical",
    labelKey: "secretRuleTencentSecretId",
    action: "replace",
    prefilter: /AKID[0-9A-Za-z]{32}/,
    pattern: /\bAKID[0-9A-Za-z]{32}\b/,
    valueGroup: 0,
  },
  {
    id: "privateKeyPem",
    category: "privateKey",
    severity: "critical",
    labelKey: "secretRulePrivateKeyPem",
    // 私钥块不能做单行文本替换（多行 PEM），只能按文件删除或手工处理
    action: "manual",
    prefilter: /-----BEGIN /,
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/,
    valueGroup: 0,
  },
  {
    id: "jwt",
    category: "credential",
    severity: "high",
    labelKey: "secretRuleJwt",
    action: "replace",
    prefilter: /eyJ[A-Za-z0-9_-]{8,}\./,
    pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
    valueGroup: 0,
  },
  {
    id: "urlCredentials",
    category: "credential",
    severity: "critical",
    labelKey: "secretRuleUrlCredentials",
    // 整段 URL 替换会连带改掉 host，不能自动处理
    action: "manual",
    prefilter: /(?:https?|ftp):\/\/[^/\s:@]+:[^/\s@]+@/,
    // 只认 ASCII URL 字符：中文说明文本里的 `https://user:pass@host）` 不能一路吞到下一句
    pattern: /\b(?:https?|ftp):\/\/[^/\s:@]{1,64}:[^/\s@]{1,128}@[A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=%-]{1,255}/,
    valueGroup: 0,
  },
  {
    id: "authorizationHeader",
    category: "credential",
    severity: "critical",
    labelKey: "secretRuleAuthorizationHeader",
    action: "replace",
    prefilter: /authorization/i,
    pattern: /\bauthorization["']?\s*[:=]\s*["']?(?:basic|bearer|token)\s+([A-Za-z0-9+/_=.-]{12,})/i,
    valueGroup: 1,
  },
  {
    id: "npmToken",
    category: "credential",
    severity: "high",
    labelKey: "secretRuleNpmToken",
    action: "replace",
    prefilter: /_auth/i,
    // npm 配置里既有 `_authToken=...` 也有 base64 的 `_auth=...`
    pattern: /_auth(?:Token)?\s*=\s*([A-Za-z0-9._~+/=-]{8,})/i,
    valueGroup: 1,
  },
  {
    id: "wechatAppSecret",
    category: "cloud",
    severity: "high",
    labelKey: "secretRuleWechatAppSecret",
    action: "replace",
    prefilter: /(?:app_?secret|appsecret)/i,
    pattern: /(?:app_?secret|appsecret)["']?\s*[:=]\s*["']?([0-9a-f]{32})\b/i,
    valueGroup: 1,
  },
  {
    id: "genericCredential",
    category: "credential",
    severity: "high",
    labelKey: "secretRuleGenericCredential",
    action: "replace",
    prefilter: /(?:pass|pwd|secret|token|api[-_]?key|access[-_]?key|credential|private[-_]?key)/i,
    pattern: /\b(password|passwd|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|secret[_-]?key|client[_-]?secret|private[_-]?key)\b\s*[:=]\s*["']?([^\s"',;]{6,200})/i,
    valueGroup: 2,
  },
]

/** 文件级规则表 */
export const SECRET_FILE_RULES: readonly SecretFileRule[] = [
  {
    id: "sshKeyFile",
    category: "privateKey",
    severity: "critical",
    labelKey: "secretRuleSshKeyFile",
    action: "deleteFile",
    test: (base) => /^id_(?:rsa|dsa|ecdsa|ed25519)$/i.test(base),
  },
  {
    id: "envFile",
    category: "sensitiveFile",
    severity: "high",
    labelKey: "secretRuleEnvFile",
    action: "deleteFile",
    // 模板/示例文件不算泄露（仍会被 env 内容规则扫，只是不按文件判死）
    test: (base) => /^\.env(?:\..+)?$/i.test(base) && !/^\.env\.(?:example|sample|template|dist)$/i.test(base),
  },
  {
    id: "credentialFile",
    category: "credential",
    severity: "high",
    labelKey: "secretRuleCredentialFile",
    action: "deleteFile",
    // .npmrc/.pypirc 多为普通注册表配置，误报太高；其中的令牌由内容规则兜住
    test: (base) => /^(?:\.netrc|_netrc|\.git-credentials|credentials(?:\.json)?|secrets\.(?:json|ya?ml))$/i.test(base),
  },
  {
    id: "keyMaterialFile",
    category: "privateKey",
    severity: "high",
    labelKey: "secretRuleKeyMaterialFile",
    action: "deleteFile",
    // 公钥证书也会命中，属可接受的误报（界面会提示按名删除的连带影响）
    test: (base) => /\.(?:pem|key|p12|pfx|jks|keystore)$/i.test(base),
  },
]

/** 规则 id → 文案键（含只由通用规则分流出来的 highEntropy） */
export const SECRET_RULE_LABEL_KEY: Record<string, string> = {
  ...Object.fromEntries(SECRET_RULES.map((rule) => [rule.id, rule.labelKey])),
  ...Object.fromEntries(SECRET_FILE_RULES.map((rule) => [rule.id, rule.labelKey])),
  highEntropy: HIGH_ENTROPY_RULE.labelKey,
}

/** 严重度 → 文案键 */
export const SECRET_SEVERITY_LABEL_KEY: Record<SecretSeverity, string> = {
  critical: "secretSeverityCritical",
  high: "secretSeverityHigh",
  medium: "secretSeverityMedium",
}

/** 分类 → 文案键（行内 title 展示，避免新增第二套分类枚举） */
export const SECRET_CATEGORY_LABEL_KEY: Record<SecretCategory, string> = {
  cloud: "secretCategoryCloud",
  vcs: "secretCategoryVcs",
  ai: "secretCategoryAi",
  database: "secretCategoryDatabase",
  privateKey: "secretCategoryPrivateKey",
  credential: "secretCategoryCredential",
  sensitiveFile: "secretCategorySensitiveFile",
  other: "secretCategoryOther",
}

/** 占位符/示例值（整值判定；命中即不报） */
const PLACEHOLDER_EXACT_RE =
  /^(?:x{3,}|\*{3,}|<[^>]*>|\$\{[^}]*\}|%\([^)]*\)s|your[\w.-]*|my[\w.-]*|example[\w.-]*|sample[\w.-]*|dummy[\w.-]*|placeholder[\w.-]*|change[-_.]?me|password|passwd|pwd|pass|secret|token|api[-_.]?key|apikey|access[-_.]?key|string|number|boolean|any|void|object|unknown|never|null|none|undefined|true|false|test[\w.-]*|admin|root|user|123456|qwerty|abc123|todo|tbd)$/i

/** 值里出现这些片段时基本可以确定不是真实密钥（环境变量读取/代码表达式） */
const PLACEHOLDER_SUBSTR_RE =
  /(?:process\.env|os\.environ|getenv\s*\(|import\.meta\.env|\$\{|%\(|(?:ref|computed|reactive|useState|useRef)\s*\()/i

/**
 * 清理工具写入的脱敏标记（BFG --replace-text 的替换值等）：不是新泄露，必须放过。
 *
 * 只认 removed/redacted/masked/hidden 这几个明确的标记词，不用 `***任意***` 通配——
 * 真实口令也可能写成 `***abc123***`，一律放过会把真泄露吞掉。
 */
const REDACTION_MARKER_RE = /^\*{3,}(?:removed|redacted|masked|hidden)\*{3,}$/i

/** 测试/示例路径：命中后严重度降一级，降低一屏误报的干扰 */
const FIXTURE_PATH_RE =
  /(?:^|\/)(?:tests?|specs?|__tests__|fixtures?|examples?|samples?|docs?)\//i

/** 去掉一层引号/反引号与值尾的标点（保留 base64 末尾的 `=`，它可能是密钥的一部分） */
export function normalizeSecretValue(raw: string): string {
  let value = raw.trim()
  // 先剥尾标点，再剥引号，再剥一次：`'token',` 这种写法两轮都处理得到
  value = value.replace(/[,;)\]}]+$/, "").trim()
  if (value.length >= 2) {
    const first = value[0]
    const last = value[value.length - 1]
    if ((first === "\"" || first === "'" || first === "`") && first === last) value = value.slice(1, -1)
  }
  value = value.replace(/[,;)\]}]+$/, "").trim()
  return value.slice(0, 500)
}

/** 代码表达式形状（`token: string` / `++scanToken` / `props.token`）：不是密钥，通用规则用 */
function isCodeLikeValue(value: string): boolean {
  // 代码表达式（`current.credentials`、`ref("")`、`props.token`）不是密钥
  if (/[()[\]{}]/.test(value)) return true
  if (value.startsWith("$")) return true
  if (/^(?:\+\+|--|[!=]=?|&&|\|\||[?<>])/.test(value)) return true
  if (/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/.test(value)) return true
  // 纯字母短值基本是类型名/标识符（string、toPower、getToken）；长纯字母可能是口令短语，放行
  if (/^[A-Za-z]+$/.test(value) && value.length < 24) return true
  return false
}

/**
 * AWS 官方文档里的示例密钥对：公开、不可用，必须过滤掉。
 *
 * 不按 `EXAMPLE` 子串一刀切：真实密钥也可能恰好含这个片段；只认官方原文。
 */
const KNOWN_EXAMPLE_VALUES = new Set([
  "AKIAIOSFODNN7EXAMPLE",
  "ASIAIOSFODNN7EXAMPLE",
  "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
])

/** 是否是占位符/示例/环境变量表达式 */
export function isPlaceholderValue(value: string): boolean {
  const v = normalizeSecretValue(value)
  if (!v) return true
  if (KNOWN_EXAMPLE_VALUES.has(v)) return true
  if (REDACTION_MARKER_RE.test(v)) return true
  if (PLACEHOLDER_EXACT_RE.test(v)) return true
  if (PLACEHOLDER_SUBSTR_RE.test(v)) return true
  return false
}

/** Shannon 熵（bits/字符）；高熵判定用，不是密码学强度评估 */
export function shannonEntropy(value: string): number {
  if (!value) return 0
  const counts = new Map<string, number>()
  for (const ch of value) counts.set(ch, (counts.get(ch) ?? 0) + 1)
  let entropy = 0
  for (const count of counts.values()) {
    const p = count / value.length
    entropy -= p * Math.log2(p)
  }
  return entropy
}

/** 脱敏：只保留首 4 + 尾 4（短值更少）；URL/私钥走专门口径 */
export function maskSecret(raw: string, ruleId = ""): string {
  const value = normalizeSecretValue(raw)
  if (!value) return ""
  if (ruleId === "privateKeyPem") return "PRIVATE KEY"
  if (ruleId === "urlCredentials") return redactUrlCredentials(value)
  if (value.length <= 8) return `${value.slice(0, 2)}***`
  return `${value.slice(0, 4)}…${value.slice(-4)}`
}

/** 双 32 位 FNV-1a 指纹（不引入 node:crypto，纯函数可在渲染侧直接用） */
function fnv1a(input: string, seed: number): number {
  let hash = seed >>> 0
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash >>> 0
}

/** 规则 + 原始值的稳定指纹（聚合去重键；不做密码学用途） */
export function secretFingerprint(ruleId: string, raw: string): string {
  const a = fnv1a(`${ruleId}\u0000${raw}`, 0x811c9dc5)
  const b = fnv1a(`${raw}\u0000${ruleId}`, 0x9e3779b9)
  return `${a.toString(16).padStart(8, "0")}${b.toString(16).padStart(8, "0")}`
}

/** 构造匹配结果 */
function toMatch(
  rule: Pick<SecretRule, "id" | "category" | "severity" | "labelKey" | "action">,
  raw: string,
  context = "",
): SecretMatch {
  return {
    ruleId: rule.id,
    category: rule.category,
    severity: rule.severity,
    labelKey: rule.labelKey,
    action: rule.action,
    raw,
    masked: maskSecret(raw, rule.id),
    context,
  }
}

/** 行上下文窗口：命中位置前后各 80 字符，超长单行（压缩文件）也能看清局部 */
const CONTEXT_RADIUS = 80

/** 给同一行的命中补上「已打码」的上下文（同行的其它密钥也一并替换） */
function attachContexts(line: string, matches: SecretMatch[]): void {
  const masks = collectLineMasks(line, matches)
  for (const match of matches) {
    const index = line.indexOf(match.raw)
    let snippet = line
    if (index >= 0) {
      const start = Math.max(0, index - CONTEXT_RADIUS)
      const end = Math.min(line.length, index + match.raw.length + CONTEXT_RADIUS)
      snippet = `${start > 0 ? "…" : ""}${line.slice(start, end)}${end < line.length ? "…" : ""}`
    } else if (snippet.length > 240) {
      snippet = `${snippet.slice(0, 240)}…`
    }
    for (const [raw, masked] of masks) {
      if (raw && snippet.includes(raw)) snippet = snippet.split(raw).join(masked)
    }
    match.context = snippet
  }
}

/**
 * 收集同一行里所有可识别的密钥值（不只第一条）。
 *
 * 用途只有上下文脱敏：一条规则只产出第一条命中，但同一行可能有第二个令牌；
 * 若只按已知 match 替换，上下文会把第二个明文带出来。只在「本行已有命中」时调用，
 * 所以额外开销可忽略。
 */
function collectLineMasks(line: string, matches: SecretMatch[]): Array<[string, string]> {
  const masks = new Map<string, string>()
  for (const match of matches) masks.set(match.raw, match.masked)
  for (const rule of SECRET_RULES) {
    for (const raw of ruleValues(rule, line, "all")) {
      if (!masks.has(raw)) masks.set(raw, maskSecret(raw, rule.id))
    }
  }
  // 长值先替换，避免短值是长值子串时替换不干净
  return [...masks.entries()].sort((a, b) => b[0].length - a[0].length)
}

/** 行级总预筛：一行都不命中这些片段时，17 条规则逐个跑纯属浪费（大历史扫描的主要开销） */
const LINE_PREFILTER_RE =
  /(?:AKIA|ASIA|ABIA|ACCA|aws_secret|gh[pousr]_|github_pat_|glpat-|AIza|xox[baprs]-|(?:sk|rk)_live_|sk-|LTAI|AKID|-----BEGIN|eyJ|:\/\/[^\s:@/]+:[^\s@]+@|authorization|_authToken|app_?secret|appsecret|pass|pwd|secret|token|api[-_]?key|access[-_]?key|credential|private[-_]?key)/i

/**
 * 单条规则从一行里取候选值：命中前预筛 → 取对应捕获组 → normalize → 通用占位符/代码/URL 排除。
 * `first` 供 matchSecretLine（每规则只产第一条），`all` 供上下文脱敏（同规则多次出现，最多 20 条）。
 * 两处共用同一过滤顺序，避免只在一处新增排除条件导致脱敏上下文漏掉明文。
 */
function ruleValues(rule: SecretRule, line: string, mode: "first" | "all"): string[] {
  if (!rule.prefilter.test(line)) return []
  const accept = (found: RegExpExecArray): string | null => {
    const group = rule.valueGroup === 0 ? found[0] : (found[rule.valueGroup ?? 1] ?? found[0])
    const raw = normalizeSecretValue(group)
    if (!raw || raw.length < 6 || isPlaceholderValue(raw)) return null
    if (rule.id === "genericCredential" && isCodeLikeValue(raw)) return null
    if (rule.id === "urlCredentials" && !isRealUrlCredential(raw)) return null
    return raw
  }
  if (mode === "first") {
    const found = rule.pattern.exec(line)
    if (!found) return []
    const raw = accept(found)
    return raw ? [raw] : []
  }
  const flags = rule.pattern.flags.includes("g") ? rule.pattern.flags : `${rule.pattern.flags}g`
  const regex = new RegExp(rule.pattern.source, flags)
  const values: string[] = []
  let guard = 0
  while (guard < 20) {
    const found = regex.exec(line)
    if (!found) break
    guard++
    const raw = accept(found)
    if (raw) values.push(raw)
    if (found[0].length === 0) regex.lastIndex++
  }
  return values
}

/** URL 内嵌凭据的额外降噪：示例里的 user/pass/host 一律不算泄露 */
function isRealUrlCredential(raw: string): boolean {
  const match = /^[a-z][a-z0-9+.-]*:\/\/([^/\s:@]+):([^/\s@]+)@([^/\s]+)/i.exec(raw)
  if (!match) return false
  const [, user, password, hostPart] = match
  if (isPlaceholderValue(user) || isPlaceholderValue(password)) return false
  const host = hostPart.split(/[/?#]/)[0]
  return !/^(?:host|hostname|localhost|example\.(?:com|org|net)|your[-.]?host)$/i.test(host)
}

/**
 * 扫一行新增内容。
 *
 * 一条行里同一规则只取第一处（多密钥在同一行的场景极少，避免每条规则做全局循环拖慢扫描）；
 * 通用口令规则与具体厂商规则命中同一值时只保留厂商规则，减少重复行。
 */
export function matchSecretLine(line: string): SecretMatch[] {
  if (!line || line.length < 6) return []
  if (!LINE_PREFILTER_RE.test(line)) return []
  const matches: SecretMatch[] = []
  for (const rule of SECRET_RULES) {
    const raw = ruleValues(rule, line, "first")[0]
    if (!raw) continue
    // 长且高熵的赋值标成 highEntropy（标签不同，但不重复产出两条）
    const effective = rule.id === "genericCredential" && raw.length >= 20 && shannonEntropy(raw) >= 3.5
      ? HIGH_ENTROPY_RULE
      : rule
    matches.push(toMatch(effective, raw))
  }
  if (matches.length === 0) return matches
  const specific = matches.filter((match) => match.ruleId !== "genericCredential" && match.ruleId !== "highEntropy")
  const kept = matches.length <= 1
    ? matches
    : matches.filter((match) =>
      match.ruleId !== "genericCredential" && match.ruleId !== "highEntropy"
        ? true
        : !specific.some((s) => s.raw === match.raw),
    )
  attachContexts(line, kept)
  return kept
}

/** 按 basename 匹配敏感文件（返回 null = 不敏感） */
export function matchSecretPath(path: string): SecretMatch | null {
  if (!path) return null
  const slash = path.lastIndexOf("/")
  const basename = slash >= 0 ? path.slice(slash + 1) : path
  if (!basename) return null
  for (const rule of SECRET_FILE_RULES) {
    if (rule.test(basename)) return toMatch(rule, basename)
  }
  return null
}

/** 是否测试/示例/文档路径（命中后严重度降一级） */
export function isLikelyFixturePath(path: string): boolean {
  return FIXTURE_PATH_RE.test(path) || /\.(?:spec|test)\.[^./]+$/i.test(path)
}

/** 严重度降级（测试/示例路径用） */
export function downgradeSeverity(severity: SecretSeverity): SecretSeverity {
  return severity === "critical" ? "high" : severity === "high" ? "medium" : "medium"
}

/**
 * 生成 BFG `--replace-text` 规则（`原文==>***REMOVED***`）。
 *
 * 原文含换行 / `==>` / 以 `regex:`、`glob:` 开头时返回 null：这些形态会破坏 BFG 规则文件语法，
 * 交给界面标成「需手动处理」，不冒险生成半截规则。
 */
export function buildReplaceRule(raw: string): string | null {
  const value = normalizeSecretValue(raw)
  if (!value || value.length > 500) return null
  if (/[\r\n]/.test(value)) return null
  if (/^(?:regex|glob):/i.test(value)) return null
  if (value.includes("==>")) return null
  return `${value}==>***REMOVED***`
}

/**
 * 生成 BFG `--delete-files` 的按名删除 glob（basename；含 glob 元字符/花括号/逗号会破坏匹配）。
 *
 * 与「大文件行内删除」共用 repoClean.blobDeleteGlob 的判定：两边各写一份时，
 * 一处补了全角逗号另一处没补，就会出现「大文件能选、敏感文件不能选」的口径漂移。
 */
export function buildDeleteGlob(raw: string): string | null {
  const value = normalizeSecretValue(raw)
  if (!value) return null
  return blobDeleteGlob(value)
}

/** 规则中文名（缺键时退回规则 id，避免界面出现 undefined） */
export function secretRuleLabel(i18n: Record<string, any>, ruleId: string): string {
  const key = SECRET_RULE_LABEL_KEY[ruleId]
  return String((key ? i18n[key] : undefined) ?? ruleId)
}

/** 分类中文名 */
export function secretCategoryLabel(i18n: Record<string, any>, category: SecretCategory): string {
  return String(i18n[SECRET_CATEGORY_LABEL_KEY[category]] ?? category)
}

/** 严重度中文名 */
export function secretSeverityLabel(i18n: Record<string, any>, severity: SecretSeverity): string {
  return String(i18n[SECRET_SEVERITY_LABEL_KEY[severity]] ?? severity)
}
