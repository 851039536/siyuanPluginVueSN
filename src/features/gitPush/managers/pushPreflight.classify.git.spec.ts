// src/features/gitPush/managers/pushPreflight.classify.git.spec.ts — 推送前预检的「关系分类」回归
//
// 背景：预检只发 `ls-remote`（不拉包），因此分类只能用**本地已有对象**判定。
// 本文件锁住四种可判定关系，以及「无法判定」时的降级口径：
//   ① 远端领先且对象已在本地 → behind（拉取即可）；
//   ② 双方各有提交但树相同   → diverged + equivalent（合并即安全）；
//   ③ 双方各有提交且树不同   → diverged 且非等价（只能判断拉取/对齐）；
//   ④ 本地领先（远端被回退） → localAhead（推送即快进）。
//
// ⚠️ 用真实 git：`cat-file -e` / `rev-list --left-right` / 树 SHA 比较都是 git 自身语义。
import type { GitProject } from "../types/storage"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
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

describe("推送被拒后的关系分类（真实 git）", { timeout: 120_000 }, () => {
  let root = ""
  let remote = ""
  let local = ""
  let peer = ""
  let ops: RemoteOps

  /**
   * 把远端最新提交拉进本地对象库，但**不**更新 refs/remotes（模拟「已 fetch 过但跟踪引用陈旧」）。
   * 直接按路径 fetch：按远程名 fetch 会顺带更新 refs/remotes/origin/main，预检就看不到 moved。
   */
  function fetchToTempRef(): void {
    git(local, ["fetch", "-q", remote, "main:refs/tmp/preflight"])
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "gp-preflight-classify-"))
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

    git(root, ["clone", "-q", remote, peer])
    configure(peer, "peer")

    const fakeStorage = {
      networkTimeout: { loadOrDefault: async () => 240 },
      localTimeout: { loadOrDefault: async () => 60 },
      gitConcurrency: { loadOrDefault: async () => 10 },
      pushBranchMode: { loadOrDefault: async () => "head" as const, save: async () => true },
    } as never
    const project = {
      id: "p1",
      name: "classify",
      get path() { return local },
      githubRemote: "origin",
    } as unknown as GitProject
    const fakeStore = { getProjectById: async () => project } as never

    ops = new RemoteOps(new GitExecutor(fakeStorage), fakeStore, fakeStorage, new ProjectWriteLock())
  }, 120000)

  afterEach(() => {
    try { rmSync(root, { recursive: true, force: true }) } catch { /* 清理失败不掩盖断言 */ }
  })

  it("远端领先且对象已在本地：relation=behind", async () => {
    writeFileSync(join(peer, "b.txt"), "2")
    commitAll(peer, "c2")
    git(peer, ["push", "-q", "origin", "main"])
    fetchToTempRef()

    const pre = await ops.classifyPushRejections("p1", { timeoutMs: 30000 })
    const origin = pre.remotes[0]

    expect(origin?.moved).toBe(true)
    expect(origin?.relation).toBe("behind")
    expect(origin?.equivalent).toBeUndefined()
    expect(pre.needsDecision).toBe(true)
  }, 60000)

  it("仅历史分叉且内容一致：relation=diverged 且 equivalent=true", async () => {
    // 本地：c1 之后拆成 c2、c3 两条提交（不推送）
    writeFileSync(join(local, "b.txt"), "2")
    commitAll(local, "c2")
    writeFileSync(join(local, "c.txt"), "3")
    commitAll(local, "c3")
    // 远端：把同一批改动压成一条提交（树相同、patch 不同）
    writeFileSync(join(peer, "b.txt"), "2")
    writeFileSync(join(peer, "c.txt"), "3")
    commitAll(peer, "squashed c2-c3")
    git(peer, ["push", "-q", "origin", "main"])
    fetchToTempRef()

    const pre = await ops.classifyPushRejections("p1", { timeoutMs: 30000 })
    const origin = pre.remotes[0]

    expect(origin?.relation).toBe("diverged")
    expect(origin?.equivalent).toBe(true)
  }, 60000)

  it("分叉且内容不同：relation=diverged 且 equivalent=false", async () => {
    writeFileSync(join(local, "local.txt"), "l")
    commitAll(local, "local work")
    writeFileSync(join(peer, "remote.txt"), "r")
    commitAll(peer, "remote work")
    git(peer, ["push", "-q", "origin", "main"])
    fetchToTempRef()

    const pre = await ops.classifyPushRejections("p1", { timeoutMs: 30000 })
    const origin = pre.remotes[0]

    expect(origin?.relation).toBe("diverged")
    expect(origin?.equivalent).toBe(false)
  }, 60000)

  it("本地领先（远端被回退）：relation=localAhead，推送即快进", async () => {
    const c1 = git(local, ["rev-parse", "HEAD"])
    writeFileSync(join(local, "b.txt"), "2")
    commitAll(local, "c2")
    git(local, ["push", "-q", "origin", "main"])
    // 另一端把远端回退到 c1：本地跟踪引用停在 c2，远端 head 变成 c1
    git(peer, ["reset", "-q", "--hard", c1])
    git(peer, ["push", "-q", "--force", "origin", "main"])

    const pre = await ops.classifyPushRejections("p1", { timeoutMs: 30000 })
    const origin = pre.remotes[0]

    expect(origin?.moved).toBe(true)
    expect(origin?.relation).toBe("localAhead")
  }, 60000)

  it("远端对象不在本地：relation=unknown（不拉包）", async () => {
    writeFileSync(join(peer, "b.txt"), "2")
    commitAll(peer, "c2")
    git(peer, ["push", "-q", "origin", "main"])

    const pre = await ops.classifyPushRejections("p1", { timeoutMs: 30000 })
    const origin = pre.remotes[0]

    expect(origin?.relation).toBe("unknown")
    expect(origin?.unknown).toBe(false)
    expect(pre.needsDecision).toBe(true)
  }, 60000)
})
