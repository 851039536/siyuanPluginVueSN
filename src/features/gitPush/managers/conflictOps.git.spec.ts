// src/features/gitPush/managers/conflictOps.git.spec.ts — 冲突处理链路（真实 git）
//
// 锁住「界面能操作冲突」所依赖的四件事：
//   ① getConflictFiles 从 `status --porcelain=v1 -z` 拿到冲突文件与两位状态码（含含空格路径）；
//   ② getConflictDetails 识别进行中的操作类型（merge / rebase），决定「终止」用哪条 abort；
//   ③ readConflictFile 读到带冲突标记的原文，writeConflictResolution 写回并 git add；
//   ④ 路径越界（../）被拒绝；无进行中操作时 abortConflictOperation 给出明确报错。
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest"
import { GitExecutor } from "./GitExecutor"
import { RepoOps } from "./RepoOps"
import { parseConflictText } from "../utils/conflictText"

/** 真实执行 git（期望非零退出时用 gitAllowFail） */
function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true }).trim()
}

function gitAllowFail(cwd: string, args: string[]): { code: number, output: string } {
  try {
    return { code: 0, output: git(cwd, args) }
  } catch (e: unknown) {
    const err = e as { status?: number, stdout?: string, stderr?: string }
    return { code: err.status ?? 1, output: `${err.stdout ?? ""}${err.stderr ?? ""}` }
  }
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

/** 隔离全局 git 配置（签名 / hooks / 模板），避免结果随开发机而变 */
const ISOLATED_ENV = (() => {
  const dir = mkdtempSync(join(tmpdir(), "gp-gitcfg-conflict-"))
  const globalCfg = join(dir, "gitconfig")
  writeFileSync(globalCfg, "")
  return { GIT_CONFIG_GLOBAL: globalCfg, GIT_CONFIG_NOSYSTEM: "1" }
})()

describe("冲突处理（真实 git）", { timeout: 120_000 }, () => {
  let root = ""
  let remote = ""
  let local = ""
  let peer = ""
  let ops: RepoOps
  const savedEnv: NodeJS.ProcessEnv = {}

  beforeEach(() => {
    for (const key of Object.keys(ISOLATED_ENV) as (keyof typeof ISOLATED_ENV)[]) {
      savedEnv[key] = process.env[key]
      process.env[key] = ISOLATED_ENV[key]
    }

    root = mkdtempSync(join(tmpdir(), "gp-conflict-ops-"))
    remote = join(root, "remote.git")
    local = join(root, "local")
    peer = join(root, "peer")

    git(root, ["init", "-q", "--bare", "-b", "main", remote])
    git(root, ["clone", "-q", remote, local])
    configure(local, "local")
    writeFileSync(join(local, "a.txt"), "base\n")
    commitAll(local, "c1")
    git(local, ["push", "-q", "-u", "origin", "main"])

    git(root, ["clone", "-q", remote, peer])
    configure(peer, "peer")

    const fakeStorage = {
      networkTimeout: { loadOrDefault: async () => 240 },
      localTimeout: { loadOrDefault: async () => 60 },
      gitConcurrency: { loadOrDefault: async () => 10 },
    } as never
    ops = new RepoOps(new GitExecutor(fakeStorage))
  }, 120000)

  afterEach(() => {
    for (const key of Object.keys(savedEnv)) {
      if (savedEnv[key] === undefined) delete process.env[key]
      else process.env[key] = savedEnv[key]
    }
    try { rmSync(root, { recursive: true, force: true }) } catch { /* 清理失败不掩盖断言 */ }
  })

  afterAll(() => {
    try { rmSync(join(ISOLATED_ENV.GIT_CONFIG_GLOBAL, ".."), { recursive: true, force: true }) } catch { /* 忽略 */ }
  })

  /** 制造双方改同一文件的冲突（返回时工作区处于「合并中」） */
  function createMergeConflict(file = "a.txt"): void {
    writeFileSync(join(peer, file), "remote-side\n")
    commitAll(peer, "remote-edit")
    git(peer, ["push", "-q", "origin", "main"])
    writeFileSync(join(local, file), "local-side\n")
    commitAll(local, "local-edit")
    git(local, ["fetch", "-q", "origin"])
    const merged = gitAllowFail(local, ["merge", "--no-ff", "--no-edit", "origin/main"])
    expect(merged.code).not.toBe(0)
  }

  it("getConflictFiles：返回冲突文件与两位状态码", async () => {
    createMergeConflict()

    const files = await ops.getConflictFiles(local)

    expect(files).toHaveLength(1)
    expect(files[0]?.path).toBe("a.txt")
    expect(files[0]?.code).toBe("UU")
    expect(files[0]?.status).toBe("both-modified")
  })

  it("getConflictDetails：合并中识别为 merge，冲突文件齐全", async () => {
    createMergeConflict()

    const details = await ops.getConflictDetails(local)

    expect(details.type).toBe("merge")
    expect(details.files.map((f) => f.path)).toEqual(["a.txt"])
  })

  it("readConflictFile：读到两侧冲突内容，且能被按块解析器完整解析", async () => {
    createMergeConflict()

    const result = await ops.readConflictFile(local, "a.txt")

    expect(result.binary).toBe(false)
    expect(result.tooLarge).toBe(false)
    expect(result.content).toContain("<<<<<<<")
    expect(result.content).toContain("local-side")
    expect(result.content).toContain("remote-side")
    expect(result.content).toContain(">>>>>>>")

    // 真实 git 产出的标记必须能被按块解析器吃掉（否则弹窗会降级为「无法解析」）
    const doc = parseConflictText(result.content)
    expect(doc.ok).toBe(true)
    expect(doc.hunks).toHaveLength(1)
    expect(doc.hunks[0]?.ours).toEqual(["local-side"])
    expect(doc.hunks[0]?.theirs).toEqual(["remote-side"])
  })

  it("writeConflictResolution：写回解决结果并标记为已解决", async () => {
    createMergeConflict()

    await ops.writeConflictResolution(local, "a.txt", "resolved\n")

    expect(git(local, ["diff", "--name-only", "--diff-filter=U"])).toBe("")
    // 已暂存（status 的 X 位是 M/A，且不在冲突集合里）
    expect(git(local, ["status", "--porcelain", "--", "a.txt"])).toMatch(/^[MA]/)
    expect(git(local, ["show", ":a.txt"])).toBe("resolved")
  })

  it("writeConflictResolution：拒绝越出仓库根的路径", async () => {
    createMergeConflict()

    await expect(ops.writeConflictResolution(local, "../escape.txt", "x")).rejects.toThrow()
  })

  it("abortConflictOperation：终止合并并回到操作前", async () => {
    createMergeConflict()

    const aborted = await ops.abortConflictOperation(local)

    expect(aborted).toBe("merge")
    expect(git(local, ["diff", "--name-only", "--diff-filter=U"])).toBe("")
    expect((await ops.getConflictDetails(local)).type).toBe("none")
  })

  it("变基冲突：识别为 rebase，并能用同一条 abort 退出", async () => {
    writeFileSync(join(peer, "a.txt"), "remote-side\n")
    commitAll(peer, "remote-edit")
    git(peer, ["push", "-q", "origin", "main"])
    writeFileSync(join(local, "a.txt"), "local-side\n")
    commitAll(local, "local-edit")
    git(local, ["fetch", "-q", "origin"])

    const rebased = gitAllowFail(local, ["rebase", "origin/main"])
    expect(rebased.code).not.toBe(0)

    const details = await ops.getConflictDetails(local)
    expect(details.type).toBe("rebase")
    expect(details.files.map((f) => f.path)).toEqual(["a.txt"])

    expect(await ops.abortConflictOperation(local)).toBe("rebase")
    expect((await ops.getConflictDetails(local)).type).toBe("none")
    expect(git(local, ["status", "--porcelain"])).toBe("")
  })

  it("删除型冲突（DU）：识别状态码并用 removeConflictFile 按删除收尾", async () => {
    // 本地删除 a.txt，远端修改 a.txt → DU（deleted by us）
    git(local, ["rm", "-q", "a.txt"])
    git(local, ["commit", "-qm", "local-delete"])
    writeFileSync(join(peer, "a.txt"), "remote-side\n")
    commitAll(peer, "remote-edit")
    git(peer, ["push", "-q", "origin", "main"])
    git(local, ["fetch", "-q", "origin"])
    const merged = gitAllowFail(local, ["merge", "--no-ff", "--no-edit", "origin/main"])
    expect(merged.code).not.toBe(0)

    const files = await ops.getConflictFiles(local)
    expect(files[0]?.code).toBe("DU")

    await ops.removeConflictFile(local, "a.txt")

    expect(git(local, ["diff", "--name-only", "--diff-filter=U"])).toBe("")
    expect(git(local, ["ls-files", "--", "a.txt"])).toBe("")
  })

  it("没有进行中的操作时终止会给出明确报错", async () => {
    await expect(ops.abortConflictOperation(local)).rejects.toThrow(/没有进行中的合并/)
  })
})
