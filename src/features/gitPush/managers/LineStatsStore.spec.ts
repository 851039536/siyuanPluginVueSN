import type { Plugin } from "siyuan"
import { afterEach, describe, expect, it, vi } from "vitest"
import { openLineStatsStore } from "./LineStatsStore"
import type { FileLinesRecord, ProjectStatsRecord } from "./LineStatsStore"

const STORAGE_KEY = "git-push-line-stats-store"

function record(overrides: Partial<ProjectStatsRecord> = {}): ProjectStatsRecord {
  return {
    projectId: "p1",
    name: "Repo",
    totalLines: 2,
    fileCount: 1,
    firstCommit: "2026-01-01T00:00:00.000Z",
    lastCommit: "2026-01-02T00:00:00.000Z",
    headOid: "a".repeat(40),
    repoId: "dir:E:\\repo",
    rootProbedAt: "2026-01-01T00:00:00.000Z",
    analyzedAt: "2026-01-02T00:00:00.000Z",
    ...overrides,
  }
}

function file(overrides: Partial<FileLinesRecord> = {}): FileLinesRecord {
  return { path: "src/main.ts", lines: 2, mtimeMs: 100, size: 40, ...overrides }
}

function makePlugin(seed: Record<string, unknown> = {}) {
  const data: Record<string, unknown> = { ...seed }
  let failSaves = 0
  const plugin = {
    name: "fake-plugin",
    loadData: async (key: string) => (key in data ? data[key] : ""),
    saveData: async (key: string, value: unknown) => {
      if (failSaves > 0) {
        failSaves--
        throw new Error("disk full")
      }
      data[key] = value
    },
  } as unknown as Plugin
  return {
    plugin,
    data,
    failNextSaves(count = 1) {
      failSaves += count
    },
  }
}

describe("行数统计 JSON 存储", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("写入同名 JSON 槽，重新打开后汇总与文件明细一致", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const { plugin, data } = makePlugin()
    const store = await openLineStatsStore(plugin)
    expect(store).not.toBeNull()

    await store!.saveProjectStats(record(), [file(), file({ path: "empty.bin", lines: null })])

    const stored = data[STORAGE_KEY] as { version: number, projects: Record<string, unknown> }
    expect(stored.version).toBe(1)
    expect(stored.projects.p1).toBeDefined()

    const reopened = await openLineStatsStore(plugin)
    expect(reopened?.getProjectStats("p1")).toEqual(record())
    expect(reopened?.getFileLines("p1").get("empty.bin")).toEqual({
      path: "empty.bin",
      lines: null,
      mtimeMs: 100,
      size: 40,
    })
  })

  it("写入失败只报 false，清空 pending 后下一次修改携带完整内存数据重试", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const { plugin, data, failNextSaves } = makePlugin()
    const store = await openLineStatsStore(plugin)
    failNextSaves()

    await expect(store!.saveProjectStats(record(), [file()])).resolves.toBeUndefined()
    expect(data[STORAGE_KEY]).toBeUndefined()

    const nextAt = "2026-01-03T00:00:00.000Z"
    await store!.updateCommitTimes("p1", record().firstCommit, record().lastCommit, nextAt)
    const saved = data[STORAGE_KEY] as { projects: Record<string, { analyzedAt: string, files: unknown[] }> }
    expect(saved.projects.p1.analyzedAt).toBe(nextAt)
    expect(saved.projects.p1.files).toHaveLength(1)
  })

  it("并发修改合并写盘，且不会用较旧快照覆盖较新的项目统计", async () => {
    const { plugin, data } = makePlugin()
    const store = await openLineStatsStore(plugin)
    const first = store!.saveProjectStats(record({ projectId: "p1" }), [file()])
    const second = store!.saveProjectStats(record({ projectId: "p2" }), [])
    const third = store!.updateCommitTimes("p1", record().firstCommit, record().lastCommit, "2026-01-04T00:00:00.000Z")

    await Promise.all([first, second, third])

    const saved = data[STORAGE_KEY] as {
      projects: Record<string, { analyzedAt: string, files: unknown[] }>
    }
    expect(saved.projects.p1.analyzedAt).toBe("2026-01-04T00:00:00.000Z")
    expect(saved.projects.p1.files).toHaveLength(1)
    expect(saved.projects.p2).toBeDefined()
  })

  it("删除不在保留集合里的项目；空集合用于清空全部缓存", async () => {
    const { plugin } = makePlugin()
    const store = await openLineStatsStore(plugin)
    await store!.saveProjectStats(record({ projectId: "keep" }), [])
    await store!.saveProjectStats(record({ projectId: "drop" }), [])

    await expect(store!.pruneProjects(["keep"])).resolves.toBe(1)
    expect(store!.getProjectStats("keep")).not.toBeNull()
    expect(store!.getProjectStats("drop")).toBeNull()
    await expect(store!.pruneProjects([])).resolves.toBe(1)
    expect(store!.getProjectStats("keep")).toBeNull()
  })
})
