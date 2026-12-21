import { describe, expect, it } from "vitest"
import { CANCELED_MESSAGE, isCanceledError } from "./errors"

describe("isCanceledError", () => {
  it("signal 已中止时即使错误不是取消也按取消；未中止才看文案", () => {
    const controller = new AbortController()
    expect(isCanceledError(new Error("其他错误"), controller.signal)).toBe(false)
    expect(isCanceledError(new Error(CANCELED_MESSAGE))).toBe(true)
    expect(isCanceledError(new Error(`包装：${CANCELED_MESSAGE}`))).toBe(true)
    controller.abort()
    expect(isCanceledError(new Error("其他错误"), controller.signal)).toBe(true)
    expect(isCanceledError("timeout")).toBe(false)
    expect(isCanceledError(null)).toBe(false)
  })
})
