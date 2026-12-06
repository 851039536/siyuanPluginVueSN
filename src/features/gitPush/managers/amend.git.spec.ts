// Amend 并入暂存内容（F3）对**真实 git 仓库**的语义单测。
//
// 关键行为只能在真 git 上验证：
//   · `--amend` 是否真的把 index 并入 HEAD（而不是多出一条提交）；
//   · `--no-edit` 是否保留原提交信息；
//   · merge 进行中是否被守卫拦住（靠 .git/MERGE_HEAD 标记）。
import { execFileSync } from "node:child_process"
import type { GitPushStorage } from "../types/storage"
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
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
import { GitExecutor } from "./GitExecutor"
import { WorktreeOps } from "./WorktreeOps"

const ISOLATED_ENV: NodeJS.ProcessEnv = (() => {
  const dir = mkdtempSync(join(tmpdir(), "gp-gitcfg-amend-"))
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

function createOps(): WorktreeOps {
  return new WorktreeOps(new GitExecutor({} as GitPushStorage))
}

const created: string[] = []

function initRepo(withCommit = true): string {
  const repo = mkdtempSync(join(tmpdir(), "gp-amend-spec-"))
  created.push(repo)
  git(repo, ["init", "-q", "-b", "main"])
  git(repo, ["config", "user.email", "t@example.com"])
  git(repo, ["config", "user.name", "tester"])
  git(repo, ["config", "core.autocrlf", "false"])
  git(repo, ["config", "commit.gpgsign", "false"])
  writeFileSync(join(repo, "a.txt"), "one\n")
  writeFileSync(join(repo, "b.txt"), "bee\n")
  if (withCommit) {
    git(repo, ["add", "."])
    git(repo, ["commit", "-q", "-m", "chore: init"])
  }
  return repo
}

afterAll(() => {
  for (const repo of created) {
    try {
      rmSync(repo, {
        recursive: true,
        force: true,
      })
    } catch {
      /* 忽略 */
    }
  }
})

describe("amendCommit —— 并入暂存内容", () => {
  it("暂存改动并入 HEAD，未暂存改动留在工作区，提交条数不变", async () => {
    const repo = initRepo()
    writeFileSync(join(repo, "a.txt"), "one-amended\n")
    git(repo, ["add", "a.txt"])
    writeFileSync(join(repo, "b.txt"), "bee-dirty\n")

    await createOps().amendCommit(repo, null)

    expect(git(repo, ["rev-list", "--count", "HEAD"]).trim()).toBe("1")
    // HEAD 里已是暂存后的内容
    expect(git(repo, ["show", "HEAD:a.txt"])).toBe("one-amended\n")
    // 未暂存改动仍在工作区、不在 HEAD
    expect(readFileSync(join(repo, "b.txt"), "utf8")).toBe("bee-dirty\n")
    expect(git(repo, ["show", "HEAD:b.txt"])).toBe("bee\n")
    expect(git(repo, ["status", "--porcelain"]).trim()).toBe("M b.txt")
  }, 30_000)

  it("不传消息时保留原提交信息（--no-edit）", async () => {
    const repo = initRepo()
    writeFileSync(join(repo, "a.txt"), "one-amended\n")
    git(repo, ["add", "a.txt"])

    await createOps().amendCommit(repo, null)

    expect(git(repo, ["log", "-1", "--format=%s"]).trim()).toBe("chore: init")
  }, 30_000)

  it("传消息时改写提交信息（stdin 通道）", async () => {
    const repo = initRepo()
    writeFileSync(join(repo, "a.txt"), "one-amended\n")
    git(repo, ["add", "a.txt"])

    await createOps().amendCommit(repo, "feat: amended message")

    expect(git(repo, ["log", "-1", "--format=%s"]).trim()).toBe("feat: amended message")
    expect(git(repo, ["show", "HEAD:a.txt"])).toBe("one-amended\n")
  }, 30_000)

  it("空仓库（还没有提交）拒绝 amend", async () => {
    const repo = initRepo(false)
    writeFileSync(join(repo, "a.txt"), "one\n")
    git(repo, ["add", "a.txt"])

    await expect(createOps().amendCommit(repo, null)).rejects.toThrow("还没有任何提交")
  }, 30_000)

  it("merge 进行中拒绝 amend（MERGE_HEAD 标记存在）", async () => {
    const repo = initRepo()
    const head = git(repo, ["rev-parse", "HEAD"]).trim()
    // 手工写入 MERGE_HEAD：只验证守卫读标记的口径，不需要真的构造一次冲突合并
    const mergeHead = join(repo, ".git", "MERGE_HEAD")
    writeFileSync(mergeHead, `${head}\n`)

    await expect(createOps().amendCommit(repo, null)).rejects.toThrow("合并")
    expect(git(repo, ["log", "-1", "--format=%s"]).trim()).toBe("chore: init")
    unlinkSync(mergeHead)
  }, 30_000)
})
