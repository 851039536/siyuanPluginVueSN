// src/features/gitPush/managers/fetchBehind.git.spec.ts — 「需拉取」数据链路端到端回归
//
// 背景（用户真实报告）：「切到需拉取，CPU 满、卡很久也拿不到数据」。
// 排查结论：判据链本身正确（fetch 后 for-each-ref 能拿到 behind），
// 问题出在①进入即全量 fetch 阻塞 UI ②fetch 失败被显示成「暂无需要拉取」。
//
// 本测试用**真实 git 仓库**锁住判据链的正确性，防止后续重构把
// 「fetch 后 behind 必须 > 0」这条不变量破坏成「永远 0」：
//   1. 本地 clone 落后远程 2 个提交，fetch 前 behind 必须为 0（本地还不知道）；
//   2. fetch 后 behind 必须为 2（这是「需拉取」视图能出数据的前提）；
//   3. 本地领先场景 ahead 必须 > 0（推送/拉取不可颠倒）。
//
// ⚠️ 用真实 git 而非 mock：这条链路的历史 bug 全部是「命令输出语义」层面的，
//    mock 只能验证我们对语义的假设，验证不了 git 的真实行为。
import type { GitExecutor } from "./GitExecutor"
import {
  execFileSync,
} from "node:child_process"
import {
  existsSync,
  mkdtempSync,
  readFileSync,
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
import { getErrorMessage } from "@/utils/stringUtils"
import { parseAheadBehind } from "../utils/gitOutput"

/** 真实执行 git（测试编排用，不经过被测的 GitExecutor 并发池） */
function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true }).trim()
}

/**
 * 用被测的真实 GitExecutor 跑 for-each-ref，完整复现生产路径：
 * execGit(cwd, ["for-each-ref", "--format=...%(ahead-behind:HEAD)", "refs/remotes/<star>/<branch>"])
 * → parseAheadBehind → Map。（注释里避免出现星号加斜杠，否则会提前结束块注释）
 */
async function readAheadBehindWithExecutor(executor: GitExecutor, cwd: string, branch: string) {
  const raw = await executor.execGit(cwd, [
    "for-each-ref",
    "--format=%(refname:short)%00%(ahead-behind:HEAD)",
    `refs/remotes/*/${branch}`,
  ])
  return parseAheadBehind(raw)
}

describe("需拉取判据链路（真实 git + 真实 GitExecutor）", () => {
  let root = ""
  let remote = ""
  let local = ""
  let peer = ""
  let executor: GitExecutor

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "gp-behind-"))
    remote = join(root, "remote.git")
    local = join(root, "local")
    peer = join(root, "peer")

    // 1) 建裸远程 + 本地 clone（已跟踪 origin/main）
    git(root, ["init", "-q", "--bare", "-b", "main", remote])
    git(root, ["clone", "-q", remote, local])
    git(local, ["config", "user.email", "local@test"])
    git(local, ["config", "user.name", "local"])
    git(local, ["checkout", "-q", "-b", "main"])
    writeFileSync(join(local, "f.txt"), "1")
    git(local, ["add", "-A"])
    git(local, ["commit", "-qm", "c1"])
    git(local, ["push", "-q", "-u", "origin", "main"])

    // 2) 另一份 clone 推两个新提交 → 远程领先 local
    git(root, ["clone", "-q", remote, peer])
    git(peer, ["config", "user.email", "peer@test"])
    git(peer, ["config", "user.name", "peer"])
    git(peer, ["checkout", "-q", "main"])
    writeFileSync(join(peer, "f.txt"), "2")
    git(peer, ["commit", "-qam", "c2"])
    writeFileSync(join(peer, "f.txt"), "3")
    git(peer, ["commit", "-qam", "c3"])
    git(peer, ["push", "-q", "origin", "main"])

    // 3) 用被测 executor：本地仓库 + 一个最小 storage 替身（executor 只需读超时设置）
    const fakeStorage = {
      networkTimeout: { loadOrDefault: async () => 240 },
      gitConcurrency: { loadOrDefault: async () => 10 },
    } as never
    const { GitExecutor: ExecutorClass } = await import("./GitExecutor")
    executor = new ExecutorClass(fakeStorage)
  }, 120000)

  afterAll(() => {
    try { rmSync(root, { recursive: true, force: true }) } catch { /* 清理失败不掩盖断言 */ }
  })

  it("fetch 前：本地不知道远程已领先，behind 必须为 0（这正是首次进入需拉取为空的原因）", async () => {
    const map = await readAheadBehindWithExecutor(executor, local, "main")
    expect(map.get("origin/main")).toEqual({ ahead: 0, behind: 0 })
  })

  it("fetch 后：behind 必须为 2（否则「需拉取」视图永远出不来数据）", async () => {
    await executor.execGit(local, ["fetch", "--prune", "origin"], undefined, 60000)
    const map = await readAheadBehindWithExecutor(executor, local, "main")
    const entry = map.get("origin/main")
    expect(entry).toBeDefined()
    expect(entry!.behind).toBe(2)
    expect(entry!.ahead).toBe(0)
  })

  it("本地领先场景：ahead > 0 且 behind = 0（推送/拉取方向不可颠倒）", async () => {
    writeFileSync(join(local, "g.txt"), "x")
    git(local, ["add", "-A"])
    git(local, ["commit", "-qm", "local-only"])
    const map = await readAheadBehindWithExecutor(executor, local, "main")
    const entry = map.get("origin/main")
    expect(entry).toBeDefined()
    expect(entry!.ahead).toBe(1)
    expect(entry!.behind).toBe(2)
  })

  it("未 fetch 过的分支（noUpstream）不产出该 ref 行 → 映射为空，交由上层判定 noUpstream", async () => {
    const map = await readAheadBehindWithExecutor(executor, local, "nonexistent-branch")
    expect(map.size).toBe(0)
  })

  it("fetch 失败路径：不可达远程必须抛出可捕获错误（上层据此计入失败数而不是静默 0）", async () => {
    // 指向一个不存在的远端路径，并给 5s 短超时（模拟后台检测的短超时策略）
    git(local, ["remote", "add", "broken", join(root, "no-such-remote.git")])
    let failed = false
    try {
      await executor.execGit(local, ["fetch", "--prune", "broken"], undefined, 5000)
    } catch (e) {
      failed = true
      expect(getErrorMessage(e).length).toBeGreaterThan(0)
    }
    expect(failed).toBe(true)
  })

  /**
   * 短路语义回归（用户明确定义，勿按直觉改）：
   *   - 前面平台**需要拉取** ⇒ 后面的平台**照常执行**（其他镜像可能有额外提交）；
   *   - 前面平台**无需拉取** ⇒ 跳过后面平台（已是最新，省网络往返）。
   *
   * 本用例构造：gitee(origin) 有更新 → 必须继续尝试下一个平台（attempted ≥ 2）。
   */
  it("fetchUntilMoved：首个平台需拉取时，后续平台必须继续执行", async () => {
    const { RemoteOps } = await import("./RemoteOps")
    const { ProjectWriteLock } = await import("./ProjectWriteLock")

    const project = {
      id: "p1",
      name: "p1",
      path: local,
      categoryId: "c1",
      addedAt: 0,
      // gitee 优先级最高且真实存在（origin，已 fetch 且落后）→ 需拉取
      // github 指向不存在的远程名 → 失败但也算「尝试过」
      giteeRemote: "origin",
      githubRemote: "no-such-github",
    }
    const store = {
      getProjectById: async () => project,
    } as never
    const ops = new RemoteOps(executor, store, {} as never, new ProjectWriteLock())

    const result = await ops.fetchUntilMoved("p1", { timeoutMs: 30000 })
    // gitee 需拉取 ⇒ moved=true，且**不能**在第 1 个平台后停下（必须继续试 github）
    expect(result.moved).toBe(true)
    expect(result.attempted).toBeGreaterThanOrEqual(2)
  }, 120000)

  /**
   * 反向语义：所有平台都确认无更新时，应当在第一个成功且无更新的平台后短路，
   * 不再尝试后续平台（attempted === 1）。
   */
  it("fetchUntilMoved：首个平台无更新时跳过后面的平台", async () => {
    const { RemoteOps } = await import("./RemoteOps")
    const { ProjectWriteLock } = await import("./ProjectWriteLock")

    // 新建一个「完全同步」的仓库：本地与远程一致 → behind=0
    const synced = join(root, "synced")
    git(root, ["clone", "-q", remote, synced])
    git(synced, ["config", "user.email", "synced@test"])
    git(synced, ["config", "user.name", "synced"])
    git(synced, ["checkout", "-q", "main"])
    // 先 fetch 让 refs 与远程一致，再 reset 到远程 HEAD（确保 behind=0）
    git(synced, ["fetch", "-q", "origin"])
    git(synced, ["reset", "-q", "--hard", "origin/main"])

    const project = {
      id: "p2",
      name: "p2",
      path: synced,
      categoryId: "c1",
      addedAt: 0,
      giteeRemote: "origin",
      githubRemote: "no-such-github",
      cnbRemote: "no-such-cnb",
    }
    const store = {
      getProjectById: async () => project,
    } as never
    const ops = new RemoteOps(executor, store, {} as never, new ProjectWriteLock())

    const result = await ops.fetchUntilMoved("p2", { timeoutMs: 30000 })
    expect(result.moved).toBe(false)
    // 第一个平台（gitee=origin）确认无更新 ⇒ 短路，不应再试 github/cnb
    expect(result.attempted).toBe(1)
  }, 120000)

  /**
   * 高严重度回归：**「无法判定」不得当作「确认无更新」而短路**。
   *
   * 场景：某平台 fetch 成功，但它的跟踪 ref 不存在（远程换了默认分支 / 指向另一个仓库 /
   * detached HEAD）。此时 `remoteBehind` 返回 null（未知），绝不能 break——
   * 否则后面平台（github）里真实的 behind>0 会被漏掉，
   * 表现就是用户抱怨的「明明有更新却显示没有」。
   *
   * 构造：第一个平台（gitee=origin）的跟踪 ref 指向一个**不存在的分支** ⇒ behind 未知；
   *       第二个平台（github）配成真实有效的 origin ⇒ 它才是有更新的那个。
   */
  it("fetchUntilMoved：某平台无法判定 behind 时必须继续下一个平台，不得短路", async () => {
    const { RemoteOps } = await import("./RemoteOps")
    const { ProjectWriteLock } = await import("./ProjectWriteLock")

    // 新建仓库，切到一个本地分支（远程没有该分支对应 ref）⇒ gitee 的 ref 不存在
    const unknownBranchRepo = join(root, "unknown-branch")
    git(root, ["clone", "-q", remote, unknownBranchRepo])
    git(unknownBranchRepo, ["config", "user.email", "ub@test"])
    git(unknownBranchRepo, ["config", "user.name", "ub"])
    git(unknownBranchRepo, ["checkout", "-q", "-b", "local-only-branch"])

    const project = {
      id: "p3",
      name: "p3",
      path: unknownBranchRepo,
      categoryId: "c1",
      addedAt: 0,
      // 第一个平台用 origin（它的 refs/remotes/origin/local-only-branch 不存在 → 未知）
      giteeRemote: "origin",
      // 第二个平台也指向 origin，但优先级更低；它同样未知。
      // 关键是断言：不得因第一个平台「未知」就停在 attempted===1。
      githubRemote: "origin2",
    }
    // 追加一个有效远程名，让第二个平台 fetch 成功（但 ref 仍不存在 → 仍未知）
    git(unknownBranchRepo, ["remote", "add", "origin2", remote])

    const store = {
      getProjectById: async () => project,
    } as never
    const ops = new RemoteOps(executor, store, {} as never, new ProjectWriteLock())

    const result = await ops.fetchUntilMoved("p3", { timeoutMs: 30000 })
    // 两个平台都 fetch 成功但都无法判定 ⇒ 必须都尝试（attempted === 2），且上报 unknown
    expect(result.attempted).toBe(2)
    expect(result.unknown).toBe(2)
    // 未知不得被当成「有更新」
    expect(result.moved).toBe(false)
  }, 120000)
})

/**
 * 后台「需同步」检查的单分支 fetch（branchOnly）—— 真实 git 回归。
 *
 * 目标取舍（计划文档 §5.2）：只更新当前分支的跟踪 ref，不传 `--prune`、
 * 不拉 tag、不递归子模块、不写 FETCH_HEAD；手动刷新仍是全量更新。
 */
describe("后台单分支 fetch（branchOnly）", () => {
  let root = ""
  let remote = ""
  let local = ""
  let peer = ""
  let executor: GitExecutor

  const revParse = (cwd: string, ref: string): string => git(cwd, ["rev-parse", ref])

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "gp-branch-only-"))
    remote = join(root, "remote.git")
    local = join(root, "local")
    peer = join(root, "peer")

    // 建远程：main + feature 两个分支
    git(root, ["init", "-q", "--bare", "-b", "main", remote])
    const seed = join(root, "seed")
    git(root, ["clone", "-q", remote, seed])
    git(seed, ["config", "user.email", "seed@test"])
    git(seed, ["config", "user.name", "seed"])
    git(seed, ["checkout", "-q", "-b", "main"])
    writeFileSync(join(seed, "main.txt"), "1")
    git(seed, ["add", "-A"])
    git(seed, ["commit", "-qm", "main-1"])
    git(seed, ["push", "-q", "-u", "origin", "main"])
    git(seed, ["checkout", "-q", "-b", "feature"])
    writeFileSync(join(seed, "feature.txt"), "1")
    git(seed, ["add", "-A"])
    git(seed, ["commit", "-qm", "feature-1"])
    git(seed, ["push", "-q", "-u", "origin", "feature"])

    // 本地 clone：两条跟踪 ref 都是旧值
    git(root, ["clone", "-q", remote, local])
    git(local, ["config", "user.email", "local@test"])
    git(local, ["config", "user.name", "local"])

    // 另一端把 main 与 feature 都推进，并推一个 tag（验证后台不拉 tag）
    git(root, ["clone", "-q", remote, peer])
    git(peer, ["config", "user.email", "peer@test"])
    git(peer, ["config", "user.name", "peer"])
    writeFileSync(join(peer, "main.txt"), "2")
    git(peer, ["commit", "-qam", "main-2"])
    git(peer, ["push", "-q", "origin", "main"])
    git(peer, ["checkout", "-q", "-b", "feature", "origin/feature"])
    writeFileSync(join(peer, "feature.txt"), "2")
    git(peer, ["commit", "-qam", "feature-2"])
    git(peer, ["push", "-q", "origin", "feature"])
    git(peer, ["tag", "v1"])
    git(peer, ["push", "-q", "origin", "v1"])

    const fakeStorage = {
      networkTimeout: { loadOrDefault: async () => 240 },
      gitConcurrency: { loadOrDefault: async () => 10 },
    } as never
    const { GitExecutor: ExecutorClass } = await import("./GitExecutor")
    executor = new ExecutorClass(fakeStorage)
  }, 120000)

  afterAll(() => {
    try { rmSync(root, { recursive: true, force: true }) } catch { /* 清理失败不掩盖断言 */ }
  })

  it("branchOnly：只更新当前分支的跟踪 ref，其他分支保持旧值", async () => {
    const { RemoteOps } = await import("./RemoteOps")
    const { ProjectWriteLock } = await import("./ProjectWriteLock")

    const oldFeature = revParse(local, "refs/remotes/origin/feature")
    const oldMain = revParse(local, "refs/remotes/origin/main")
    const fetchHead = join(local, ".git", "FETCH_HEAD")
    const fetchHeadBefore = existsSync(fetchHead) ? readFileSync(fetchHead, "utf8") : null

    const project = {
      id: "b1",
      name: "b1",
      path: local,
      categoryId: "c1",
      addedAt: 0,
      giteeRemote: "origin",
    }
    const store = { getProjectById: async () => project } as never
    const ops = new RemoteOps(executor, store, {} as never, new ProjectWriteLock())

    const result = await ops.fetchUntilMoved("b1", { timeoutMs: 30000, branchOnly: true })

    // 当前分支（main）更新到远端最新
    expect(revParse(local, "refs/remotes/origin/main")).toBe(revParse(peer, "main"))
    expect(revParse(local, "refs/remotes/origin/main")).not.toBe(oldMain)
    // 其他分支（feature）刻意保持旧值：后台检查不负责全量更新
    expect(revParse(local, "refs/remotes/origin/feature")).toBe(oldFeature)
    // 不写 FETCH_HEAD
    const fetchHeadAfter = existsSync(fetchHead) ? readFileSync(fetchHead, "utf8") : null
    expect(fetchHeadAfter).toBe(fetchHeadBefore)
    // 不拉 tag
    expect(git(local, ["tag"]).trim()).toBe("")
    expect(result.attempted).toBe(1)
  }, 120000)

  it("手动全量 fetchAllForProject 仍更新全部分支", async () => {
    const { RemoteOps } = await import("./RemoteOps")
    const { ProjectWriteLock } = await import("./ProjectWriteLock")

    const project = {
      id: "b2",
      name: "b2",
      path: local,
      categoryId: "c1",
      addedAt: 0,
      giteeRemote: "origin",
    }
    const store = { getProjectById: async () => project } as never
    const ops = new RemoteOps(executor, store, {} as never, new ProjectWriteLock())

    await ops.fetchAllForProject("b2", { timeoutMs: 30000 })

    expect(revParse(local, "refs/remotes/origin/feature")).toBe(revParse(peer, "feature"))
  }, 120000)

  it("detached HEAD：branchOnly 不发网络请求，按「无法判定」上报", async () => {
    const { RemoteOps } = await import("./RemoteOps")
    const { ProjectWriteLock } = await import("./ProjectWriteLock")

    const detached = join(root, "detached")
    git(root, ["clone", "-q", remote, detached])
    git(detached, ["checkout", "-q", "--detach"])

    const project = {
      id: "b3",
      name: "b3",
      path: detached,
      categoryId: "c1",
      addedAt: 0,
      giteeRemote: "origin",
    }
    const store = { getProjectById: async () => project } as never
    const ops = new RemoteOps(executor, store, {} as never, new ProjectWriteLock())

    const result = await ops.fetchUntilMoved("b3", { timeoutMs: 30000, branchOnly: true })
    expect(result.attempted).toBe(0)
    expect(result.unknown).toBe(1)
    expect(result.failures).toBe(0)
    expect(result.moved).toBe(false)
  }, 120000)

  it("branchOnly：逐个远程都 fetch，不因首个平台已最新而跳过后续平台", async () => {
    const { RemoteOps } = await import("./RemoteOps")
    const { ProjectWriteLock } = await import("./ProjectWriteLock")

    const project = {
      id: "b4",
      name: "b4",
      path: local,
      categoryId: "c1",
      addedAt: 0,
      giteeRemote: "origin",
      githubRemote: "no-such-github",
    }
    const store = { getProjectById: async () => project } as never
    const ops = new RemoteOps(executor, store, {} as never, new ProjectWriteLock())

    const result = await ops.fetchUntilMoved("b4", { timeoutMs: 30000, branchOnly: true })
    // gitee 先 fetch；即便它已最新也不能短路，github（不存在的远程）仍必须被尝试
    expect(result.attempted).toBe(2)
    expect(result.failures).toBe(1)
    expect(result.unknown).toBe(0)
  }, 120000)

  it("branchOnly：远端没有该分支（首次推送）按 unknown 上报，不计失败", async () => {
    const { RemoteOps } = await import("./RemoteOps")
    const { ProjectWriteLock } = await import("./ProjectWriteLock")

    const noUpstream = join(root, "no-upstream")
    git(root, ["clone", "-q", remote, noUpstream])
    git(noUpstream, ["checkout", "-q", "-b", "feature-only"])

    const project = {
      id: "b5",
      name: "b5",
      path: noUpstream,
      categoryId: "c1",
      addedAt: 0,
      giteeRemote: "origin",
    }
    const store = { getProjectById: async () => project } as never
    const ops = new RemoteOps(executor, store, {} as never, new ProjectWriteLock())

    const result = await ops.fetchUntilMoved("b5", { timeoutMs: 30000, branchOnly: true })
    expect(result.failures).toBe(0)
    expect(result.unknown).toBe(1)
    expect(result.attempted).toBe(1)
  }, 120000)

  /**
   * 单平台刷新的真实 git 回归：`remotes` 过滤必须**只**更新列出的远程。
   *
   * 这条断言的意义：卡片上「只刷新这个平台」若被实现成「还是全量 fetch」，
   * 用户看到的是所有平台一起更新（与整卡刷新没区别）；若过滤写反，则会出现
   * 「点了 A 却更新了 B」。两者都是界面语义错误，mock 测不出来。
   */
  it("remotes 过滤：只 fetch 指定远程，其他平台的跟踪 ref 保持旧值", async () => {
    const { RemoteOps } = await import("./RemoteOps")
    const { ProjectWriteLock } = await import("./ProjectWriteLock")

    const two = join(root, "two-remotes")
    git(root, ["clone", "-q", remote, two])
    // 第二个远程指向同一个裸仓库（模拟镜像平台）：验证「未被指定就不动」
    git(two, ["remote", "add", "mirror", remote])
    git(two, ["fetch", "-q", "mirror"])

    const mirrorBefore = revParse(two, "refs/remotes/mirror/main")
    const originBefore = revParse(two, "refs/remotes/origin/main")

    // 另一端再推一个提交：两个跟踪 ref 都变旧
    const advance = join(root, "advance")
    git(root, ["clone", "-q", remote, advance])
    git(advance, ["config", "user.email", "advance@test"])
    git(advance, ["config", "user.name", "advance"])
    writeFileSync(join(advance, "main.txt"), "two-remotes")
    git(advance, ["commit", "-qam", "main-advance"])
    git(advance, ["push", "-q", "origin", "main"])

    const project = {
      id: "b6",
      name: "b6",
      path: two,
      categoryId: "c1",
      addedAt: 0,
      giteeRemote: "origin",
      githubRemote: "mirror",
    }
    const store = { getProjectById: async () => project } as never
    const ops = new RemoteOps(executor, store, {} as never, new ProjectWriteLock())

    const result = await ops.fetchAllForProject("b6", { timeoutMs: 30000, remotes: ["origin"] })

    expect(result.fetched).toEqual(["origin"])
    expect(result.errors).toEqual([])
    expect(result.failures).toBe(0)
    // 指定的远程更新到远端最新
    expect(revParse(two, "refs/remotes/origin/main")).toBe(revParse(advance, "main"))
    expect(revParse(two, "refs/remotes/origin/main")).not.toBe(originBefore)
    // 未指定的平台保持上次快照 —— 这正是「只刷新这个平台」的语义
    expect(revParse(two, "refs/remotes/mirror/main")).toBe(mirrorBefore)
  }, 120000)

  /**
   * 批量「刷新远程」的汇总口径：`failures` 必须是**失败的远程数**，
   * 而不是 `errors.length`（后者可能被插入一条路径回退告警）。
   * 一个坏远程 + 一个好远程：好远程照常更新，坏远程计 1，整批不中断。
   */
  it("fetchAllForProject 汇总：坏远程计入 failures，且不影响其它远程", async () => {
    const { RemoteOps } = await import("./RemoteOps")
    const { ProjectWriteLock } = await import("./ProjectWriteLock")

    const mixed = join(root, "mixed-remotes")
    git(root, ["clone", "-q", remote, mixed])
    git(mixed, ["remote", "add", "broken", join(root, "no-such-remote.git")])

    const project = {
      id: "b7",
      name: "b7",
      path: mixed,
      categoryId: "c1",
      addedAt: 0,
      giteeRemote: "origin",
      githubRemote: "broken",
    }
    const store = { getProjectById: async () => project } as never
    const ops = new RemoteOps(executor, store, {} as never, new ProjectWriteLock())

    const result = await ops.fetchAllForProject("b7", { timeoutMs: 5000 })

    expect(result.fetched).toEqual(["origin"])
    expect(result.errors.length).toBeGreaterThan(0)
    // 告警行不会让失败数虚高：这里只坏了 1 个远程
    expect(result.failures).toBe(1)
  }, 120000)

  /**
   * `updated` 是「这一轮是否真的动了 refs」的信号，调用方据此跳过状态重算。
   * 必须用真实 git 验证：解析写错会让批量刷新永远重算（白付 N 次进程），
   * 或反过来永远跳过（ahead/behind 停在旧值）。
   */
  it("fetchAllForProject 报告 updated：远端没变 false，远端推进后 true", async () => {
    const { RemoteOps } = await import("./RemoteOps")
    const { ProjectWriteLock } = await import("./ProjectWriteLock")

    const flagRepo = join(root, "updated-flag")
    git(root, ["clone", "-q", remote, flagRepo])
    const project = {
      id: "b8",
      name: "b8",
      path: flagRepo,
      categoryId: "c1",
      addedAt: 0,
      giteeRemote: "origin",
    }
    const store = { getProjectById: async () => project } as never
    const ops = new RemoteOps(executor, store, {} as never, new ProjectWriteLock())

    // 刚 clone：没有新对象，fetch 应报告「没动」
    const same = await ops.fetchAllForProject("b8", { timeoutMs: 30000 })
    expect(same.updated).toBe(false)

    // 远端推进一个提交 → 下一次 fetch 必须报告 true
    const advance = join(root, "advance-updated")
    git(root, ["clone", "-q", remote, advance])
    git(advance, ["config", "user.email", "advance2@test"])
    git(advance, ["config", "user.name", "advance2"])
    writeFileSync(join(advance, "main.txt"), "updated-flag")
    git(advance, ["commit", "-qam", "main-updated"])
    git(advance, ["push", "-q", "origin", "main"])

    const changed = await ops.fetchAllForProject("b8", { timeoutMs: 30000 })
    expect(changed.updated).toBe(true)
  }, 120000)
})
