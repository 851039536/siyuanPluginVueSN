/**
 * AI 请求的有界重试策略（纯策略 + 可注入执行器）
 *
 * 设计约束（见 docs/superPanel-ai-integration-plan.md §P1-6）：
 * - 只重试「值得重试」的错误：HTTP 429 / 5xx、网络层失败
 * - 鉴权、参数、额度类 4xx 一律不重试（重试只会放大失败与耗时）
 * - 用户取消（AbortError）与超时（TimeoutError）不重试
 * - 尊重 Retry-After，但给出上限，避免服务端把交互拖到不可用
 * - 有界：总尝试次数固定，指数退避 + 抖动，等待期间可被取消
 *
 * 允许重试的调用点必须自己保证「重试不会产生重复副作用」：
 * 流式请求只有在本轮尚未收到任何 chunk / reasoning 时才可重试（由调用方判断）。
 */
import type { AiRetryInfo } from "@/types/ai"
import { isAbortError } from "@/utils/abortSignal"

/** 重试策略（次数与退避参数） */
export interface AiRetryPolicy {
  /** 总尝试次数（含首次） */
  maxAttempts: number
  /** 首次退避基数 */
  baseDelayMs: number
  /** 单次退避上限 */
  maxDelayMs: number
  /** 抖动比例（0.2 = ±20%） */
  jitterRatio: number
}

export const DEFAULT_AI_RETRY_POLICY: AiRetryPolicy = {
  maxAttempts: 3,
  baseDelayMs: 800,
  maxDelayMs: 8000,
  jitterRatio: 0.2,
}

/** 服务端 Retry-After 的上限：超过则按上限等待，避免长时间无反馈 */
const MAX_RETRY_AFTER_MS = 30_000

/** HTTP 状态是否值得重试：429 与 5xx；其余（含 4xx）不重试 */
export function isRetryableHttpStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599)
}

/**
 * 解析 Retry-After 头：支持「秒数」与 HTTP-date 两种写法。
 * 无法解析时返回 null（回退到指数退避）；结果会被钳制到 [0, 30s]。
 */
export function parseRetryAfterMs(
  value: string | null | undefined,
  now: number = Date.now(),
): number | null {
  if (!value) return null
  const trimmed = value.trim()
  if (!trimmed) return null

  // 秒数（整数或小数）
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return Math.min(Math.max(0, Math.round(Number.parseFloat(trimmed) * 1000)), MAX_RETRY_AFTER_MS)
  }

  // HTTP-date
  const timestamp = Date.parse(trimmed)
  if (Number.isNaN(timestamp)) return null
  return Math.min(Math.max(0, timestamp - now), MAX_RETRY_AFTER_MS)
}

/** 从错误对象上取 Retry-After（aiApi 的 HTTP 错误会携带该字段） */
export function getRetryAfterMs(error: unknown): number | null {
  const value = (error as { retryAfterMs?: unknown } | null | undefined)?.retryAfterMs
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

/** 错误是否值得重试（Abort / 超时 / 普通业务错误均不重试） */
export function isRetryableAiError(error: unknown): boolean {
  const err = error as { name?: string, status?: number } | null | undefined
  if (!err) return false
  if (err.name === "AbortError" || err.name === "TimeoutError") return false
  if (typeof err.status === "number") return isRetryableHttpStatus(err.status)
  // fetch 网络层失败在浏览器/Electron 中表现为 TypeError（Failed to fetch）
  return error instanceof TypeError
}

/**
 * 计算第 `attempt` 次失败后的等待时长。
 * attempt 为已发生的尝试次数（1 = 首次请求失败）。
 */
export function computeRetryDelayMs(
  attempt: number,
  policy: AiRetryPolicy = DEFAULT_AI_RETRY_POLICY,
  retryAfterMs: number | null = null,
  random: () => number = Math.random,
): number {
  if (retryAfterMs !== null) {
    return Math.min(Math.max(0, retryAfterMs), MAX_RETRY_AFTER_MS)
  }
  const exponential = Math.min(
    policy.maxDelayMs,
    policy.baseDelayMs * 2 ** Math.max(0, attempt - 1),
  )
  const jitter = exponential * policy.jitterRatio * (random() * 2 - 1)
  return Math.max(0, Math.round(exponential + jitter))
}

/** 可被取消的等待（工具流式生成器复用：只在尚未产出事件时等待重试） */
export function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"))
      return
    }
    let timer: ReturnType<typeof setTimeout> | null = null
    const onAbort = () => {
      if (timer) clearTimeout(timer)
      signal?.removeEventListener("abort", onAbort)
      reject(new DOMException("Aborted", "AbortError"))
    }
    timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

export interface RunWithRetryOptions {
  policy?: AiRetryPolicy
  /** 用户取消信号：取消后立即停止重试并抛出原错误 */
  signal?: AbortSignal
  /** 自定义可重试判定（默认 isRetryableAiError） */
  shouldRetry?: (error: unknown, attempt: number) => boolean
  /** 每次重试前回调（UI 提示 / 日志） */
  onRetry?: (info: AiRetryInfo) => void
  /** 测试注入：替换等待实现 */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  random?: () => number
}

/**
 * 有界重试执行器：任务失败且可重试时按策略退避后重跑，直到成功或耗尽尝试次数。
 * 用户取消时立即抛出，不再等待也不重试。
 */
export async function runWithRetry<T>(
  task: (attempt: number) => Promise<T>,
  options: RunWithRetryOptions = {},
): Promise<T> {
  const policy = options.policy ?? DEFAULT_AI_RETRY_POLICY
  const maxAttempts = Math.max(1, Math.floor(policy.maxAttempts))
  const sleep = options.sleep ?? sleepWithAbort

  for (let attempt = 1; ; attempt++) {
    try {
      return await task(attempt)
    } catch (error) {
      if (options.signal?.aborted || isAbortError(error)) throw error
      const retryable = options.shouldRetry
        ? options.shouldRetry(error, attempt)
        : isRetryableAiError(error)
      if (!retryable || attempt >= maxAttempts) throw error

      const delayMs = computeRetryDelayMs(
        attempt,
        policy,
        getRetryAfterMs(error),
        options.random,
      )
      const info: AiRetryInfo = { attempt, maxAttempts, delayMs }
      options.onRetry?.(info)
      console.warn("[aiApi] 请求失败，准备重试", info)
      await sleep(delayMs, options.signal)
    }
  }
}
