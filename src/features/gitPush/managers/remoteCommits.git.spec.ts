// src/features/gitPush/managers/remoteCommits.git.spec.ts — 「远程差异提交」与分叉合并的回归
//
// 背景（用户反馈）：卡片只显示 ↑N / ↓N，用户「不知道远程提交了什么」；
// 分叉时 `pull --ff-only` 直接报错并让用户去终端，界面没有落点。
// 本文件锁住两条链路：
//   ① getDivergedCommits：远程独有 / 本地独有提交明细与总数（含 noUpstream 与截断）；
//   ② mergeRemoteIntoCurrent：`merge --no-ff` 成功保留双方历史；冲突时回 conflicts=true
//      且工作区留下未合并文件（交由冲突区块处理），而不是假装命令失败。
//
// ⚠️ 用真实 git：rev-list 的左右侧语义、merge 冲突判定都是 git 自身行为，不能靠桩模拟。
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
  git(cwd, ["config", "core.autocrlf", "false"])
  git(cwd, ["config", "commit.gpgsign", "false"])
}

function commitAll(cwd: string, message: string): void {
  git(cwd, ["add", "-A"])
  git(cwd, ["commit", "-qm", message])
}

describe("远程差异提交与分叉合并（真实 git）", { timeout: 120_000 }, () => {
  let root = ""
  let remote = ""
  let local = ""
  let peer = ""
  let ops: RemoteOps

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "gp-remote-commits-"))
    remote = join(root, "remote.git")
    local = join(root, "local")
    peer = join(root, "peer")

    git(root, ["init", "-q", "--bare", "-b", "main", remote])
    git(root, ["clone", "-q", remote, local])
    configure(local, "local")
    writeFileSync(join(local, "a.txt"), "1\n")
    commitAll(local, "c1")
    git(local, ["push", "-q", "-u", "origin", "main"])

    git(root, ["clone", "-q", remote, peer])
    configure(peer, "peer")
    /**
     * 系统级 core.autocrlf=true 时，clone 出来的工作区是 CRLF、仓库 blob 是 LF；
     * configure() 把 autocrlf 改回 false 后，已有文件会立刻显示为「已修改」，
     * 之后 commitAll 会把行尾变化混进 remote 提交 —— 文件级归因用例会莫名多出 a.txt。
     * reset --hard 让工作区按新配置重建（仅测试夹具，不影响被测逻辑）。
     */
    git(peer, ["reset", "--hard"])

    const fakeStorage = {
      networkTimeout: { loadOrDefault: async () => 240 },
      localTimeout: { loadOrDefault: async () => 60 },
      gitConcurrency: { loadOrDefault: async () => 10 },
      pushBranchMode: { loadOrDefault: async () => "head" as const, save: async () => true },
    } as never
    const project = {
      id: "p1",
      name: "remote-commits",
      get path() { return local },
      githubRemote: "origin",
    } as unknown as GitProject
    const fakeStore = { getProjectById: async () => project } as never

    ops = new RemoteOps(new GitExecutor(fakeStorage), fakeStore, fakeStorage, new ProjectWriteLock())
  }, 120000)

  afterEach(() => {
    try { rmSync(root, { recursive: true, force: true }) } catch { /* 清理失败不掩盖断言 */ }
  })

  /** 远端推进一笔提交并让本地 fetch 到（差异读取以本地 refs/remotes 为准） */
  function peerPushes(file: string, content: string, message: string): void {
    writeFileSync(join(peer, file), content)
    commitAll(peer, message)
    git(peer, ["push", "-q", "origin", "main"])
    git(local, ["fetch", "-q", "origin"])
  }

  it("远程领先：只列远程独有提交，本地侧为空", async () => {
    peerPushes("b.txt", "2\n", "remote-only-1")
    peerPushes("c.txt", "3\n", "remote-only-2")

    const info = await ops.getDivergedCommits("p1", "github")

    expect(info.error).toBeUndefined()
    expect(info.branch).toBe("main")
    expect(info.remoteRef).toBe("origin/main")
    expect(info.remoteTotal).toBe(2)
    expect(info.localTotal).toBe(0)
    // 新 → 旧
    expect(info.remoteOnly.map((c) => c.message)).toEqual(["remote-only-2", "remote-only-1"])
    expect(info.localOnly).toEqual([])
  })

  it("本地领先：只列本地独有提交，远程侧为空", async () => {
    writeFileSync(join(local, "local.txt"), "x\n")
    commitAll(local, "local-only-1")

    const info = await ops.getDivergedCommits("p1", "github")

    expect(info.remoteTotal).toBe(0)
    expect(info.localTotal).toBe(1)
    expect(info.remoteOnly).toEqual([])
    expect(info.localOnly.map((c) => c.message)).toEqual(["local-only-1"])
  })

  it("分叉：两侧各自独有，总数与明细一致", async () => {
    peerPushes("b.txt", "2\n", "remote-only")
    writeFileSync(join(local, "local.txt"), "x\n")
    commitAll(local, "local-only")

    const info = await ops.getDivergedCommits("p1", "github")

    expect(info.remoteTotal).toBe(1)
    expect(info.localTotal).toBe(1)
    expect(info.remoteOnly.map((c) => c.message)).toEqual(["remote-only"])
    expect(info.localOnly.map((c) => c.message)).toEqual(["local-only"])
    // 明细同时给出跟踪 ref 的 sha，合并前用它核对 ref 是否被并发 fetch 更新
    expect(info.remoteSha).toBe(git(local, ["rev-parse", "origin/main"]))
  })

  it("明细受 limit 截断：总数仍是真实值（UI 据此提示「仅显示最近 N 条」）", async () => {
    peerPushes("b.txt", "2\n", "r1")
    peerPushes("c.txt", "3\n", "r2")
    peerPushes("d.txt", "4\n", "r3")

    const info = await ops.getDivergedCommits("p1", "github", 1)

    expect(info.remoteTotal).toBe(3)
    expect(info.remoteOnly).toHaveLength(1)
    expect(info.remoteOnly[0]?.message).toBe("r3")
  })

  it("远程分支不存在（noUpstream）：退化为「本地独有 = 全部本地提交」", async () => {
    // 换一个从未推送过的分支，避免破坏 main 的跟踪关系
    git(local, ["checkout", "-q", "-b", "feature/local-only"])
    writeFileSync(join(local, "f.txt"), "f\n")
    commitAll(local, "feature-c1")

    const info = await ops.getDivergedCommits("p1", "github")

    expect(info.error).toBeUndefined()
    expect(info.remoteRef).toBe("")
    expect(info.remoteTotal).toBe(0)
    expect(info.localTotal).toBe(2) // c1 + feature-c1
    expect(info.localOnly.map((c) => c.message)).toEqual(["feature-c1", "c1"])
  })

  it("分叉合并成功：创建合并提交并保留双方历史", async () => {
    peerPushes("b.txt", "2\n", "remote-only")
    writeFileSync(join(local, "local.txt"), "x\n")
    commitAll(local, "local-only")

    const result = await ops.mergeRemoteIntoCurrent("p1", "github")

    expect(result.ok).toBe(true)
    expect(result.conflicts).toBeUndefined()
    // 双方提交都仍在 HEAD 历史里，且出现一个合并提交
    const messages = git(local, ["log", "--format=%s"]).split("\n")
    expect(messages).toContain("remote-only")
    expect(messages).toContain("local-only")
    expect(git(local, ["rev-list", "--merges", "--count", "HEAD"])).toBe("1")
  })

  it("分叉合并冲突：回 conflicts=true，工作区留下未合并文件供冲突区块处理", async () => {
    peerPushes("a.txt", "remote\n", "remote-edit")
    writeFileSync(join(local, "a.txt"), "local\n")
    commitAll(local, "local-edit")

    const result = await ops.mergeRemoteIntoCurrent("p1", "github")

    expect(result.ok).toBe(false)
    expect(result.conflicts).toBe(true)
    expect(git(local, ["diff", "--name-only", "--diff-filter=U"])).toBe("a.txt")
    // 中止后恢复干净：确认确实是「进行中的合并」而不是失败的半成品
    git(local, ["merge", "--abort"])
    expect(git(local, ["diff", "--name-only", "--diff-filter=U"])).toBe("")
  })

  it("远程分支缺失时合并被拒绝（不误合并到别的分支）", async () => {
    git(local, ["checkout", "-q", "-b", "feature/no-upstream"])

    const result = await ops.mergeRemoteIntoCurrent("p1", "github")

    expect(result.ok).toBe(false)
    expect(result.conflicts).toBeUndefined()
    expect(result.stderr).toContain("feature/no-upstream")
  })

  /**
   * 文件级归因（本次新增）：用户原话「看不到具体哪里有差异」。
   * 下面四段锁住「双方都改 / 各改各的 / 仅一侧 / 无共同祖先」四种形态的归因与提交风险标记。
   */
  it("分叉且改同一文件：归入 overlaps，两侧提交标记 risky，统计只算一份", async () => {
    peerPushes("a.txt", "remote\n", "remote-edit")
    writeFileSync(join(local, "a.txt"), "local\n")
    commitAll(local, "local-edit")

    const info = await ops.getDivergedCommits("p1", "github")

    expect(info.error).toBeUndefined()
    expect(info.noCommonBase).toBeFalsy()
    expect(info.mergeBase).toBe(git(local, ["merge-base", "HEAD", "origin/main"]))
    // 同一文件不能在「仅远程」「仅本地」里各出现一次
    expect(info.remoteChanges).toEqual([])
    expect(info.localChanges).toEqual([])
    expect(info.overlaps).toHaveLength(1)
    expect(info.overlaps[0]).toMatchObject({
      path: "a.txt",
      remoteAdd: 1,
      remoteDel: 1,
      localAdd: 1,
      localDel: 1,
    })
    expect(info.remoteDiffStat).toEqual({ files: 1, add: 1, del: 1 })
    expect(info.localDiffStat).toEqual({ files: 1, add: 1, del: 1 })

    // 两侧提交都命中重叠文件 → 合并时可能冲突
    expect(info.remoteOnly[0]).toMatchObject({ message: "remote-edit", fileCount: 1, add: 1, del: 1, risky: true })
    expect(info.localOnly[0]).toMatchObject({ message: "local-edit", fileCount: 1, add: 1, del: 1, risky: true })
  })

  it("分叉但各改各的文件：无 overlaps，提交不标风险", async () => {
    peerPushes("b.txt", "2\n", "remote-add")
    writeFileSync(join(local, "local.txt"), "x\n")
    commitAll(local, "local-add")

    const info = await ops.getDivergedCommits("p1", "github")

    expect(info.overlaps).toEqual([])
    expect(info.remoteChanges.map((f) => f.path)).toEqual(["b.txt"])
    expect(info.localChanges.map((f) => f.path)).toEqual(["local.txt"])
    expect(info.remoteChanges[0]).toMatchObject({ remoteAdd: 1, remoteDel: 0 })
    expect(info.localChanges[0]).toMatchObject({ localAdd: 1, localDel: 0 })
    expect(info.remoteOnly[0]?.risky).toBe(false)
    expect(info.localOnly[0]?.risky).toBe(false)
  })

  it("仅远程领先：merge-base 就是本地 HEAD，文件归因只出现在远程侧", async () => {
    peerPushes("b.txt", "2\n", "r1")
    peerPushes("c.txt", "3\n", "r2")

    const info = await ops.getDivergedCommits("p1", "github")

    expect(info.localTotal).toBe(0)
    expect(info.mergeBase).toBe(git(local, ["rev-parse", "HEAD"]))
    expect(info.remoteChanges.map((f) => f.path)).toEqual(["b.txt", "c.txt"])
    expect(info.localChanges).toEqual([])
    expect(info.overlaps).toEqual([])
    expect(info.remoteDiffStat).toEqual({ files: 2, add: 2, del: 0 })
    expect(info.localOnly).toEqual([])
    expect(info.remoteOnly.map((c) => c.message)).toEqual(["r2", "r1"])
  })

  it("二进制文件只标 binary，不把无法按行统计写成具体的增删行", async () => {
    // 含 NUL 字节，git 会按二进制处理（numstat 输出 `-`）
    writeFileSync(join(peer, "logo.bin"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]))
    commitAll(peer, "remote-binary")
    git(peer, ["push", "-q", "origin", "main"])
    git(local, ["fetch", "-q", "origin"])
    writeFileSync(join(local, "local.txt"), "x\n")
    commitAll(local, "local-add")

    const info = await ops.getDivergedCommits("p1", "github")

    const binaryFile = info.remoteChanges.find((f) => f.path === "logo.bin")
    expect(binaryFile).toMatchObject({ binary: true, remoteAdd: 0, remoteDel: 0 })
    expect(info.remoteDiffStat).toEqual({ files: 1, add: 0, del: 0 })
  })

  /**
   * 内容比对（patch-id）：hash 会变，但 cherry-pick 出来的副本改动与原件完全相同。
   * 这是「一一比对 diff」的核心场景：标题相同且 patch 相同 = 内容一致。
   */
  it("cherry-pick 后 hash 不同、patch-id 相同：两侧提交都标记内容等价", async () => {
    peerPushes("b.txt", "2\n", "same-change")
    // 本地把远程那笔改动 cherry-pick 回来：内容相同、hash 不同
    git(local, ["cherry-pick", git(local, ["rev-parse", "origin/main"])])

    const info = await ops.getDivergedCommits("p1", "github")

    expect(info.contentCompareDone).toBe(true)
    expect(info.remoteOnly[0]?.message).toBe("same-change")
    expect(info.localOnly[0]?.message).toBe("same-change")
    expect(info.remoteOnly[0]?.contentEquivalent).toBe(true)
    expect(info.localOnly[0]?.contentEquivalent).toBe(true)
  })

  it("标题相同但改动不同：两侧都不标记等价（UI 按内容不同处理）", async () => {
    peerPushes("b.txt", "2\n", "same-msg")
    writeFileSync(join(local, "c.txt"), "3\n")
    commitAll(local, "same-msg")

    const info = await ops.getDivergedCommits("p1", "github")

    expect(info.contentCompareDone).toBe(true)
    // 已比对且没有等价改动 → false（不是 undefined）
    expect(info.remoteOnly[0]?.contentEquivalent).toBe(false)
    expect(info.localOnly[0]?.contentEquivalent).toBe(false)
  })

  it("仅一侧有独有提交时不跑 patch-id 比对：contentCompareDone 保持未知", async () => {
    peerPushes("b.txt", "2\n", "remote-only")

    const info = await ops.getDivergedCommits("p1", "github")

    expect(info.contentCompareDone).toBeUndefined()
    expect(info.remoteOnly[0]?.contentEquivalent).toBeUndefined()
  })

  it("两侧无共同祖先：noCommonBase，文件归因为空但不报错（普通合并会被拒绝）", async () => {
    // 直接把本地 main 改写成一棵与 origin/main 无关的历史：父提交不同、无 merge-base
    git(local, ["checkout", "-q", "--orphan", "rewritten"])
    git(local, ["rm", "-q", "-rf", "."])
    writeFileSync(join(local, "orphan.txt"), "o\n")
    commitAll(local, "rewritten-root")
    git(local, ["branch", "-M", "main"])

    const info = await ops.getDivergedCommits("p1", "github")

    expect(info.error).toBeUndefined()
    expect(info.branch).toBe("main")
    expect(info.remoteTotal).toBe(1)
    expect(info.localTotal).toBe(1)
    expect(info.noCommonBase).toBe(true)
    expect(info.compareError).toBeUndefined()
    expect(info.remoteChanges).toEqual([])
    expect(info.localChanges).toEqual([])
    expect(info.overlaps).toEqual([])
    // 列表本身仍可用：用户至少知道两侧各有哪些提交
    expect(info.remoteOnly.map((c) => c.message)).toEqual(["c1"])
    expect(info.localOnly.map((c) => c.message)).toEqual(["rewritten-root"])
  })

  /**
   * 竞态回归：弹窗打开后，后台「需拉取」检查 / 网络轮询的 fetch 会更新跟踪 ref。
   * 合并必须锁在弹窗展示的 sha 上，否则用户看到的是 A 批提交、合进来的是 B 批。
   */
  it("弹窗加载后跟踪 ref 被并发 fetch 更新：按旧 sha 合并不生效，重开后可合并", async () => {
    peerPushes("b.txt", "2\n", "remote-only-1")
    writeFileSync(join(local, "local.txt"), "x\n")
    commitAll(local, "local-only")

    const info = await ops.getDivergedCommits("p1", "github")
    const expected = info.remoteSha ?? ""
    expect(expected).toBeTruthy()

    // 另一个客户端再推一笔，本地 fetch 更新跟踪 ref（模拟后台检查）
    peerPushes("c.txt", "3\n", "remote-only-2")

    const stale = await ops.mergeRemoteIntoCurrent("p1", "github", { expectedRemoteSha: expected })
    expect(stale.ok).toBe(false)
    expect(stale.stderr).toContain("已更新")
    // 没有合并提交、工作区未被改动
    expect(git(local, ["rev-list", "--merges", "--count", "HEAD"])).toBe("0")

    // 重新打开明细拿到新 sha 后合并成功
    const fresh = await ops.getDivergedCommits("p1", "github")
    const retry = await ops.mergeRemoteIntoCurrent("p1", "github", { expectedRemoteSha: fresh.remoteSha })
    expect(retry.ok).toBe(true)
    expect(git(local, ["rev-list", "--merges", "--count", "HEAD"])).toBe("1")
  })
})
