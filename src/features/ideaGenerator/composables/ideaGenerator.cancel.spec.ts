/**
 * 灵感生成器 — 取消/重试的跨请求状态 spec（node 环境）
 *
 * 锁住三个 composable 的行为一致性：
 * - useIdeaGenerator.generateIdeas：旧请求迟到结束不得清掉新 controller / 不得覆盖新结果；
 * - useGuideDiverge.generateDirections / divergeIdeas：旧请求 finally 不得重置新请求的
 *   isBusy / 不得写 errorMessage 或覆盖 directions/ideas；cancel/restart 后 isBusy 归位；
 * - useIdeaDetail.refineIdea：旧 onChunk / 旧成功 / 旧失败不写新一轮；cancelRefine 归位 idle。
 *
 * AI 调用一律走受控 deferred：mock 掉的 callAI / callAIStream 只把 promise 交给测试，
 * 由测试决定哪一轮在何时以何种方式结束（含「无视 abort 的迟到成功」这种真实竞态分支）。
 */
import type { Plugin } from "siyuan"
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import type {
  GuideDirection,
  IdeaGeneratorI18n,
  IdeaItem,
} from "../types"
import { useGuideDiverge } from "./useGuideDiverge"
import { useIdeaDetail } from "./useIdeaDetail"
import { useIdeaGenerator } from "./useIdeaGenerator"

const {
  callAIMock,
  callAIStreamMock,
  getApiConfigMock,
  reportOperationMock,
} = vi.hoisted(() => ({
  callAIMock: vi.fn(),
  callAIStreamMock: vi.fn(),
  getApiConfigMock: vi.fn(),
  reportOperationMock: vi.fn(),
}))

// 生成/发散/细化只经过这三个 AI 入口；operationLog 改为可观测的 mock，
// 用来断言「每轮各记一条、取消也记、失败只记安全文案」。
vi.mock("@/utils/aiApi", () => ({
  callAI: callAIMock,
  callAIStream: callAIStreamMock,
  getApiConfigFromPlugin: getApiConfigMock,
}))

vi.mock("@/utils/operationLog", () => ({
  reportOperation: reportOperationMock,
}))

const I18N: IdeaGeneratorI18n = {
  generate: "生成灵感",
  generateError: "生成灵感失败",
  logResultCount: "结果数",
  refine: "AI 细化",
  refineError: "细化失败",
  logDirections: "生成方向",
  guideDiverge: "发散灵感",
  copied: "已复制",
}

const PLUGIN = {} as Plugin

const IDEA_A: IdeaItem = { id: "idea-a", title: "灵感A", description: "描述A" }
const IDEA_B: IdeaItem = { id: "idea-b", title: "灵感B", description: "描述B" }
const DIRECTION: GuideDirection = { id: "dir-1", label: "方向一", description: "说明" }

/** 各轮 AI 输出（解析后标题不同，便于断言到底哪一轮写入了状态） */
const IDEAS_ROUND_1 = "- **第一轮灵感**：来自第一轮"
const IDEAS_ROUND_2 = "- **第二轮灵感**：来自第二轮"
const IDEAS_ROUND_3 = "- **第三轮灵感**：来自第三轮"
const DIRECTIONS_ROUND_1 = "- **第一轮方向**：来自第一轮"
const DIRECTIONS_ROUND_2 = "- **第二轮方向**：来自第二轮"

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return {
    promise,
    resolve,
    reject,
  }
}

interface PendingCall {
  prompt: string
  signal: AbortSignal | undefined
  deferred: Deferred<string>
}

interface PendingStream extends PendingCall {
  onChunk: (chunk: string) => void
}

/** 把 callAI 变成队列：每次调用登记一个未决 deferred 与它收到的 signal */
function queueCalls(): PendingCall[] {
  const calls: PendingCall[] = []
  callAIMock.mockImplementation((
    prompt: string,
    _config: unknown,
    options?: { signal?: AbortSignal },
  ) => {
    const pending = deferred<string>()
    calls.push({ prompt, signal: options?.signal, deferred: pending })
    return pending.promise
  })
  return calls
}

/** 把 callAIStream 变成队列：额外保留 onChunk，便于测试主动注入/迟到注入片段 */
function queueStreams(): PendingStream[] {
  const calls: PendingStream[] = []
  callAIStreamMock.mockImplementation((
    prompt: string,
    _config: unknown,
    onChunk: (chunk: string) => void,
    options?: { signal?: AbortSignal },
  ) => {
    const pending = deferred<string>()
    calls.push({
      prompt,
      signal: options?.signal,
      deferred: pending,
      onChunk,
    })
    return pending.promise
  })
  return calls
}

/** 等待当前宏任务前的所有微任务（含旧请求的 catch/finally）跑完 */
async function flush(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0)
  })
}

/** 与全仓一致的取消异常形态（isAbortError 只看 name） */
function abortError(): Error {
  const error = new Error("aborted")
  error.name = "AbortError"
  return error
}

interface ReportedResult {
  outcome: string
  error?: string
  facts?: Array<{ label: string; value: string }>
}

function reportOutcomes(): string[] {
  return reportOperationMock.mock.calls.map(
    (call) => (call[1] as ReportedResult).outcome,
  )
}

function reportedResultAt(index: number): ReportedResult {
  return reportOperationMock.mock.calls[index][1] as ReportedResult
}

function reportedActionAt(index: number): string {
  return (reportOperationMock.mock.calls[index][0] as { action: string }).action
}

beforeEach(() => {
  vi.clearAllMocks()
  getApiConfigMock.mockReturnValue({
    provider: "deepseek",
    model: "test-model",
    apiKey: "test-key",
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("useIdeaGenerator：快捷生成取消/重试", () => {
  it("旧请求以 AbortError 结束后不污染新一轮，且新 controller 可被后续请求 abort", async () => {
    const calls = queueCalls()
    const gen = useIdeaGenerator(PLUGIN, I18N)

    const firstRun = gen.generateIdeas()
    expect(calls).toHaveLength(1)
    const first = calls[0]

    const secondRun = gen.generateIdeas()
    expect(calls).toHaveLength(2)
    const second = calls[1]
    expect(first.signal?.aborted).toBe(true)
    expect(second.signal?.aborted).toBe(false)
    expect(gen.status.value).toBe("generating")

    // 第一轮以 AbortError 结束：第二轮必须仍是 generating、不被写 error
    first.deferred.reject(abortError())
    await firstRun
    await flush()
    expect(gen.status.value).toBe("generating")
    expect(gen.isGenerating.value).toBe(true)
    expect(gen.errorMessage.value).toBe("")

    // 旧 finally 没清掉第二轮 controller：第三轮必须能 abort 第二轮
    const thirdRun = gen.generateIdeas()
    expect(calls).toHaveLength(3)
    const third = calls[2]
    expect(second.signal?.aborted).toBe(true)
    expect(third.signal?.aborted).toBe(false)

    // 第二轮无视 abort 的迟到成功（结果与当前轮不同）不得覆盖第三轮
    second.deferred.resolve(IDEAS_ROUND_2)
    await secondRun
    await flush()
    expect(gen.status.value).toBe("generating")
    expect(gen.ideas.value).toEqual([])

    third.deferred.resolve(IDEAS_ROUND_3)
    await thirdRun
    expect(gen.status.value).toBe("done")
    expect(gen.ideas.value.map((item) => item.title)).toEqual(["第三轮灵感"])
    expect(gen.errorMessage.value).toBe("")

    // 每轮各记一条：前两轮 cancelled，当前轮 success；旧请求不写 error/facts
    expect(reportOutcomes()).toEqual(["cancelled", "cancelled", "success"])
    expect(reportedActionAt(2)).toBe("ideaGenerator.generate")
    expect(reportedResultAt(2).facts).toEqual([{ label: "结果数", value: "1" }])
    expect(reportedResultAt(0).error).toBeUndefined()
    expect(reportedResultAt(0).facts).toBeUndefined()
  })

  it("旧请求迟到成功不覆盖新一轮结果与状态", async () => {
    const calls = queueCalls()
    const gen = useIdeaGenerator(PLUGIN, I18N)

    const firstRun = gen.generateIdeas()
    const secondRun = gen.generateIdeas()
    const first = calls[0]
    const second = calls[1]

    first.deferred.resolve(IDEAS_ROUND_1)
    await firstRun
    await flush()
    expect(gen.status.value).toBe("generating")
    expect(gen.isGenerating.value).toBe(true)
    expect(gen.ideas.value).toEqual([])
    expect(gen.errorMessage.value).toBe("")
    expect(reportedResultAt(0).outcome).toBe("cancelled")
    expect(reportedResultAt(0).facts).toBeUndefined()

    second.deferred.resolve(IDEAS_ROUND_2)
    await secondRun
    expect(gen.status.value).toBe("done")
    expect(gen.ideas.value.map((item) => item.title)).toEqual(["第二轮灵感"])
    expect(reportOutcomes()).toEqual(["cancelled", "success"])
  })

  it("旧请求的非取消异常不写 errorMessage/status，按 cancelled 记日志", async () => {
    const calls = queueCalls()
    const gen = useIdeaGenerator(PLUGIN, I18N)

    const firstRun = gen.generateIdeas()
    const secondRun = gen.generateIdeas()
    const first = calls[0]
    const second = calls[1]

    first.deferred.reject(new Error("旧请求上游错误"))
    await firstRun
    await flush()
    expect(gen.status.value).toBe("generating")
    expect(gen.errorMessage.value).toBe("")
    expect(reportedResultAt(0).outcome).toBe("cancelled")
    expect(reportedResultAt(0).error).toBeUndefined()

    second.deferred.resolve(IDEAS_ROUND_2)
    await secondRun
    expect(gen.status.value).toBe("done")
    expect(gen.ideas.value.map((item) => item.title)).toEqual(["第二轮灵感"])
    expect(reportOutcomes()).toEqual(["cancelled", "success"])
  })

  it("当前请求失败仍写 error 状态，日志只记安全文案", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const calls = queueCalls()
    const gen = useIdeaGenerator(PLUGIN, I18N)

    const run = gen.generateIdeas()
    calls[0].deferred.reject(new Error("上游原始失败文本"))
    await run

    expect(gen.status.value).toBe("error")
    expect(gen.isGenerating.value).toBe(false)
    expect(gen.errorMessage.value).not.toBe("")
    expect(reportOutcomes()).toEqual(["failed"])
    expect(reportedResultAt(0).error).toBe(I18N.generateError)
    expect(errorSpy).toHaveBeenCalled()
  })
})

describe("useGuideDiverge：引导发散取消/重试", () => {
  function createGuide() {
    const guide = useGuideDiverge(PLUGIN, I18N)
    guide.topic.value = "效率工具"
    return guide
  }

  it("directions 快速重启：旧失败不覆盖新一轮，isBusy 不被旧 finally 提前置 false", async () => {
    const calls = queueCalls()
    const guide = createGuide()

    const firstRun = guide.startDiverge()
    expect(calls).toHaveLength(1)
    const first = calls[0]
    expect(guide.stage.value).toBe("guiding")
    expect(guide.isBusy.value).toBe(true)

    const secondRun = guide.regenerateDirections()
    expect(calls).toHaveLength(2)
    const second = calls[1]
    expect(first.signal?.aborted).toBe(true)
    expect(guide.isBusy.value).toBe(true)
    expect(reportOutcomes()).toEqual([])

    first.deferred.reject(new Error("旧方向请求失败"))
    await firstRun
    await flush()
    // 旧失败：不写 errorMessage、不清 busy、不覆盖 directions
    expect(guide.errorMessage.value).toBe("")
    expect(guide.isBusy.value).toBe(true)
    expect(guide.directions.value).toEqual([])
    expect(reportedResultAt(0).outcome).toBe("cancelled")
    expect(reportedResultAt(0).error).toBeUndefined()

    second.deferred.resolve(DIRECTIONS_ROUND_2)
    await secondRun
    expect(guide.isBusy.value).toBe(false)
    expect(guide.stage.value).toBe("guiding")
    expect(guide.directions.value.map((item) => item.label)).toEqual(["第二轮方向"])
    expect(reportOutcomes()).toEqual(["cancelled", "success"])
    expect(reportedActionAt(1)).toBe("ideaGenerator.directions")
    expect(reportedResultAt(1).facts).toEqual([{ label: "结果数", value: "1" }])
  })

  it("directions 旧请求迟到成功不覆盖新一轮结果", async () => {
    const calls = queueCalls()
    const guide = createGuide()

    const firstRun = guide.startDiverge()
    const secondRun = guide.regenerateDirections()
    const first = calls[0]
    const second = calls[1]

    first.deferred.resolve(DIRECTIONS_ROUND_1)
    await firstRun
    await flush()
    expect(guide.directions.value).toEqual([])
    expect(guide.isBusy.value).toBe(true)
    expect(guide.errorMessage.value).toBe("")
    expect(reportedResultAt(0).outcome).toBe("cancelled")
    expect(reportedResultAt(0).facts).toBeUndefined()

    second.deferred.resolve(DIRECTIONS_ROUND_2)
    await secondRun
    expect(guide.directions.value.map((item) => item.label)).toEqual(["第二轮方向"])
    expect(guide.isBusy.value).toBe(false)
    expect(reportOutcomes()).toEqual(["cancelled", "success"])
  })

  it("restart 取消后 isBusy 归位，旧请求晚到结束不影响重启的新请求", async () => {
    const calls = queueCalls()
    const guide = createGuide()

    const firstRun = guide.startDiverge()
    const first = calls[0]
    expect(guide.isBusy.value).toBe(true)

    // 保持 selectDirection 的 busy 守卫语义：进行中不追加路径、不发起新请求
    await guide.selectDirection(DIRECTION)
    expect(guide.steps.value).toEqual([])
    expect(calls).toHaveLength(1)

    guide.restart()
    expect(first.signal?.aborted).toBe(true)
    expect(guide.isBusy.value).toBe(false)
    expect(guide.stage.value).toBe("input")
    expect(guide.topic.value).toBe("")
    expect(guide.directions.value).toEqual([])
    expect(guide.errorMessage.value).toBe("")

    // restart 后可重新开始；旧请求的 AbortError 此时才到，不得清掉新请求的 busy
    guide.topic.value = "新主题"
    const secondRun = guide.startDiverge()
    expect(calls).toHaveLength(2)
    const second = calls[1]
    expect(guide.isBusy.value).toBe(true)
    expect(second.signal?.aborted).toBe(false)

    first.deferred.reject(abortError())
    await firstRun
    await flush()
    expect(guide.isBusy.value).toBe(true)
    expect(guide.errorMessage.value).toBe("")
    expect(reportedResultAt(0).outcome).toBe("cancelled")

    second.deferred.resolve(DIRECTIONS_ROUND_2)
    await secondRun
    expect(guide.isBusy.value).toBe(false)
    expect(guide.directions.value.map((item) => item.label)).toEqual(["第二轮方向"])
    expect(reportOutcomes()).toEqual(["cancelled", "success"])
  })

  it("divergeIdeas 快速重启：旧成功不覆盖新一轮，isBusy 正确", async () => {
    const calls = queueCalls()
    const guide = createGuide()
    guide.steps.value = [DIRECTION]

    const firstRun = guide.divergeIdeas()
    expect(calls).toHaveLength(1)
    const first = calls[0]
    expect(guide.stage.value).toBe("ideas")
    expect(guide.isBusy.value).toBe(true)

    const secondRun = guide.divergeIdeas()
    expect(calls).toHaveLength(2)
    const second = calls[1]
    expect(first.signal?.aborted).toBe(true)
    expect(guide.isBusy.value).toBe(true)

    first.deferred.resolve(IDEAS_ROUND_1)
    await firstRun
    await flush()
    expect(guide.ideas.value).toEqual([])
    expect(guide.isBusy.value).toBe(true)
    expect(guide.errorMessage.value).toBe("")
    expect(reportedResultAt(0).outcome).toBe("cancelled")
    expect(reportedResultAt(0).facts).toBeUndefined()

    second.deferred.resolve(IDEAS_ROUND_2)
    await secondRun
    expect(guide.ideas.value.map((item) => item.title)).toEqual(["第二轮灵感"])
    expect(guide.isBusy.value).toBe(false)
    expect(reportOutcomes()).toEqual(["cancelled", "success"])
    expect(reportedActionAt(1)).toBe("ideaGenerator.diverge")
    expect(reportedResultAt(1).facts).toEqual([{ label: "结果数", value: "1" }])
  })

  it("divergeIdeas 旧请求迟到失败不覆盖新一轮，isBusy 保持", async () => {
    const calls = queueCalls()
    const guide = createGuide()
    guide.steps.value = [DIRECTION]

    const firstRun = guide.divergeIdeas()
    const secondRun = guide.divergeIdeas()
    const first = calls[0]
    const second = calls[1]

    first.deferred.reject(new Error("旧发散请求失败"))
    await firstRun
    await flush()
    expect(guide.errorMessage.value).toBe("")
    expect(guide.isBusy.value).toBe(true)
    expect(guide.stage.value).toBe("ideas")
    expect(guide.ideas.value).toEqual([])
    expect(reportedResultAt(0).outcome).toBe("cancelled")
    expect(reportedResultAt(0).error).toBeUndefined()

    second.deferred.resolve(IDEAS_ROUND_2)
    await secondRun
    expect(guide.ideas.value.map((item) => item.title)).toEqual(["第二轮灵感"])
    expect(guide.isBusy.value).toBe(false)
    expect(reportOutcomes()).toEqual(["cancelled", "success"])
  })

  it("divergeIdeas 被 restart 取消后不卡 busy，旧请求晚到结束不写状态", async () => {
    const calls = queueCalls()
    const guide = createGuide()
    guide.steps.value = [DIRECTION]

    const firstRun = guide.divergeIdeas()
    const first = calls[0]
    expect(guide.isBusy.value).toBe(true)

    guide.restart()
    expect(first.signal?.aborted).toBe(true)
    expect(guide.isBusy.value).toBe(false)
    expect(guide.stage.value).toBe("input")
    expect(guide.ideas.value).toEqual([])
    expect(guide.steps.value).toEqual([])

    first.deferred.reject(abortError())
    await firstRun
    await flush()
    expect(guide.isBusy.value).toBe(false)
    expect(guide.stage.value).toBe("input")
    expect(guide.ideas.value).toEqual([])
    expect(guide.errorMessage.value).toBe("")
    expect(reportedResultAt(0).outcome).toBe("cancelled")
  })
})

describe("useIdeaDetail：细化取消/重试", () => {
  it("cancelRefine 让 refineStatus 回到 idle，取消后的旧回调/迟到成功不写状态", async () => {
    const streams = queueStreams()
    const detail = useIdeaDetail(PLUGIN, I18N)

    const run = detail.refineIdea(IDEA_A, "分类A")
    expect(streams).toHaveLength(1)
    const first = streams[0]
    expect(detail.refineStatus.value).toBe("loading")
    expect(detail.isRefining.value).toBe(true)
    expect(detail.expandedId.value).toBe("idea-a")

    first.onChunk("旧片段")
    expect(detail.detailText.value).toBe("旧片段")
    expect(detail.refineStatus.value).toBe("streaming")

    detail.cancelRefine()
    expect(first.signal?.aborted).toBe(true)
    expect(detail.refineStatus.value).toBe("idle")
    expect(detail.isRefining.value).toBe(false)

    // 取消后旧流式回调与迟到成功均不得写状态
    first.onChunk("取消后迟到片段")
    expect(detail.detailText.value).toBe("旧片段")
    first.deferred.resolve("旧请求迟到成功")
    await run
    await flush()
    expect(detail.refineStatus.value).toBe("idle")
    expect(detail.detailText.value).toBe("旧片段")
    expect(reportOutcomes()).toEqual(["cancelled"])
    expect(reportedResultAt(0).error).toBeUndefined()
  })

  it("重启细化后旧 onChunk/旧结束不影响新一轮，旧 finally 不清新 controller", async () => {
    const streams = queueStreams()
    const detail = useIdeaDetail(PLUGIN, I18N)

    const firstRun = detail.refineIdea(IDEA_A, "分类A")
    const first = streams[0]
    first.onChunk("第一轮片段")
    expect(detail.detailText.value).toBe("第一轮片段")

    const secondRun = detail.refineIdea(IDEA_B, "分类B")
    expect(streams).toHaveLength(2)
    const second = streams[1]
    expect(first.signal?.aborted).toBe(true)
    expect(second.signal?.aborted).toBe(false)
    expect(detail.expandedId.value).toBe("idea-b")
    expect(detail.detailText.value).toBe("")
    expect(detail.refineStatus.value).toBe("loading")

    // 旧 onChunk 不能追加到新一轮，也不能把 loading 改成 streaming
    first.onChunk("第一轮迟到片段")
    expect(detail.detailText.value).toBe("")
    expect(detail.refineStatus.value).toBe("loading")

    // 旧请求以 AbortError 结束：不覆盖新一轮状态，也不清新 controller
    first.deferred.reject(abortError())
    await firstRun
    await flush()
    expect(detail.refineStatus.value).toBe("loading")
    expect(detail.isRefining.value).toBe(true)
    expect(detail.detailText.value).toBe("")
    expect(reportedResultAt(0).outcome).toBe("cancelled")

    // 旧 finally 没清掉第二轮 controller：cancelRefine 应能 abort 第二轮
    detail.cancelRefine()
    expect(second.signal?.aborted).toBe(true)
    expect(detail.refineStatus.value).toBe("idle")
    second.deferred.reject(abortError())
    await secondRun
    expect(reportOutcomes()).toEqual(["cancelled", "cancelled"])
    expect(detail.refineStatus.value).toBe("idle")
  })

  it("旧细化请求的失败不写 error/文本；新请求正常流式并 done", async () => {
    const streams = queueStreams()
    const detail = useIdeaDetail(PLUGIN, I18N)

    const firstRun = detail.refineIdea(IDEA_A, "分类A")
    const secondRun = detail.refineIdea(IDEA_B, "分类B")
    const first = streams[0]
    const second = streams[1]

    first.deferred.reject(new Error("旧细化失败"))
    await firstRun
    await flush()
    expect(detail.refineStatus.value).toBe("loading")
    expect(detail.detailText.value).toBe("")
    expect(reportedResultAt(0).outcome).toBe("cancelled")
    expect(reportedResultAt(0).error).toBeUndefined()

    second.onChunk("新片段一")
    second.onChunk("新片段二")
    expect(detail.detailText.value).toBe("新片段一新片段二")
    expect(detail.refineStatus.value).toBe("streaming")

    second.deferred.resolve("新片段一新片段二")
    await secondRun
    expect(detail.refineStatus.value).toBe("done")
    expect(detail.isRefining.value).toBe(false)
    expect(detail.detailText.value).toBe("新片段一新片段二")
    expect(reportOutcomes()).toEqual(["cancelled", "success"])
    expect(reportedResultAt(1).error).toBeUndefined()
  })

  it("当前细化请求失败仍置 error 状态，日志只记安全文案", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const streams = queueStreams()
    const detail = useIdeaDetail(PLUGIN, I18N)

    const run = detail.refineIdea(IDEA_A, "分类A")
    streams[0].deferred.reject(new Error("上游原始失败文本"))
    await run

    expect(detail.refineStatus.value).toBe("error")
    expect(detail.isRefining.value).toBe(false)
    expect(detail.detailText.value).not.toBe("")
    expect(reportOutcomes()).toEqual(["failed"])
    expect(reportedResultAt(0).error).toBe(I18N.refineError)
    expect(errorSpy).toHaveBeenCalled()
  })

  it("resetDetail 取消细化并重置详情状态，旧请求迟到结束不写回", async () => {
    const streams = queueStreams()
    const detail = useIdeaDetail(PLUGIN, I18N)

    const run = detail.refineIdea(IDEA_A, "分类A")
    streams[0].onChunk("片段")
    detail.resetDetail()
    expect(streams[0].signal?.aborted).toBe(true)
    expect(detail.expandedId.value).toBeNull()
    expect(detail.detailText.value).toBe("")
    expect(detail.refineStatus.value).toBe("idle")

    streams[0].deferred.resolve("旧请求迟到成功")
    await run
    await flush()
    expect(detail.detailText.value).toBe("")
    expect(detail.refineStatus.value).toBe("idle")
    expect(detail.expandedId.value).toBeNull()
    expect(reportOutcomes()).toEqual(["cancelled"])
  })
})
