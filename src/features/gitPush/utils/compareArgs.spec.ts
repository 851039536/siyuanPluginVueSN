// 对比参数构造（纯函数）单测：三点/两点范围、name-status、重命名检测与路径限定。
import { describe, expect, it } from "vitest"
import {
  buildCompareDiffArgs,
  buildCompareLogArgs,
  buildCompareRange,
} from "./gitDiffArgs"

describe("buildCompareRange", () => {
  it("缺省三点（与托管平台 compare 口径一致）", () => {
    expect(buildCompareRange({ base: "main", target: "feature" })).toBe("main...feature")
  })

  it("threeDot=false 退化为两点", () => {
    expect(buildCompareRange({ base: "main", target: "feature", threeDot: false })).toBe("main..feature")
  })

  it("两端去空白（UI 输入可能带空格）", () => {
    expect(buildCompareRange({ base: " main ", target: " feature " })).toBe("main...feature")
  })
})

describe("buildCompareDiffArgs", () => {
  it("默认带补丁安全参数、重命名检测与三点范围", () => {
    const args = buildCompareDiffArgs({ base: "main", target: "feature" })
    expect(args).toContain("--no-color")
    expect(args).toContain("--no-ext-diff")
    expect(args).toContain("-M")
    expect(args).toContain("main...feature")
    expect(args).not.toContain("--name-status")
  })

  it("name-status 模式只取清单，并保留路径限定", () => {
    const args = buildCompareDiffArgs({
      base: "main",
      target: "feature",
      nameStatus: true,
      filePath: "src/a.ts",
    })
    expect(args).toContain("--name-status")
    expect(args[args.length - 2]).toBe("--")
    expect(args[args.length - 1]).toBe("src/a.ts")
  })

  it("上下文行数透传为 -U<n>", () => {
    expect(buildCompareDiffArgs({ base: "a", target: "b", context: 10 })).toContain("-U10")
  })

  it("工作区模式只用基线（git diff <base>），不拼三点/两点范围", () => {
    const args = buildCompareDiffArgs({
      base: " main ",
      target: "feature",
      worktree: true,
      nameStatus: true,
      filePath: "src/a.ts",
    })
    expect(args).toContain("main")
    expect(args).not.toContain("feature")
    expect(args.join(" ")).not.toContain("main...feature")
    expect(args.join(" ")).not.toContain("main..feature")
    expect(args).toContain("--name-status")
    expect(args.slice(-2)).toEqual(["--", "src/a.ts"])
  })
})

describe("buildCompareLogArgs", () => {
  it("提交列表用两点（B 独有提交）并带字段分隔格式", () => {
    const args = buildCompareLogArgs({ base: "main", target: "feature" })
    expect(args).toContain("main..feature")
    expect(args).not.toContain("main...feature")
    expect(args.some((arg) => arg.includes("%H%x00%s%x00%an%x00%aI"))).toBe(true)
  })

  it("maxCount 透传；不传时不加限制", () => {
    expect(buildCompareLogArgs({ base: "a", target: "b", maxCount: 50 })).toContain("--max-count=50")
    expect(buildCompareLogArgs({ base: "a", target: "b" }).some((arg) => arg.startsWith("--max-count"))).toBe(false)
  })
})
