// src/features/gitPush/managers/pushPreflight.git.spec.ts — 推送前预检行为回归
//
// 背景：`checkPushStatus` 只比对**本地**跟踪 ref，反映的是上次 fetch 的快照。
// 远程在此期间被其他客户端推进时本地无从得知，直接推送只能吃 non-fast-forward。
// 预检用一次 `ls-remote`（不写 refs、不拉对象）补上这个窗口。
//
// 本测试用真实 git 锁住四条不变量：
//   ① 远程被推进 → moved=true，必须交给用户决策；
//   ② fetch 更新跟踪 ref 后 → moved=false，可直接推送（避免误报）；
//   ③ 远程无该分支（首次推送）→ moved=false（不存在被拒风险）；
//   ④ 探测失败 → unknown=true 且不阻塞（预检不能变成「网络差就推不出去」）。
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

describe("推送被拒后的分类（真实 git + 真实 ls-remote）", () => {
  let root = ""
  let remote = ""
  let local = ""
  let peer = ""
  let ops: RemoteOps
  let executor: GitExecutor
  const projectsById: Record<string, GitProject> = {}

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "gp-preflight-"))
    remote = join(root, "remote.git")
    local = join(root, "local")
    peer = join(root, "peer")

    git(root, ["init", "-q", "--bare", "-b", "main", remote])
    git(root, ["clone", "-q", remote, local])
    for (const dir of [local]) {
      git(dir, ["config", "user.email", "local@test"])
      git(dir, ["config", "user.name", "local"])
    }
    git(local, ["checkout", "-q", "-b", "main"])
    writeFileSync(join(local, "f.txt"), "1")
    git(local, ["add", "-A"])
    git(local, ["commit", "-qm", "c1"])
    git(local, ["push", "-q", "-u", "origin", "main"])

    // 另一份 clone 推一个新提交 → 远程 head 前进，而 local 的跟踪 ref 仍停留在 c1
    git(root, ["clone", "-q", remote, peer])
    git(peer, ["config", "user.email", "peer@test"])
    git(peer, ["config", "user.name", "peer"])
    writeFileSync(join(peer, "f.txt"), "2")
    git(peer, ["commit", "-qam", "c2"])
    git(peer, ["push", "-q", "origin", "main"])

    const fakeStorage = {
      networkTimeout: { loadOrDefault: async () => 240 },
      localTimeout: { loadOrDefault: async () => 60 },
      gitConcurrency: { loadOrDefault: async () => 10 },
      pushBranchMode: { loadOrDefault: async () => "head" as const, save: async () => true },
    } as never
    const fakeStore = {
      getProjectById: async (id: string) => projectsById[id] ?? null,
    } as never

    // 预检的进程数断言需要观察真实发出的命令，故单独持有 executor 引用
    executor = new GitExecutor(fakeStorage)
    ops = new RemoteOps(executor, fakeStore, fakeStorage, new ProjectWriteLock())

    projectsById.main = {
      id: "main",
      name: "preflight-main",
      get path() { return local },
      githubRemote: "origin",
    } as unknown as GitProject
    projectsById.bad = {
      id: "bad",
      name: "preflight-bad",
      get path() { return local },
      githubRemote: "does-not-exist",
    } as unknown as GitProject
    // 3 个已配置远程：用于验证「本地跟踪 ref 的读取次数不随远程数增长」
    projectsById.multi = {
      id: "multi",
      name: "preflight-multi",
      get path() { return local },
      githubRemote: "origin",
      giteeRemote: "upstream-missing",
      cnbRemote: "mirror-missing",
    } as unknown as GitProject
  }, 120000)

  afterAll(() => {
    try { rmSync(root, { recursive: true, force: true }) } catch { /* 清理失败不掩盖断言 */ }
  })

  it("远程被推进：moved=true 且要求用户决策", async () => {
    const pre = await ops.classifyPushRejections("main", { timeoutMs: 30000 })
    const origin = pre.remotes.find((r) => r.remoteName === "origin")
    expect(origin?.moved).toBe(true)
    expect(origin?.unknown).toBe(false)
    // 远端对象未拉入本地：分类降级为 unknown，交由「先拉取」路径处理
    expect(origin?.relation).toBe("unknown")
    expect(pre.needsDecision).toBe(true)
  }, 60000)

  it("fetch 更新跟踪 ref 后：moved=false，但本地落后仍要求先拉取", async () => {
    git(local, ["fetch", "-q", "origin"])
    const pre = await ops.classifyPushRejections("main", { timeoutMs: 30000 })
    const origin = pre.remotes.find((r) => r.remoteName === "origin")
    // 远程没推进（moved=false），但本地 HEAD 仍停在 c1、跟踪 ref 已是 c2：
    // 这种状态直接推送同样会被拒绝，必须提示先拉取。
    expect(origin?.moved).toBe(false)
    expect(origin?.localBehind).toBe(true)
    expect(origin?.relation).toBe("behind")
    expect(pre.needsDecision).toBe(true)
  }, 60000)

  it("远程无该分支（首次推送）：moved=false，不算未知", async () => {
    git(local, ["checkout", "-q", "-b", "feature/preflight"])
    writeFileSync(join(local, "g.txt"), "1")
    git(local, ["add", "-A"])
    git(local, ["commit", "-qm", "c3"])
    const pre = await ops.classifyPushRejections("main", { timeoutMs: 30000 })
    const origin = pre.remotes.find((r) => r.remoteName === "origin")
    expect(origin?.moved).toBe(false)
    expect(origin?.unknown).toBe(false)
    expect(pre.needsDecision).toBe(false)
    git(local, ["checkout", "-q", "main"])
  }, 60000)

  it("探测失败：unknown=true 且不阻塞推送", async () => {
    const pre = await ops.classifyPushRejections("bad", { timeoutMs: 30000 })
    expect(pre.remotes).toHaveLength(1)
    expect(pre.remotes[0].unknown).toBe(true)
    expect(pre.remotes[0].moved).toBe(false)
    expect(pre.needsDecision).toBe(false)
  }, 60000)

  it("项目不存在：空结果，不抛错", async () => {
    const pre = await ops.classifyPushRejections("missing", { timeoutMs: 30000 })
    expect(pre.remotes).toHaveLength(0)
    expect(pre.needsDecision).toBe(false)
  }, 30000)

  /**
   * P1-6 回归：本地跟踪 ref 必须**一次批量**读取，不能按远程逐个 `rev-parse --verify`。
   * 3 个远程时本地进程应为 `1（分支解析）+ 1（批量 refs）+ 1（本地 ahead/behind）`；
   * 最后那次只在「远程没推进但本地 HEAD 与之不同」时发生（用于识别本地落后/分叉），
   * 与远程数无关。原实现是 `1 + 3 + 3 = 7` 次本地进程里的 3 次纯属浪费。
   */
  it("本地跟踪 ref 一次批量读取：进程数不随远程数增长", async () => {
    const spy = vi.spyOn(executor, "execGit")
    try {
      await ops.classifyPushRejections("multi", { timeoutMs: 30000 })
      const commands = spy.mock.calls.map((call) => (call[1] as string[]).join(" "))
      expect(commands.filter((c) => c.startsWith("rev-parse --verify"))).toHaveLength(0)
      expect(commands.filter((c) => c.startsWith("for-each-ref") && c.includes("refs/remotes"))).toHaveLength(2)
      expect(commands.filter((c) => c.startsWith("ls-remote"))).toHaveLength(3)
    } finally {
      spy.mockRestore()
    }
  }, 60000)
})

/**
 * 预检的另一个盲区：远程 head 与本地跟踪 ref 相同（远程没推进），
 * 但本地在旧提交上又提交过 —— 推送仍会被 git 以 non-fast-forward 拒绝。
 * 原实现直接返回 upToDate，用户只有点下去才知道推不了。
 */
describe("推送被拒后的分类 —— 本地落后/分叉（远程未推进）", () => {
  let root = ""
  let remote = ""
  let local = ""
  let peer = ""
  let ops: RemoteOps
  let executor: GitExecutor
  const projects: Record<string, GitProject> = {}

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "gp-preflight-behind-"))
    remote = join(root, "remote.git")
    local = join(root, "local")
    peer = join(root, "peer")

    git(root, ["init", "-q", "--bare", "-b", "main", remote])
    git(root, ["clone", "-q", remote, local])
    for (const dir of [local]) {
      git(dir, ["config", "user.email", "local@test"])
      git(dir, ["config", "user.name", "local"])
    }
    git(local, ["checkout", "-q", "-b", "main"])
    writeFileSync(join(local, "f.txt"), "1")
    git(local, ["add", "-A"])
    git(local, ["commit", "-qm", "c1"])
    git(local, ["push", "-q", "-u", "origin", "main"])

    // peer 推进到 c2，本地 fetch 后 tracking=c2，但本地 main 仍在 c1
    git(root, ["clone", "-q", remote, peer])
    git(peer, ["config", "user.email", "peer@test"])
    git(peer, ["config", "user.name", "peer"])
    writeFileSync(join(peer, "f.txt"), "2")
    git(peer, ["commit", "-qam", "c2"])
    git(peer, ["push", "-q", "origin", "main"])
    git(local, ["fetch", "-q", "origin"])

    // 本地在旧 c1 上再提交 c3 → 相对 tracking(c2) 变成 ahead=1、behind=1
    writeFileSync(join(local, "g.txt"), "3")
    git(local, ["add", "-A"])
    git(local, ["commit", "-qm", "c3"])

    const fakeStorage = {
      networkTimeout: { loadOrDefault: async () => 240 },
      localTimeout: { loadOrDefault: async () => 60 },
      gitConcurrency: { loadOrDefault: async () => 10 },
      pushBranchMode: { loadOrDefault: async () => "head" as const, save: async () => true },
    } as never
    const fakeStore = {
      getProjectById: async (id: string) => projects[id] ?? null,
    } as never

    executor = new GitExecutor(fakeStorage)
    ops = new RemoteOps(executor, fakeStore, fakeStorage, new ProjectWriteLock())
    projects.main = {
      id: "main",
      name: "preflight-local-behind",
      get path() { return local },
      githubRemote: "origin",
    } as unknown as GitProject
  }, 120000)

  afterAll(() => {
    try { rmSync(root, { recursive: true, force: true }) } catch { /* 清理失败不掩盖断言 */ }
  })

  it("远程没推进但本地分叉：localBehind=true，必须交给用户决策", async () => {
    const pre = await ops.classifyPushRejections("main", { timeoutMs: 30000 })
    const origin = pre.remotes.find((r) => r.remoteName === "origin")

    expect(origin?.moved).toBe(false)
    expect(origin?.localBehind).toBe(true)
    expect(origin?.relation).toBe("diverged")
    expect(pre.needsDecision).toBe(true)
  }, 60000)

  it("走缓存/本地状态时不再逐远程 rev-list，判定仍然正确", async () => {
    // 预热 RemoteOps 的 pushStatus 缓存（与卡片加载状态同一条路径）
    await ops.checkPushStatus("main")
    const spy = vi.spyOn(executor, "execGit")
    try {
      const pre = await ops.classifyPushRejections("main", { timeoutMs: 30000 })
      const origin = pre.remotes.find((r) => r.remoteName === "origin")
      expect(origin?.localBehind).toBe(true)
      expect(pre.needsDecision).toBe(true)

      const commands = spy.mock.calls.map((call) => (call[1] as string[]).join(" "))
      // 本地对象分类（cat-file / rev-list --left-right）不应出现在这条路径
      expect(commands.filter((c) => c.startsWith("cat-file"))).toHaveLength(0)
      expect(commands.filter((c) => c.includes("rev-list --left-right"))).toHaveLength(0)
    } finally {
      spy.mockRestore()
    }
  }, 60000)
})
