// usePushStatusView 派生判据回归测试：状态分类优先级、徽章文案与推送判定
//
// 背景：卡片徽章曾以 `gp-*` CSS 类作为中间产物（类名再映射回 Tag variant），
// 现统一为 RemoteSyncKind 语义分类 + RemoteSyncView 单次派生。本测试锁住三件事：
//   A. 分叉（既领先又落后）优先于纯 ahead，避免配色被 ahead 抢先；
//   B. noUpstream 且有本地提交视为 ahead；空仓库（ahead=0）不显示徽章但仍放行尝试；
//   C. 无状态时分类为空串、文案为空、needsPushFor 放行点击。
import type { PushStatusInfo } from "../types/storage"
import {
  describe,
  expect,
  it,
} from "vitest"
import { ref } from "vue"
import { usePushStatusView } from "./usePushStatusView"

function makeStatus(remotes: PushStatusInfo["remotes"]): PushStatusInfo {
  return { branch: "main", remotes, needsPush: false }
}

function setup(remotes: PushStatusInfo["remotes"]) {
  return usePushStatusView(ref({ p1: makeStatus(remotes) }))
}

describe("usePushStatusView —— 状态分类与判定", () => {
  it("分叉优先于 ahead，文案同时展示上下行数量", () => {
    const view = setup({
      github: { ahead: 2, behind: 3, noUpstream: false },
    })

    expect(view.remoteView("p1", "github")).toEqual({ kind: "diverged", label: "↑2 ↓3" })
    expect(view.needsPushFor("p1", "github")).toBe(true)
  })

  it("noUpstream 且有本地提交视为 ahead；空仓库不显示徽章但仍允许尝试", () => {
    const view = setup({
      github: { ahead: 4, behind: 0, noUpstream: true },
      gitee: { ahead: 0, behind: 0, noUpstream: true },
    })

    expect(view.remoteView("p1", "github")).toEqual({ kind: "ahead", label: "↑4" })
    // 空仓库：没有可推送的提交，不进入 ahead 分类、不显示 +0 徽章
    expect(view.remoteView("p1", "gitee")).toEqual({ kind: "synced", label: "" })
    // 但单平台仍放行尝试（远程分支尚未建立）
    expect(view.needsPushFor("p1", "gitee")).toBe(true)
  })

  it("落后、已同步与无状态的边界", () => {
    const view = setup({
      github: { ahead: 0, behind: 2, noUpstream: false },
      gitee: { ahead: 0, behind: 0, noUpstream: false },
    })

    expect(view.remoteView("p1", "github")).toEqual({ kind: "behind", label: "↓2" })
    expect(view.needsPushFor("p1", "github")).toBe(false)
    expect(view.remoteView("p1", "gitee")).toEqual({ kind: "synced", label: "" })
    // 尚未检测（无条目）：分类/文案为空，但允许点击推送
    expect(view.remoteView("p1", "cnb")).toEqual({ kind: "", label: "" })
    expect(view.needsPushFor("p1", "cnb")).toBe(true)
  })

  it("状态检查失败：必须归为 error，不能伪装成已同步", () => {
    const view = setup({
      github: { ahead: 0, behind: 0, noUpstream: false, error: "路径失效" },
    })

    expect(view.remoteView("p1", "github")).toEqual({
      kind: "error",
      label: "!",
      message: "路径失效",
    })
    // 失败状态不可点击推送：ahead/behind 都不可信
    expect(view.needsPushFor("p1", "github")).toBe(false)
  })
})

describe("usePushStatusView —— 全部分支模式的待推送", () => {
  it("其它分支待推送（needsPushAny）时放行该远程，但落后端仍需先拉取", () => {
    const view = usePushStatusView(ref({
      p1: {
        branch: "main",
        remotes: {
          github: { ahead: 0, behind: 0, noUpstream: false },
          gitee: { ahead: 0, behind: 2, noUpstream: false },
        },
        needsPush: true,
        needsPushAny: true,
      },
    }))

    // 当前分支已同步，但其它分支有提交：push --all 会一并推上去
    expect(view.needsPushFor("p1", "github")).toBe(true)
    // 落后端推上去会被拒：仍然禁用，先拉取
    expect(view.needsPushFor("p1", "gitee")).toBe(false)
    // 强推入口只看当前分支：这里不应出现
    expect(view.currentBranchNeedsPush("p1")).toBe(false)
  })

  it("当前分支本身待推送时，强推入口出现", () => {
    const view = usePushStatusView(ref({
      p1: {
        branch: "main",
        remotes: { github: { ahead: 2, behind: 0, noUpstream: false } },
        needsPush: true,
      },
    }))

    expect(view.currentBranchNeedsPush("p1")).toBe(true)
  })
})
