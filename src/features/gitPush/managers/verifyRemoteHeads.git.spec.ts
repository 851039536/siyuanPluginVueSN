// src/features/gitPush/managers/verifyRemoteHeads.git.spec.ts — 推送后逐端校验回归
//
// 背景：推送命令返回 0 只代表「传输成功」，多平台场景下仍可能出现某端 head 落后
// （并发推送、智能跳过判断失误、钩子改写）。本测试用真实 git 锁住三条结论：
//   ① 推送成功后各端 head == 本地 HEAD → synced；
//   ② 某端被其他客户端推进 → mismatch 且带出远端 sha；
//   ③ 远程不可读（不存在）→ unconfirmed，不抛错、不影响其它远程结论。
import type { GitProject } from "../types/storage"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { GitExecutor } from "./GitExecutor"
import { ProjectWriteLock } from "./ProjectWriteLock"
import { RemoteOps } from "./RemoteOps"

/** 真实执行 git（测试编排用，不经过被测的 GitExecutor 并发池） */
function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true }).trim()
}

function configure(cwd: string, who: string): void {
  git(cwd, ["config", "user.email", `${who}@test`])
  git(cwd, ["config", "user.name", who])
}

function commitAll(cwd: string, message: string): void {
  git(cwd, ["add", "-A"])
  git(cwd, ["commit", "-qm", message])
}

describe("推送后逐端校验（真实 git）", { timeout: 120_000 }, () => {
  let root = ""
  let remote = ""
  let local = ""
  let peer = ""
  let ops: RemoteOps
  let executor: GitExecutor
  let headSha = ""
  const projects: Record<string, GitProject> = {}

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "gp-verify-heads-"))
    remote = join(root, "remote.git")
    local = join(root, "local")
    peer = join(root, "peer")

    git(root, ["init", "-q", "--bare", "-b", "main", remote])
    git(root, ["clone", "-q", remote, local])
    configure(local, "local")
    git(local, ["checkout", "-q", "-b", "main"])
    writeFileSync(join(local, "a.txt"), "1")
    commitAll(local, "c1")
    git(local, ["push", "-q", "-u", "origin", "main"])
    headSha = git(local, ["rev-parse", "HEAD"])

    git(root, ["clone", "-q", remote, peer])
    configure(peer, "peer")

    const fakeStorage = {
      networkTimeout: { loadOrDefault: async () => 240 },
      localTimeout: { loadOrDefault: async () => 60 },
      gitConcurrency: { loadOrDefault: async () => 10 },
      pushBranchMode: { loadOrDefault: async () => "head" as const, save: async () => true },
    } as never
    executor = new GitExecutor(fakeStorage)
    ops = new RemoteOps(
      executor,
      { getProjectById: async (id: string) => projects[id] ?? null } as never,
      fakeStorage,
      new ProjectWriteLock(),
    )
    projects.main = {
      id: "main",
      name: "verify",
      get path() { return local },
      githubRemote: "origin",
    } as unknown as GitProject
    projects.partial = {
      id: "partial",
      name: "verify-partial",
      get path() { return local },
      githubRemote: "origin",
      giteeRemote: "does-not-exist",
    } as unknown as GitProject
  }, 120000)

  afterAll(() => {
    try { rmSync(root, { recursive: true, force: true }) } catch { /* 清理失败不掩盖断言 */ }
  })

  it("推送成功后各端 head 等于本地 HEAD：synced", async () => {
    const r = await ops.verifyRemoteHeads("main", { timeoutMs: 30000 })

    expect(r.branch).toBe("main")
    expect(r.headSha).toBe(headSha)
    expect(r.remotes).toHaveLength(1)
    expect(r.remotes[0].state).toBe("synced")
    expect(r.remotes[0].remoteSha).toBe(headSha)
  }, 60000)

  it("远端被其他客户端推进：mismatch 且带出远端 sha", async () => {
    writeFileSync(join(peer, "b.txt"), "2")
    commitAll(peer, "c2")
    git(peer, ["push", "-q", "origin", "main"])
    const remoteTip = git(remote, ["rev-parse", "main"])

    const r = await ops.verifyRemoteHeads("main", { timeoutMs: 30000 })

    expect(r.remotes[0].state).toBe("mismatch")
    expect(r.remotes[0].remoteSha).toBe(remoteTip)
    expect(r.remotes[0].remoteSha).not.toBe(r.headSha)
  }, 60000)

  it("远程不可读：unconfirmed 且不影响可读远程的结论", async () => {
    const r = await ops.verifyRemoteHeads("partial", { timeoutMs: 30000 })

    const ok = r.remotes.find((x) => x.remoteName === "origin")
    const bad = r.remotes.find((x) => x.remoteName === "does-not-exist")
    expect(ok?.state).toBe("mismatch")
    expect(bad?.state).toBe("unconfirmed")
    expect(bad?.message).toBeTruthy()
  }, 60000)

  it("项目不存在：返回空结果，不抛错", async () => {
    const r = await ops.verifyRemoteHeads("missing", { timeoutMs: 30000 })
    expect(r.remotes).toHaveLength(0)
    expect(r.headSha).toBe("")
  }, 30000)

  it("keys 过滤：只校验本次真正推送成功的平台", async () => {
    const spy = vi.spyOn(executor, "execGit")
    try {
      const r = await ops.verifyRemoteHeads("partial", { keys: ["github"], timeoutMs: 30000 })
      expect(r.remotes).toHaveLength(1)
      expect(r.remotes[0].key).toBe("github")
      const lsRemote = spy.mock.calls
        .map((call) => (call[1] as string[]).join(" "))
        .filter((c) => c.startsWith("ls-remote"))
      expect(lsRemote).toHaveLength(1)
    } finally {
      spy.mockRestore()
    }
  }, 60000)

  it("keys 为空：全部跳过时不再探测任何远程", async () => {
    const spy = vi.spyOn(executor, "execGit")
    try {
      const r = await ops.verifyRemoteHeads("main", { keys: [], timeoutMs: 30000 })
      expect(r.remotes).toHaveLength(0)
      expect(spy).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  }, 30000)
})
