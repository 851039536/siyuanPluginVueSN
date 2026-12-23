import { describe, expect, it } from "vitest"
import type { OpPipelineLane } from "../types/pipeline"
import {
  applyDetail,
  applyRemoteProgress,
  applyStage,
  capStageHistory,
  createLane,
  elapsedSeconds,
  finalizeLane,
  groupHighlightKey,
  isLaneHighlighted,
  isLaneTerminal,
  laneHighlightKey,
  laneRunTimings,
  markRetry,
  markSkip,
  markStalled,
  PIPELINE_STAGE_LABEL_KEY,
  PULL_STAGE_PLAN,
  PUSH_STAGE_PLAN,
  SMART_PULL_STAGE_PLAN,
  COMMIT_STAGE_PLAN,
  STASH_STAGE_PLAN,
  STASH_DROP_STAGE_PLAN,
  SWITCH_STAGE_PLAN,
  DISCARD_STAGE_PLAN,
  QUICK_COMMIT_STAGE_PLAN,
  FETCH_STAGE_PLAN,
} from "./opPipeline"

function makeLane(): OpPipelineLane {
  return createLane({
    id: "lane-1",
    key: "github",
    batchId: "batch-1",
    op: "push",
    label: "GitHub",
    plan: PUSH_STAGE_PLAN,
    now: 1000,
  })
}

describe("opPipeline", () => {
  it("可排队的远程进度按到达顺序折叠，终态不再变化", () => {
    let lane = applyRemoteProgress(
      makeLane(),
      { target: "github", kind: "stage", stage: "enumerating", percent: 20, detail: "Enumerating 20%" },
      1500,
    )
    lane = applyRemoteProgress(
      lane,
      { target: "github", kind: "detail", detail: "remote: checking" },
      1600,
    )
    lane = applyRemoteProgress(
      lane,
      { target: "github", kind: "stage", stage: "counting", percent: 10, detail: "Counting 10%" },
      2000,
    )
    expect(lane.stages.find((stage) => stage.key === "enumerating")).toMatchObject({
      status: "done",
      startedAt: 1500,
      endedAt: 2000,
    })
    expect(lane.stages.find((stage) => stage.key === "counting")).toMatchObject({
      status: "running",
      percent: 10,
      startedAt: 2000,
    })
    const terminal = finalizeLane(lane, "fail", 2500)
    expect(applyRemoteProgress(
      terminal,
      { target: "github", kind: "detail", detail: "late line" },
      2600,
    )).toBe(terminal)
  })

  it("耗时换算只取整秒并避免负值", () => {
    expect(elapsedSeconds(1000, undefined, 2999)).toBe(1)
    expect(elapsedSeconds(1000, 2500, 9999)).toBe(1)
    expect(elapsedSeconds(1000, undefined, 500)).toBe(0)
  })

  it("创建时所有阶段 pending", () => {
    const lane = makeLane()
    expect(lane.status).toBe("running")
    expect(lane.visible).toBe(false)
    expect(lane.stages.every((s) => s.status === "pending")).toBe(true)
  })

  it("跳到后续阶段时中间阶段标 skipped 而非 done", () => {
    const lane = applyStage(makeLane(), "compressing", 50, "Compressing objects: 50%", 2000)
    expect(lane.stages.map((s) => s.status)).toEqual([
      "skipped", "skipped", "skipped", "skipped", "running", "pending", "pending", "pending",
    ])
    expect(lane.stages[4]).toMatchObject({ percent: 50, startedAt: 2000 })
  })

  it("推送阶段按 git 输出顺序排列，增量压缩独立于压缩对象", () => {
    expect(PUSH_STAGE_PLAN).toEqual([
      "prepare", "enumerating", "counting", "deltaCompression",
      "compressing", "writing", "remote", "updating",
    ])
  })

  it("进入下一阶段后保留已完成阶段的最后一条真实输出", () => {
    let lane = applyStage(makeLane(), "counting", 100, "Counting objects: 100% (46/46), done.", 2000)
    lane = applyStage(lane, "deltaCompression", undefined, "Delta compression using up to 16 threads", 3000)
    expect(lane.stages.find((s) => s.key === "counting")).toMatchObject({
      status: "done",
      detail: "Counting objects: 100% (46/46), done.",
    })
    expect(lane.stages.find((s) => s.key === "deltaCompression")).toMatchObject({
      status: "running",
      percent: undefined,
      detail: "Delta compression using up to 16 threads",
    })
  })

  it("后续阶段开始时前一 running 阶段收敛为 done", () => {
    let lane = applyStage(makeLane(), "counting", 100, "Counting objects: 100%", 2000)
    lane = applyStage(lane, "compressing", 10, "Compressing objects: 10%", 3000)
    expect(lane.stages.find((s) => s.key === "counting")).toMatchObject({
      status: "done",
      endedAt: 3000,
    })
  })

  it("阶段只前进：后续阶段开始后再上报早期阶段会被忽略", () => {
    let lane = applyStage(makeLane(), "writing", 50, "", 2000)
    lane = applyStage(lane, "remote", 0, "", 2500)
    lane = applyStage(lane, "enumerating", 100, "", 3000)
    expect(lane.stages.find((s) => s.key === "enumerating")?.status).toBe("skipped")
    expect(lane.stages.find((s) => s.key === "writing")?.status).toBe("done")
  })

  it("同阶段百分比重试不倒退", () => {
    let lane = applyStage(makeLane(), "writing", 80, "Writing objects: 80%", 2000)
    lane = applyStage(lane, "writing", 10, "Writing objects: 10%", 2100)
    expect(lane.stages.find((s) => s.key === "writing")?.percent).toBe(80)
  })

  it("detail 只更新当前运行阶段", () => {
    let lane = applyStage(makeLane(), "writing", 30, "Writing objects: 30%", 2000)
    lane = applyDetail(lane, "remote: error: hook declined")
    expect(lane.stages.find((s) => s.key === "writing")?.detail).toContain("hook declined")
  })

  it("智能跳过整条 lane 标 skipped", () => {
    const lane = markSkip(makeLane(), 2000)
    expect(lane.status).toBe("skipped")
    expect(lane.stages.every((s) => s.status === "skipped")).toBe(true)
  })

  it("成功收敛：running → done，pending → skipped", () => {
    let lane = applyStage(makeLane(), "writing", 100, "done", 2000)
    lane = finalizeLane(lane, "done", 3000)
    expect(lane.status).toBe("done")
    const writing = lane.stages.find((s) => s.key === "writing")
    expect(writing).toMatchObject({ status: "done", endedAt: 3000 })
    expect(lane.stages.find((s) => s.key === "remote")?.status).toBe("skipped")
  })

  it("失败 / 取消收敛为对应终态", () => {
    const failed = finalizeLane(applyStage(makeLane(), "writing", 20, "", 2000), "fail", 3000)
    expect(failed.stages.find((s) => s.key === "writing")?.status).toBe("fail")
    const canceled = finalizeLane(makeLane(), "canceled", 3000)
    expect(canceled.status).toBe("canceled")
  })

  it("停滞标记只影响运行阶段", () => {
    const lane = markStalled(applyStage(makeLane(), "writing", 20, "", 2000))
    expect(lane.stages.find((s) => s.key === "writing")?.stalled).toBe(true)
  })

  it("重试后阶段全部回到 pending（第二轮可从枚举重新推进）", () => {
    let lane = applyStage(makeLane(), "writing", 60, "", 2000)
    lane = markRetry(lane)
    expect(lane.stages.every((s) => s.status === "pending")).toBe(true)
    lane = applyStage(lane, "enumerating", 100, "", 3000)
    expect(lane.stages.find((s) => s.key === "enumerating")?.status).toBe("running")
  })

  it("终态判定", () => {
    expect(isLaneTerminal("done")).toBe(true)
    expect(isLaneTerminal("running")).toBe(false)
  })

  it("成功 lane 提取阶段耗时与总耗时；跳过阶段无起止时间被排除", () => {
    let lane = applyStage(makeLane(), "prepare", undefined, undefined, 1000)
    lane = applyStage(lane, "enumerating", 40, "Enumerating objects: 40%", 1500)
    lane = finalizeLane(lane, "done", 2500)

    expect(laneRunTimings(lane)).toEqual({
      at: 2500,
      totalMs: 1500,
      stages: { prepare: 500, enumerating: 1000 },
    })
  })

  it("非 done lane 不产生历史（失败 / 运行中都不算参考值）", () => {
    const failed = finalizeLane(applyStage(makeLane(), "writing", 20, "", 2000), "fail", 3000)
    expect(laneRunTimings(failed)).toBeNull()
    expect(laneRunTimings(makeLane())).toBeNull()
  })

  it("历史裁剪按各自最新一次运行时间保留最新若干条签名", () => {
    const history = {
      a: [{ at: 100, totalMs: 1, stages: {} }],
      b: [{ at: 300, totalMs: 2, stages: {} }, { at: 250, totalMs: 2, stages: {} }],
      c: [{ at: 200, totalMs: 3, stages: {} }],
    }
    expect(Object.keys(capStageHistory(history, 2)).sort()).toEqual(["b", "c"])
    expect(capStageHistory(history, 5)).toBe(history)
  })

  it("所有计划中的阶段都有文案键", () => {
    const plans = [
      PUSH_STAGE_PLAN, PULL_STAGE_PLAN, SMART_PULL_STAGE_PLAN, COMMIT_STAGE_PLAN,
      STASH_STAGE_PLAN, STASH_DROP_STAGE_PLAN, SWITCH_STAGE_PLAN, DISCARD_STAGE_PLAN,
      QUICK_COMMIT_STAGE_PLAN, FETCH_STAGE_PLAN,
    ]
    for (const plan of plans) {
      for (const key of plan) {
        expect(PIPELINE_STAGE_LABEL_KEY[key]).toBeTruthy()
      }
    }
  })
})

describe("lane 联动高亮", () => {
  it("键由 scope + lane id 组成；无 scope（全局 lane）不产生键", () => {
    expect(laneHighlightKey("p1", "lane-1")).toBe("p1::lane-1")
    expect(laneHighlightKey(undefined, "lane-1")).toBe("")
  })

  it("精确命中同一条 lane 才点亮；同项目其它 lane 不亮", () => {
    const focused = laneHighlightKey("p1", "lane-1")
    expect(isLaneHighlighted(focused, "p1", "lane-1")).toBe(true)
    expect(isLaneHighlighted(focused, "p1", "lane-2")).toBe(false)
  })

  it("跨项目同名 lane id 不互相点亮", () => {
    const focused = laneHighlightKey("p1", "lane-1")
    expect(isLaneHighlighted(focused, "p2", "lane-1")).toBe(false)
  })

  it("组头通配键点亮同项目全部 lane，未聚焦与无 scope 时不亮", () => {
    const group = groupHighlightKey("p1")
    expect(isLaneHighlighted(group, "p1", "lane-1")).toBe(true)
    expect(isLaneHighlighted(group, "p1", "lane-2")).toBe(true)
    expect(isLaneHighlighted(group, "p2", "lane-1")).toBe(false)
    expect(isLaneHighlighted("", "p1", "lane-1")).toBe(false)
    expect(isLaneHighlighted(group, undefined, "lane-1")).toBe(false)
  })
})
