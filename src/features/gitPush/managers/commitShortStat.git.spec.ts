// 提交行数按需取数（真实 git）：`git show --shortstat --format=` 的口径
//
// 锁住三件事（LOG Tab 行悬停提示直接依赖）：
//   1. 普通提交返回「文件数 / 插入 / 删除」，与 git 自己算的一致；
//   2. merge 提交没有任何 shortstat 输出 → 返回 null（UI 据此显示「无单提交改动量」而不是 0 行）；
//   3. 不存在的 hash / 坏仓库 → **抛出**，由卡片呈现「读取失败」并允许重试（不再静默成空数据）。
import type { GitPushStorage } from "../types/storage"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { GitExecutor } from "./GitExecutor"
import { WorktreeOps } from "./WorktreeOps"

const ISOLATED_ENV: NodeJS.ProcessEnv = (() => {
  const dir = mkdtempSync(join(tmpdir(), "gp-gitcfg-stats-"))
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

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    env: ISOLATED_ENV,
  }).trim()
}

describe("getCommitShortStat：单条提交的变更规模", () => {
  let root = ""
  let repo = ""
  let worktree: WorktreeOps
  let normalHash = ""
  let mergeHash = ""

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "gp-commit-stat-"))
    repo = join(root, "repo")
    execFileSync("git", ["init", "-q", "-b", "main", repo], {
      encoding: "utf8",
      windowsHide: true,
      env: ISOLATED_ENV,
    })
    git(repo, ["config", "user.email", "t@example.com"])
    git(repo, ["config", "user.name", "tester"])
    git(repo, ["config", "core.autocrlf", "false"])

    // 根提交：1 个文件 2 行
    writeFileSync(join(repo, "a.txt"), "one\ntwo\n")
    git(repo, ["add", "."])
    git(repo, ["commit", "-q", "-m", "chore: init"])
    normalHash = git(repo, ["rev-parse", "HEAD"])

    // 侧分支 + --no-ff 合并：merge 提交按 git 约定没有 shortstat 行
    git(repo, ["checkout", "-q", "-b", "feature"])
    writeFileSync(join(repo, "feature.txt"), "feature\n")
    git(repo, ["add", "."])
    git(repo, ["commit", "-q", "-m", "feat: feature"])
    git(repo, ["checkout", "-q", "main"])
    writeFileSync(join(repo, "main.txt"), "main\n")
    git(repo, ["add", "."])
    git(repo, ["commit", "-q", "-m", "chore: main"])
    git(repo, ["merge", "--no-ff", "feature", "-m", "merge feature"])
    mergeHash = git(repo, ["rev-parse", "HEAD"])

    worktree = new WorktreeOps(new GitExecutor({} as GitPushStorage))
  }, 60_000)

  afterAll(() => {
    try {
      rmSync(root, { recursive: true, force: true })
    } catch {
      /* 清理失败不掩盖断言 */
    }
  })

  it("普通提交返回与 git 一致的 文件数 / 插入 / 删除", async () => {
    const stat = await worktree.getCommitShortStat(repo, normalHash)
    expect(stat).toEqual({
      files: 1,
      insertions: 2,
      deletions: 0,
    })
  })

  it("未推送分支上的普通提交同样可取（不依赖 HEAD 位置）", async () => {
    const featureHash = git(repo, ["rev-parse", "feature"])
    const stat = await worktree.getCommitShortStat(repo, featureHash)
    expect(stat).toEqual({
      files: 1,
      insertions: 1,
      deletions: 0,
    })
  })

  it("merge 提交返回 null（无单提交改动量，而不是 0 行）", async () => {
    expect(await worktree.getCommitShortStat(repo, mergeHash)).toBeNull()
  })

  it("不存在的 hash 抛出（卡片据此显示读取失败并允许重试）", async () => {
    await expect(worktree.getCommitShortStat(repo, "0123456789abcdef0123456789abcdef01234567"))
      .rejects
      .toThrow()
  })

  it("仓库路径失效时抛出（不静默降级成空数据）", async () => {
    await expect(worktree.getCommitShortStat(join(root, "missing"), normalHash))
      .rejects
      .toThrow()
  })
})
