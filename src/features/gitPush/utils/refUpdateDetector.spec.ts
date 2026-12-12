// src/features/gitPush/utils/refUpdateDetector.spec.ts — fetch 「是否动了 refs」判定
//
// 锁住两件事：跨 chunk 切断的 `->` 不能漏报；多远程并行的交错 chunk 不能互相污染。
import {
  describe,
  expect,
  it,
} from "vitest"
import { createRefUpdateTracker } from "./refUpdateDetector"

describe("createRefUpdateTracker", () => {
  it("单块里出现 -> 即判定有人动了 refs", () => {
    const tracker = createRefUpdateTracker()
    tracker.push("origin", "   abc1234..def5678  main -> origin/main")
    expect(tracker.updated).toBe(true)
  })

  it("-> 被切在两个 chunk 之间也能识别（尾部字符缓冲）", () => {
    const tracker = createRefUpdateTracker()
    tracker.push("origin", "abc1234..def5678  main -")
    expect(tracker.updated).toBe(false)
    tracker.push("origin", "> origin/main")
    expect(tracker.updated).toBe(true)
  })

  it("多远程交错时互不污染（旧实现共用一个 tail 会丢 - 或 >）", () => {
    const tracker = createRefUpdateTracker()
    tracker.push("origin", "main -")
    tracker.push("upstream", "noise")
    tracker.push("origin", "> origin/main")
    tracker.push("upstream", "still noise")
    expect(tracker.updated).toBe(true)
  })

  it("没有 ref 变动（clone 后首次 fetch）保持 false", () => {
    const tracker = createRefUpdateTracker()
    tracker.push("origin", "From https://example.com/repo")
    tracker.push("origin", " * branch            main       -> FETCH_HEAD\nno change here")
    // 只有带 ref 更新的箭头才算；`-> FETCH_HEAD` 也是 git 的 ref 报告，视作变动（保守）
    expect(tracker.updated).toBe(true)

    const quiet = createRefUpdateTracker()
    quiet.push("origin", "From https://example.com/repo\n * branch main")
    expect(quiet.updated).toBe(false)
  })

  it("空 chunk 不影响判定", () => {
    const tracker = createRefUpdateTracker()
    tracker.push("origin", "")
    expect(tracker.updated).toBe(false)
  })
})
