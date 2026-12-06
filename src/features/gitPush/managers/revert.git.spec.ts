// 还原（F15）对**真实 git 仓库**的语义单测：干净还原、冲突回传、merge 提交守卫。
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
  const dir = mkdtempSync(join(tmpdir(), "gp-gitcfg-revert-"))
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
  const repo = mkdtempSync(join(tmpdir(), "gp-revert-spec-"))
  created.push(repo)
  git(repo, ["init", "-q", "-b", "main"])
  git(repo, ["config", "user.email", "t@example.com"])
  git(repo, ["config", "user.name", "tester"])
  git(repo, ["config", "core.autocrlf", "false"])
  git(repo, ["config", "commit.gpgsign", "false"])
  writeFileSync(join(repo, "a.txt"), "one\n")
  git(repo, ["add", "."])
  git(repo, ["commit", "-q", "-m", "chore: base"])
  return repo
}

function writeCommit(repo: string, content: string, message: string): string {
  writeFileSync(join(repo, "a.txt"), content)
  git(repo, ["commit", "-q", "-am", message])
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

describe("CommitApplyOps —— revert", () => {
  it("干净还原：新增内容被反向提交撤销", async () => {
    const repo = initRepo()
    const target = writeCommit(repo, "one\ntwo\n", "feat: add two")

    const result = await createOps().apply.revert(repo, target)

    expect(result).toEqual({ applied: true, conflicts: [] })
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("one\n")
    expect(git(repo, ["log", "-1", "--format=%s"])).toContain("Revert")
  }, 30_000)

  it("冲突：返回冲突文件并进入 REVERT_HEAD 状态，可中止恢复", async () => {
    const repo = initRepo()
    const target = writeCommit(repo, "one changed\n", "feat: change one")
    writeCommit(repo, "one changed again\n", "feat: change again")

    const ops = createOps()
    const result = await ops.apply.revert(repo, target)

    expect(result.applied).toBe(false)
    expect(result.conflicts).toEqual(["a.txt"])
    expect(await ops.repo.getConflictOpType(repo)).toBe("revert")
    await ops.repo.abortConflictOperation(repo)
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("one changed again\n")
  }, 30_000)

  it("拒绝合并提交（需要 -m 主线）", async () => {
    const repo = initRepo()
    git(repo, ["checkout", "-q", "-b", "side"])
    writeFileSync(join(repo, "b.txt"), "b\n")
    git(repo, ["add", "."])
    git(repo, ["commit", "-q", "-m", "feat: side"])
    git(repo, ["checkout", "-q", "main"])
    writeFileSync(join(repo, "c.txt"), "c\n")
    git(repo, ["add", "."])
    git(repo, ["commit", "-q", "-m", "feat: main"])
    git(repo, ["merge", "-q", "--no-ff", "side", "-m", "merge side"])
    const mergeHash = git(repo, ["rev-parse", "HEAD"]).trim()

    await expect(createOps().apply.revert(repo, mergeHash))
      .rejects.toThrow("合并提交需要指定主线")
  }, 30_000)
})
