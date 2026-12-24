import { describe, expect, it } from "vitest"
import { NonRetryableError, runWithRetriesOrThrow } from "./concurrency"

describe("runWithRetriesOrThrow", () => {
  it("成功时直接返回", async () => {
    let attempts = 0
    await runWithRetriesOrThrow(async () => { attempts++ })
    expect(attempts).toBe(1)
  })

  it("不可重试错误立即抛出，不额外等待退避", async () => {
    let attempts = 0
    await expect(runWithRetriesOrThrow(async () => {
      attempts++
      throw new NonRetryableError("permanent")
    })).rejects.toThrow("permanent")
    expect(attempts).toBe(1)
  })
})
