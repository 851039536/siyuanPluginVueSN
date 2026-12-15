// src/features/docAnalysis/utils/publishActions.spec.ts — 发布文本组合（纯函数）
import { describe, expect, it } from "vitest"
import { buildPublishMarkdown } from "./publishActions"

const ENABLED = { enabled: true, text: "关注公众号" }
const DISABLED = { enabled: false, text: "关注公众号" }

describe("buildPublishMarkdown", () => {
  it("剥离 front matter，按需补标题并追加推广文案", () => {
    const md = "---\ntitle: A\n---\n\n正文"
    expect(buildPublishMarkdown(md, "标题", ENABLED)).toBe("# 标题\n\n正文\n\n---\n\n**关注公众号**")
  })

  it("正文已有同名 H1 时不重复标题", () => {
    expect(buildPublishMarkdown("# 标题\n\n正文", "标题", DISABLED)).toBe("# 标题\n\n正文")
  })

  it("关闭推广时不追加尾部", () => {
    expect(buildPublishMarkdown("正文", "", DISABLED)).toBe("正文")
  })

  it("无标题草稿只保留当前编辑内容", () => {
    expect(buildPublishMarkdown("当前草稿", "", ENABLED)).toBe("当前草稿\n\n---\n\n**关注公众号**")
  })
})
