// src/features/gitPush/utils/commitPrefix.spec.ts — 提交信息前缀文法单元测试
//
// 这段文法是「校验 / 修正 / 面板按钮」三处共用的真源，行为必须与拆分前逐例一致：
// 尤其是 `feat(a)!:` 这类带 scope 与破坏性标记的写法，替换类型时不能把 scope 丢掉。
import { describe, expect, it } from "vitest"
import {
  applyCommitType,
  applyTemplatePrefix,
  COMMIT_PREFIX_RE,
  isIncompleteCommitMessage,
  parseCommitPrefix,
} from "./commitPrefix"

describe("parseCommitPrefix", () => {
  it("解析 type / scope / 破坏性标记与剩余文本", () => {
    expect(parseCommitPrefix("feat(a)!: 描述")).toMatchObject({
      raw: "feat(a)!:",
      type: "feat",
      scope: "a",
      bang: "!",
      rest: " 描述",
    })
    expect(parseCommitPrefix("fix: 描述")).toMatchObject({
      type: "fix",
      scope: undefined,
      bang: "",
      rest: " 描述",
    })
  })

  it("没有前缀时返回 null（含中文开头、纯描述）", () => {
    expect(parseCommitPrefix("更新了登录逻辑")).toBeNull()
    expect(parseCommitPrefix("feat 描述")).toBeNull()
    expect(COMMIT_PREFIX_RE.test("Fix: 描述")).toBe(true)
  })
})

describe("isIncompleteCommitMessage", () => {
  it("空串 / 只有前缀 / 前缀加空白都算未填写完成", () => {
    expect(isIncompleteCommitMessage("")).toBe(true)
    expect(isIncompleteCommitMessage("   ")).toBe(true)
    expect(isIncompleteCommitMessage("feat: ")).toBe(true)
    expect(isIncompleteCommitMessage("feat(a)!:   ")).toBe(true)
  })

  it("有描述、或只是裸单词时不算未完成", () => {
    expect(isIncompleteCommitMessage("feat: 描述")).toBe(false)
    expect(isIncompleteCommitMessage("feat")).toBe(false)
    expect(isIncompleteCommitMessage("更新了登录逻辑")).toBe(false)
  })
})

describe("applyCommitType", () => {
  it("已有前缀只换 type，保留 scope 与破坏性标记", () => {
    expect(applyCommitType("feat(a)!: 描述", "fix")).toBe("fix(a)!: 描述")
    expect(applyCommitType("chore: 描述", "docs")).toBe("docs: 描述")
  })

  it("无前缀时前置 type，并在冒号后补一个空格", () => {
    expect(applyCommitType("更新了登录逻辑", "fix")).toBe("fix: 更新了登录逻辑")
    expect(applyCommitType("", "feat")).toBe("feat: ")
  })

  it("冒号后无空格的旧输入不会产生双空格", () => {
    expect(applyCommitType("feat:描述", "fix")).toBe("fix: 描述")
  })
})

describe("applyTemplatePrefix", () => {
  it("已有前缀时整体替换，保留其后的描述", () => {
    expect(applyTemplatePrefix("feat(a): 描述", "chore: 模板 ")).toBe("chore: 模板 描述")
  })

  it("无前缀时直接前置模板", () => {
    expect(applyTemplatePrefix("描述", "fix: ")).toBe("fix: 描述")
  })
})
