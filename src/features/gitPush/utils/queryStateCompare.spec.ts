// src/features/gitPush/utils/queryStateCompare.spec.ts — 推送状态「是否相同」的判据
//
// 背景：pushStatuses 是快照语义，下游按引用变化决定是否重算/重渲染。若把新增的
// `needsPushAny`（其它分支待推送）漏出比较，状态下该变的时候就不会写回，卡片按钮停在旧态。
import type { PushStatusInfo } from "../types/storage"
import {
  describe,
  expect,
  it,
} from "vitest"
import { isSamePushStatus } from "./queryStateCompare"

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
