// 后台单分支 fetch 的调度算子回归（不启动真实 git）：
//   · 多项目共享全局并发上限（6），慢/多远程不会无限 spawn；
//   · 老 git 不认识 --no-write-fetch-head 时，该仓库回退串行，避免抢 FETCH_HEAD。
import type { GitProject } from "../types/storage"
import { describe, expect, it } from "vitest"
import { RemoteOps } from "./RemoteOps"

interface FetchCall {
  args: string[]
  optional: boolean
}

function makeProject(
  id: string,
  remotes: { github?: string, gitee?: string, cnb?: string } = { github: "gh", gitee: "ge" },
): GitProject {
  return {
    id,
    name: id,
    path: process.cwd(),
    categoryId: "c1",
    addedAt: 0,
    ...(remotes.github ? { githubRemote: remotes.github } : {}),
    ...(remotes.gitee ? { giteeRemote: remotes.gitee } : {}),
    ...(remotes.cnb ? { cnbRemote: remotes.cnb } : {}),
  } as GitProject
}

function makeHarness(opts: { delayMs?: number, rejectOptional?: boolean, projects?: GitProject[] } = {}) {
  const projects = new Map((opts.projects ?? [makeProject("P1")]).map((p) => [p.id, p]))
  let active = 0
  let peak = 0
  const calls: FetchCall[] = []
  const executor = {
    getCurrentBranch: async () => "main",
    execGit: async (_cwd: string, args: string[], signal?: AbortSignal) => {
      const optional = args.includes("--no-write-fetch-head")
      calls.push({ args, optional })
      if (optional && opts.rejectOptional) {
        throw new Error("error: unknown option `no-write-fetch-head'")
      }
      active++
      peak = Math.max(peak, active)
      try {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, opts.delayMs ?? 15)
          signal?.addEventListener("abort", () => {
            clearTimeout(timer)
            reject(new Error("操作已取消"))
          }, { once: true })
        })
      } finally {
        active--
      }
      return ""
    },
  }
  const store = { getProjectById: async (id: string) => projects.get(id) }
  const ops = new RemoteOps(executor as never, store as never, {} as never, {} as never)
  return {
    ops,
    calls,
    peak: () => peak,
  }
}

describe("RemoteOps 后台单分支 fetch 算子", () => {
  it("多项目并行取数：全局在飞不超过 6，且单项目多远程确实并行", async () => {
    const projects = Array.from({ length: 12 }, (_, i) => makeProject(`P${i}`))
    const { ops, peak } = makeHarness({ delayMs: 20, projects })

    const results = await Promise.all(projects.map((p) =>
      ops.fetchCurrentBranchForProject(p.id, { timeoutMs: 5000 })))

    expect(results.every((r) => r.failures === 0 && r.remoteOutcomes.length === 2)).toBe(true)
    expect(peak()).toBeLessThanOrEqual(6)
    expect(peak()).toBeGreaterThan(1)
  })

  it("老 git 不支持可选开关：首次探测后该仓库回退串行，最终仍全部成功", async () => {
    const project = makeProject("P1", { github: "gh", gitee: "ge", cnb: "cnb" })
    const { ops, calls, peak } = makeHarness({ delayMs: 10, rejectOptional: true, projects: [project] })

    const result = await ops.fetchCurrentBranchForProject("P1", { timeoutMs: 5000 })

    expect(result.failures).toBe(0)
    expect(result.remoteOutcomes.every((o) => o.status === "ok")).toBe(true)
    // 3 次带开关尝试全部失败（不计活跃），随后 3 次无开关串行重试
    expect(calls.filter((c) => c.optional)).toHaveLength(3)
    expect(calls.filter((c) => !c.optional)).toHaveLength(3)
    expect(peak()).toBe(1)
  })

  it("remotes 子集：只排队请求的远程", async () => {
    const project = makeProject("P1", { github: "gh", gitee: "ge" })
    const { ops, calls } = makeHarness({ delayMs: 1, projects: [project] })

    const result = await ops.fetchCurrentBranchForProject("P1", { timeoutMs: 5000, remotes: ["ge"] })

    expect(result.remoteOutcomes).toEqual([{ name: "ge", status: "ok" }])
    expect(calls).toHaveLength(1)
    const refspec = calls[0]?.args[calls[0].args.length - 1]
    expect(refspec).toContain("ge/")
  })

  it("批量全量刷新也受同一全局槽位约束：不被项目并发放大成 N×M 个网络进程", async () => {
    const projects = Array.from({ length: 8 }, (_, i) => makeProject(`F${i}`))
    const { ops, peak } = makeHarness({ delayMs: 20, projects })

    const results = await Promise.all(projects.map((p) =>
      ops.fetchAllForProject(p.id, { timeoutMs: 5000 })))

    expect(results.every((r) => r.failures === 0 && r.fetched.length === 2)).toBe(true)
    expect(peak()).toBeLessThanOrEqual(6)
    expect(peak()).toBeGreaterThan(1)
  })
})
