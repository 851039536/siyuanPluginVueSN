// BFG 清理向导「前置检查」composable 单测（假 manager，无 DOM）
// 锁住：远端新鲜度闸门（ahead 阻断/diverged 放行）、可选刷新、覆盖度/刷新失败降级、jar 下载后重读预检。
import type { GitProject, GitPushManager } from "../types"
import type { BfgFetchError, BfgPreflight, BfgRemoteCoverage, RepoRemoteRef } from "../types/meta"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { effectScope, ref } from "vue"
import { useBfgCleanChecks } from "./useBfgCleanChecks"

const I18N = {
  bfgCheckWorkspace: "工作区",
  bfgCheckRebase: "rebase",
  bfgCheckDetached: "detached",
  bfgCheckShallow: "浅克隆",
  bfgCheckJava: "Java",
  bfgCheckJavaTooOld: "Java {0} 太旧，需要 {1}",
  bfgCheckJar: "jar",
  bfgCheckRemoteNoRemote: "未配置远程",
  bfgCheckRemoteLoading: "校验远程",
  bfgCheckRemoteAhead: "本地落后 {0} 个分支",
  bfgCheckRemoteDiverged: "已分叉 {0} 个分支",
  bfgCheckRemoteSkipped: "未刷新远程",
  bfgCheckRemoteFetchFailed: "刷新失败",
  bfgCheckRemoteUnavailable: "覆盖度不可用",
  bfgCheckRemoteOk: "远程正常",
  bfgRefreshBeforeCheckTip: "开启后先 fetch",
}

function project(remote = ""): GitProject {
  return {
    id: "p1",
    name: "项目",
    path: "/repo",
    categoryId: "",
    addedAt: 0,
    ...(remote ? { githubRemote: remote } : {}),
  } as GitProject
}

function preflight(patch: Partial<BfgPreflight> = {}): BfgPreflight {
  return {
    rebaseStuck: false,
    dirty: false,
    detached: false,
    shallow: false,
    javaOk: true,
    javaVersion: "openjdk 17",
    javaMajor: 17,
    javaPath: "java",
    jarOk: true,
    jarPath: "/tmp/bfg.jar",
    ...patch,
  }
}

function refOf(remote: string, branch: string, state: RepoRemoteRef["state"]): RepoRemoteRef {
  return { remote, branch, state, localSha: "local", remoteSha: "remote" }
}

function coverage(refs: RepoRemoteRef[] = []): BfgRemoteCoverage {
  return {
    currentBranch: "main",
    refs,
    stale: refs.filter((item) => item.state === "diverged" || item.state === "remote-only"),
    tags: [],
  }
}

interface FakeOptions {
  preflight?: () => Promise<BfgPreflight>
  refresh?: (signal?: AbortSignal) => Promise<{ fetchErrors: BfgFetchError[] }>
  coverage?: () => Promise<BfgRemoteCoverage | null>
  download?: (onProgress?: (pct: number) => void) => Promise<string>
}

function fakeManager(options: FakeOptions = {}) {
  const manager = {
    preflightBfg: vi.fn(options.preflight ?? (async () => preflight())),
    refreshRemoteTrackingRefs: vi.fn(options.refresh ?? (async () => ({ fetchErrors: [] }))),
    getBfgRemoteCoverage: vi.fn(options.coverage ?? (async () => coverage())),
    downloadBfgJar: vi.fn(options.download ?? (async (onProgress?: (pct: number) => void) => {
      onProgress?.(100)
      return "/tmp/bfg.jar"
    })),
  } as unknown as GitPushManager
  return manager
}

/** 在 effectScope 里跑 composable（模拟组件作用域；onBeforeUnmount 的 Vue 告警静音） */
function run(
  manager: GitPushManager,
  remote = "",
  refreshRemoteRefs?: Parameters<typeof useBfgCleanChecks>[0]["refreshRemoteRefs"],
) {
  const scoped = effectScope()
  const repoPath = ref("/repo")
  const projectRef = ref(project(remote))
  const actionError = ref("")
  const state = scoped.run(() => useBfgCleanChecks({
    manager,
    i18n: I18N,
    repoPath,
    project: projectRef,
    actionError,
    refreshRemoteRefs,
  }))!
  return { state, actionError, scoped }
}

let warnSpy: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
})
afterEach(() => {
  warnSpy.mockRestore()
})

describe("useBfgCleanChecks", () => {
  it("无配置远程：远端项直接通过，不联网；全干净时 allChecksOk", async () => {
    const manager = fakeManager()
    const { state } = run(manager)
    await state.run()

    expect(manager.refreshRemoteTrackingRefs).not.toHaveBeenCalled()
    expect(manager.getBfgRemoteCoverage).not.toHaveBeenCalled()
    expect(state.checkItems.value.find((item) => item.key === "remote")).toMatchObject({
      status: "ok",
      label: I18N.bfgCheckRemoteNoRemote,
    })
    expect(state.allChecksOk.value).toBe(true)
  })

  it("本地落后远端（ahead）：远端项 fail，阻断开始清理", async () => {
    const manager = fakeManager({
      refresh: async () => ({ fetchErrors: [] }),
      coverage: async () => coverage([refOf("github", "main", "ahead")]),
    })
    const { state } = run(manager, "github")
    state.refreshBeforeCheck.value = true
    await state.run()

    expect(manager.refreshRemoteTrackingRefs).toHaveBeenCalledTimes(1)
    const remoteItem = state.checkItems.value.find((item) => item.key === "remote")
    expect(remoteItem?.status).toBe("fail")
    expect(remoteItem?.label).toBe("本地落后 1 个分支")
    expect(state.allChecksOk.value).toBe(false)
  })

  it("注入共享调度器时经它刷新，不再直接调用 manager 的独立 fetch", async () => {
    const manager = fakeManager({
      coverage: async () => coverage([refOf("github", "main", "ahead")]),
    })
    const refreshRemoteRefs = vi.fn(async () => ({
      failures: 0,
      unknown: 0,
      errors: [],
      fetchErrors: [],
      fetched: ["github"],
      updated: true,
    }))
    const { state } = run(manager, "github", refreshRemoteRefs)
    state.refreshBeforeCheck.value = true
    await state.run()

    expect(refreshRemoteRefs).toHaveBeenCalledWith("p1", expect.any(AbortSignal))
    expect(manager.refreshRemoteTrackingRefs).not.toHaveBeenCalled()
    expect(state.remoteCheck.value.state).toBe("ok")
    expect(state.checkItems.value.find((item) => item.key === "remote")?.status).toBe("fail")
  })

  it("未勾选刷新：只按本地已有引用校验并告警，不阻断", async () => {
    const manager = fakeManager({ coverage: async () => coverage([refOf("github", "dev", "diverged")]) })
    const { state } = run(manager, "github")
    await state.run()

    expect(manager.refreshRemoteTrackingRefs).not.toHaveBeenCalled()
    expect(state.remoteCheck.value.state).toBe("skipped")
    // diverged 只告警：本地已有引用下允许继续（与检查页文案一致）
    expect(state.checkItems.value.find((item) => item.key === "remote")?.status).toBe("warn")
    expect(state.allChecksOk.value).toBe(true)
  })

  it("刷新时未配置远程失败：不计入远端项，已配置远程干净时仍可开始", async () => {
    const manager = fakeManager({
      refresh: async () => ({ fetchErrors: [{ remote: "origin", error: "network down" }] }),
    })
    const { state } = run(manager, "github")
    state.refreshBeforeCheck.value = true
    await state.run()

    expect(state.remoteCheck.value.state).toBe("failed")
    expect(state.configuredFetchErrors.value).toEqual([])
    expect(state.checkItems.value.find((item) => item.key === "remote")?.status).toBe("ok")
    expect(state.allChecksOk.value).toBe(true)
  })

  it("覆盖度读不到：远端项 warn 且不谎报已校验", async () => {
    const manager = fakeManager({
      refresh: async () => ({ fetchErrors: [] }),
      coverage: async () => { throw new Error("git failed") },
    })
    const { state } = run(manager, "github")
    state.refreshBeforeCheck.value = true
    await state.run()

    expect(state.remoteCheck.value.state).toBe("ok")
    expect(state.checkItems.value.find((item) => item.key === "remote")).toMatchObject({
      status: "warn",
      label: I18N.bfgCheckRemoteUnavailable,
    })
  })

  it("预检失败：错误进页脚、检查项为空、不能开始清理", async () => {
    const manager = fakeManager({ preflight: async () => { throw new Error("path invalid") } })
    const { state, actionError } = run(manager)
    await state.run()

    expect(actionError.value).toBe("path invalid")
    expect(state.preflight.value).toBeNull()
    expect(state.checkItems.value).toEqual([])
    expect(state.allChecksOk.value).toBe(false)
  })

  it("Java 过旧：java 项 fail 并给出可操作文案", async () => {
    const manager = fakeManager({
      preflight: async () => preflight({ javaVersion: "1.8.0_291", javaMajor: 8 }),
    })
    const { state } = run(manager)
    await state.run()

    expect(state.checkItems.value.find((item) => item.key === "java")).toMatchObject({
      status: "fail",
      label: "Java 1.8.0_291 太旧，需要 11",
    })
    expect(state.allChecksOk.value).toBe(false)
  })

  it("jar 缺失时下载成功会重读预检，jar 项由 fail 转 ok", async () => {
    let jarOk = false
    let progress = 0
    const manager = fakeManager({
      preflight: async () => preflight({ jarOk }),
      download: async (onProgress?: (pct: number) => void) => {
        jarOk = true
        onProgress?.(42)
        return "/tmp/bfg.jar"
      },
    })
    const { state } = run(manager)
    await state.run()
    expect(state.checkItems.value.find((item) => item.key === "jar")?.status).toBe("fail")

    await state.downloadJar()
    progress = state.jarProgress.value
    expect(progress).toBe(42)
    expect(state.checkItems.value.find((item) => item.key === "jar")?.status).toBe("ok")
    expect(state.allChecksOk.value).toBe(true)
  })

  it("下载失败写页脚错误，不抛给模板", async () => {
    const manager = fakeManager({ download: async () => { throw new Error("HTTP 404") } })
    const { state, actionError } = run(manager)
    await state.run()
    await state.downloadJar()
    expect(actionError.value).toBe("HTTP 404")
    expect(state.jarDownloading.value).toBe(false)
  })
})
