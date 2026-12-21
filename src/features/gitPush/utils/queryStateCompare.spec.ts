// src/features/gitPush/utils/queryStateCompare.spec.ts — 推送状态「是否相同」的判据
//
// 背景：pushStatuses 是快照语义，下游按引用变化决定是否重算/重渲染。若把新增的
// `needsPushAny`（其它分支待推送）漏出比较，状态下该变的时候就不会写回，卡片按钮停在旧态。
import type { PushStatusInfo } from "../types/storage"
import type { WorkingTreeInfo, WorkingTreeSummary } from "../types/storage"
import {
  describe,
  expect,
  it,
} from "vitest"
import {
  isSamePushStatus,
  isSameWorkingTreeSummary,
  toWorkingTreeSummary,
} from "./queryStateCompare"

function status(patch: Partial<PushStatusInfo> = {}): PushStatusInfo {
  return {
    branch: "main",
    remotes: { github: { ahead: 0, behind: 0, noUpstream: false } },
    needsPush: false,
    ...patch,
  }
}

describe("isSamePushStatus", () => {
  it("needsPushAny 变化必须视为不同（决定按钮能否点击）", () => {
    expect(isSamePushStatus(status(), status({ needsPush: true, needsPushAny: true }))).toBe(false)
    expect(isSamePushStatus(
      status({ needsPush: true, needsPushAny: true }),
      status({ needsPush: true, needsPushAny: true }),
    )).toBe(true)
  })

  it("缺省字段按 false 归一：undefined 与 false 不算差异", () => {
    expect(isSamePushStatus(status(), status({ needsPushAny: false }))).toBe(true)
  })

  it("远程计数/上游/错误变化仍视为不同", () => {
    expect(isSamePushStatus(status(), status({
      remotes: { github: { ahead: 0, behind: 2, noUpstream: false } },
    }))).toBe(false)
    expect(isSamePushStatus(status(), status({
      remotes: { github: { ahead: 0, behind: 0, noUpstream: true } },
    }))).toBe(false)
    expect(isSamePushStatus(status(), status({
      remotes: { github: { ahead: 0, behind: 0, noUpstream: false, error: "x" } },
    }))).toBe(false)
  })

  it("前值缺失视为不同（初次写入必须落到 UI）", () => {
    expect(isSamePushStatus(undefined, status())).toBe(false)
  })
})

function workingTree(patch: Partial<WorkingTreeInfo> = {}): WorkingTreeInfo {
  return {
    branch: "main",
    files: [],
    stagedCount: 0,
    unstagedCount: 0,
    untrackedCount: 0,
    hasChanges: false,
    ...patch,
  }
}

describe("工作区摘要（WorkingTreeSummary）", () => {
  it("完整结果转摘要：文件总数 / 冲突标志派生正确", () => {
    const summary = toWorkingTreeSummary(workingTree({
      files: [
        { path: "a.ts", status: "modified", staged: false },
        { path: "b.ts", status: "unmerged", staged: true },
      ],
      stagedCount: 1,
      unstagedCount: 1,
      hasChanges: true,
    }))
    expect(summary).toEqual({
      branch: "main",
      fileCount: 2,
      stagedCount: 1,
      unstagedCount: 1,
      untrackedCount: 0,
      hasChanges: true,
      hasConflicts: true,
    } satisfies WorkingTreeSummary)
  })

  it("摘要比较：计数 / 文件数 / 冲突标志 / 分支任一变化即不同", () => {
    const base = toWorkingTreeSummary(workingTree({ files: [{ path: "a.ts", status: "modified", staged: false }], unstagedCount: 1, hasChanges: true }))
    expect(isSameWorkingTreeSummary(undefined, base)).toBe(false)
    expect(isSameWorkingTreeSummary(base, { ...base })).toBe(true)
    expect(isSameWorkingTreeSummary(base, { ...base, branch: "dev" })).toBe(false)
    expect(isSameWorkingTreeSummary(base, { ...base, fileCount: 2 })).toBe(false)
    expect(isSameWorkingTreeSummary(base, { ...base, unstagedCount: 2 })).toBe(false)
    expect(isSameWorkingTreeSummary(base, { ...base, hasConflicts: true })).toBe(false)
  })
})
