// 行数扫描探测分工回归（LineStatsScanOps + ReportOps.getRepoLifecycle）：
// 缓存命中且根时间已探测成功时只发 HEAD 查询；未探测/强制/探测失败时完整双探测。
// 用假 deps 计数 lifecycle 参数（headOnly 与否）+ 假 store 记录回填的 rootProbedAt，
// 不启动任何 git 进程（纯逻辑层断言时序与落盘参数）。
import type { GitProject } from "../types/storage"
import { describe, expect, it, vi } from "vitest"
import type { FileLinesRecord, ProjectStatsRecord } from "./LineStatsStore"
import { scanProjectLineStats } from "./LineStatsScanOps"

const HEAD = "a".repeat(40)
const ROOT_DATE = "2019-03-03T08:00:00+08:00"
const LAST_DATE = "2030-06-01T12:00:00+08:00"

function makeProject(): GitProject {
  return {
    id: "P1",
    name: "P1",
    path: "E:/repo-p1",
  } as unknown as GitProject
}

interface LifecycleOpts { headOnly?: boolean }

function makeDeps(opts: {
  cached?: ProjectStatsRecord | null
  rootProbed?: boolean
  rootDate?: string
}) {
  const savedRecords: ProjectStatsRecord[] = []
  const commitTimeUpdates: Array<{ firstCommit: string, lastCommit: string, rootProbedAt?: string }> = []
  const lifecycleCalls: Array<LifecycleOpts | undefined> = []

  const store = {
    getProjectStats: () => opts.cached ?? null,
    getFileLines: () => new Map<string, FileLinesRecord>(),
    saveProjectStats: (record: ProjectStatsRecord) => { savedRecords.push(record) },
    updateCommitTimes: (_id: string, firstCommit: string, lastCommit: string, _analyzedAt: string, rootProbedAt?: string) => {
      commitTimeUpdates.push({ firstCommit, lastCommit, rootProbedAt })
    },
  }

  const reportOps = {
    getRepoLifecycle: vi.fn(async (_path: string, lifecycleOpts?: LifecycleOpts) => {
      lifecycleCalls.push(lifecycleOpts)
      const headOnly = lifecycleOpts?.headOnly === true
      return {
        head: HEAD,
        lastDate: LAST_DATE,
        rootDate: headOnly ? "" : (opts.rootDate ?? ROOT_DATE),
        rootProbed: headOnly ? false : (opts.rootProbed ?? true),
      }
    }),
    getTrackedFiles: vi.fn(async () => [] as string[]),
  }

  return {
    deps: {
      getLineStatsStore: async () => store as never,
      reportOps: reportOps as never,
    },
    savedRecords,
    commitTimeUpdates,
    lifecycleCalls,
    reportOps,
  }
}

function cachedRecord(overrides?: Partial<ProjectStatsRecord>): ProjectStatsRecord {
  return {
    projectId: "P1",
    name: "P1",
    totalLines: 10,
    fileCount: 1,
    firstCommit: ROOT_DATE,
    lastCommit: LAST_DATE,
    headOid: HEAD,
    // 身份须与生产侧 resolveRepoIdentity(项目路径) 一致才命中快路径：
    // 用例路径 E:/repo-p1 不存在 → 无 .git → 身份退化为 dir:<规范化根>
    repoId: "dir:E:\\repo-p1",
    rootProbedAt: "",
    analyzedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  }
}

const includeAll = () => true

describe("scanProjectLineStats —— 根时间探测分工", () => {
  it("缓存命中且已探测过根时间：只走 headOnly（1 次 HEAD 查询），根时间取缓存值", async () => {
    const { deps, lifecycleCalls, commitTimeUpdates } = makeDeps({
      cached: cachedRecord({ rootProbedAt: "2026-01-01T00:00:00.000Z" }),
    })

    const result = await scanProjectLineStats(makeProject(), includeAll, false, deps)

    expect(lifecycleCalls).toEqual([{ headOnly: true }])
    expect(result.source).toBe("cache")
    expect(result.firstCommit).toBe(ROOT_DATE)
    expect(result.lastCommit).toBe(LAST_DATE)
    // 轻量模式且时间未变：零写入（不回填标记、不覆写时间）
    expect(commitTimeUpdates).toEqual([])
  })

  it("首次扫描无缓存：走完整双探测，成功后回填 rootProbedAt", async () => {
    const { deps, lifecycleCalls, savedRecords } = makeDeps({ cached: null })

    await scanProjectLineStats(makeProject(), includeAll, false, deps)

    expect(lifecycleCalls).toEqual([undefined])
    expect(savedRecords).toHaveLength(1)
    expect(savedRecords[0].rootProbedAt).not.toBe("")
    expect(savedRecords[0].firstCommit).toBe(ROOT_DATE)
  })

  it("缓存行存在但从未探测成功（旧库补列后空串）：仍走完整双探测纠正", async () => {
    // 旧版错误 written firstCommit 恒等于 HEAD 时间（LAST_DATE），
    // rootProbedAt 为空时必须完整探测纠正，而不是凭 firstCommit 非空跳过
    const { deps, lifecycleCalls } = makeDeps({
      cached: cachedRecord({ firstCommit: LAST_DATE, rootProbedAt: "" }),
    })

    const result = await scanProjectLineStats(makeProject(), includeAll, false, deps)

    expect(lifecycleCalls).toEqual([undefined])
    expect(result.firstCommit).toBe(ROOT_DATE)
  })

  it("强制重扫（详情弹窗刷新）：即便已探测过也走完整双探测", async () => {
    const { deps, lifecycleCalls } = makeDeps({
      cached: cachedRecord({ rootProbedAt: "2026-01-01T00:00:00.000Z" }),
    })

    await scanProjectLineStats(makeProject(), includeAll, true, deps)

    expect(lifecycleCalls).toEqual([undefined])
  })

  it("根时间探测失败不回填标记：下次仍须完整探测，不得误标已探测", async () => {
    const { deps, savedRecords } = makeDeps({ cached: null, rootProbed: false, rootDate: "" })

    await scanProjectLineStats(makeProject(), includeAll, false, deps)

    expect(savedRecords).toHaveLength(1)
    expect(savedRecords[0].rootProbedAt).toBe("")
  })

  it("HEAD 变化走增量全量落盘：探测失败时保留旧标记而非冲掉", async () => {
    // HEAD 已变（缓存 headOid 不同）→ 不走快路径，走 saveProjectStats；
    // 本轮根探测失败（rootProbed=false）时应沿用缓存旧标记（若有），
    // 而不是写空串把先前成功探测的事实丢失
    const { deps, savedRecords } = makeDeps({
      cached: cachedRecord({
        headOid: "b".repeat(40),
        rootProbedAt: "2026-01-01T00:00:00.000Z",
      }),
      rootProbed: false,
      rootDate: "",
    })

    await scanProjectLineStats(makeProject(), includeAll, false, deps)

    expect(savedRecords[0].rootProbedAt).toBe("2026-01-01T00:00:00.000Z")
  })
})
