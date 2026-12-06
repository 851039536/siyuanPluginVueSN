// 交互式变基计划纯逻辑单测：区间校验、动作编译与消息组合（不依赖 git）。
import { describe, expect, it } from "vitest"
import type { RebaseRangeEntry } from "./rebasePlan"
import {
  buildRebasePlan,
  composeStepMessage,
  resolveRebaseRange,
} from "./rebasePlan"

/** 构造 newest first 的线性链：hashes 从左到右为新 → 旧，旧端父提交为 base */
function chain(hashes: string[], base = "base"): RebaseRangeEntry[] {
  return hashes.map((hash, i) => ({
    hash,
    message: `msg-${hash}`,
    parents: [i + 1 < hashes.length ? hashes[i + 1] : base],
  }))
}

describe("resolveRebaseRange —— 线性区间校验", () => {
  it("截取目标提交到 HEAD 的区间并解析基准父提交", () => {
    const range = resolveRebaseRange(chain(["C", "B", "A"]), "A")
    expect(range.commits.map((c) => c.hash)).toEqual(["C", "B", "A"])
    expect(range.baseHash).toBe("base")
  })

  it("目标只截取到该提交为止（更老的提交不参与）", () => {
    const range = resolveRebaseRange(chain(["C", "B", "A", "X"]), "B")
    expect(range.commits.map((c) => c.hash)).toEqual(["C", "B"])
    expect(range.baseHash).toBe("A")
  })

  it("拒绝 merge 提交", () => {
    const entries = chain(["C", "B", "A"])
    entries[1].parents = ["A", "side"]
    expect(() => resolveRebaseRange(entries, "A")).toThrow("合并提交")
  })

  it("拒绝断链区间", () => {
    const entries = chain(["C", "B", "A"])
    entries[0].parents = ["other"]
    expect(() => resolveRebaseRange(entries, "A")).toThrow("连续的线性区间")
  })

  it("拒绝根提交", () => {
    const entries: RebaseRangeEntry[] = [{ hash: "A", message: "root", parents: [] }]
    expect(() => resolveRebaseRange(entries, "A")).toThrow("根提交")
  })

  it("目标不在已加载日志中时给出明确提示", () => {
    expect(() => resolveRebaseRange(chain(["C", "B"]), "Z")).toThrow("找不到")
  })
})

describe("buildRebasePlan —— 动作编译", () => {
  it("默认顺序全部 pick：每一步一个来源", () => {
    const plan = buildRebasePlan(chain(["C", "B", "A"]), "A", [
      { hash: "A", action: "pick" },
      { hash: "B", action: "pick" },
      { hash: "C", action: "pick" },
    ])
    expect(plan.baseHash).toBe("base")
    expect(plan.steps).toEqual([
      { sources: ["A"], messageModes: ["pick"] },
      { sources: ["B"], messageModes: ["pick"] },
      { sources: ["C"], messageModes: ["pick"] },
    ])
  })

  it("reword 携带新消息", () => {
    const plan = buildRebasePlan(chain(["B", "A"]), "A", [
      { hash: "A", action: "pick" },
      { hash: "B", action: "reword", message: "feat: 新标题" },
    ])
    expect(plan.steps[1]).toEqual({
      sources: ["B"],
      messageModes: ["pick"],
      rewordMessage: "feat: 新标题",
    })
  })

  it("squash / fixup 合并到上一条输出提交", () => {
    const plan = buildRebasePlan(chain(["C", "B", "A"]), "A", [
      { hash: "A", action: "pick" },
      { hash: "B", action: "squash" },
      { hash: "C", action: "fixup" },
    ])
    expect(plan.steps).toHaveLength(1)
    expect(plan.steps[0].sources).toEqual(["A", "B", "C"])
    expect(plan.steps[0].messageModes).toEqual(["pick", "squash", "fixup"])
  })

  it("drop 不产生输出步骤", () => {
    const plan = buildRebasePlan(chain(["C", "B", "A"]), "A", [
      { hash: "A", action: "pick" },
      { hash: "B", action: "drop" },
      { hash: "C", action: "pick" },
    ])
    expect(plan.steps.map((s) => s.sources)).toEqual([["A"], ["C"]])
  })

  it("重排只改变步骤顺序，不改来源集合", () => {
    const plan = buildRebasePlan(chain(["C", "B", "A"]), "A", [
      { hash: "C", action: "pick" },
      { hash: "A", action: "pick" },
      { hash: "B", action: "pick" },
    ])
    expect(plan.steps.map((s) => s.sources[0])).toEqual(["C", "A", "B"])
  })

  it("拒绝全部 drop", () => {
    expect(() => buildRebasePlan(chain(["B", "A"]), "A", [
      { hash: "A", action: "drop" },
      { hash: "B", action: "drop" },
    ])).toThrow("不能丢弃全部提交")
  })

  it("拒绝首条 squash / fixup", () => {
    expect(() => buildRebasePlan(chain(["B", "A"]), "A", [
      { hash: "A", action: "squash" },
      { hash: "B", action: "pick" },
    ])).toThrow("第一条提交不能合并")
  })

  it("拒绝 reword 空消息", () => {
    expect(() => buildRebasePlan(chain(["A"]), "A", [
      { hash: "A", action: "reword", message: "   " },
    ])).toThrow("不能为空")
  })

  it("拒绝选择集合与区间不一致（防 UI 数据过期）", () => {
    expect(() => buildRebasePlan(chain(["B", "A"]), "A", [
      { hash: "A", action: "pick" },
    ])).toThrow("不一致")
    expect(() => buildRebasePlan(chain(["B", "A"]), "A", [
      { hash: "A", action: "pick" },
      { hash: "B", action: "pick" },
      { hash: "B", action: "pick" },
    ])).toThrow("不一致")
  })
})

describe("composeStepMessage —— 消息组合", () => {
  const messages = new Map([
    ["A", "feat: A\n\nbody A"],
    ["B", "fix: B"],
    ["C", "test: C"],
  ])

  it("pick 只取本条消息", () => {
    const msg = composeStepMessage({ sources: ["A"], messageModes: ["pick"] }, messages)
    expect(msg).toBe("feat: A\n\nbody A")
  })

  it("reword 覆盖第一条消息", () => {
    const msg = composeStepMessage({
      sources: ["A"],
      messageModes: ["pick"],
      rewordMessage: "feat: rewritten",
    }, messages)
    expect(msg).toBe("feat: rewritten")
  })

  it("squash 追加消息、fixup 丢弃本条消息", () => {
    const msg = composeStepMessage({
      sources: ["A", "B", "C"],
      messageModes: ["pick", "squash", "fixup"],
    }, messages)
    expect(msg).toBe("feat: A\n\nbody A\n\nfix: B")
  })

  it("缺失消息时跳过，不产生多余空行", () => {
    const msg = composeStepMessage({
      sources: ["A", "missing", "C"],
      messageModes: ["pick", "squash", "squash"],
    }, messages)
    expect(msg).toBe("feat: A\n\nbody A\n\ntest: C")
  })
})
