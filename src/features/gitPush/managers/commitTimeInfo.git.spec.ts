// 提交精确时间读取（真实 git）：`git log -1 --format=%aI%x1f%cI` 的口径
//
// 锁住三件事（修正提交信息弹窗展示「具体修改时间」依赖）：
//   1. 作者时间与提交者时间分别从 %aI / %cI 取得，不混用；
//   2. 修正提交信息后「保留原始提交时间」保住的是提交者时间，「按当前时间提交」刷新提交者时间而作者时间不变；
//   3. 不存在的 hash / 坏仓库返回 null（弹窗隐藏时间，不阻塞修正流程）。
import type { GitPushStorage } from "../types/storage"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { GitExecutor } from "./GitExecutor"
import { WorktreeOps } from "./WorktreeOps"

const ISOLATED_ENV: NodeJS.ProcessEnv = (() => {
  const dir = mkdtempSync(join(tmpdir(), "gp-gitcfg-commit-time-"))
  const globalCfg = join(dir, "gitconfig")
  const systemCfg = join(dir, "gitsystemconfig")
  writeFileSync(globalCfg, "")
  writeFileSync(systemCfg, "")
  return {
    ...process.env,
    GIT_CONFIG_GLOBAL: globalCfg,
    GIT_CONFIG_SYSTEM: systemCfg,
    GIT_CONFIG_NOSYSTEM: "1",
    TZ: "UTC",
    LC_ALL: "C",
    LANG: "C",
  }
})()

process.env.GIT_CONFIG_GLOBAL = ISOLATED_ENV.GIT_CONFIG_GLOBAL
process.env.GIT_CONFIG_SYSTEM = ISOLATED_ENV.GIT_CONFIG_SYSTEM
process.env.GIT_CONFIG_NOSYSTEM = "1"

const AUTHOR_DATE = "2024-01-02T03:04:05+08:00"
const COMMITTER_DATE = "2024-01-03T04:05:06+02:00"

function git(cwd: string, args: string[], env?: Record<string, string>): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    env: env ? { ...ISOLATED_ENV, ...env } : ISOLATED_ENV,
  }).trim()
}

describe("getCommitTimeInfo：单条提交的精确时间", () => {
  let root = ""
  let repo = ""
  let worktree: WorktreeOps

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "gp-commit-time-"))
    repo = join(root, "repo")
    execFileSync("git", ["init", "-q", "-b", "main", repo], {
      encoding: "utf8",
      windowsHide: true,
      env: ISOLATED_ENV,
    })
    git(repo, ["config", "user.email", "t@example.com"])
    git(repo, ["config", "user.name", "tester"])
    git(repo, ["config", "core.autocrlf", "false"])
    git(repo, ["config", "commit.gpgsign", "false"])

    writeFileSync(join(repo, "a.txt"), "one\n")
    git(repo, ["add", "."])
    git(repo, ["commit", "-q", "-m", "chore: init"], {
      GIT_AUTHOR_DATE: AUTHOR_DATE,
      GIT_COMMITTER_DATE: COMMITTER_DATE,
    })

    worktree = new WorktreeOps(new GitExecutor({} as GitPushStorage))
  }, 60_000)

  afterAll(() => {
    try {
      rmSync(root, { recursive: true, force: true })
    } catch {
      /* 清理失败不掩盖断言 */
    }
  })

  it("分别返回作者时间与提交者时间（作者与提交者不同时也不混用）", async () => {
    const info = await worktree.getCommitTimeInfo(repo, "HEAD")
    expect(info).toEqual({
      author: AUTHOR_DATE,
      committer: COMMITTER_DATE,
    })
  })

  it("保留原始提交时间时提交者时间不变，作者时间恒不变", async () => {
    await worktree.rewriteCommitMessage(repo, "HEAD", "feat: keep date", true)
    const info = await worktree.getCommitTimeInfo(repo, "HEAD")
    expect(info).toEqual({
      author: AUTHOR_DATE,
      committer: COMMITTER_DATE,
    })
  })

  it("按当前时间提交时只刷新提交者时间，作者时间不变", async () => {
    await worktree.rewriteCommitMessage(repo, "HEAD", "feat: refresh date", false)
    const info = await worktree.getCommitTimeInfo(repo, "HEAD")
    expect(info?.author).toBe(AUTHOR_DATE)
    expect(info?.committer).toBeTruthy()
    expect(info?.committer).not.toBe(COMMITTER_DATE)
  })

  it("不存在的 hash 或坏仓库返回 null（弹窗隐藏时间而不阻塞修正）", async () => {
    expect(await worktree.getCommitTimeInfo(repo, "0123456789abcdef0123456789abcdef01234567")).toBeNull()
    expect(await worktree.getCommitTimeInfo(join(root, "missing"), "HEAD")).toBeNull()
  })
})
