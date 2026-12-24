/**
 * 操作日志 - 写入清洗
 *
 * 日志只接受面向审查的展示文本，不接受原始对象。本文件做第二层防护：
 * 截断超长字段、去除控制字符，并清理 URL 凭据、查询串及常见令牌形态。
 */
import type {
  OperationLogEntry,
  OperationLogFact,
  OperationLogOutcome,
  OperationLogSpec,
  OperationLogTrigger,
} from "./types"
import { OPERATION_LOG_VERSION } from "./types"

export const MAX_TITLE_LENGTH = 120
export const MAX_TARGET_LENGTH = 160
export const MAX_FACT_LENGTH = 160
export const MAX_FACT_LABEL_LENGTH = 40
export const MAX_FACTS = 8
export const MAX_ERROR_LENGTH = 400
export const MAX_SCOPE_LENGTH = 40
export const MAX_ACTION_LENGTH = 80

const SENSITIVE_LABEL = /密码|口令|密钥|凭据|令牌|password|passwd|passcode|token|secret|api[\s_-]*key|authorization|cookie|credential/i

/** 清除控制字符并把连续空白压成单空格。 */
function stripControls(value: string): string {
  let result = ""
  for (const char of value) {
    const code = char.charCodeAt(0)
    if (code === 9 || code === 10 || code === 13 || code === 32) {
      result += " "
    } else if (code >= 32 && code !== 127) {
      result += char
    }
  }
  return result.replace(/\s+/g, " ").trim()
}

function cleanUrl(raw: string): string {
  try {
    const url = new URL(raw)
    url.username = ""
    url.password = ""
    url.search = ""
    url.hash = ""
    return url.toString()
  } catch {
    // 非法 URL 不走 URL 解析：至少去掉 userinfo、查询串和片段
    return raw
      .replace(/\/\/[^/?#@\s]+@/g, "//")
      .replace(/[?#].*$/, "")
  }
}

/**
 * 清洗可能出现在标题、目标或失败原因里的敏感文本。
 *
 * 这不是凭据识别的替代品：调用方仍必须只传安全字段。此处只兜底处理常见的
 * URL 凭据、Bearer/Basic 凭据和 `token=...` 一类形态。
 */
export function redactSensitiveText(input: string): string {
  let text = stripControls(input)
  text = text.replace(/\b(?:https?|ftp):\/\/[^\s<>"']+/gi, match => cleanUrl(match))
  text = text.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 [已隐藏]")
  text = text.replace(
    /\b(password|passwd|passcode|token|secret|api[_-]?key|authorization|cookie|credential)s?\s*([:=])\s*([^\s,;]+)/gi,
    "$1$2[已隐藏]",
  )
  text = text.replace(/(密码|口令|密钥|凭据|令牌)\s*([:：=])\s*([^\s,;]+)/g, "$1$2[已隐藏]")
  return text
}

function limit(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value
  return `${value.slice(0, Math.max(1, maxLength - 1))}…`
}

function cleanText(value: string, maxLength: number): string {
  return limit(redactSensitiveText(value), maxLength)
}

export function sanitizeFactList(facts: readonly OperationLogFact[] | undefined): OperationLogFact[] {
  if (!facts || facts.length === 0) return []
  const result: OperationLogFact[] = []
  for (const fact of facts) {
    if (!fact || typeof fact.label !== "string" || typeof fact.value !== "string") continue
    const label = stripControls(fact.label)
    // 敏感主题的计数无法仅凭文字可靠地区分，直接不作为事实展示；宁可少记。
    if (!label || SENSITIVE_LABEL.test(label)) continue
    const value = cleanText(fact.value, MAX_FACT_LENGTH)
    if (!value) continue
    result.push({
      label: limit(redactSensitiveText(label), MAX_FACT_LABEL_LENGTH),
      value,
    })
    if (result.length >= MAX_FACTS) break
  }
  return result
}

function sanitizeOutcome(outcome: OperationLogOutcome): OperationLogOutcome {
  return outcome === "partial" || outcome === "failed" || outcome === "cancelled"
    ? outcome
    : "success"
}

function sanitizeTrigger(trigger: OperationLogTrigger | undefined): OperationLogTrigger {
  return trigger === "background" || trigger === "system" ? trigger : "user"
}

export interface OperationLogEntryMeta {
  id: string
  at: number
  outcome: OperationLogOutcome
  durationMs?: number
  error?: string
}

/** 把调用方的展示字段与结果字段归一为可落盘的版本。 */
export function buildOperationLogEntry(
  spec: OperationLogSpec,
  meta: OperationLogEntryMeta,
): OperationLogEntry {
  const title = cleanText(spec.title || "", MAX_TITLE_LENGTH) || "操作"
  const target = spec.target ? cleanText(spec.target, MAX_TARGET_LENGTH) : ""
  const scope = spec.scope ? cleanText(spec.scope, MAX_SCOPE_LENGTH) : ""
  const action = limit(stripControls(spec.action || "unknown"), MAX_ACTION_LENGTH) || "unknown"
  const facts = sanitizeFactList(spec.facts)
  const error = meta.error ? cleanText(meta.error, MAX_ERROR_LENGTH) : ""
  const duration = typeof meta.durationMs === "number" && Number.isFinite(meta.durationMs)
    ? Math.max(0, Math.round(meta.durationMs))
    : undefined

  return {
    v: OPERATION_LOG_VERSION,
    id: meta.id,
    at: Number.isFinite(meta.at) ? meta.at : Date.now(),
    module: spec.module,
    ...(scope ? { scope } : {}),
    action,
    title,
    ...(target ? { target } : {}),
    ...(facts.length ? { facts } : {}),
    outcome: sanitizeOutcome(meta.outcome),
    ...(error ? { error } : {}),
    ...(duration !== undefined ? { durationMs: duration } : {}),
    trigger: sanitizeTrigger(spec.trigger),
  }
}

/** 把未知异常压成单行、已清洗的原因；不保存堆栈。 */
export function describeOperationError(error: unknown): string {
  let raw = "操作未完成"
  if (error instanceof Error) {
    raw = error.message ? `${error.name}: ${error.message}` : error.name
  } else if (typeof error === "string" && error.trim()) {
    raw = error
  }
  const firstLine = raw.split(/\r?\n/, 1)[0] || "操作未完成"
  return cleanText(firstLine, MAX_ERROR_LENGTH)
}

/** 运行时形状校验：读取 NDJSON 时拒绝损坏行与未知版本。 */
export function isOperationLogEntry(value: unknown): value is OperationLogEntry {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const entry = value as Record<string, unknown>
  if (entry.v !== OPERATION_LOG_VERSION) return false
  if (typeof entry.id !== "string" || !entry.id) return false
  if (typeof entry.at !== "number" || !Number.isFinite(entry.at)) return false
  if (typeof entry.module !== "string" || !entry.module) return false
  if (typeof entry.action !== "string" || !entry.action) return false
  if (typeof entry.title !== "string" || !entry.title) return false
  if (entry.outcome !== "success" && entry.outcome !== "partial"
    && entry.outcome !== "failed" && entry.outcome !== "cancelled") return false
  if (entry.trigger !== "user" && entry.trigger !== "background" && entry.trigger !== "system") return false
  if (entry.target !== undefined && typeof entry.target !== "string") return false
  if (entry.scope !== undefined && typeof entry.scope !== "string") return false
  if (entry.error !== undefined && typeof entry.error !== "string") return false
  if (entry.durationMs !== undefined && typeof entry.durationMs !== "number") return false
  if (entry.facts !== undefined) {
    if (!Array.isArray(entry.facts)) return false
    if (!entry.facts.every(fact => (
      fact && typeof fact === "object"
      && typeof (fact as OperationLogFact).label === "string"
      && typeof (fact as OperationLogFact).value === "string"
    ))) return false
  }
  return true
}
