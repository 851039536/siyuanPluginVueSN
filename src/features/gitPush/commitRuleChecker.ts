// gitPush 提交规则检查纯函数（Conventional Commits 校验 + 违规统计聚合）
//
// 规则口径分两层，别混：
// - buildCommitRulePrompt 只下发「AI 能理解并遵守」的语义规则（type 白名单、中文、字数、可选开关）；
// - checkCommitRule 还额外强制结构细节（冒号后恰好一个空格、标题与正文之间空一行）。
//   结构细节不进提示词，是因为它们对生成来说确定性可修：normalizeCommitMessageFormat 会补齐，
//   多写进提示词只会浪费 token，且与「规范化后再校验」的兜底逻辑重复。
//
// 第三层是「AI 产物形状」：模型有时不答提交信息、而是把分析过程直接吐出来
// （实测历史提交 d2f2df8 `feat: 让我分析这些改动。这是一个 …` 就过了旧护栏并入过库）。
// 这类文本在语义上完全合规（有前缀、有中文、字数够、无句号），只能靠形状判定拦：
// looksLikeReasoningSubject 见下方「强信号」清单，detectReasoningLeak 默认开启、可关。
import type {
  CommitAnalysisEntry,
  CommitRuleCheckStats,
  CommitRuleConfig,
  CommitRuleReasonKey,
  CommitRuleViolation,
} from "./types/meta"
import { DEFAULT_COMMIT_RULE_CONFIG } from "./types/meta"
import { COMMIT_TYPE_VALUES } from "./types/storage"
import { COMMIT_PREFIX_RE, parseCommitPrefix } from "./utils/commitPrefix"

/** 提交类型白名单（Set 加速校验，与 storage.ts 的 COMMIT_TYPE_VALUES 保持一致） */
const ALLOWED_TYPES = new Set<string>(COMMIT_TYPE_VALUES)

/** 匹配 CJK 统一表意文字（常用汉字，U+4E00–U+9FFF），用于"描述必须含中文"规则判定 */
const HAN_CHAR_REGEX = /[\u4E00-\u9FFF]/

/** scope 合法格式（仅小写字母、数字、连字符，参考 GitHub 仓库/分支命名习惯） */
const SCOPE_FORMAT_REGEX = /^[a-z0-9-]+$/

/** 描述结尾句号（英文句点或中文句号，GitHub 建议标题不以句号结尾） */
const TRAILING_PERIOD_REGEX = /[.。]$/

/** 描述以小写英文字母开头（可选规则"首字母大写"仅此情形判违规，中文/大写/数字/符号开头天然合规） */
const SUBJECT_NOT_CAPITALIZED_REGEX = /^[a-z]/

/** 描述以临时提交标记开头（wip/todo/fixme/tbd，大小写不敏感；\b 在字母→中文边界成立，"WIP登录"可命中） */
const WIP_SUBJECT_REGEX = /^(wip|todo|fixme|tbd)\b/i

/**
 * 提交标题最大字符数：超过即视为「误把分析过程/多句散文贴进标题」。
 * 刻意大于「正文行长 72」——它不是排版规则，只用于识别不可能是人写的标题（正常标题 10~50 字）。
 */
const MAX_SUBJECT_LENGTH = 100

/**
 * 长度上限相对「描述最短字数」的余量。
 * 用户可以把最短字数调到 100，启发式补足型描述必然贴着 100 字写；此时固定上限 100 会把
 * **合规的兜底消息**判成散文（commitHeuristic 的「任意配置都合规」用例就是这么炸的）。
 * 所以上限取 max(100, 最短字数 + 余量)：两条规则永远不会互相打脸。
 */
const SUBJECT_LENGTH_SLACK = 20

/**
 * 分析过程口癖：出现在描述开头即判为 AI 思考泄漏（中文）。
 * 「分析」「根据」只在搭配分析过程宾语时才算口癖 —— 否则会误伤
 * 「分析面板支持按文件过滤」「根据配置生成导出报表」这类正常标题，
 * 而误伤的出口只有「把整条规则关掉」，代价太大。
 */
const REASONING_PREFIX_ZH_REGEX = /^(?:让我|我来|我先|首先|接下来|综上|好的|以下是|以下为|我们需要|需要分析|看上去|看起来|分析(?:一下|下|这些|本次|这个)|根据(?:以上|上述|如下|这段))/

/** 分析过程口癖（英文，大小写不敏感）：模型被要求「只输出一行」时最常见的自述开头 */
const REASONING_LEAD_EN_REGEX = /^(?:we need|need to|need answer|let me|i will|i'll|first,|looking at|the user|this is|okay)/i

/**
 * 描述内再出现 type(scope)!: 前缀：一条正常标题不会在冒号之后重新起一个 conventional 前缀，
 * 出现即说明把多句/多版本（甚至整段推理里的示例）塞进了标题。
 * 只扫白名单 type（COMMIT_TYPE_VALUES），避免把 `https:` 这类正常内容误判成前缀。
 */
const PREFIX_TOKEN_SCAN_RE = new RegExp(`\\b(?:${COMMIT_TYPE_VALUES.join("|")})(?:\\([^)\\n]{1,40}\\))?!?:`, "gi")

/** 英文单词计数（用于「英文远多于中文」的推理文本判定） */
const LATIN_WORD_REGEX = /[A-Za-z]+/g

/** 汉字计数（与 HAN_CHAR_REGEX 同区间，这里需要计数而非「是否存在」） */
const HAN_CHAR_COUNT_REGEX = /[\u4E00-\u9FFF]/g

/**
 * 构建 AI 生成提交信息的规则约束 prompt 片段（单一事实源：AI 生成与生成后校验共用同一套规则描述）。
 * @param config 规则配置（可选规则按开关动态拼接，与 checkCommitRule 校验口径一致）
 */
export function buildCommitRulePrompt(config: CommitRuleConfig): string {
  const parts = [
    `type 必须为 ${COMMIT_TYPE_VALUES.join("/")} 之一`,
    "描述使用中文，不得以句号（. 或 。）结尾",
    `描述不少于 ${config.minSubjectLength} 个字`,
  ]
  // scope 字符集约束仅在开启该规则时下发：规则关闭时不再要求 AI 转小写连字符，
  // 使设置与 AI 产出行为一致（否则会出现"设置里关了、AI 仍按开启生成"的错位）
  if (config.scopeFormatEnabled) {
    parts.splice(1, 0, "scope（可选）仅允许小写字母、数字、连字符；引用模块名时转为小写连字符形式（如 HidHelper → hid-helper）")
  }
  // 首字母大写规则必须下发：校验对小写英文字母开头的描述一判即违规，
  // 而"以英文单词起头 + 中文说明"（如 update README 说明）并不违反"描述使用中文"，
  // 旧注释"中文即天然合规"的判断有误，会导致 AI 偶发产出被校验打回
  if (config.requireCapitalizedSubject) {
    parts.push("描述不要以小写英文字母开头（以英文单词开头时首字母大写，建议直接以中文开头）")
  }
  if (config.detectWipSubject) {
    parts.push("不要以 wip/todo/fixme 等临时标记开头")
  }
  // 形状约束必须下发：模型不遵守时由 checkCommitRule 判违规并降级启发式，
  // 但提示词先讲一遍能显著降低「生成失败/降级」的发生率
  if (config.detectReasoningLeak) {
    parts.push(`描述只写改动本身，禁止输出分析、思考或推理过程（不得以「让我分析」「首先」「We need」等起头，描述内不得再出现 type: 前缀，不超过 ${MAX_SUBJECT_LENGTH} 字符）`)
  }
  if (config.bodyLineLimitEnabled) {
    parts.push(`若输出多行，每行不超过 ${config.maxBodyLineLength} 个字符`)
  }
  return parts.join("；")
}

/**
 * 校验单条提交信息，返回不合规原因；合规返回 null。
 * 规则：type(scope)!: 描述，type 限 feat/fix/chore/docs/style/refactor/test；
 * 另含 GitHub 建议（句号结尾/最短字数/标题正文空行）与可选规则（首字母大写/WIP/scope 格式/正文行长）。
 * @param config 规则配置（阈值 + 可选规则开关），缺省用默认配置，调用点向后兼容
 */
export function checkCommitRule(
  message: string,
  config: CommitRuleConfig = DEFAULT_COMMIT_RULE_CONFIG,
): CommitRuleReasonKey | null {
  const raw = message ?? ""
  if (raw !== raw.trim()) return "whitespace"

  // 先尝试识别 type 前缀，带/不带 scope、breaking ! 均可（文法真源见 utils/commitPrefix）
  const prefix = parseCommitPrefix(raw)
  if (!prefix) return "missingType"

  const {
    type,
    scope,
  } = prefix
  if (!ALLOWED_TYPES.has(type)) return "invalidType"
  if (scope !== undefined) {
    const trimmedScope = scope.trim()
    // "scope 为空"恒校验：写了空括号 `feat(): xxx` 在任何配置下都是笔误，与字符集规则无关
    if (!trimmedScope) return "invalidScope"
    // 字符集规则按开关生效（默认关闭）：见 CommitRuleConfig.scopeFormatEnabled 注释
    if (config.scopeFormatEnabled && !SCOPE_FORMAT_REGEX.test(trimmedScope)) return "invalidScopeFormat"
  }

  // 冒号后必须恰好一个空格，再接非空描述
  const afterColon = prefix.rest
  if (!afterColon.startsWith(" ")) return "badSeparator"
  if (afterColon.length > 1 && afterColon[1] === " ") return "badSeparator"

  // 冒号后按首个换行拆分为 subject（首行）与 body（后续），长度/句号/中文判定只作用于 subject，避免 body 内容干扰
  const subjectAndBody = afterColon.slice(1)
  const newlineIdx = subjectAndBody.indexOf("\n")
  const subject = newlineIdx === -1 ? subjectAndBody : subjectAndBody.slice(0, newlineIdx)
  const body = newlineIdx === -1 ? "" : subjectAndBody.slice(newlineIdx + 1)

  if (!subject) return "emptySubject"
  // 开关开启时优先判定「像 AI 分析过程」：这类文本常同时触发非中文/过短，
  // 先报本原因才能把用户引向「重试或换模型」，而不是白改文案（d2f2df8 就是这么过闸门的）
  if (config.detectReasoningLeak && looksLikeReasoningSubject(subject, config)) return "reasoningLeak"
  // 描述必须包含中文（type/scope 保持英文 conventional commit 格式）；优先于过短/句号判定，避免英文描述误报为过短
  if (!HAN_CHAR_REGEX.test(subject)) return "notChinese"
  // 可选规则：描述首字母大写（仅小写英文字母开头判违规，中文/大写/数字/符号开头天然合规）
  if (config.requireCapitalizedSubject && SUBJECT_NOT_CAPITALIZED_REGEX.test(subject)) return "subjectNotCapitalized"
  // 可选规则：WIP 临时提交检测（"wip: xxx" 已被 missingType 拦截，此处针对 "feat: WIP xxx" 描述开头标记）
  if (config.detectWipSubject && WIP_SUBJECT_REGEX.test(subject)) return "wipSubject"
  if (TRAILING_PERIOD_REGEX.test(subject)) return "subjectEndsWithPeriod"
  if (subject.length < config.minSubjectLength) return "subjectTooShort"
  // 多行消息：body 首行去空白后非空 = subject 与正文之间缺少空行（单行提交 body 为空串不受影响）
  if (body && body.split("\n")[0].trim() !== "") return "missingBlankLine"
  // 可选规则：正文行长限制（body 逐行超限判违规，空行长度 0 天然合规）
  if (config.bodyLineLimitEnabled && body.split("\n").some((line) => line.length > config.maxBodyLineLength)) return "bodyLineTooLong"
  return null
}

/** 聚合提交条目为提交规则检查统计结果（违规列表按日期降序；merge 提交豁免且不计入检查数——消息由 git 自动生成） */
export function analyzeCommitRuleCompliance(
  entries: CommitAnalysisEntry[],
  config: CommitRuleConfig = DEFAULT_COMMIT_RULE_CONFIG,
): CommitRuleCheckStats {
  const violations: CommitRuleViolation[] = []
  /** 实际参与规则判定的提交数（排除 merge：它们既不会被判违规，也不应计入合规率分母） */
  let checkedCount = 0
  for (const entry of entries) {
    // merge 提交（"Merge branch ..." 等）非用户书写，且线性 rebase 无法修正，不计违规
    if (entry.isMerge) continue
    checkedCount++
    const reason = checkCommitRule(entry.message, config)
    if (reason) {
      violations.push({ ...entry, reason })
    }
  }
  violations.sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0))

  const countByReason = new Map<CommitRuleReasonKey, number>()
  for (const v of violations) {
    countByReason.set(v.reason, (countByReason.get(v.reason) ?? 0) + 1)
  }
  const byReason = [...countByReason.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count)

  return {
    totalCommits: checkedCount,
    violationCount: violations.length,
    compliantCount: checkedCount - violations.length,
    byReason,
    violations,
  }
}

/**
 * 启发式修正提交信息；无法可靠修复时返回空串。
 * 可确定性修正的格式问题（trim、代码块/引号包裹、空 scope、多余空格、句号结尾、scope 非法字符、首字母大写）
 * + 缺少 type（按描述关键词推断 type 补全）；非法 type / 空描述 / 非中文描述 / 描述过短无法可靠推断，返回空串。
 * 结果经 checkCommitRule 终验，仅返回完全合规的修正结果；原多行正文可随标题一起通过校验时予以保留。
 */
export function fixCommitMessageHeuristically(
  message: string,
  config: CommitRuleConfig = DEFAULT_COMMIT_RULE_CONFIG,
): string {
  const raw = stripWrapping((message ?? "").trim()).replace(/\r\n?/g, "\n")
  if (!raw) return ""

  const newlineIdx = raw.indexOf("\n")
  const subjectLine = newlineIdx === -1 ? raw : raw.slice(0, newlineIdx)
  const bodyRaw = newlineIdx === -1 ? "" : raw.slice(newlineIdx + 1)
  const fixedSubject = fixSubjectLine(subjectLine, config)
  if (!fixedSubject) return ""
  if (bodyRaw) {
    const rest = bodyRaw.startsWith("\n") ? `\n${bodyRaw}` : `\n\n${bodyRaw}`
    const withBody = `${fixedSubject}${rest}`
    // 原正文仍合规时保留（避免多行提交信息被降级成单行）；正文本身违规时退回单行
    if (checkCommitRule(withBody, config) === null) return withBody
  }
  return checkCommitRule(fixedSubject, config) === null ? fixedSubject : ""
}

/** 启发式修订单行标题：type 补全/小写、scope 规范化、句号去除、首字母大写；返回结果不做终验（由调用方统一校验） */
function fixSubjectLine(line: string, config: CommitRuleConfig): string {
  const raw = line.trim()
  if (!raw) return ""

  const prefix = parseCommitPrefix(raw)
  // 缺少 type 前缀：从描述关键词推断 type 补全（描述非中文仍不可修，保持中文强制）
  if (!prefix) {
    if (!HAN_CHAR_REGEX.test(raw)) return ""
    // 无前缀的文本也可能是模型散文（如「让我分析这些改动。…」）：不得靠关键词猜 type 把它洗成合规消息，
    // d2f2df8 的 `feat` 前缀正是这么推断出来的（散文里恰有「功能」二字 → 命中 feat 关键词）
    if (config.detectReasoningLeak && looksLikeReasoningSubject(raw, config)) return ""
    const subject = capitalizeLeadingLatin(raw.replace(/[.。]+$/, "").trim(), config)
    return subject ? `${inferType(subject)}: ${subject}` : ""
  }

  const {
    type,
    scope,
    bang,
  } = prefix
  // type 大小写规范化（AI/手输大写 type 常见笔误，如 Feat → feat）
  const normalizedType = type.toLowerCase()
  if (!ALLOWED_TYPES.has(normalizedType)) return ""

  // 去掉结尾句号（可确定性修正），trim 后为空视为不可修
  const subject = capitalizeLeadingLatin(prefix.rest.trim().replace(/[.。]+$/, "").trim(), config)
  if (!subject) return ""
  // 无法自动生成中文描述时视为不可修复，交由 AI 处理
  if (!HAN_CHAR_REGEX.test(subject)) return ""

  const scopePart = normalizeScope(scope, config)
  return `${normalizedType}${scopePart ? `(${scopePart})` : ""}${bang || ""}: ${subject}`
}

/** 可选规则"首字母大写"的确定性修正：仅当描述以小写英文字母开头时改首字母大写（规则关闭时不改动） */
function capitalizeLeadingLatin(subject: string, config: CommitRuleConfig): string {
  if (!config.requireCapitalizedSubject || !SUBJECT_NOT_CAPITALIZED_REGEX.test(subject)) return subject
  return subject.charAt(0).toUpperCase() + subject.slice(1)
}

/**
 * scope 规范化：仅在"scope 格式校验"开启时改写字符集。
 * 规则关闭时任意写法（大写/中文/下划线）均判合规，保留原样——否则会把 `feat(用户模块)` 改写成
 * `feat(----)`，与设置里"关闭即不限写法"的承诺相反。
 * 规则开启时若转换后已无任何字母数字（如全中文 scope），直接省略该 scope，避免产出 `feat(----)` 这类无意义片段。
 */
function normalizeScope(scope: string | undefined, config: CommitRuleConfig): string {
  const trimmed = (scope ?? "").trim()
  if (!trimmed) return ""
  if (!config.scopeFormatEnabled) return trimmed
  // 必须先转小写再替换非法字符：反序会把大写字母本身当成非法字符（HidHelper → -id-elper），
  // 与 prompt 声明的「HidHelper → hid-helper」相反
  const normalized = trimmed.toLowerCase().replace(/[^a-z0-9-]/g, "-")
  return /[a-z0-9]/.test(normalized) ? normalized : ""
}

/**
 * 去掉 AI 偶发包裹的 Markdown 代码块与成对引号（否则合法提交信息会被误判为"缺少 type"并改写成语义错误的 type）。
 *
 * 代码块只在「整段被包裹」时才旧实现能处理；`"```\nfeat: …\n```\n希望有帮助"` 这种
 * 「代码块 + 寒暄」会让整条信息被判成缺前缀。这里改为：只要以围栏开头，就取到闭合围栏为止，
 * 围栏之后的解释性文字一并丢弃（提交信息不需要它）。
 */
function stripWrapping(raw: string): string {
  let out = raw.trim()
  if (out.startsWith("```")) {
    const firstNewline = out.indexOf("\n")
    if (firstNewline >= 0) {
      const close = out.indexOf("\n```", firstNewline + 1)
      out = (close < 0 ? out.slice(firstNewline + 1) : out.slice(firstNewline + 1, close)).trim()
    }
  }
  if (out.length >= 2) {
    const pairs: Record<string, string> = { "\"": "\"", "'": "'", "“": "”", "‘": "’" }
    const closing = pairs[out.charAt(0)]
    if (closing && out.endsWith(closing)) out = out.slice(1, -1).trim()
  }
  return out
}

/**
 * 丢掉 AI 写在提交信息之前的寒暄/说明行。
 *
 * 典型形态：`好的，以下是提交信息：\n\nfeat: 新增导出功能`。旧实现取首行当标题，
 * 把「好的，以下是提交信息：」按关键词推断成 chore 提交出去 —— 能过校验，但内容是垃圾。
 * 判定规则保守：首个非空行已是合法前缀就原样返回；只有后面确实存在前缀行时才切过去，
 * 避免把「AI 省略了 type、但描述本身合法」的正常输出改坏（那种情况仍走关键词推断）。
 */
function stripAiPreamble(raw: string): string {
  const lines = raw.split("\n")
  const firstContent = lines.findIndex((line) => line.trim() !== "")
  if (firstContent < 0) return raw
  if (COMMIT_PREFIX_RE.test(lines[firstContent].trim())) return raw
  const prefixed = lines.findIndex((line, index) => index > firstContent && COMMIT_PREFIX_RE.test(line.trim()))
  return prefixed < 0 ? raw : lines.slice(prefixed).join("\n").trim()
}

/**
 * AI 输出的确定性后处理：仅对标题行做 type 小写、scope 规范化、句号去除与首字母大写，正文行原样保留；
 * 标题与正文之间缺失空行时确定性补齐（missingBlankLine 规则），避免多行要点因格式细节被整体丢弃；
 * 规范化后仍违规返回空串（交由调用方降级启发式）。
 */
export function normalizeCommitMessageFormat(message: string, config: CommitRuleConfig): string {
  const raw = stripAiPreamble(stripWrapping((message ?? "").replace(/\r\n?/g, "\n").trim()))
  if (!raw) return ""
  const newlineIdx = raw.indexOf("\n")
  const subjectLine = newlineIdx === -1 ? raw : raw.slice(0, newlineIdx)
  const bodyRaw = newlineIdx === -1 ? "" : raw.slice(newlineIdx + 1)
  const fixedSubject = fixCommitMessageHeuristically(subjectLine, config)
  if (!fixedSubject) return ""
  const rest = bodyRaw === ""
    ? ""
    : bodyRaw.startsWith("\n") ? `\n${bodyRaw}` : `\n\n${bodyRaw}`
  const fixed = `${fixedSubject}${rest}`
  if (checkCommitRule(fixed, config) === null) return fixed
  // 正文违规（如正文单行超长）时退回合规的标题行：保住 AI 产出的有效标题，
  // 比整条丢弃、降级到对原提交信息的启发式修正更可靠
  return checkCommitRule(fixedSubject, config) === null ? fixedSubject : ""
}

/**
 * 描述是否像模型的分析/思考过程而不是提交标题（纯判定，不做修正）。
 *
 * 只认强信号，宁可漏也不要误伤手写标题：标题过长、口癖开头、描述内第二个前缀、英文远多于中文。
 * 判定刻意不做「多句号」这类模糊规则 —— 正常标题里出现「修复 A。同步 B」的手写习惯不该被拦。
 * @param subject 冒号后的描述（不含 type/scope 前缀）
 * @param config 规则配置（只用它的最短字数放宽长度上限，见 SUBJECT_LENGTH_SLACK）
 */
function looksLikeReasoningSubject(subject: string, config: CommitRuleConfig): boolean {
  const s = (subject ?? "").trim()
  if (!s) return false
  if (s.length > Math.max(MAX_SUBJECT_LENGTH, config.minSubjectLength + SUBJECT_LENGTH_SLACK)) return true
  if (REASONING_PREFIX_ZH_REGEX.test(s) || REASONING_LEAD_EN_REGEX.test(s)) return true
  // 描述内出现第二个 `type:` 前缀（白名单 scan，不会把 `https:` 当成前缀）
  if ((s.match(PREFIX_TOKEN_SCAN_RE) ?? []).length > 0) return true
  // 英文单词 ≥8 且汉字 ≤8：补 notChinese「含 1 个汉字即放行」的盲区，
  // 同时放过「中文说明 + 少量英文标识符」的正常标题
  const latinWords = (s.match(LATIN_WORD_REGEX) ?? []).length
  const hanChars = (s.match(HAN_CHAR_COUNT_REGEX) ?? []).length
  return latinWords >= 8 && hanChars <= 8
}

/**
 * AI 原始输出是否像分析过程（供生成链路区分降级原因，见 CommitMsgGenerator）。
 *
 * 与 normalizeCommitMessageFormat 共用同一套判定：剥代码块/引号 → 取首个非空行 →
 * 有前缀则取描述部分，再跑 looksLikeReasoningSubject。这样「校验判违规」与
 * 「降级原因说是分析过程」不会出现两套口径。
 * @param message AI 原始返回文本
 * @param config 规则配置（detectReasoningLeak 关闭时恒为 false，与校验口径一致）
 */
export function looksLikeAiReasoning(message: string, config: CommitRuleConfig): boolean {
  if (!config.detectReasoningLeak) return false
  const raw = stripWrapping((message ?? "").replace(/\r\n?/g, "\n").trim())
  if (!raw) return false
  const firstContent = raw.split("\n").find((line) => line.trim() !== "")
  if (!firstContent) return false
  const prefix = parseCommitPrefix(firstContent.trim())
  return looksLikeReasoningSubject(prefix ? prefix.rest.trim() : firstContent.trim(), config)
}

/** 从描述关键词推断 conventional commit type（命中顺序即优先级，无匹配默认 chore） */
function inferType(subject: string): string {
  if (/修复|解决|错误|异常|缺陷|崩溃|bug/i.test(subject)) return "fix"
  if (/新增|添加|实现|支持|功能|feat/i.test(subject)) return "feat"
  if (/重构|优化|精简|拆分|合并|提取|抽象|调整/i.test(subject)) return "refactor"
  if (/文档|注释|说明|readme/i.test(subject)) return "docs"
  if (/测试|用例|单测/i.test(subject)) return "test"
  if (/样式|格式|布局|排版/i.test(subject)) return "style"
  return "chore"
}
