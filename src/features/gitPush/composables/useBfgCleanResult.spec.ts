// BFG 清理向导「结果」composable 单测（假 manager，无 DOM）
// 锁住：逐平台强推投影/lease 拒绝文案、收尾只按已配置远程判定、残留分支清单与强推其余分支流程。
import type { AllPlatformResult, RemoteOpResult } from "../managers/RemoteOps"
import type { GitProject, GitPushManager } from "../types"
import type { BfgCleanPlan, BfgCleanResult, BfgRemoteCoverage, RepoRemoteRef } from "../types/meta"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { effectScope, ref } from "vue"
import { useBfgCleanResult } from "./useBfgCleanResult"

const I18N = {
  bfgForcePushDone: "强推完成",
  bfgForcePushFailedCount: "个平台失败",
  bfgForcePushLeaseRejected: "远端有新提交，已被 lease 拒绝",
  bfgPushBranchesTitle: "强推其余分支",
  bfgPushBranchesConfirm: "将把 {0} 个分支强推到全部远程（{1}）。",
  bfgPushBranches: "强推其余分支",
  bfgPushBranchesDone: "其余分支已处理",
  bfgFinalizing: "收尾中",
  bfgFinalizeDone: "收尾完成",
  bfgFinalizeFetchFailed: "fetch --prune 失败：{0}",
  bfgRemoteStateNoRemote: "未配置远程",
  bfgRemoteSynced: "远端已同步",
  bfgRemoteFetchFailed: "收尾 fetch 失败",
  bfgRemotePartial: "当前分支已推送，仍有 {0} 个分支残留",
  bfgRemoteStatePending: "未推送",
  bfgPushPlatformSkipped: "未配置",
  bfgPushPlatformOk: "成功",
  bfgPushPlatformFailed: "失败：{0}",
  canceled: "已取消",
}

function project(remote = "github"): GitProject {
  return {
    id: "p1",
    name: "项目",
    path: "/repo",
    categoryId: "",
    addedAt: 0,
    ...(remote ? { githubRemote: remote } : {}),
  } as GitProject
}

function cleanResult(): BfgCleanResult {
  return {
    sizeBefore: 1000,
    sizeAfter: 600,
    backupPath: "/backup/a.bundle",
    durations: {},
    warnings: null,
    noop: false,
  }
}

const PLAN: BfgCleanPlan = { stripBiggerThanMb: 10, deleteFileGlobs: [], deleteFolderGlobs: [], replaceRules: [] }

function remoteResult(patch: Partial<RemoteOpResult> = {}): RemoteOpResult {
  return { ok: true, stdout: "", stderr: "", ...patch }
}

/** 全平台结果：默认仅 github 真实执行，其余跳过 */
function pushResult(github: Partial<RemoteOpResult> = {}): AllPlatformResult {
  return {
    success: true,
    allSkipped: false,
    github: remoteResult(github),
    gitee: remoteResult({ skipped: true }),
    gitea: remoteResult({ skipped: true }),
    cnb: remoteResult({ skipped: true }),
  } as AllPlatformResult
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
  push?: () => Promise<AllPlatformResult>
  pushBranches?: (branches: string[]) => Promise<AllPlatformResult>
  finalize?: () => Promise<{ fetchErrors: Array<{ remote: string, error: string }> }>
  coverage?: () => Promise<BfgRemoteCoverage>
  residue?: () => Promise<null>
  measure?: () => Promise<number>
}

function fakeManager(options: FakeOptions = {}) {
  return {
    forcePushToAll: vi.fn(options.push ?? (async () => pushResult())),
    forcePushBranchesToAll: vi.fn((_id: string, branches: string[]) =>
      options.pushBranches ? options.pushBranches(branches) : Promise.resolve(pushResult())),
    finalizeBfgClean: vi.fn(options.finalize ?? (async () => ({ fetchErrors: [] }))),
    getBfgRemoteCoverage: vi.fn(options.coverage ?? (async () => coverage())),
    getBfgHeadResidue: vi.fn(options.residue ?? (async () => null)),
    measureRepoSize: vi.fn(options.measure ?? (async () => 512)),
  } as unknown as GitPushManager
}

function run(manager: GitPushManager, remote = "github") {
  const scoped = effectScope()
  const projectRef = ref(project(remote))
  const repoPath = ref("/repo")
  const resultData = ref<BfgCleanResult | null>(cleanResult())
  const actionError = ref("")
  const log = { append: vi.fn() }
  const confirms: Array<{ title: string, message: string, onConfirm: () => void }> = []
  const state = scoped.run(() => useBfgCleanResult({
    manager,
    i18n: I18N,
    project: projectRef,
    repoPath,
    resultData,
    actionError,
    log,
    showConfirm: (title, message, onConfirm) => { confirms.push({ title, message, onConfirm }) },
  }))!
  return { state, resultData, actionError, log, confirms, scoped }
}

let warnSpy: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
})
afterEach(() => {
  warnSpy.mockRestore()
})

describe("useBfgCleanResult", () => {
  it("强推当前分支：逐平台行、当前分支标记成功、自动收尾并回填体积", async () => {
    const manager = fakeManager()
    const { state, resultData, actionError, log } = run(manager)

    await state.forcePush()

    expect(manager.forcePushToAll).toHaveBeenCalledWith("p1")
    expect(state.pushResults.value.map((row) => row.key)).toEqual(["github", "gitee", "gitea", "cnb"])
    expect(state.pushResults.value.find((row) => row.key === "gitee")?.skipped).toBe(true)
    expect(state.pushAttemptedOk.value).toBe(true)
    expect(manager.finalizeBfgClean).toHaveBeenCalledTimes(1)
    expect(log.append).toHaveBeenCalled()
    expect(actionError.value).toContain("强推完成")
    expect(actionError.value).toContain("收尾完成")
    // 收尾后重测体积并回填，结果页不显示清理前的旧数字
    expect(resultData.value?.sizeAfter).toBe(512)
    expect(state.finalizing.value).toBe(false)
    expect(state.forcePushing.value).toBe(false)
  })

  it("lease 拒绝：文案指明远端未被覆盖，且当前分支不算推送成功", async () => {
    const manager = fakeManager({
      push: async () => pushResult({ ok: false, stderr: "! [rejected] main -> main (stale info)" }),
    })
    const { state, actionError } = run(manager)

    await state.forcePush()

    expect(state.pushAttemptedOk.value).toBe(false)
    expect(actionError.value).toContain("远端有新提交，已被 lease 拒绝")
    // 失败原因取可读行，而不是首行 "To <url>"
    expect(state.pushResults.value.find((row) => row.key === "github")?.reason)
      .toContain("stale info")
  })

  it("收尾失败只按已配置远程判定：未配置远程 fetch 失败不影响「已同步」", async () => {
    const manager = fakeManager({
      coverage: async () => coverage([refOf("github", "main", "synced")]),
      finalize: async () => ({ fetchErrors: [{ remote: "origin", error: "network down" }] }),
    })
    const { state } = run(manager)

    await state.refreshPostCleanFacts(PLAN)
    await state.runFinalize()

    expect(state.configuredFinalizeErrors.value).toEqual([])
    expect(state.remoteFullySynced.value).toBe(true)
    expect(state.remoteStateText.value).toBe(I18N.bfgRemoteSynced)
    // 失败清单仍全量展示（提示用，不阻断完成）
    expect(state.fetchErrors.value).toHaveLength(1)
  })

  it("已配置远程 fetch 失败：不能判成已同步，状态文案报「收尾失败」", async () => {
    const manager = fakeManager({
      coverage: async () => coverage([]),
      finalize: async () => ({ fetchErrors: [{ remote: "github", error: "timeout" }] }),
    })
    const { state } = run(manager)

    await state.refreshPostCleanFacts(PLAN)
    await state.runFinalize()

    expect(state.configuredFinalizeErrors.value).toHaveLength(1)
    expect(state.remoteFullySynced.value).toBe(false)
    expect(state.remoteStateText.value).toBe(I18N.bfgRemoteFetchFailed)
  })

  it("残留分支：排除当前分支、区分 remote-only，并给出可复制命令", async () => {
    const manager = fakeManager({
      coverage: async () => coverage([
        refOf("github", "main", "diverged"),
        refOf("github", "dev", "diverged"),
        refOf("github", "old", "remote-only"),
        refOf("origin", "whatever", "diverged"),
      ]),
    })
    const { state } = run(manager)

    await state.refreshPostCleanFacts(PLAN)

    expect(state.staleRefs.value.map((item) => `${item.remote}/${item.branch}`))
      .toEqual(["github/main", "github/dev", "github/old"])
    expect(state.staleLocalBranches.value).toEqual(["dev"])
    expect(state.remoteOnlyRefs.value.map((item) => item.branch)).toEqual(["old"])
    expect(state.remoteOnlyCommands.value).toBe("git push github --delete old")
  })

  it("强推其余分支：先二次确认，确认后按清单推送并收尾", async () => {
    const manager = fakeManager({
      coverage: async () => coverage([refOf("github", "dev", "diverged")]),
    })
    const { state, confirms } = run(manager)
    await state.refreshPostCleanFacts(PLAN)

    state.forcePushBranches()
    expect(confirms).toHaveLength(1)
    expect(confirms[0].message).toContain("dev")

    confirms[0].onConfirm()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(manager.forcePushBranchesToAll).toHaveBeenCalledWith("p1", ["dev"])
    expect(manager.finalizeBfgClean).toHaveBeenCalledTimes(1)
  })

  it("结果页附加事实取不到时只降级，不抛错", async () => {
    const manager = fakeManager({
      coverage: async () => { throw new Error("git failed") },
      residue: async () => { throw new Error("git failed") },
    })
    const { state } = run(manager)

    await expect(state.refreshPostCleanFacts(PLAN)).resolves.toBeUndefined()
    expect(state.remoteCoverage.value).toBeNull()
  })
})
