import type { FileChange } from "../types/storage"
import { describe, expect, it } from "vitest"
import { planMissingDiffRequests } from "./reviewRequestPlan"

function file(path: string): FileChange {
  return { path } as FileChange
}

describe("planMissingDiffRequests", () => {
  it("默认档只补变更集外的文件；首屏整包未到时不抢跑", () => {
    const visibleFiles = [file("tracked.ts"), file("untracked.ts")]
    const base = {
      visibleFiles,
      scopeOf: () => "unstaged" as const,
      contextOf: () => 0,
      hasCached: () => false,
      isFresh: () => true,
      isLoading: () => false,
      inChangeset: (f: FileChange) => f.path === "tracked.ts",
      isChangesetLoading: () => false,
      shouldAutoLoad: () => true,
    }
    expect(planMissingDiffRequests({
      ...base,
      isChangesetLoading: () => true,
    })).toEqual([])
    expect(planMissingDiffRequests(base).map((request) => request.file.path))
      .toEqual(["untracked.ts"])
  })

  it("旧版本占位要重取，但已在途的不重复发", () => {
    const f = file("a.ts")
    const base = {
      visibleFiles: [f],
      scopeOf: () => "unstaged" as const,
      contextOf: () => 0,
      hasCached: () => true,
      isFresh: () => false,
      isLoading: () => false,
      inChangeset: () => false,
      isChangesetLoading: () => false,
      shouldAutoLoad: () => true,
    }
    expect(planMissingDiffRequests(base)).toHaveLength(1)
    expect(planMissingDiffRequests({
      ...base,
      isLoading: () => true,
    })).toEqual([])
    expect(planMissingDiffRequests({
      ...base,
      isFresh: () => true,
    })).toEqual([])
  })

  it("展开档不受整包加载影响，按档位缓存的新鲜度单独判定", () => {
    const f = file("a.ts")
    const request = (isFresh: boolean) => planMissingDiffRequests({
      visibleFiles: [f],
      scopeOf: () => "staged" as const,
      contextOf: () => 80,
      hasCached: () => true,
      isFresh: () => isFresh,
      isLoading: () => false,
      inChangeset: () => true,
      isChangesetLoading: () => true,
      shouldAutoLoad: () => false,
    })
    expect(request(true)).toEqual([])
    expect(request(false)).toEqual([{
      file: f,
      scope: "staged",
      context: 80,
    }])
  })
})
