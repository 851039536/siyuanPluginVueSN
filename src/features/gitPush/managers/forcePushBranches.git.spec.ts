// BFG 清理后「强推其余分支」回归（真实 git）
//
// 锁住两条语义：
//   ① 显式分支列表会强推到「该远程本来就有同名 tracking ref」的分支；
//   ② 本地新建、远端没有的分支不会被顺带创建（清理不是「把本地分支全发布出去」）。
import type { GitProject } from "../types/storage"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { GitExecutor } from "./GitExecutor"
import { ProjectWriteLock } from "./ProjectWriteLock"
import { RemoteOps } from "./RemoteOps"

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true }).trim()
}

describe("强推指定分支（真实 git）", { timeout: 120_000 }, () => {
  let root = ""
  let remote = ""
  let local = ""
  let ops: RemoteOps
  const projects: Record<string, GitProject> = {}

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "gp-force-branches-"))
    remote = join(root, "remote.git")
    local = join(root, "local")
    git(root, ["init", "-q", "--bare", "-b", "main", remote])
    git(root, ["clone", "-q", remote, local])
    git(local, ["config", "user.email", "t@test"])
    git(local, ["config", "user.name", "t"])
    writeFileSync(join(local, "a.txt"), "1")
    git(local, ["add", "-A"])
    git(local, ["commit", "-qm", "c1"])
    git(local, ["push", "-q", "-u", "origin", "main"])

    // feature 推到远端；随后本地 amend main（历史分叉，模拟 BFG 重写）
    git(local, ["checkout", "-q", "-b", "feature"])
    writeFileSync(join(local, "f.txt"), "1")
    git(local, ["add", "-A"])
    git(local, ["commit", "-qm", "f1"])
    git(local, ["push", "-q", "origin", "feature"])
    git(local, ["checkout", "-q", "main"])
    writeFileSync(join(local, "a.txt"), "2")
    git(local, ["add", "-A"])
    git(local, ["commit", "-q", "--amend", "-m", "c1 rewritten"])

    // 纯本地分支：远端没有，强推其余分支时不能被创建
    git(local, ["checkout", "-q", "-b", "local-only"])
    writeFileSync(join(local, "l.txt"), "1")
    git(local, ["add", "-A"])
    git(local, ["commit", "-qm", "local only"])
    git(local, ["checkout", "-q", "main"])

    const fakeStorage = {
      networkTimeout: { loadOrDefault: async () => 240 },
      localTimeout: { loadOrDefault: async () => 60 },
      gitConcurrency: { loadOrDefault: async () => 10 },
      pushBranchMode: { loadOrDefault: async () => "all" as const, save: async () => true },
    } as never
    const executor = new GitExecutor(fakeStorage)
    ops = new RemoteOps(
      executor,
      { getProjectById: async (id: string) => projects[id] ?? null } as never,
      fakeStorage,
      new ProjectWriteLock(),
    )
    projects.main = {
      id: "main",
      name: "force-branches",
      get path() { return local },
      githubRemote: "origin",
    } as unknown as GitProject
  }, 120000)

  afterAll(() => {
    try { rmSync(root, { recursive: true, force: true }) } catch { /* 清理失败不掩盖断言 */ }
  })

  it("只强推远端已有的分支，不创建本地独有分支", async () => {
    const res = await ops.forcePushBranchesToAll("main", ["feature", "main", "local-only"])
    expect(res.github.ok).toBe(true)
    expect(res.github.skipped).toBeFalsy()

    expect(git(remote, ["rev-parse", "main"]).trim()).toBe(git(local, ["rev-parse", "main"]).trim())
    expect(git(remote, ["rev-parse", "feature"]).trim()).toBe(git(local, ["rev-parse", "feature"]).trim())

    const remoteHeads = git(remote, ["for-each-ref", "--format=%(refname:short)", "refs/heads"])
    expect(remoteHeads.split("\n")).not.toContain("local-only")
  })

  it("空分支列表不退化成「推当前分支」", async () => {
    const res = await ops.forcePushBranchesToAll("main", [])
    expect(res.allSkipped).toBe(true)
    expect(res.success).toBe(false)
    expect(res.github.skipped).toBe(true)
  })
})
