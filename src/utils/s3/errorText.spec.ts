// src/utils/s3/errorText.spec.ts — S3 错误文本摘要与日志闸门
import { describe, expect, it } from "vitest"
import {
  compactS3ErrorText,
  createErrorLogGate,
  summarizeS3ErrorBody,
  summarizeS3ErrorText,
} from "./errorText"

describe("compactS3ErrorText", () => {
  it("折叠换行与连续空白", () => {
    expect(compactS3ErrorText("  S3   request\n failed\t ")).toBe("S3 request failed")
  })

  it("超长文本截断并追加省略号", () => {
    expect(compactS3ErrorText("abcdefghij", 5)).toBe("abcde…")
  })

  it("按码点截断，不切断 emoji 代理对", () => {
    expect(compactS3ErrorText("😀😀😀😀", 2)).toBe("😀😀…")
  })

  it("空文本保持为空串", () => {
    expect(compactS3ErrorText("   \n ")).toBe("")
  })
})

describe("summarizeS3ErrorBody", () => {
  it("空响应体保持原有占位文案", () => {
    expect(summarizeS3ErrorBody("  ")).toBe("(empty body)")
  })

  it("HTML 错误页优先取 title 并反转义实体", () => {
    const html = "<!DOCTYPE html><html><head><title>502 &amp; Bad Gateway</title></head><body><h1>502</h1></body></html>"
    expect(summarizeS3ErrorBody(html)).toBe("502 & Bad Gateway")
  })

  it("无 title 的 HTML 去标签、去脚本样式并折叠空白", () => {
    const html = "<html><head><style>.x{color:red}</style></head><body><h1>Service Unavailable</h1><script>alert(1)</script><p>Please retry later.</p></body></html>"
    expect(summarizeS3ErrorBody(html)).toBe("Service Unavailable Please retry later.")
  })

  it("纯文本响应体超过上限时截断", () => {
    const text = "e".repeat(20)
    expect(summarizeS3ErrorBody(text, 6)).toBe("eeeeee…")
  })
})

describe("createErrorLogGate", () => {
  it("同一消息只放行一次，消息变化后再放行", () => {
    const gate = createErrorLogGate()
    expect(gate.shouldLog("A")).toBe(true)
    expect(gate.shouldLog("A")).toBe(false)
    expect(gate.shouldLog("B")).toBe(true)
    expect(gate.shouldLog("B")).toBe(false)
  })

  it("reset 后允许同一消息重新记录", () => {
    const gate = createErrorLogGate()
    expect(gate.shouldLog("A")).toBe(true)
    gate.reset()
    expect(gate.shouldLog("A")).toBe(true)
  })
})

describe("summarizeS3ErrorText", () => {
  it("空文本保持为空串（调用方仍可回退）", () => {
    expect(summarizeS3ErrorText("  ")).toBe("")
  })

  it("底层异常 message 里的 HTML 错误页也只保留短标题", () => {
    const html = "<!DOCTYPE html><html><head><title>503 Service Unavailable</title></head><body><h1>503</h1></body></html>"
    expect(summarizeS3ErrorText(html)).toBe("503 Service Unavailable")
  })
})
