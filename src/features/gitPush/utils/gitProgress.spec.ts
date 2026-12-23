import { describe, expect, it } from "vitest"
import { createDualStreamProgressSink, createGitProgressParser } from "./gitProgress"

describe("createGitProgressParser", () => {
  it("解析 \\r 原地刷新的多个百分比", () => {
    const parser = createGitProgressParser()
    const events = parser.push(
      "Counting objects: 10%\rCounting objects: 50%\rCounting objects: 100% (5/5), done.\r",
    )
    expect(events.map((e) => [e.stage, e.percent])).toEqual([
      ["counting", 10],
      ["counting", 50],
      ["counting", 100],
    ])
  })

  it("跨块截断的行拼回后只上报一次", () => {
    const parser = createGitProgressParser()
    expect(parser.push("Compress")).toEqual([])
    const events = parser.push("ing objects: 42% (2/5)\r")
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ stage: "compressing", percent: 42 })
  })

  it("剥离 remote: 前缀后再识别阶段", () => {
    const parser = createGitProgressParser()
    const events = parser.push("remote: Receiving objects: 100% (9/9), done.\n")
    expect(events[0]).toMatchObject({ stage: "receiving", percent: 100 })
  })

  it("错误行只作为 detail，不推进阶段", () => {
    const parser = createGitProgressParser()
    const events = parser.push("error: failed to push some refs\n")
    expect(events).toHaveLength(1)
    expect(events[0].stage).toBeUndefined()
    expect(events[0].detail).toContain("failed to push")
  })

  it("To 行映射为 remote，ref 更新行映射为 updating", () => {
    const parser = createGitProgressParser()
    const events = parser.push("To github.com:user/repo.git\n   abc1234..def5678  main -> main\n")
    expect(events.map((e) => e.stage)).toEqual(["remote", "updating"])
  })

  it("被拒推送行不能点亮 updating", () => {
    const parser = createGitProgressParser()
    const events = parser.push(" ! [rejected]        main -> main (fetch first)\n")
    expect(events[0].stage).toBeUndefined()
    expect(events[0].detail).toContain("[rejected]")
  })

  it("Unpacking objects 映射为 unpacking", () => {
    const parser = createGitProgressParser()
    const events = parser.push("Unpacking objects: 100% (3/3), done.\n")
    expect(events[0]).toMatchObject({ stage: "unpacking", percent: 100 })
  })

  it("pull 快进行映射为 updating", () => {
    const parser = createGitProgressParser()
    const events = parser.push("Updating abc1234..def5678\nFast-forward\n")
    expect(events.map((e) => e.stage)).toEqual(["updating", "updating"])
  })

  it("同阶段同百分比的重复进度不重复上报", () => {
    const parser = createGitProgressParser()
    parser.push("Writing objects: 50% (1/2)\r")
    const events = parser.push("Writing objects: 50% (1/2)\r")
    expect(events).toHaveLength(0)
  })

  it("参考命令的推送输出逐阶段解析，增量压缩独立且不补百分比", () => {
    const parser = createGitProgressParser()
    const raw = [
      "Enumerating objects: 46, done.",
      "Counting objects: 100% (46/46), done.",
      "Delta compression using up to 16 threads",
      "Compressing objects: 100% (23/23), done.",
      "Writing objects:  14% (4/27), 3.03 MiB | 655.00 KiB/s",
      "",
    ].join("\n")
    const events = parser.push(raw)
    expect(events.map((e) => [e.stage, e.percent])).toEqual([
      ["enumerating", undefined],
      ["counting", 100],
      ["deltaCompression", undefined],
      ["compressing", 100],
      ["writing", 14],
    ])
    expect(events[4].detail).toBe("Writing objects:  14% (4/27), 3.03 MiB | 655.00 KiB/s")
  })

  it("终端着色转义与退格不进入详情，也不妨碍识别阶段", () => {
    const parser = createGitProgressParser()
    const events = parser.push(
      "\u001b[32mWriting objects: 50% (1/2), 1.00 MiB | 1.00 MiB/s\u001b[0m\b\r",
    )
    expect(events[0]).toMatchObject({
      stage: "writing",
      percent: 50,
      detail: "Writing objects: 50% (1/2), 1.00 MiB | 1.00 MiB/s",
    })
  })

  it("flush 输出残留半行", () => {
    const parser = createGitProgressParser()
    expect(parser.push("Resolving deltas: 77% (7/9)")).toEqual([])
    const events = parser.flush()
    expect(events[0]).toMatchObject({ stage: "resolving", percent: 77 })
  })

  it("多 ref 块时后续阶段重新上报", () => {
    const parser = createGitProgressParser()
    parser.push("Writing objects: 100% (2/2), done.\nTo origin\n")
    const events = parser.push(" Writing objects: 100% (1/1), done.\n")
    expect(events[0]).toMatchObject({ stage: "writing", percent: 100 })
  })
})

describe("createDualStreamProgressSink", () => {
  function makeSink() {
    const events: Array<{ stage?: string, percent?: number, detail: string }> = []
    const sink = createDualStreamProgressSink({
      mapEvent: (line) => ({ stage: line.stage, percent: line.percent, detail: line.detail }),
      emit: (e) => events.push(e),
    })
    return { sink, events }
  }

  it("stdout/stderr 分块交错不串流：两路半行各自拼回", () => {
    const { sink, events } = makeSink()
    // 同一逻辑行被两路交错分块：各自的 carry 必须独立，拼错会产出畸形阶段
    sink.push("Receiv", "stdout")
    sink.push("Writ", "stderr")
    sink.push("ing objects: 60%\r", "stdout")
    sink.push("ing objects: 30%\r", "stderr")
    expect(events.map((e) => [e.stage, e.percent])).toEqual([
      ["receiving", 60],
      ["writing", 30],
    ])
  })

  it("mapEvent 返回 null 时该行不向业务层上报", () => {
    const events: string[] = []
    const sink = createDualStreamProgressSink({
      // 模拟 SmartPull 口径：只把接收/解包/解析阶段的百分比当传输进度，
      // 其余阶段行（哪怕带 100%）不上报——枚举/计数的 100% 不能冒充传输进度
      mapEvent: (line) => (
        line.stage === "receiving" || line.stage === "unpacking" || line.stage === "resolving"
          ? line.detail
          : null
      ),
      emit: (e) => events.push(e),
    })
    sink.push("Counting objects: 100% (1/1), done.\nReceiving objects: 42%\r", "stderr")
    expect(events).toEqual(["Receiving objects: 42%"])
  })

  it("flush 冲刷两路残留半行（含尾部无换行的最后一行）", () => {
    const { sink, events } = makeSink()
    // 无分隔符的半行：push 不上报，必须靠 flush 补齐（SmartPull 原手写实现缺此步）
    sink.push("Resolving deltas: 77% (7/9)", "stderr")
    sink.push("Unpacking objects: 100% (3/3), done.", "stdout")
    expect(events).toEqual([])
    sink.flush()
    expect(events.map((e) => [e.stage, e.percent])).toEqual([
      ["unpacking", 100],
      ["resolving", 77],
    ])
  })

  it("\\r 原地刷新多段在同一汇聚器内逐段上报且去重同值", () => {
    const { sink, events } = makeSink()
    sink.push("Counting objects: 10%\rCounting objects: 10%\rCounting objects: 50%\r", "stderr")
    expect(events.map((e) => e.percent)).toEqual([10, 50])
  })
})
