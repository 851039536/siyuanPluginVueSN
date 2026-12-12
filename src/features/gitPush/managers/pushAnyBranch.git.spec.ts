// src/features/gitPush/managers/pushAnyBranch.git.spec.ts — 「全部分支」模式的待推送判定回归
//
// 背景：默认推送模式是 `git push --all`，但推送状态只按**当前分支**算 ahead/behind：
// 当前分支已同步、其它分支还有提交时，卡片按钮全灰、徽章显示「已同步」，用户无法推送。
// 智能跳过同样只看当前分支，可能整端跳过（`push --all` 的语义被当前分支的缓存否掉）。
//
// 本测试用真实 git 锁住修复后的行为：
//   ① all 模式：其它分支有提交 → needsPush=true / needsPushAny=true，pushToAll 真的推上去；
//   ② 推完再推 → 全部智能跳过（rev-list 计数为 0）；
//   ③ head 模式：同一场景不把「其它分支」算进 needsPush，也不会推它们；
//   ④ detached HEAD：仍能按「所有本地分支」判定 needsPush（push --all 在 detached 下可用）。
import type { GitProject } from "../types/storage"
import { execFileSync } from "node:child_process"
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from "vitest"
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

function commitFile(cwd: string, file: string, content: string, message: string): void {
  writeFileSync(join(cwd, file), content)
  git(cwd, ["add", "-A"])
  git(cwd, ["commit", "-qm", message])
}

describe("全部分支模式的待推送判定（真实 git）", { timeout: 120_000 }, () => {
  let root = ""
  let remote = ""
  let local = ""
  let ops: RemoteOps
  let mode: "all" | "head" = "all"

  const project = {
    id: "p1",
    name: "any-branch",
    get path() { return local },
    githubRemote: "origin",
  } as unknown as GitProject

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "gp-anybranch-"))
    remote = join(root, "origin.git")
    local = join(root, "local")

    git(root, ["init", "-q", "--bare", "-b", "main", remote])
    git(root, ["clone", "-q", remote, local])
    configure(local, "local")
    git(local, ["checkout", "-q", "-b", "main"])
    commitFile(local, "base.txt", "1", "base")
    git(local, ["push", "-q", "-u", "origin", "main"])

    const fakeStorage = {
      networkTimeout: { loadOrDefault: async () => 240 },
      localTimeout: { loadOrDefault: async () => 60 },
      gitConcurrency: { loadOrDefault: async () => 10 },
      pushBranchMode: {
        loadOrDefault: async () => mode,
        save: async (value: "all" | "head") => {
          mode = value
          return true
        },
      },
    } as never
    const fakeStore = {
      getProjectById: async (id: string) => (id === project.id ? project : null),
    } as never

    ops = new RemoteOps(new GitExecutor(fakeStorage), fakeStore, fakeStorage, new ProjectWriteLock())
    await ops.loadPushBranchMode()
  }, 120000)

  afterAll(() => {
    try { rmSync(root, { recursive: true, force: true }) } catch { /* 清理失败不掩盖断言 */ }
  })

  it("all 模式：其它分支有提交 → needsPush / needsPushAny 为 true，当前分支仍显示 0", async () => {
    // feature 分支一个未推送提交，随后切回 main（main 与远程同步）
    git(local, ["checkout", "-q", "-b", "feature"])
    commitFile(local, "feature.txt", "1", "feature work")
    git(local, ["checkout", "-q", "main"])

    const status = await ops.checkPushStatus("p1")
    expect(status.branch).toBe("main")
    expect(status.remotes.github?.ahead).toBe(0)
    expect(status.needsPush).toBe(true)
    expect(status.needsPushAny).toBe(true)
  }, 60000)

  it("pushToAll（all）：不跳过该远程，且 feature 分支真的被推上去", async () => {
    const result = await ops.pushToAll("p1")
    // 执行成功的结果不带 skipped 字段：这里只要确认「没被跳过、当前分支也没动」即推出去了
    expect(result.github.skipped ?? false).toBe(false)
    expect(result.github.ok).toBe(true)
    expect(result.allSkipped).toBe(false)
    // 远端出现了 feature 分支（证明推的是 --all，而不是「当前分支已同步就跳过」）
    expect(git(local, ["ls-remote", "--heads", "origin", "refs/heads/feature"])).not.toBe("")
  }, 60000)

  it("推完再推：全部本地分支都已追上 → 智能跳过", async () => {
    const result = await ops.pushToAll("p1")
    expect(result.github.skipped).toBe(true)
    expect(result.allSkipped).toBe(true)
    expect(result.success).toBe(false)
  }, 60000)

  it("head 模式：同一场景不把其它分支算进 needsPush，也不会推送它们", async () => {
    await ops.setPushBranchMode("head")
    git(local, ["checkout", "-q", "-b", "feature2"])
    commitFile(local, "feature2.txt", "2", "feature2 work")
    git(local, ["checkout", "-q", "main"])

    const status = await ops.checkPushStatus("p1")
    expect(status.needsPush).toBe(false)
    expect(status.needsPushAny).toBeUndefined()

    const result = await ops.pushToAll("p1")
    expect(result.github.skipped).toBe(true)
    expect(result.allSkipped).toBe(true)
    // feature2 只存在于本地：head 模式不应把它创建到远端
    expect(git(local, ["ls-remote", "--heads", "origin", "refs/heads/feature2"])).toBe("")

    await ops.setPushBranchMode("all")
  }, 60000)

  it("detached HEAD：仍按所有本地分支判定 needsPush（push --all 可用）", async () => {
    git(local, ["checkout", "-q", "--detach"])

    const status = await ops.checkPushStatus("p1")
    expect(status.branch).toBe("")
    // feature2 仍未推送（上一问已确认），detached 下不应因此变成「无需推送」
    expect(status.needsPush).toBe(true)
    expect(status.needsPushAny).toBe(true)

    git(local, ["checkout", "-q", "main"])
  }, 60000)
})
