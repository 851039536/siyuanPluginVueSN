// 提交分析 / 行数统计的快照失效回归：捕获开始版本，输入前进后立即标过期，重跑才清。
import type { GitProject, RepoStateDomain, RepoStateRevisions } from "../types"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { nextTick, ref } from "vue"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useCommitAnalysis } from "./useCommitAnalysis"

const EMPTY_REVISIONS: RepoStateRevisions = {
  config: 0,
  workspace: 0,
  history: 0,
  remoteRefs: 0,
  objects: 0,
}

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function setup(opts?: { gateCommitLog?: Promise<void> }) {
  const root = mkdtempSync(join(tmpdir(), "gp-analysis-state-"))
  roots.push(root)
  const project = {
    id: "P1",
    name: "P1",
    path: root,
    categoryId: "c",
    addedAt: 0,
  } as GitProject
  const revisions = ref<RepoStateRevisions>({ ...EMPTY_REVISIONS })
  const commitAnalysisCache = {
    commitCount: "all" as const,
    analyzedAt: "",
    failedCount: 0,
    entries: [],
    projectLineRanking: [],
    heads: {},
  }
  const lineStatsCache = {
    analyzedAt: "",
    failedCount: 0,
    failures: [],
    projectLineRanking: [],
    selectedExtensions: [],
    summary: { projectCount: 0, fileCount: 0, totalLines: 0 },
  }
  const manager = {
    getGitConcurrency: () => 1,
    getCommitLog: vi.fn(async () => {
      // 可选闸门：让首轮提交分析可悬挂在途，用于制造「另一域请求被 runBusy 拒绝」的确定性时序
      if (opts?.gateCommitLog) await opts.gateCommitLog
      return [{
        hash: "a".repeat(40),
        message: "feat: init",
        author: "dev",
        relativeDate: "now",
        date: "2026-01-01T00:00:00.000Z",
        isMerge: false,
      }]
    }),
    scanProjectLineStats: vi.fn(async () => ({
      totalLines: 10,
      fileCount: 1,
      firstCommit: "2026-01-01T00:00:00.000Z",
      lastCommit: "2026-01-01T00:00:00.000Z",
      fileLines: new Map<string, number | null>([["a.ts", 10]]),
    })),
    pruneLineStats: vi.fn(async () => {}),
    // refreshStaleProjects 的 HEAD 探测依赖；返回与 getCommitLog 首条一致的 hash，避免误判过期重抓
    getHeadOid: vi.fn(async () => "a".repeat(40)),
    storage: {
      // 替身 save 返回 true 对齐 TypedStorage 布尔契约（strictSave 依赖其成功返回值）：
      // 旧替身的 undefined 会被严格保存判失败，与本用例无关地误红
      commitAnalysisCache: {
        loadOrDefault: vi.fn(async () => ({ ...commitAnalysisCache })),
        save: vi.fn(async () => true),
      },
      lineStatsCache: {
        loadOrDefault: vi.fn(async () => ({ ...lineStatsCache })),
        save: vi.fn(async () => true),
      },
      // ensureAnalysis 的入口依赖（loadViewSettings / loadRuleCheckPrefs）：缺槽位会直接崩，
      // 用空对象让其按默认值合并，与真实存储的 loadOrDefault 语义对齐
      commitAnalysisView: {
        loadOrDefault: vi.fn(async () => ({})),
        save: vi.fn(async () => true),
      },
      ruleCheckPrefs: {
        loadOrDefault: vi.fn(async () => ({})),
        save: vi.fn(async () => true),
      },
    },
  }
  const projects = ref<GitProject[]>([project])
  const state = useCommitAnalysis(manager as never, projects, {
    revisionOf: (_id: string, domain: RepoStateDomain) => revisions.value[domain],
  })
  return { state, revisions, projects }
}

describe("useCommitAnalysis —— 跨域重跑隔离", () => {
  it("行数域排队不被提交域入口消费：行数重跑请求不会错位触发提交全量分析", async () => {
    let releaseGate!: () => void
    const gate = new Promise<void>((resolve) => { releaseGate = resolve })
    const { state } = setup({ gateCommitLog: gate })

    // 首轮提交分析在途（runBusy=true）
    const firstRun = state.runAnalysis()
    await new Promise((r) => setTimeout(r, 0))

    // 在途时行数统计被拒：应只置行数域待重跑并清行数完成态，不得污染提交域
    expect(await state.runLineStatsAnalysis()).toBe(false)
    expect(state.lineAnalyzed.value).toBe(false)

    releaseGate()
    await firstRun

    // 提交域已由首轮完成；此时切入提交视图入口不得因行数排队再触发一次提交全量
    // （旧共用标志下 ensureAnalysis 会误消费行数请求，清标志并多跑一轮提交分析）
    await state.ensureAnalysis()
    expect(state.analyzed.value).toBe(true)
    // 行数完成态仍应为假：未被误置、也未被提交域入口顺带跑完
    expect(state.lineAnalyzed.value).toBe(false)

    // 行数入口消费本域标志：维持未分析态（不自动重跑），待用户手动点开始行数分析
    await state.ensureLineStats()
    expect(state.lineAnalyzed.value).toBe(false)
    expect(await state.runLineStatsAnalysis()).toBe(true)
    expect(state.lineAnalyzed.value).toBe(true)
  })

  it("提交域排队不污染行数域完成态", async () => {
    let releaseGate!: () => void
    const gate = new Promise<void>((resolve) => { releaseGate = resolve })
    const { state } = setup({ gateCommitLog: gate })

    // 首轮提交分析在途时再次请求提交全量被拒（置提交域标志、清提交完成态）
    const firstRun = state.runAnalysis()
    await new Promise((r) => setTimeout(r, 0))
    expect(await state.runAnalysis()).toBe(false)
    expect(state.analyzed.value).toBe(false)

    releaseGate()
    await firstRun
    // 行数域从未被触碰：进入行数入口不得跑提交域排队、更不得改行数完成态
    await state.ensureLineStats()
    expect(state.lineAnalyzed.value).toBe(false)
    expect(await state.runLineStatsAnalysis()).toBe(true)
    expect(state.lineAnalyzed.value).toBe(true)
    // 提交域标志被何时消费不影响行数结果；提交入口应能完成一次全量并恢复完成态
    await state.ensureAnalysis()
    expect(state.analyzed.value).toBe(true)
  })
})

describe("useCommitAnalysis —— 输入版本失效", () => {
  it("提交分析只跟 history/config：history 前进标过期，重抓后基线按开始版本登记", async () => {
    const { state, revisions } = setup()
    await state.runAnalysis()
    await nextTick()
    expect(state.analyzed.value).toBe(true)
    expect(state.staleCommitProjectIds.value).toEqual([])

    // 暂存/工作区变化与提交报告无关，不应误报
    revisions.value = { ...revisions.value, workspace: revisions.value.workspace + 1 }
    await nextTick()
    expect(state.staleCommitProjectIds.value).toEqual([])

    revisions.value = { ...revisions.value, history: revisions.value.history + 1 }
    await nextTick()
    expect(state.staleCommitProjectIds.value).toEqual(["P1"])

    await state.runAnalysis()
    await nextTick()
    expect(state.staleCommitProjectIds.value).toEqual([])
  })

  it("行数统计跟 workspace/history/扩展名：筛选改变立即过期，重扫才清", async () => {
    const { state, revisions } = setup()
    await state.runLineStatsAnalysis()
    await nextTick()
    expect(state.lineAnalyzed.value).toBe(true)
    expect(state.staleLineProjectIds.value).toEqual([])

    revisions.value = { ...revisions.value, remoteRefs: revisions.value.remoteRefs + 1 }
    await nextTick()
    expect(state.staleLineProjectIds.value).toEqual([])

    revisions.value = { ...revisions.value, workspace: revisions.value.workspace + 1 }
    await nextTick()
    expect(state.staleLineProjectIds.value).toEqual(["P1"])

    await state.runLineStatsAnalysis()
    await nextTick()
    expect(state.staleLineProjectIds.value).toEqual([])

    await state.updateSelectedExtensions(["ts"])
    await nextTick()
    expect(state.staleLineProjectIds.value).toEqual(["P1"])
  })

  it("行数快照的项目集合增删即过期，并立即隐藏已删除项目的排行", async () => {
    const { state, projects } = setup()
    await state.runLineStatsAnalysis()
    await nextTick()
    expect(state.lineStatsStale.value).toBe(false)
    expect(state.projectLineRanking.value.map((r) => r.id)).toEqual(["P1"])

    projects.value = []
    await nextTick()
    expect(state.projectLineRanking.value).toEqual([])
    expect(state.lineStatsStale.value).toBe(true)
  })
})
