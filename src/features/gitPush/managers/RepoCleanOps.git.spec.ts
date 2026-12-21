// 仓库体检（流式扫描）与 BFG 回写事务的真实 git 回归
//
// 锁住三件事：
//   A. 流式扫描口径 = 「可达」+「size > 阈值」；不可达 blob 不进统计/列表；anchor 三态可判定；
//   B. 回写走 update-ref --stdin 事务：成功时引用写到 mirror 的结果、临时命名空间被清空；
//   C. 回写失败时仓库引用保持原样，且 refs/bfg-clean/* 不残留（finally 兜底）。
import type { BfgCleanPlan } from "../types/meta"
import type { GitPushStorage } from "../types/storage"
import { execFileSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { BackupOps } from "./BackupOps"
import type { BfgOps } from "./BfgOps"
import { GitExecutor } from "./GitExecutor"
import { RepoCleanOps } from "./RepoCleanOps"
import type { WorktreeOps } from "./WorktreeOps"
import { remoteFreshness } from "../utils/repoClean"

/** 隔离全局/系统 git 配置（executor 用 process.env，故本文件在 worker 内改环境） */
const CFG_DIR = mkdtempSync(join(tmpdir(), "gp-repoclean-cfg-"))
const GLOBAL_CFG = join(CFG_DIR, "gitconfig")
const SYSTEM_CFG = join(CFG_DIR, "gitsystemconfig")
writeFileSync(GLOBAL_CFG, "")
writeFileSync(SYSTEM_CFG, "")
const PREV_ENV = {
  GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL,
  GIT_CONFIG_SYSTEM: process.env.GIT_CONFIG_SYSTEM,
  GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM,
}
beforeAll(() => {
  process.env.GIT_CONFIG_GLOBAL = GLOBAL_CFG
  process.env.GIT_CONFIG_SYSTEM = SYSTEM_CFG
  process.env.GIT_CONFIG_NOSYSTEM = "1"
})
afterAll(() => {
  for (const [key, value] of Object.entries(PREV_ENV)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

const ROOT = mkdtempSync(join(tmpdir(), "gp-repoclean-repo-"))
const BACKUP_ROOT = mkdtempSync(join(tmpdir(), "gp-repoclean-backup-"))

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true })
  rmSync(BACKUP_ROOT, { recursive: true, force: true })
  rmSync(CFG_DIR, { recursive: true, force: true })
})

function git(cwd: string, args: string[], input?: Buffer | string): string {
  return execFileSync("git", args, { cwd, input, encoding: "utf8", env: process.env })
}

function newRepo(name: string): string {
  const repo = join(ROOT, name)
  execFileSync("git", ["init", "-q", "-b", "main", repo], { encoding: "utf8", env: process.env })
  git(repo, ["config", "user.name", "test"])
  git(repo, ["config", "user.email", "test@example.com"])
  return repo
}

/** 写文件 + add + commit 的三段模板（造提交的用例共用，避免每次重复三行） */
function commitFile(repo: string, name: string, content: Buffer | string, message = `add ${name}`): void {
  writeFileSync(join(repo, name), content)
  git(repo, ["add", "-A"])
  git(repo, ["commit", "-q", "-m", message])
}

function executor(): GitExecutor {
  return new GitExecutor({} as GitPushStorage)
}

function fakeWorktree(dirty = false): WorktreeOps {
  return {
    getWorkingTreeStatus: async () => ({ hasChanges: dirty }),
    isInRebaseState: async () => false,
  } as unknown as WorktreeOps
}

function fakeBfg(javaOk = true): BfgOps {
  return {
    detectJava: async () => ({ ok: javaOk, version: "openjdk 17", major: 17, path: "java" }),
    getJarState: async () => ({ jarPath: "/tmp/bfg.jar", jarOk: true }),
    runBfg: async () => ({ warnings: null, outputTail: "", noop: false }),
  } as unknown as BfgOps
}

function ops(projectDirty = false, javaOk = true): RepoCleanOps {
  const exec = executor()
  return new RepoCleanOps(exec, fakeBfg(javaOk), fakeWorktree(projectDirty), new BackupOps(exec, () => BACKUP_ROOT))
}

/** 该仓库 bfg 备份目录下的 bundle 份数（BackupOps 目录名含路径哈希，按同一规则解析） */
async function backupCountOf(repo: string): Promise<number> {
  const dir = await new BackupOps(executor(), () => BACKUP_ROOT).backupDirOf(repo, "bfg")
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".bundle")).length : 0
}

const PLAN: BfgCleanPlan = {
  // 非空策略：cleanRepo 会在 bfg 之后校验「至少配置一项」，bfg 本身是 fake 不执行
  stripBiggerThanMb: 1,
  deleteFileGlobs: [],
  deleteFolderGlobs: [],
  replaceRules: [],
}

describe("RepoCleanOps.scan（流式）", () => {
  it("只统计可达 blob、保留 HEAD/时间标记，并能判定 stash 锚定", async () => {
    const repo = newRepo("scan")

    writeFileSync(join(repo, "small.txt"), "a".repeat(1024))
    writeFileSync(join(repo, "medium.bin"), "b".repeat(600 * 1024))
    writeFileSync(join(repo, "big.bin"), "c".repeat(2 * 1024 * 1024))
    git(repo, ["add", "-A"])
    git(repo, ["commit", "-q", "-m", "add all"])
    // 从 HEAD 删除 big.bin：它只在历史里可达，仍是超阈值大文件
    git(repo, ["rm", "-q", "big.bin"])
    git(repo, ["commit", "-q", "-m", "remove big"])
    // 不可达 blob（不挂在任何引用上）：3MB，必须被排除在统计之外
    git(repo, ["hash-object", "-w", "--stdin"], Buffer.alloc(3 * 1024 * 1024, 0x45))
    // stash 里的大文件：只被 refs/stash 锚定 → anchor = other
    writeFileSync(join(repo, "stashed.bin"), "d".repeat(1500 * 1024))
    git(repo, ["add", "stashed.bin"])
    git(repo, ["stash", "push", "-q", "-m", "stash big"])

    const result = await ops().scan(repo, 1)

    // 超阈值（>1MB）只有 2MB 的 big.bin 与 1.5MB 的 stashed.bin；3MB 不可达 blob 不计
    expect(result.oversizedCount).toBe(2)
    expect(result.oversizedBytes).toBe(2 * 1024 * 1024 + 1500 * 1024)
    expect(result.topBlobs[0].path).toBe("big.bin")
    expect(result.topBlobs[0].size).toBe(2 * 1024 * 1024)
    expect(result.topBlobs[0].anchor).toBe("local")
    expect(result.topBlobs[0].inHead).toBe(false)

    const stashed = result.topBlobs.find((blob) => blob.path === "stashed.bin")
    expect(stashed?.anchor).toBe("other")
    expect(stashed?.inHead).toBe(false)

    const medium = result.topBlobs.find((blob) => blob.path === "medium.bin")
    expect(medium?.anchor).toBe("local")
    expect(medium?.inHead).toBe(true)
    // 时间线是附加事实：小仓库应能取到
    expect(result.topBlobs[0].lastChangedAt).toBeTruthy()
    // 不可达对象不进列表，但必须体现在「可达数 vs 总数」上：UI 的口径说明与回收入口依赖它
    expect(result.reachableObjectCount).toBeGreaterThan(0)
    expect(result.objectCount - result.reachableObjectCount).toBe(1)
  })

  it("空仓库：objectCount 0、无大文件、不抛错（ls-tree HEAD 失败只降级）", async () => {
    const repo = newRepo("empty")
    const result = await ops().scan(repo, 1)
    expect(result.objectCount).toBe(0)
    expect(result.packSize).toBe(0)
    expect(result.topBlobs).toEqual([])
    expect(result.oversizedCount).toBe(0)
  })

  it("超阈值大文件超过 50 条也全部列出，topN 只是不足时的兜底条数", async () => {
    const repo = newRepo("scan-all-oversized")
    // 60 个不同内容的非空 blob；阈值 0 时全部算超阈值，旧实现会在这里截成 50 条
    for (let i = 0; i < 60; i++) writeFileSync(join(repo, `big-${i}.bin`), "x".repeat(1000 + i))
    git(repo, ["add", "-A"])
    git(repo, ["commit", "-q", "-m", "many big files"])

    const result = await ops().scan(repo, 0)
    expect(result.oversizedCount).toBe(60)
    expect(result.topBlobs).toHaveLength(60)
    expect(result.topBlobs[0].size).toBeGreaterThanOrEqual(result.topBlobs[59].size)
    // 时间/HEAD 附加事实必须覆盖到第 50 条之后：UI 靠 inHead 禁用当前提交里的行
    expect(result.topBlobs.every((blob) => blob.inHead === true)).toBe(true)
    expect(result.topBlobs.every((blob) => !!blob.lastChangedAt)).toBe(true)
  })

  it("超阈值不足 50 条时仍保留体积 Top 50 的浏览兜底（含未超阈值的最大文件）", async () => {
    const repo = newRepo("scan-top-fallback")
    for (let i = 0; i < 60; i++) writeFileSync(join(repo, `small-${i}.txt`), "y".repeat(100 + i))
    git(repo, ["add", "-A"])
    git(repo, ["commit", "-q", "-m", "many small files"])

    const result = await ops().scan(repo, 1000)
    expect(result.oversizedCount).toBe(0)
    expect(result.topBlobs).toHaveLength(50)
    expect(result.topBlobs[0].size).toBe(159)
  })

  it("阶段上报与真实命令一致：空仓库不报时间线阶段，非空仓库才报", async () => {
    const empty = newRepo("stages-empty")
    const emptyStages: string[] = []
    await ops().scan(empty, 1, { onStage: (stage) => emptyStages.push(stage) })
    // 没有可展示的 blob 时 git log --raw 根本没跑，阶段不能显示成「已完成」
    expect(emptyStages).not.toContain("repoTimeScan")

    const repo = newRepo("stages-normal")
    commitFile(repo, "a.txt", "hello")
    const stages: string[] = []
    await ops().scan(repo, 1, { onStage: (stage) => stages.push(stage) })
    expect(stages).toContain("repoTimeScan")
  })

  it("取消信号：扫描 reject 且不返回半成品", async () => {
    const repo = newRepo("cancel")
    writeFileSync(join(repo, "a.bin"), "x".repeat(1024))
    git(repo, ["add", "-A"])
    git(repo, ["commit", "-q", "-m", "one"])

    const controller = new AbortController()
    controller.abort()
    await expect(ops().scan(repo, 1, { signal: controller.signal })).rejects.toThrow("操作已取消")
  })
})

describe("RepoCleanOps.reclaimUnreachable（回收旧历史对象）", () => {
  it("reflog 里的旧提交：不进大文件列表、计入不可达对象，回收后 pack 变小且 reflog 清空", async () => {
    const repo = newRepo("reclaim")
    commitFile(repo, "a.txt", "hello", "one")
    // 大文件提交后回退：blob 只由 reflog 持有（强推/重写历史后的典型残留）
    commitFile(repo, "big.bin", randomBytes(1024 * 1024), "add big")
    git(repo, ["reset", "--hard", "-q", "HEAD~1"])
    // 打包但不过期 reflog：旧 blob 仍留在 pack 里（正是「200MB 却没有大文件」的成因）
    git(repo, ["gc", "-q"])

    const before = await ops().scan(repo, 1)
    expect(before.packSize).toBeGreaterThan(0)
    expect(before.objectCount).toBeGreaterThan(before.reachableObjectCount)
    expect(before.topBlobs.some((blob) => blob.path === "big.bin")).toBe(false)

    const { packSizeBefore, packSizeAfter } = await ops().reclaimUnreachable(repo)
    expect(packSizeBefore).toBeGreaterThan(0)
    expect(packSizeAfter).toBeLessThan(packSizeBefore)
    // reflog 已清空：旧提交再也找不回来（不可逆，UI 必须二次确认）
    expect(git(repo, ["reflog", "show"]).trim()).toBe("")

    const after = await ops().scan(repo, 1)
    // 只删未引用的对象：对象总数变小，可达对象数不变
    expect(after.objectCount).toBeLessThan(before.objectCount)
    expect(after.reachableObjectCount).toBe(before.reachableObjectCount)
  })

  it("取消信号：reject 且不改写对象库", async () => {
    const repo = newRepo("reclaim-cancel")
    commitFile(repo, "a.txt", "hello", "one")

    const controller = new AbortController()
    controller.abort()
    await expect(ops().reclaimUnreachable(repo, controller.signal)).rejects.toThrow("操作已取消")
  })
})

describe("RepoCleanOps.measureFootprint（全部项目快筛）", () => {
  it("只读 count-objects：返回打包 + 松散体积与对象数", async () => {
    const repo = newRepo("footprint")
    // 不可压缩数据：count-objects -v 的 size 是 KiB 整数，压缩后 <1 KiB 会被截成 0
    writeFileSync(join(repo, "a.bin"), randomBytes(64 * 1024))
    git(repo, ["add", "-A"])
    git(repo, ["commit", "-q", "-m", "one"])

    const footprint = await ops().measureFootprint(repo)
    expect(footprint.objectCount).toBeGreaterThan(0)
    expect(footprint.gitBytes).toBe(footprint.packSize + footprint.looseSize)
    expect(footprint.packSize).toBeGreaterThanOrEqual(0)
    // 刚提交、尚未 gc：对象都在松散区，size 应大于 0
    expect(footprint.looseSize).toBeGreaterThan(0)
    expect(Number.isNaN(Date.parse(footprint.scannedAt))).toBe(false)

    // gc 后对象进 pack：打包体积转正、松散体积归零（快筛口径的两个分支都覆盖）
    git(repo, ["gc", "-q"])
    const packed = await ops().measureFootprint(repo)
    expect(packed.packSize).toBeGreaterThan(0)
    expect(packed.looseSize).toBe(0)
  })

  it("空仓库：对象数与占用均为 0", async () => {
    const repo = newRepo("footprint-empty")
    const footprint = await ops().measureFootprint(repo)
    expect(footprint).toEqual({
      packSize: 0,
      looseSize: 0,
      gitBytes: 0,
      objectCount: 0,
      scannedAt: expect.any(String),
    })
  })

  it("取消信号：reject 且不返回半成品", async () => {
    const repo = newRepo("footprint-cancel")
    const controller = new AbortController()
    controller.abort()
    await expect(ops().measureFootprint(repo, controller.signal)).rejects.toThrow("操作已取消")
  })
})

describe("RepoCleanOps.getGitCommonDir（快筛共享对象库去重）", () => {
  it("linked worktree 与主仓归一化到同一公共对象库路径", async () => {
    const repo = newRepo("common-dir")
    writeFileSync(join(repo, "a.txt"), "x")
    git(repo, ["add", "-A"])
    git(repo, ["commit", "-q", "-m", "one"])
    const wt = join(ROOT, "common-dir-wt")
    git(repo, ["worktree", "add", "-q", wt])

    const mainDir = await ops().getGitCommonDir(repo)
    const wtDir = await ops().getGitCommonDir(wt)
    expect(wtDir).toBe(mainDir)
    // 归一化结果是 .git 目录本身，不是项目根目录
    expect(mainDir.endsWith(".git")).toBe(true)
  })
})

describe("RepoCleanOps.getRemoteRefCoverage（远端残留诊断）", () => {
  it("区分 synced / behind / diverged / remote-only，并带进体检结果", async () => {
    const repo = newRepo("coverage")
    writeFileSync(join(repo, "a.txt"), "a")
    git(repo, ["add", "-A"])
    git(repo, ["commit", "-q", "-m", "one"])

    const bare = join(ROOT, "coverage-origin.git")
    execFileSync("git", ["init", "-q", "--bare", bare], { encoding: "utf8", env: process.env })
    git(repo, ["remote", "add", "origin", bare])
    git(repo, ["push", "-q", "origin", "main"])

    // behind：feature 是孤立分支（不与 main 共享历史），推过之后本地又提交一条
    git(repo, ["checkout", "-q", "--orphan", "feature"])
    rmSync(join(repo, "a.txt"), { force: true })
    writeFileSync(join(repo, "feature.txt"), "1")
    git(repo, ["add", "-A"])
    git(repo, ["commit", "-q", "-m", "feature one"])
    git(repo, ["push", "-q", "origin", "feature"])
    writeFileSync(join(repo, "feature.txt"), "2")
    git(repo, ["add", "-A"])
    git(repo, ["commit", "-q", "-m", "feature two"])

    // remote-only：推一条只存在于远端的分支，再删本地同名分支
    git(repo, ["checkout", "-q", "main"])
    git(repo, ["branch", "release"])
    git(repo, ["push", "-q", "origin", "release"])
    git(repo, ["branch", "-D", "release"])
    git(repo, ["fetch", "-q", "--prune", "origin"])

    // diverged：amend 本地 main（远端 tracking 仍指向旧提交，历史已分叉）
    writeFileSync(join(repo, "a.txt"), "b")
    git(repo, ["add", "-A"])
    git(repo, ["commit", "-q", "--amend", "-m", "one amended"])

    // ahead：远端领先本地（推一条后本地 reset 回退，tracking 仍指向那条新提交）
    git(repo, ["checkout", "-q", "-b", "lagging", "main"])
    writeFileSync(join(repo, "lagging.txt"), "1")
    git(repo, ["add", "-A"])
    git(repo, ["commit", "-q", "-m", "lagging one"])
    git(repo, ["push", "-q", "origin", "lagging"])
    git(repo, ["reset", "-q", "--hard", "HEAD~1"])

    const coverage = await ops().getRemoteRefCoverage(repo)
    const stateOf = (name: string) =>
      coverage.refs.find((ref) => `${ref.remote}/${ref.branch}` === name)?.state
    expect(stateOf("origin/main")).toBe("diverged")
    expect(stateOf("origin/feature")).toBe("behind")
    expect(stateOf("origin/lagging")).toBe("ahead")
    expect(stateOf("origin/release")).toBe("remote-only")
    expect(coverage.stale.map((ref) => `${ref.remote}/${ref.branch}`).sort())
      .toEqual(["origin/main", "origin/release"])

    // 清理前的远端新鲜度：本地落后必须能被单独挑出来（向导检查页据此阻断强推前清理）
    const freshness = remoteFreshness(coverage, new Set(["origin"]))
    expect(freshness.ahead.map((ref) => `${ref.remote}/${ref.branch}`)).toEqual(["origin/lagging"])
    expect(freshness.diverged.map((ref) => `${ref.remote}/${ref.branch}`)).toEqual(["origin/main"])

    // 体检结果同样带出远端残留清单（用户看到的「远程引用」要能落到具体分支）
    const result = await ops().scan(repo, 1)
    const staleNames = (result.remoteStale ?? []).map((ref) => `${ref.remote}/${ref.branch}`).sort()
    expect(staleNames).toEqual(["origin/main", "origin/release"])
    expect(result.remoteStaleCount).toBe(2)
  }, 180_000)
})

describe("RepoCleanOps.pruneRemoteTrackingRefs（体检复核）", () => {
  it("远端已删除的分支被 prune；单个远程失败不阻断其余远程", async () => {
    const repo = newRepo("prune")
    writeFileSync(join(repo, "a.txt"), "a")
    git(repo, ["add", "-A"])
    git(repo, ["commit", "-q", "-m", "one"])

    const bare = join(ROOT, "prune-origin.git")
    execFileSync("git", ["init", "-q", "--bare", bare], { encoding: "utf8", env: process.env })
    git(repo, ["remote", "add", "origin", bare])
    git(repo, ["push", "-q", "origin", "main"])

    // 推一条分支后在远端删除（直接操作裸仓库，避免 git push --delete 顺带清掉本地跟踪 ref）
    git(repo, ["branch", "old"])
    git(repo, ["push", "-q", "origin", "old"])
    git(repo, ["branch", "-D", "old"])
    git(bare, ["branch", "-D", "old"])
    expect(git(repo, ["for-each-ref", "--format=%(refname)", "refs/remotes/origin/old"]).trim())
      .toBe("refs/remotes/origin/old")

    // 坏远程指向不存在的本地路径（不依赖网络，fetch 立即失败）
    git(repo, ["remote", "add", "broken", join(ROOT, "missing-repo.git")])

    const { fetchErrors } = await ops().pruneRemoteTrackingRefs(repo)
    expect(fetchErrors.map((e) => e.remote)).toEqual(["broken"])
    expect(git(repo, ["for-each-ref", "--format=%(refname)", "refs/remotes/origin/old"]).trim())
      .toBe("")
  }, 60_000)

  it("取消信号：reject 且不被记成远程失败", async () => {
    const repo = newRepo("prune-cancel")
    writeFileSync(join(repo, "a.txt"), "a")
    git(repo, ["add", "-A"])
    git(repo, ["commit", "-q", "-m", "one"])
    git(repo, ["remote", "add", "origin", join(ROOT, "cancel-origin.git")])

    const controller = new AbortController()
    controller.abort()
    await expect(
      ops().pruneRemoteTrackingRefs(repo, { signal: controller.signal }),
    ).rejects.toThrow("操作已取消")
  })
})

describe("RepoCleanOps.cleanRepo 前置守卫", () => {
  it("detached HEAD：直接拒绝（BFG 不会重写它，清理等于没做）", async () => {
    const repo = newRepo("detached")
    writeFileSync(join(repo, "a.txt"), "hello")
    git(repo, ["add", "-A"])
    git(repo, ["commit", "-q", "-m", "one"])
    git(repo, ["checkout", "-q", "--detach"])
    await expect(ops().cleanRepo(repo, PLAN)).rejects.toThrow("detached")
  })

  it("缺 Java：在备份/克隆之前就拒绝", async () => {
    const repo = newRepo("no-java")
    writeFileSync(join(repo, "a.txt"), "hello")
    git(repo, ["add", "-A"])
    git(repo, ["commit", "-q", "-m", "one"])
    await expect(ops(false, false).cleanRepo(repo, PLAN)).rejects.toThrow("Java")
  })
})

describe("RepoCleanOps.cleanRepo 回写事务", () => {
  it("成功：引用写到 mirror 结果、临时命名空间清空、bundle 备份存在", async () => {
    const repo = newRepo("clean-ok")
    writeFileSync(join(repo, "a.txt"), "hello")
    git(repo, ["add", "-A"])
    git(repo, ["commit", "-q", "-m", "one"])
    const headBefore = git(repo, ["rev-parse", "HEAD"]).trim()

    const steps: string[] = []
    const result = await ops().cleanRepo(repo, PLAN, { onStep: (step) => steps.push(step) })

    expect(existsSync(result.backupPath)).toBe(true)
    // 默认（未传 skipBackup）必须从「备份」开始，五步全走
    expect(steps[0]).toBe("backup")
    expect(steps).toEqual(["backup", "mirror", "bfg", "gc", "sync"])
    expect(git(repo, ["rev-parse", "HEAD"]).trim()).toBe(headBefore)
    expect(git(repo, ["for-each-ref", "--format=%(refname)", "refs/bfg-clean"]).trim()).toBe("")
    expect(result.sizeBefore).toBeGreaterThanOrEqual(0)
    expect(result.sizeAfter).toBeGreaterThanOrEqual(0)
    // bundle + clone + 两次 gc + fetch + 回写：满负载下 45s 默认超时会假红（本机空载 ~13s）
  }, 180_000)

  it("skipBackup：不生成 bundle、不回传 backup 步、backupPath 为空串", async () => {
    const repo = newRepo("clean-skip-backup")
    writeFileSync(join(repo, "a.txt"), "hello")
    git(repo, ["add", "-A"])
    git(repo, ["commit", "-q", "-m", "one"])
    const headBefore = git(repo, ["rev-parse", "HEAD"]).trim()

    const steps: string[] = []
    const result = await ops().cleanRepo(
      repo,
      PLAN,
      { onStep: (step) => steps.push(step) },
      undefined,
      { skipBackup: true },
    )

    // 取消勾选后：步骤序列少一步、结果页拿到空串（UI 据此渲染「未创建备份」）
    expect(steps).toEqual(["mirror", "bfg", "gc", "sync"])
    expect(result.backupPath).toBe("")
    expect(await backupCountOf(repo)).toBe(0)
    // 不备份不影响重写本身：回写仍正常完成
    expect(git(repo, ["rev-parse", "HEAD"]).trim()).toBe(headBefore)
    expect(git(repo, ["for-each-ref", "--format=%(refname)", "refs/bfg-clean"]).trim()).toBe("")
  }, 180_000)

  it("回写成功后的收尾失败降级为 postCleanWarnings：整轮仍 resolve，临时引用不残留", async () => {
    const repo = newRepo("clean-post-fail")
    writeFileSync(join(repo, "a.txt"), "hello")
    git(repo, ["add", "-A"])
    git(repo, ["commit", "-q", "-m", "one"])

    const cleaner = ops()
    // 只让「原仓库本地瘦身」失败：mirror 内的 aggressive gc（步骤 4）必须照常执行
    const patched = cleaner as unknown as {
      expireAndGc: (target: string, onOutput: unknown, aggressive: boolean) => Promise<void>
      readPackSize: (target: string) => Promise<number>
    }
    const originalExpire = patched.expireAndGc.bind(cleaner)
    patched.expireAndGc = async (target, onOutput, aggressive) => {
      if (!aggressive) throw new Error("simulated gc failure")
      return originalExpire(target, onOutput, aggressive)
    }
    const originalSize = patched.readPackSize.bind(cleaner)
    let sizeCalls = 0
    patched.readPackSize = async () => {
      // 清理前的体积测量必须成功（否则一进 try 就抛，测不到「回写之后」的降级路径）
      if (++sizeCalls === 1) return originalSize(repo)
      throw new Error("simulated size failure")
    }

    const result = await cleaner.cleanRepo(repo, PLAN)

    // 历史已重写：不能把收尾失败报成整轮失败；两项失败都要带回结果页
    expect(result.postCleanWarnings?.join("\n")).toContain("本地压缩")
    expect(result.postCleanWarnings?.join("\n")).toContain("体积复测")
    // 体积复测失败退化为清理前体积，而不是 0
    expect(result.sizeAfter).toBe(result.sizeBefore)
    // 临时命名空间仍由 finally 兜底清空
    expect(git(repo, ["for-each-ref", "--format=%(refname)", "refs/bfg-clean"]).trim()).toBe("")
  }, 180_000)

  it("回写失败：整批不生效、refs/bfg-clean 不残留、仓库引用保持原样", async () => {
    const repo = newRepo("clean-fail")
    writeFileSync(join(repo, "a.txt"), "hello")
    git(repo, ["add", "-A"])
    git(repo, ["commit", "-q", "-m", "one"])
    git(repo, ["branch", "side"])
    const mainBefore = git(repo, ["rev-parse", "refs/heads/main"]).trim()
    const sideBefore = git(repo, ["rev-parse", "refs/heads/side"]).trim()

    const cleaner = ops()
    // 真实 git 走完 backup/mirror/bfg/gc/fetch 后，在回写处注入失败
    ;(cleaner as unknown as { writeBackRefs: () => Promise<void> }).writeBackRefs = async () => {
      throw new Error("simulated cas failure")
    }

    await expect(cleaner.cleanRepo(repo, PLAN)).rejects.toThrow("simulated cas failure")
    expect(git(repo, ["rev-parse", "refs/heads/main"]).trim()).toBe(mainBefore)
    expect(git(repo, ["rev-parse", "refs/heads/side"]).trim()).toBe(sideBefore)
    expect(git(repo, ["for-each-ref", "--format=%(refname)", "refs/bfg-clean"]).trim()).toBe("")
  }, 180_000)

  it("脏工作区：前置检查直接拒绝，不创建临时目录与备份", async () => {
    const repo = newRepo("clean-dirty")
    writeFileSync(join(repo, "a.txt"), "hello")
    git(repo, ["add", "-A"])
    git(repo, ["commit", "-q", "-m", "one"])
    writeFileSync(join(repo, "a.txt"), "changed")

    await expect(ops(true).cleanRepo(repo, PLAN)).rejects.toThrow("工作区存在未提交变更")
  })
})
