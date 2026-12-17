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

function setup() {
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
    getCommitLog: vi.fn(async () => [{
      hash: "a".repeat(40),
      message: "feat: init",
      author: "dev",
      relativeDate: "now",
      date: "2026-01-01T00:00:00.000Z",
      isMerge: false,
    }]),
    scanProjectLineStats: vi.fn(async () => ({
      totalLines: 10,
      fileCount: 1,
      firstCommit: "2026-01-01T00:00:00.000Z",
      lastCommit: "2026-01-01T00:00:00.000Z",
      fileLines: new Map<string, number | null>([["a.ts", 10]]),
    })),
    pruneLineStats: vi.fn(async () => {}),
    storage: {
      commitAnalysisCache: {
        loadOrDefault: vi.fn(async () => ({ ...commitAnalysisCache })),
        save: vi.fn(async () => {}),
      },
      lineStatsCache: {
        loadOrDefault: vi.fn(async () => ({ ...lineStatsCache })),
        save: vi.fn(async () => {}),
      },
    },
  }
  const projects = ref<GitProject[]>([project])
  const state = useCommitAnalysis(manager as never, projects, {
    revisionOf: (_id: string, domain: RepoStateDomain) => revisions.value[domain],
  })
  return { state, revisions, projects }
}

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
