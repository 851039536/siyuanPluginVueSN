// 敏感信息人工标记：不可逆标识、出现位置摘要、按标记筛选与本地库读写。
//
// 这里刻意不接触界面：原文只进入 HMAC 输入，不返回给调用方；持久库只接收
// resolutionKey / evidence 两个摘要。扫描器与本模块必须共用同一套算法，否则
// 下一轮扫描会永远认为“证据变了”。
import type {
  SecretFinding,
  SecretResolution,
  SecretResolutionKind,
  SecretResolutionStore,
  SecretScanScope,
  SecretScanViewMode,
} from "../types/meta"
import { getNodeCrypto } from "@/utils/nodeModules"

/** 标记库结构版本（只在本地存储中使用，不进入项目导入导出） */
export const SECRET_RESOLUTION_VERSION = 1

/** 规则判定状态：只有前两种会被默认扫描折叠 */
export type SecretFindingStatus = "pending" | "cleaned" | "falsePositive" | "changed"

/** 界面行：finding 保留原来的脱敏字段，status 由当前标记与证据计算 */
export interface SecretFindingView {
  finding: SecretFinding
  status: SecretFindingStatus
  mark?: SecretResolution
}

/** 计数口径：pending 包含 changed（changed 单独显示为需复核） */
export interface SecretScanViewCounts {
  total: number
  pending: number
  cleaned: number
  falsePositive: number
  changed: number
  hidden: number
  visible: number
}

export interface SecretScanView {
  /** 当前视图模式应显示的命中 */
  items: SecretFindingView[]
  /** 全部命中（与模式无关），供计数与切换展示复用 */
  allItems: SecretFindingView[]
  counts: SecretScanViewCounts
  mode: SecretScanViewMode
}

function sha256Hex(input: string): string | null {
  const crypto = getNodeCrypto()?.crypto
  if (!crypto) return null
  return crypto.createHash("sha256").update(input, "utf8").digest("hex")
}

/** 生成新的本地 HMAC 密钥（32 字节随机数，十六进制） */
export function createSecretMarkerKey(): string | null {
  const crypto = getNodeCrypto()?.crypto
  if (!crypto) return null
  try {
    return crypto.randomBytes(32).toString("hex")
  } catch {
    return null
  }
}

/** 是否是本模块生成的 32 字节密钥 */
export function isValidSecretMarkerKey(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/i.test(value)
}

/**
 * 命中值的本地匹配标识：HMAC-SHA256(markerKey, 规则 id + 原文)。
 *
 * 不能直接用 `SecretFinding.id`（64 位 FNV）：它足够做一次扫描的聚合键，但
 * 用作永久折叠会有碰撞误隐藏的风险。密钥来自本机，换机器/换应用数据目录不通用。
 */
export function secretResolutionKey(ruleId: string, raw: string, markerKey: string): string | null {
  if (!ruleId || !raw || !isValidSecretMarkerKey(markerKey)) return null
  const crypto = getNodeCrypto()?.crypto
  if (!crypto) return null
  try {
    return crypto.createHmac("sha256", markerKey)
      .update(`v1\u0000${ruleId}\u0000${raw}`, "utf8")
      .digest("hex")
  } catch {
    return null
  }
}

/** 单个出现位置的不可逆摘要；commit/path/line 本身不写入持久库的标记主体 */
export function secretOccurrenceDigest(commit: string, path: string, line: number): string | null {
  return sha256Hex(`v1\u0000${commit}\u0000${path}\u0000${line}`)
}

/** 将位置摘要异或进累加器（与出现顺序无关） */
export function xorSecretEvidence(accumulator: string, digest: string): string {
  const a = accumulator || "0".repeat(digest.length)
  if (a.length !== digest.length) return a
  let result = ""
  for (let i = 0; i < digest.length; i += 2) {
    const byte = Number.parseInt(a.slice(i, i + 2), 16) ^ Number.parseInt(digest.slice(i, i + 2), 16)
    result += byte.toString(16).padStart(2, "0")
  }
  return result
}

/**
 * 收尾位置摘要：把出现次数与异或累加器再哈希。
 *
 * 出现次数让“同一位置又出现一次”也能改变摘要；异或覆盖全部位置而不是界面仅展示的 5 条。
 */
export function finalizeSecretEvidence(accumulator: string, occurrences: number): string | null {
  if (!/^[0-9a-f]{64}$/i.test(accumulator) || !Number.isInteger(occurrences) || occurrences < 1) return null
  return sha256Hex(`v1\u0000${accumulator.toLowerCase()}\u0000${occurrences}`)
}

/** 从刚完成的结果生成一条标记；缺少安全字段时返回 null（调用方必须禁用标记操作） */
export function createSecretResolution(
  finding: SecretFinding,
  kind: SecretResolutionKind,
  scope: SecretScanScope,
  markedAt = new Date().toISOString(),
): SecretResolution | null {
  if (!finding.resolutionKey || !finding.evidence) return null
  if (kind !== "cleaned" && kind !== "falsePositive") return null
  if (!/^[0-9a-f]{64}$/i.test(finding.evidence)) return null
  return { kind, evidence: finding.evidence, markedAt, scope }
}

/** 当前命中是否符合某个仍成立的标记（证据完全一致才算） */
export function secretFindingStatus(
  finding: SecretFinding,
  marks: Readonly<Record<string, SecretResolution>> | undefined,
): { status: SecretFindingStatus, mark?: SecretResolution } {
  if (!marks || !finding.resolutionKey) return { status: "pending" }
  const mark = marks[finding.resolutionKey]
  if (!mark) return { status: "pending" }
  if (!finding.evidence || mark.evidence !== finding.evidence) return { status: "changed", mark }
  return { status: mark.kind, mark }
}

/** 按当前模式筛选并计数；changed 永不被折叠 */
export function buildSecretScanView(
  findings: readonly SecretFinding[],
  marks: Readonly<Record<string, SecretResolution>> | undefined,
  mode: SecretScanViewMode,
): SecretScanView {
  const allItems: SecretFindingView[] = findings.map((finding) => {
    const state = secretFindingStatus(finding, marks)
    return { finding, status: state.status, ...(state.mark ? { mark: state.mark } : {}) }
  })
  const counts: SecretScanViewCounts = {
    total: allItems.length,
    pending: 0,
    cleaned: 0,
    falsePositive: 0,
    changed: 0,
    hidden: 0,
    visible: 0,
  }
  for (const item of allItems) {
    if (item.status === "pending") counts.pending++
    else if (item.status === "changed") {
      counts.pending++
      counts.changed++
    } else if (item.status === "cleaned") counts.cleaned++
    else counts.falsePositive++
  }
  counts.hidden = counts.cleaned + counts.falsePositive
  counts.visible = mode === "all"
    ? allItems.length
    : allItems.filter((item) => item.status === "pending" || item.status === "changed").length
  return {
    items: mode === "all"
      ? allItems
      : allItems.filter((item) => item.status === "pending" || item.status === "changed"),
    allItems,
    counts,
    mode,
  }
}

/** 把本地仓库路径规范化成标记库的归属键（只在 Windows 盘符/UNC 上忽略大小写） */
export function normalizeSecretRepoPath(path: string): string {
  const trimmed = String(path ?? "").trim().replace(/\\/g, "/").replace(/\/+$/, "")
  if (!trimmed) return ""
  if (/^[a-z]:\//i.test(trimmed) || trimmed.startsWith("//")) return trimmed.toLowerCase()
  return trimmed
}

/** 取某仓库的标记表（没有返回空对象；调用方不修改它） */
export function secretMarksForRepo(
  store: SecretResolutionStore | null | undefined,
  repoPath: string,
): Record<string, SecretResolution> {
  const key = normalizeSecretRepoPath(repoPath)
  if (!key || !store || store.version !== SECRET_RESOLUTION_VERSION) return {}
  return store.repos[key] ?? {}
}

function isResolution(value: unknown): value is SecretResolution {
  if (!value || typeof value !== "object") return false
  const item = value as Partial<SecretResolution>
  return (item.kind === "cleaned" || item.kind === "falsePositive")
    && typeof item.evidence === "string" && /^[0-9a-f]{64}$/i.test(item.evidence)
    && typeof item.markedAt === "string" && item.markedAt.length > 0
    && (item.scope === "all" || item.scope === "recent")
}

/**
 * 只保留结构完整的记录；未知版本/坏记录一律当作“没有标记”，宁可显示也不能误隐藏。
 * 不被 TypedStorage 的浅合并保护：嵌套 repos 必须逐层校验。
 */
export function sanitizeSecretResolutionStore(raw: unknown): SecretResolutionStore {
  const empty: SecretResolutionStore = { version: SECRET_RESOLUTION_VERSION, revision: "", repos: {} }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return empty
  const candidate = raw as Partial<SecretResolutionStore>
  if (candidate.version !== SECRET_RESOLUTION_VERSION) return empty
  if (!candidate.repos || typeof candidate.repos !== "object" || Array.isArray(candidate.repos)) return empty
  const repos: Record<string, Record<string, SecretResolution>> = {}
  for (const [repoKey, marks] of Object.entries(candidate.repos)) {
    if (!normalizeSecretRepoPath(repoKey) || !marks || typeof marks !== "object" || Array.isArray(marks)) continue
    const clean: Record<string, SecretResolution> = {}
    for (const [id, mark] of Object.entries(marks)) {
      if (/^[0-9a-f]{64}$/i.test(id) && isResolution(mark)) {
        clean[id] = {
          kind: mark.kind,
          evidence: mark.evidence.toLowerCase(),
          markedAt: mark.markedAt,
          scope: mark.scope,
        }
      }
    }
    if (Object.keys(clean).length > 0) repos[normalizeSecretRepoPath(repoKey)] = clean
  }
  return {
    version: SECRET_RESOLUTION_VERSION,
    revision: typeof candidate.revision === "string" ? candidate.revision : "",
    repos,
  }
}

/** 写入/更新一条标记（按 resolutionKey 覆盖同一密钥值的旧基线） */
export function putSecretResolution(
  store: SecretResolutionStore,
  repoPath: string,
  resolutionKey: string,
  resolution: SecretResolution,
  revision: string,
): SecretResolutionStore {
  const key = normalizeSecretRepoPath(repoPath)
  if (!key || !/^[0-9a-f]{64}$/i.test(resolutionKey) || !isResolution(resolution) || !revision) return store
  return {
    version: SECRET_RESOLUTION_VERSION,
    revision,
    repos: {
      ...store.repos,
      [key]: { ...(store.repos[key] ?? {}), [resolutionKey]: resolution },
    },
  }
}

/** 删除一条标记；没有可删记录时原样返回 */
export function removeSecretResolution(
  store: SecretResolutionStore,
  repoPath: string,
  resolutionKey: string,
  revision: string,
): SecretResolutionStore {
  const key = normalizeSecretRepoPath(repoPath)
  const marks = key ? store.repos[key] : undefined
  if (!marks || !(resolutionKey in marks) || !revision) return store
  const nextMarks = { ...marks }
  delete nextMarks[resolutionKey]
  const repos = { ...store.repos }
  if (Object.keys(nextMarks).length === 0) delete repos[key]
  else repos[key] = nextMarks
  return { version: SECRET_RESOLUTION_VERSION, revision, repos }
}
