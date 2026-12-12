// 提交搜索（F15）对**真实 git 仓库**的语义单测：信息 / 作者 / pickaxe / 空查询与条数上限。
import { execFileSync } from "node:child_process"
import type { GitPushStorage } from "../types/storage"
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  afterAll,
  describe,
  expect,
  it,
} from "vitest"
import { CommitSearchOps } from "./CommitSearchOps"
import { GitExecutor } from "./GitExecutor"

const ISOLATED_ENV: NodeJS.ProcessEnv = (() => {
  const dir = mkdtempSync(join(tmpdir(), "gp-gitcfg-search-"))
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
  })
}

const created: string[] = []

function createOps(): CommitSearchOps {
  return new CommitSearchOps(new GitExecutor({} as GitPushStorage))
}

/** 三个提交：alpha（tester）、beta（Bob）、gamma（tester，含 needle 代码） */
function initRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), "gp-search-spec-"))
  created.push(repo)
  git(repo, ["init", "-q", "-b", "main"])
  git(repo, ["config", "user.email", "t@example.com"])
  git(repo, ["config", "user.name", "tester"])
  git(repo, ["config", "core.autocrlf", "false"])
  git(repo, ["config", "commit.gpgsign", "false"])

  writeFileSync(join(repo, "a.txt"), "first\n")
  git(repo, ["add", "."])
  git(repo, ["commit", "-q", "-m", "feat: alpha"])

  git(repo, ["commit", "-q", "--allow-empty", "--author", "Bob <b@example.com>", "-m", "fix: beta"])

  writeFileSync(join(repo, "a.txt"), "first\nconst needle = 1\n")
  git(repo, ["commit", "-q", "-am", "chore: gamma"])
  return repo
}

afterAll(() => {
  for (const repo of created) {
    try {
      rmSync(repo, { recursive: true, force: true })
    } catch {
      /* 忽略 */
    }
  }
})

describe("CommitSearchOps", () => {
  it("按提交信息搜索（忽略大小写）", async () => {
    const repo = initRepo()

    const result = await createOps().searchCommits(repo, { message: "ALPHA" })

    expect(result.commits.map((entry) => entry.message)).toEqual(["feat: alpha"])
    expect(result.truncated).toBe(false)
  }, 30_000)

  it("按作者搜索", async () => {
    const repo = initRepo()

    const result = await createOps().searchCommits(repo, { author: "Bob" })

    expect(result.commits.map((entry) => entry.message)).toEqual(["fix: beta"])
  }, 30_000)

  it("pickaxe（-S）按代码内容搜索", async () => {
    const repo = initRepo()

    const result = await createOps().searchCommits(repo, { pickaxe: "needle" })

    expect(result.commits.map((entry) => entry.message)).toEqual(["chore: gamma"])
  }, 60_000)

  it("空查询直接拒绝，不退化成全量历史", async () => {
    const repo = initRepo()
    await expect(createOps().searchCommits(repo, {})).rejects.toThrow("请至少填写一个搜索条件")
  }, 30_000)

  it("条数上限生效并标记 truncated", async () => {
    const repo = initRepo()

    const result = await createOps().searchCommits(repo, { since: "2000-01-01", maxCount: 2 })

    expect(result.commits).toHaveLength(2)
    expect(result.truncated).toBe(true)
  }, 30_000)

  it("按完整提交 ID 查：只返回这一条，且不受其他条件影响", async () => {
    const repo = initRepo()
    const fullHash = git(repo, ["rev-parse", "HEAD~1"]).trim()

    const result = await createOps().searchCommits(repo, {
      id: fullHash,
      message: "不存在的关键字",
    })

    expect(result.commits).toHaveLength(1)
    expect(result.commits[0].hash).toBe(fullHash)
    expect(result.commits[0].message).toBe("fix: beta")
    expect(result.truncated).toBe(false)
  }, 30_000)

  it("按 ID 前缀查：唯一前缀可直接命中，大小写不敏感", async () => {
    const repo = initRepo()
    const fullHash = git(repo, ["rev-parse", "HEAD"]).trim()
    const prefix = fullHash.slice(0, 8)

    const result = await createOps().searchCommits(repo, { id: prefix.toUpperCase() })

    expect(result.commits.map((entry) => entry.hash)).toEqual([fullHash])
  }, 30_000)

  it("ID 格式不合法（非十六进制 / 太短）直接拒绝，不退化成 rev 解析", async () => {
    const repo = initRepo()

    await expect(createOps().searchCommits(repo, { id: "HEAD~2" })).rejects.toThrow("十六进制")
    await expect(createOps().searchCommits(repo, { id: "abc" })).rejects.toThrow("十六进制")
    await expect(createOps().searchCommits(repo, { id: "--all" })).rejects.toThrow("十六进制")
  }, 30_000)

  it("不存在的 ID 报「找不到」而不是抛出 git 原文", async () => {
    const repo = initRepo()

    await expect(
      createOps().searchCommits(repo, { id: "ffffffffffffffffffffffffffffffffffffffff" }),
    ).rejects.toThrow("找不到该提交 ID")
  }, 30_000)
})
