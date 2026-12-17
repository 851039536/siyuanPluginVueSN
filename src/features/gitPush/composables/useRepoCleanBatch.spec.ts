// 全部项目体检编排回归：快筛/深度两种模式、排序 / 失败隔离 / 并发上限 / 取消 / 缓存与项目过滤
import type { GitProject } from "../types/storage"
import type { GitPushManager, RepoBatchScanCache, RepoFootprint, RepoScanResult } from "../types"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { effectScope, nextTick, ref } from "vue"
import { useRepoCleanBatch } from "./useRepoCleanBatch"

// composable 在 effectScope 中执行时没有组件实例，onUnmounted 会打 Vue warn；
// 测试只关心编排行为，静音该已知告警。
let warnSpy: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
})
afterEach(() => {
  warnSpy.mockRestore()
})

const EMPTY_CACHE: RepoBatchScanCache = { scannedAt: "", thresholdMb: 0, rows: [] }

function project(id: string): GitProject {
  return { id, name: `项目${id}`, path: `E:/repos/${id}`, categoryId: "c", addedAt: 0 } as GitProject
}

interface ScanCall {
  path: string
  thresholdMb: number
  signal?: AbortSignal
}

interface FootprintCall {
  path: string
  signal?: AbortSignal
}

function footprintResult(gitBytes: number, objectCount = 1): RepoFootprint {
  return {
    packSize: gitBytes,
    looseSize: 0,
    gitBytes,
    objectCount,
    scannedAt: "2026-01-01T00:00:00.000Z",
  }
}

function makeManager(
  scan: (call: ScanCall) => Promise<RepoScanResult>,
  initialCache: RepoBatchScanCache = EMPTY_CACHE,
  footprint: (call: FootprintCall) => Promise<RepoFootprint> = async () => footprintResult(100),
  commonDir: (path: string) => string = (path) => path,
) {
  const saves: RepoBatchScanCache[] = []
  const calls: ScanCall[] = []
  const footprintCalls: FootprintCall[] = []
  const manager = {
    scanRepoObjects: async (path: string, thresholdMb: number, _onStage?: unknown, signal?: AbortSignal) => {
      const call = { path, thresholdMb, signal }
      calls.push(call)
      return scan(call)
    },
    measureRepoFootprint: async (path: string, signal?: AbortSignal) => {
      const call = { path, signal }
      footprintCalls.push(call)
      return footprint(call)
    },
    getGitCommonDir: async (path: string) => commonDir(path),
    storage: {
      repoCleanBatchCache: {
        loadOrDefault: async () => initialCache,
        save: async (value: RepoBatchScanCache) => {
          saves.push(value)
          return true
        },
      },
    },
  } as unknown as GitPushManager
  return { manager, saves, calls, footprintCalls }
}

function scanResult(oversizedCount: number, oversizedBytes: number, top = "big.bin"): RepoScanResult {
  const topSize = oversizedBytes
  return {
    packSize: oversizedBytes + 1024,
    objectCount: 12,
    // 与 objectCount 相等：这批用例只关心排行/缓存，不涉及不可达对象口径
    reachableObjectCount: 12,
    topBlobs: top ? [{ hash: "h".repeat(40), path: top, size: topSize, anchor: "local" }] : [],
    oversizedCount,
    oversizedBytes,
    scannedAt: "2026-01-01T00:00:00.000Z",
  }
}

function run(
  manager: GitPushManager,
  projects: GitProject[],
  thresholdMb = 10,
  revisionSource?: Parameters<typeof useRepoCleanBatch>[3],
) {
  const projectsRef = ref(projects)
  const thresholdRef = ref(thresholdMb)
  const scope = effectScope()
  const batch = scope.run(() => useRepoCleanBatch(manager, projectsRef, thresholdRef, revisionSource))!
  return { batch, projects: projectsRef, threshold: thresholdRef, scope }
}

describe("useRepoCleanBatch", () => {
  it("按超阈值体积降序排行，并写缓存（摘要不含明细）", async () => {
    const { manager, saves, calls } = makeManager(async ({ path }) =>
      path.endsWith("b") ? scanResult(2, 500) : scanResult(1, 10))
    const { batch, scope } = run(manager, [project("a"), project("b")])
    try {
      await batch.runAll("deep")
      expect(batch.rows.value.map((row) => row.projectId)).toEqual(["b", "a"])
      expect(batch.summary.value).toEqual({ total: 2, affected: 2, analyzed: 2, gitBytes: 1524 + 1034 })
      expect(batch.running.value).toBe(false)
      expect(batch.progress.value).toEqual({ done: 2, total: 2 })
      expect(calls.every((call) => call.thresholdMb === 10 && !!call.signal)).toBe(true)

      const cache = saves[saves.length - 1]
      expect(cache?.rows).toHaveLength(2)
      expect(cache?.thresholdMb).toBe(10)
      expect(cache?.rows[0].summary?.topBlobPath).toBe("big.bin")
    } finally {
      scope.stop()
    }
  })

  it("单项目失败只落 error 行，不中断整轮", async () => {
    const { manager } = makeManager(async ({ path }) => {
      if (path.endsWith("a")) throw new Error("fatal: not a git repository")
      return scanResult(0, 0, "")
    })
    const { batch, scope } = run(manager, [project("a"), project("b")])
    try {
      await batch.runAll("deep")
      const a = batch.rows.value.find((row) => row.projectId === "a")
      const b = batch.rows.value.find((row) => row.projectId === "b")
      expect(a?.status).toBe("error")
      expect(a?.error).toContain("not a git repository")
      expect(b?.status).toBe("ok")
      // 失败行排在成功行之后
      expect(batch.rows.value[batch.rows.value.length - 1].projectId).toBe("a")
    } finally {
      scope.stop()
    }
  })

  it("项目级并发不超过 2", async () => {
    let inFlight = 0
    let peak = 0
    const { manager } = makeManager(async () => {
      inFlight++
      peak = Math.max(peak, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 5))
      inFlight--
      return scanResult(0, 0, "")
    })
    const { batch, scope } = run(manager, ["a", "b", "c", "d", "e"].map(project))
    try {
      await batch.runAll("deep")
      expect(peak).toBeLessThanOrEqual(2)
      expect(peak).toBeGreaterThan(1)
    } finally {
      scope.stop()
    }
  })

  it("取消：在飞与排队项目都落 canceled，已完成结果保留，且不写缓存", async () => {
    let started = 0
    const { manager, saves } = makeManager(({ path, signal }) => new Promise<RepoScanResult>((resolve, reject) => {
      started++
      // 第一个项目立即完成，便于断言「已完成结果保留」
      if (path.endsWith("a")) {
        resolve(scanResult(1, 100))
        return
      }
      signal?.addEventListener("abort", () => reject(new Error("操作已取消")))
    }))
    const { batch, scope } = run(manager, ["a", "b", "c", "d"].map(project))
    try {
      const task = batch.runAll("deep")
      // 让 a 完成、b 进入在飞
      await new Promise((resolve) => setTimeout(resolve, 10))
      batch.cancel()
      await task
      const byId = new Map(batch.rows.value.map((row) => [row.projectId, row]))
      expect(byId.get("a")?.status).toBe("ok")
      expect(["b", "c", "d"].every((id) => byId.get(id)?.status === "canceled")).toBe(true)
      // 半轮结果不能刷新缓存：否则下次启动会把「1/4 个项目」当成上次完整体检
      expect(saves).toHaveLength(0)
      expect(started).toBeGreaterThan(0)
    } finally {
      scope.stop()
    }
  })

  it("recordResult 更新单项目行；已删除项目从展示中过滤", async () => {
    const { manager, saves } = makeManager(async () => scanResult(0, 0, ""))
    const { batch, projects, scope } = run(manager, [project("a"), project("c")])
    try {
      batch.recordResult(project("c"), scanResult(1, 100, "x.zip"))
      await nextTick()
      expect(batch.rows.value.map((row) => row.projectId)).toContain("c")
      expect(batch.rows.value.find((row) => row.projectId === "c")?.summary?.topBlobPath).toBe("x.zip")
      expect(saves[saves.length - 1]?.rows.map((row) => row.projectId)).toContain("c")

      // 删除项目后展示层过滤，不要求缓存立即重写
      projects.value = [project("a")]
      await nextTick()
      expect(batch.rows.value.every((row) => row.projectId !== "c")).toBe(true)
    } finally {
      scope.stop()
    }
  })

  it("缓存恢复先标待复核，阈值对齐且本轮全量扫描完成才清 stale", async () => {
    const cache: RepoBatchScanCache = {
      scannedAt: "2026-01-01T00:00:00.000Z",
      thresholdMb: 5,
      rows: [
        {
          projectId: "a",
          name: "项目a",
          path: "E:/repos/a",
          summary: {
            packSize: 2048,
            objectCount: 0,
            oversizedCount: 0,
            oversizedBytes: 0,
            topBlobPath: "",
            topBlobSize: 0,
            scannedAt: "2026-01-01T00:00:00.000Z",
            thresholdMb: 5,
          },
        },
      ],
    }
    const { manager } = makeManager(async () => scanResult(0, 0, ""), cache)
    const { batch, threshold, scope } = run(manager, [project("a")], 10)
    try {
      // 等 loadCache 的微任务落地
      await nextTick()
      await nextTick()
      expect(batch.rows.value[0]?.status).toBe("empty")
      expect(batch.stale.value).toBe(true)

      threshold.value = 5
      // 跨会话缓存没有输入基线，不能仅凭阈值相同就当作本轮已验证
      expect(batch.stale.value).toBe(true)
      await batch.runAll("quick")
      expect(batch.stale.value).toBe(false)
    } finally {
      scope.stop()
    }
  })

  it("只重扫部分项目时保留混合阈值标记，全部对齐后才算不过期", async () => {
    const { manager } = makeManager(async () => scanResult(1, 100))
    const { batch, threshold, scope } = run(manager, [project("a"), project("b")], 10)
    try {
      await batch.runAll("deep")
      expect(batch.stale.value).toBe(false)

      // 阈值改成 50：旧结果全部变成旧口径
      threshold.value = 50
      expect(batch.stale.value).toBe(true)

      // 只重扫 a（新口径 50），b 仍是 10 —— 整轮仍是混合口径
      batch.recordResult(project("a"), scanResult(1, 100))
      expect(batch.stale.value).toBe(true)

      // b 也用新口径重扫后才不再过期
      batch.recordResult(project("b"), scanResult(1, 100))
      expect(batch.stale.value).toBe(false)
    } finally {
      scope.stop()
    }
  })

  it("快筛：按 .git 占用降序，只调 measureRepoFootprint，不枚举对象", async () => {
    const { manager, saves, calls, footprintCalls } = makeManager(
      async () => scanResult(9, 999),
      EMPTY_CACHE,
      async ({ path }) => footprintResult(path.endsWith("b") ? 500 : 100),
    )
    const { batch, scope } = run(manager, [project("a"), project("b")])
    try {
      await batch.runAll("quick")
      expect(batch.mode.value).toBe("quick")
      // 快筛不跑详细扫描；每仓恰好一条 footprint 命令
      expect(calls).toHaveLength(0)
      expect(footprintCalls).toHaveLength(2)
      expect(footprintCalls.every((call) => !!call.signal)).toBe(true)

      expect(batch.rows.value.map((row) => row.projectId)).toEqual(["b", "a"])
      expect(batch.summary.value).toEqual({ total: 2, affected: 0, analyzed: 0, gitBytes: 600 })

      const cache = saves[saves.length - 1]
      expect(cache?.rows).toHaveLength(2)
      expect(cache?.rows.every((row) => !!row.footprint && !row.summary)).toBe(true)
    } finally {
      scope.stop()
    }
  })

  it("快筛：共享对象库只测一次，合计只计一份", async () => {
    const shared = "E:/repos/shared/.git"
    const { manager, footprintCalls } = makeManager(
      async () => scanResult(0, 0, ""),
      EMPTY_CACHE,
      async () => footprintResult(500),
      () => shared,
    )
    const { batch, scope } = run(manager, [project("a"), project("b")])
    try {
      await batch.runAll("quick")
      expect(footprintCalls).toHaveLength(1)
      expect(batch.summary.value).toEqual({ total: 2, affected: 0, analyzed: 0, gitBytes: 500 })
      expect(batch.rows.value.every((row) => row.commonDir === shared)).toBe(true)
    } finally {
      scope.stop()
    }
  })

  it("快筛：单项目失败只落 error 行，不中断整轮", async () => {
    const { manager } = makeManager(
      async () => scanResult(0, 0, ""),
      EMPTY_CACHE,
      async ({ path }) => {
        if (path.endsWith("a")) throw new Error("fatal: not a git repository")
        return footprintResult(100)
      },
    )
    const { batch, scope } = run(manager, [project("a"), project("b")])
    try {
      await batch.runAll("quick")
      const a = batch.rows.value.find((row) => row.projectId === "a")
      const b = batch.rows.value.find((row) => row.projectId === "b")
      expect(a?.status).toBe("error")
      expect(a?.error).toContain("not a git repository")
      expect(b?.status).toBe("ok")
      expect(b?.footprint?.gitBytes).toBe(100)
      expect(batch.summary.value.total).toBe(1)
    } finally {
      scope.stop()
    }
  })

  it("快筛取消：在飞与排队项目落 canceled，已完成保留，且不写缓存", async () => {
    let started = 0
    const { manager, saves } = makeManager(
      async () => scanResult(0, 0, ""),
      EMPTY_CACHE,
      ({ path, signal }) => new Promise<RepoFootprint>((resolve, reject) => {
        started++
        if (path.endsWith("a")) {
          resolve(footprintResult(100))
          return
        }
        signal?.addEventListener("abort", () => reject(new Error("操作已取消")))
      }),
    )
    const { batch, scope } = run(manager, ["a", "b", "c", "d"].map(project))
    try {
      const task = batch.runAll("quick")
      await new Promise((resolve) => setTimeout(resolve, 10))
      batch.cancel()
      await task
      const byId = new Map(batch.rows.value.map((row) => [row.projectId, row]))
      expect(byId.get("a")?.status).toBe("ok")
      expect(["b", "c", "d"].every((id) => byId.get(id)?.status === "canceled")).toBe(true)
      expect(saves).toHaveLength(0)
      expect(started).toBeGreaterThan(0)
    } finally {
      scope.stop()
    }
  })

  it("whenIdle：取消在飞轮次后等待收敛，下钻可安全启动单项目扫描", async () => {
    const { manager } = makeManager(
      async () => scanResult(0, 0, ""),
      EMPTY_CACHE,
      ({ path, signal }) => new Promise<RepoFootprint>((resolve, reject) => {
        if (path.endsWith("a")) {
          resolve(footprintResult(100))
          return
        }
        signal?.addEventListener("abort", () => reject(new Error("操作已取消")))
      }),
    )
    const { batch, scope } = run(manager, [project("a"), project("b")])
    try {
      const task = batch.runAll("quick")
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(batch.running.value).toBe(true)
      batch.cancel()
      await batch.whenIdle()
      expect(batch.running.value).toBe(false)
      await task
    } finally {
      scope.stop()
    }
  })

  it("快筛保留同路径上一轮的详细结果；recordResult 不丢 footprint", async () => {
    const { manager, calls, footprintCalls } = makeManager(async () => scanResult(1, 100))
    const { batch, scope } = run(manager, [project("a")])
    try {
      await batch.runAll("deep")
      expect(calls).toHaveLength(1)
      expect(batch.rows.value[0]?.footprint).toBeUndefined()

      await batch.runAll("quick")
      expect(footprintCalls).toHaveLength(1)
      const row = batch.rows.value[0]
      expect(row.footprint?.gitBytes).toBe(100)
      expect(row.summary?.oversizedCount).toBe(1)
      expect(row.result).toBeDefined()

      batch.recordResult(project("a"), scanResult(2, 200))
      const updated = batch.rows.value[0]
      expect(updated.footprint?.gitBytes).toBe(100)
      expect(updated.summary?.oversizedCount).toBe(2)
    } finally {
      scope.stop()
    }
  })

  it("深度模式保留上一轮同路径的快筛占用", async () => {
    const { manager } = makeManager(async () => scanResult(1, 100))
    const { batch, scope } = run(manager, [project("a")])
    try {
      await batch.runAll("quick")
      await batch.runAll("deep")
      const row = batch.rows.value[0]
      expect(row.summary?.oversizedCount).toBe(1)
      expect(row.footprint?.gitBytes).toBe(100)
    } finally {
      scope.stop()
    }
  })

  it("多设备路径：行记录本机实际扫描路径，明细复用与 recordResult 用同一口径", async () => {
    const altRoot = mkdtempSync(join(tmpdir(), "gp-batch-alt-"))
    // 主路径不存在、备选路径存在：resolveValidPath 必须选后者
    const projectWithLocal: GitProject = {
      ...project("a"),
      path: join(altRoot, "missing-primary"),
      localPaths: [altRoot],
    }
    const { manager, calls, footprintCalls } = makeManager(async () => scanResult(1, 100))
    const { batch, scope } = run(manager, [projectWithLocal])
    try {
      await batch.runAll("quick")
      expect(footprintCalls[0]?.path).toBe(altRoot)
      // 行内存实际扫描路径：下钻时 row.path === resolveValidPath(project) 才可能复用明细
      expect(batch.rows.value[0]?.path).toBe(altRoot)

      await batch.runAll("deep")
      expect(calls[calls.length - 1]?.path).toBe(altRoot)
      expect(batch.rows.value[0]?.path).toBe(altRoot)
      // 同一（备选）路径沿用上一轮快筛占用
      expect(batch.rows.value[0]?.footprint?.gitBytes).toBe(100)

      batch.recordResult(projectWithLocal, scanResult(2, 200))
      expect(batch.rows.value[0]?.path).toBe(altRoot)
      expect(batch.rows.value[0]?.footprint?.gitBytes).toBe(100)
    } finally {
      scope.stop()
      rmSync(altRoot, { recursive: true, force: true })
    }
  })

  it("扫描开始后仓库版本前进：结果立即标过期，不把旧摘要当新版本", async () => {
    const history = ref(0)
    const revisionSource = {
      revisionOf: (_id: string, domain: "config" | "history" | "remoteRefs" | "objects") =>
        domain === "history" ? history.value : 0,
    }
    const { manager } = makeManager(async () => scanResult(1, 100))
    const { batch, scope } = run(manager, [project("a")], 10, revisionSource)
    try {
      await batch.runAll("deep")
      expect(batch.stale.value).toBe(false)

      history.value++
      await nextTick()
      expect(batch.stale.value).toBe(true)

      await batch.runAll("deep")
      expect(batch.stale.value).toBe(false)
    } finally {
      scope.stop()
    }
  })
})
