import { describe, expect, it } from "vitest"
import {
  selectWorkspaceWatchIds,
  WORKSPACE_WATCH_MAX_PROJECTS,
} from "./workspaceWatchPolicy"

describe("selectWorkspaceWatchIds", () => {
  it("展开项优先，去重，只保留当前可见项目", () => {
    const eligible = new Set(["open", "v1", "v2", "v3", "v4"])
    expect(selectWorkspaceWatchIds(["open", "v1", "gone", "v1", "v2", "v3", "v4"], eligible, 3))
      .toEqual(["open", "v1", "v2"])
  })

  it("默认上限有界，空/非法上限返回空集合", () => {
    const ids = Array.from({ length: WORKSPACE_WATCH_MAX_PROJECTS + 5 }, (_, i) => `p${i}`)
    expect(selectWorkspaceWatchIds(ids, new Set(ids))).toHaveLength(WORKSPACE_WATCH_MAX_PROJECTS)
    expect(selectWorkspaceWatchIds(ids, new Set(ids), 0)).toEqual([])
    expect(selectWorkspaceWatchIds(ids, new Set(ids), -2)).toEqual([])
    expect(selectWorkspaceWatchIds(ids, new Set(ids), Number.NaN)).toEqual([])
  })
})
