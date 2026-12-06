// 拣选（F15）对**真实 git 仓库**的语义单测：干净拣选、-x 来源记录、冲突回传、merge 与脏工作区守卫。
import { execFileSync } from "node:child_process"
import type { GitPushStorage } from "../types/storage"
import {
  mkdtempSync,
  readFileSync,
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
import { CommitApplyOps } from "./CommitApplyOps"
import { GitExecutor } from "./GitExecutor"
import { RepoOps } from "./RepoOps"

const ISOLATED_ENV: NodeJS.ProcessEnv = (() => {
  const dir = mkdtempSync(join(tmpdir(), "gp-gitcfg-pick-"))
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

function initRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), "gp-pick-spec-"))
  created.push(repo)
  git(repo, ["init", "-q", "-b", "main"])
  git(repo, ["config", "user.email", "t@example.com"])
  git(repo, ["config", "user.name", "tester"])
  git(repo, ["config", "core.autocrlf", "false"])
  git(repo, ["config", "commit.gpgsign", "false"])
  writeFileSync(join(repo, "a.txt"), "base\n")
  git(repo, ["add", "."])
  git(repo, ["commit", "-q", "-m", "chore: base"])
  return repo
}

function writeCommit(repo: string, file: string, content: string, message: string): string {
  writeFileSync(join(repo, file), content)
  git(repo, ["add", file])
  git(repo, ["commit", "-q", "-m", message])
  return git(repo, ["rev-parse", "HEAD"]).trim()
}

function createOps(): { apply: CommitApplyOps, repo: RepoOps } {
  const executor = new GitExecutor({} as GitPushStorage)
  const repoOps = new RepoOps(executor)
  return { apply: new CommitApplyOps(executor, repoOps), repo: repoOps }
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

describe("CommitApplyOps —— cherry-pick", () => {
  it("干净拣选：改动落到当前分支，-x 记录来源 hash", async () => {
    const repo = initRepo()
    git(repo, ["checkout", "-q", "-b", "feature"])
    const picked = writeCommit(repo, "a.txt", "feature\n", "feat: feature")
    git(repo, ["checkout", "-q", "main"])

    const result = await createOps().apply.cherryPick(repo, picked)

    expect(result).toEqual({ applied: true, conflicts: [] })
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("feature\n")
    const message = git(repo, ["log", "-1", "--format=%B"])
    expect(message).toContain(`(cherry picked from commit ${picked})`)
  }, 30_000)

  it("冲突：返回冲突文件并进入 CHERRY_PICK_HEAD 状态，可中止恢复", async () => {
    const repo = initRepo()
    git(repo, ["checkout", "-q", "-b", "feature"])
    const picked = writeCommit(repo, "a.txt", "feature-change\n", "feat: change")
    git(repo, ["checkout", "-q", "main"])
    writeCommit(repo, "a.txt", "main-change\n", "fix: main change")

    const ops = createOps()
    const result = await ops.apply.cherryPick(repo, picked)

    expect(result.applied).toBe(false)
    expect(result.conflicts).toEqual(["a.txt"])
    expect(await ops.repo.getConflictOpType(repo)).toBe("cherry-pick")
    await ops.repo.abortConflictOperation(repo)
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("main-change\n")
  }, 30_000)

  it("冲突解决后可继续完成拣选（--continue 不再要求终端）", async () => {
    const repo = initRepo()
    git(repo, ["checkout", "-q", "-b", "feature"])
    const picked = writeCommit(repo, "a.txt", "feature-change\n", "feat: change")
    git(repo, ["checkout", "-q", "main"])
    writeCommit(repo, "a.txt", "main-change\n", "fix: main change")

    const ops = createOps()
    await ops.apply.cherryPick(repo, picked)
    writeFileSync(join(repo, "a.txt"), "resolved\n")
    git(repo, ["add", "a.txt"])

    await ops.repo.continueConflictOperation(repo)

    expect(await ops.repo.getConflictOpType(repo)).toBe("none")
    expect(git(repo, ["log", "-1", "--format=%s"])).toContain("feat: change")
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("resolved\n")
  }, 30_000)

  it("拒绝合并提交（需要 -m 主线）", async () => {
    const repo = initRepo()
    git(repo, ["checkout", "-q", "-b", "side"])
    writeCommit(repo, "b.txt", "b\n", "feat: side")
    git(repo, ["checkout", "-q", "main"])
    writeCommit(repo, "c.txt", "c\n", "feat: main")
    git(repo, ["merge", "-q", "--no-ff", "side", "-m", "merge side"])
    const mergeHash = git(repo, ["rev-parse", "HEAD"]).trim()

    await expect(createOps().apply.cherryPick(repo, mergeHash))
      .rejects.toThrow("合并提交需要指定主线")
  }, 30_000)

  it("工作区不干净时拒绝", async () => {
    const repo = initRepo()
    git(repo, ["checkout", "-q", "-b", "feature"])
    const picked = writeCommit(repo, "a.txt", "feature\n", "feat: feature")
    git(repo, ["checkout", "-q", "main"])
    writeFileSync(join(repo, "dirty.txt"), "dirty\n")

    await expect(createOps().apply.cherryPick(repo, picked))
      .rejects.toThrow("未提交的变更")
  }, 30_000)
})
