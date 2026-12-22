import { describe, expect, it } from "vitest"
import { isReviewScopeAvailable, reconcileScopeOverrides } from "./reviewScope"

describe("reviewScope", () => {
  it("以文件真实暂存态判断范围是否可用", () => {
    expect(isReviewScopeAvailable({
      path: "a.ts",
      staged: true,
      unstaged: true,
    }, true)).toBe(true)
    expect(isReviewScopeAvailable({
      path: "a.ts",
      staged: true,
      unstaged: false,
    }, false)).toBe(false)
    expect(isReviewScopeAvailable({
      path: "u.ts",
      staged: false,
      unstaged: true,
    }, false)).toBe(true)
  })

  it("只裁掉已不存在的范围，没有变化时返回原对象", () => {
    const overrides = {
      "both.ts": true,
      "gone.ts": false,
      "only-staged.ts": false,
    }
    const files = [
      {
        path: "both.ts",
        staged: true,
        unstaged: true,
      },
      {
        path: "only-staged.ts",
        staged: true,
        unstaged: false,
      },
    ]
    expect(reconcileScopeOverrides(overrides, files)).toEqual({ "both.ts": true })

    const stable = { "both.ts": true }
    expect(reconcileScopeOverrides(stable, files)).toBe(stable)
  })
})
