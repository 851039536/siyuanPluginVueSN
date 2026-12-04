import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import {
  computeRetryDelayMs,
  DEFAULT_AI_RETRY_POLICY,
  isRetryableAiError,
  isRetryableHttpStatus,
  parseRetryAfterMs,
  runWithRetry,
} from "./aiRetry"

/** 构造一个带 HTTP 状态码的错误（与 aiApi 的 AiHttpError 形状一致） */
function httpError(status: number, retryAfterMs: number | null = null): Error {
  const error = new Error(`HTTP ${status}`) as Error & { status: number, retryAfterMs: number | null }
  error.status = status
  error.retryAfterMs = retryAfterMs
  return error
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("isRetryableHttpStatus", () => {
  it.each([
    [429, true],
    [500, true],
    [502, true],
    [503, true],
    [599, true],
    [400, false],
    [401, false],
    [403, false],
    [404, false],
    [422, false],
    [200, false],
  ])("%i → %s", (status, expected) => {
    expect(isRetryableHttpStatus(status)).toBe(expected)
  })
})

describe("parseRetryAfterMs", () => {
  const now = Date.parse("2026-12-04T00:00:00Z")

  it("按秒解析", () => {
    expect(parseRetryAfterMs("2")).toBe(2000)
    expect(parseRetryAfterMs("0.5")).toBe(500)
  })

  it("按 HTTP-date 解析", () => {
    expect(parseRetryAfterMs("Thu, 04 Dec 2026 00:00:05 GMT", now)).toBe(5000)
  })

  it("空值/非法值返回 null", () => {
    expect(parseRetryAfterMs(null)).toBeNull()
    expect(parseRetryAfterMs("")).toBeNull()
    expect(parseRetryAfterMs("not-a-date")).toBeNull()
  })

  it("上限钳制到 30s", () => {
    expect(parseRetryAfterMs("120")).toBe(30_000)
    expect(parseRetryAfterMs("Thu, 04 Dec 2026 01:00:00 GMT", now)).toBe(30_000)
  })
})

describe("computeRetryDelayMs", () => {
  const noJitter = () => 0.5 // 抖动项为 0

  it("指数退避（无抖动）", () => {
    expect(computeRetryDelayMs(1, DEFAULT_AI_RETRY_POLICY, null, noJitter)).toBe(800)
    expect(computeRetryDelayMs(2, DEFAULT_AI_RETRY_POLICY, null, noJitter)).toBe(1600)
    expect(computeRetryDelayMs(3, DEFAULT_AI_RETRY_POLICY, null, noJitter)).toBe(3200)
  })

  it("封顶 maxDelayMs", () => {
    expect(computeRetryDelayMs(10, DEFAULT_AI_RETRY_POLICY, null, noJitter)).toBe(8000)
  })

  it("抖动落在 ±jitterRatio 内", () => {
    const low = computeRetryDelayMs(1, DEFAULT_AI_RETRY_POLICY, null, () => 0)
    const high = computeRetryDelayMs(1, DEFAULT_AI_RETRY_POLICY, null, () => 1)
    expect(low).toBe(640)
    expect(high).toBe(960)
  })

  it("Retry-After 优先于指数退避", () => {
    expect(computeRetryDelayMs(1, DEFAULT_AI_RETRY_POLICY, 5000, noJitter)).toBe(5000)
  })
})

describe("isRetryableAiError", () => {
  it("429 / 5xx 可重试，4xx 不可重试", () => {
    expect(isRetryableAiError(httpError(429))).toBe(true)
    expect(isRetryableAiError(httpError(503))).toBe(true)
    expect(isRetryableAiError(httpError(401))).toBe(false)
    expect(isRetryableAiError(httpError(400))).toBe(false)
  })

  it("取消与超时不重试", () => {
    const abort = new DOMException("aborted", "AbortError")
    const timeout = new DOMException("timeout", "TimeoutError")
    expect(isRetryableAiError(abort)).toBe(false)
    expect(isRetryableAiError(timeout)).toBe(false)
  })

  it("网络层 TypeError 可重试，普通错误不可重试", () => {
    expect(isRetryableAiError(new TypeError("Failed to fetch"))).toBe(true)
    expect(isRetryableAiError(new Error("业务错误"))).toBe(false)
    expect(isRetryableAiError(null)).toBe(false)
  })
})

describe("runWithRetry", () => {
  it("失败两次后成功，并按次数回调", async () => {
    const sleep = vi.fn(async () => {})
    const onRetry = vi.fn()
    const task = vi.fn(async (attempt: number) => {
      if (attempt < 3) throw httpError(503)
      return "ok"
    })

    const result = await runWithRetry(task, { sleep, onRetry })

    expect(result).toBe("ok")
    expect(task).toHaveBeenCalledTimes(3)
    expect(onRetry).toHaveBeenCalledTimes(2)
    expect(onRetry).toHaveBeenNthCalledWith(1, expect.objectContaining({ attempt: 1, maxAttempts: 3 }))
    expect(onRetry).toHaveBeenNthCalledWith(2, expect.objectContaining({ attempt: 2, maxAttempts: 3 }))
    expect(sleep).toHaveBeenCalledTimes(2)
  })

  it("耗尽尝试次数后抛出最后一次错误", async () => {
    const sleep = vi.fn(async () => {})
    const task = vi.fn(async () => {
      throw httpError(500)
    })

    await expect(runWithRetry(task, { sleep })).rejects.toThrow("HTTP 500")
    expect(task).toHaveBeenCalledTimes(DEFAULT_AI_RETRY_POLICY.maxAttempts)
  })

  it("不可重试的错误立即抛出", async () => {
    const sleep = vi.fn(async () => {})
    const task = vi.fn(async () => {
      throw httpError(401)
    })

    await expect(runWithRetry(task, { sleep })).rejects.toThrow("HTTP 401")
    expect(task).toHaveBeenCalledTimes(1)
    expect(sleep).not.toHaveBeenCalled()
  })

  it("用户取消后不再重试", async () => {
    const controller = new AbortController()
    controller.abort()
    const sleep = vi.fn(async () => {})
    const task = vi.fn(async () => {
      throw httpError(503)
    })

    await expect(runWithRetry(task, { sleep, signal: controller.signal })).rejects.toThrow("HTTP 503")
    expect(task).toHaveBeenCalledTimes(1)
  })

  it("自定义 shouldRetry 可阻止重试（流式已有输出）", async () => {
    const sleep = vi.fn(async () => {})
    const task = vi.fn(async () => {
      throw httpError(503)
    })

    await expect(
      runWithRetry(task, { sleep, shouldRetry: () => false }),
    ).rejects.toThrow("HTTP 503")
    expect(task).toHaveBeenCalledTimes(1)
  })

  it("Retry-After 决定等待时长", async () => {
    const sleep = vi.fn(async () => {})
    let calls = 0
    const task = vi.fn(async () => {
      calls++
      if (calls === 1) throw httpError(429, 5000)
      return "ok"
    })

    await runWithRetry(task, { sleep, random: () => 0.5 })

    expect(sleep).toHaveBeenCalledWith(5000, undefined)
  })
})
