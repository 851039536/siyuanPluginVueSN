// 分支生命周期（新建 / 重命名 / 设置上游）对**真实 git 仓库**的语义单测（F2）。
//
// 为什么全部用真实仓库：`check-ref-format` 的规则、`branch -m` 对当前分支的行为、
// `--set-upstream-to` 对 refs/remotes 的依赖，都只能在真 git 上验证；
// 纯函数断言只能证明参数拼对了，证明不了「切分支后 HEAD 真的落在起始点」。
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
import { GitExecutor } from "./GitExecutor"
import { BranchOps } from "./BranchOps"

const ISOLATED_ENV: NodeJS.ProcessEnv = (() => {
  const dir = mkdtempSync(join(tmpdir(), "gp-gitcfg-branch-"))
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

function createOps(): BranchOps {
  return new BranchOps(new GitExecutor({} as GitPushStorage))
}

/** 每个用例一份独立仓库：改名 / detached 这类操作会污染仓库状态，串行复用会互相干扰 */
const created: string[] = []

function initRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), "gp-branch-spec-"))
  created.push(repo)
  git(repo, ["init", "-q", "-b", "main"])
  git(repo, ["config", "user.email", "t@example.com"])
  git(repo, ["config", "user.name", "tester"])
  git(repo, ["config", "core.autocrlf", "false"])
  git(repo, ["config", "commit.gpgsign", "false"])
  writeFileSync(join(repo, "a.txt"), "one\n")
  git(repo, ["add", "."])
  git(repo, ["commit", "-q", "-m", "chore: init"])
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

describe("BranchOps —— 新建", () => {
  it("从指定提交建分支：不切换，HEAD 仍留在原分支", async () => {
    const repo = initRepo()
    const first = git(repo, ["rev-parse", "HEAD"]).trim()
    writeFileSync(join(repo, "a.txt"), "two\n")
    git(repo, ["commit", "-q", "-am", "chore: second"])

    await createOps().createBranch(repo, "feature/from-sha", { start: first })

    expect(git(repo, ["rev-parse", "feature/from-sha"]).trim()).toBe(first)
    expect(git(repo, ["branch", "--show-current"]).trim()).toBe("main")
  }, 30_000)

  it("从 Tag 建分支：分支指向 tag 指向的提交", async () => {
    const repo = initRepo()
    const first = git(repo, ["rev-parse", "HEAD"]).trim()
    git(repo, ["tag", "v1", first])

    await createOps().createBranch(repo, "release/v1", { start: "v1" })

    expect(git(repo, ["rev-parse", "release/v1"]).trim()).toBe(first)
  }, 30_000)

  it("创建并切换：当前分支变为新分支，且工作区干净时允许", async () => {
    const repo = initRepo()

    await createOps().createBranch(repo, "feature/checkout", { checkout: true })

    expect(git(repo, ["branch", "--show-current"]).trim()).toBe("feature/checkout")
  }, 30_000)

  it("创建并切换但工作区有改动：拒绝，且不留下半创建状态", async () => {
    const repo = initRepo()
    writeFileSync(join(repo, "a.txt"), "dirty\n")

    await expect(createOps().createBranch(repo, "feature/dirty", { checkout: true }))
      .rejects.toThrow("未提交的变更")
    const branches = git(repo, ["branch", "--format=%(refname:short)"])
    expect(branches).not.toContain("feature/dirty")
  }, 30_000)

  it("非法分支名与重名都在执行前拒绝", async () => {
    const repo = initRepo()
    const ops = createOps()

    await expect(ops.createBranch(repo, "bad name")).rejects.toThrow("分支名不合法")
    await expect(ops.createBranch(repo, "a..b")).rejects.toThrow("分支名不合法")
    await expect(ops.createBranch(repo, "-oops")).rejects.toThrow("分支名不合法")
    await expect(ops.createBranch(repo, "main")).rejects.toThrow("已存在")
  }, 30_000)

  it("起始点不存在：明确提示而不是让 git 报 unknown revision", async () => {
    const repo = initRepo()
    await expect(createOps().createBranch(repo, "feature/nope", { start: "no-such-ref" }))
      .rejects.toThrow("起始点不存在")
  }, 30_000)
})

describe("BranchOps —— 重命名与上游", () => {
  it("重命名当前分支：当前分支名与 HEAD 提交都保持", async () => {
    const repo = initRepo()
    const head = git(repo, ["rev-parse", "HEAD"]).trim()

    await createOps().renameBranch(repo, "main", "trunk")

    expect(git(repo, ["branch", "--show-current"]).trim()).toBe("trunk")
    expect(git(repo, ["rev-parse", "HEAD"]).trim()).toBe(head)
  }, 30_000)

  it("detached HEAD 下重命名与设上游都拒绝", async () => {
    const repo = initRepo()
    git(repo, ["checkout", "-q", "--detach"])
    const ops = createOps()

    await expect(ops.renameBranch(repo, "main", "trunk")).rejects.toThrow("detached HEAD")
    await expect(ops.setBranchUpstream(repo, "main", "origin")).rejects.toThrow("detached HEAD")
  }, 30_000)

  it("对 bare 临时远程设置上游：upstream 指向 origin/main", async () => {
    const repo = initRepo()
    const bare = mkdtempSync(join(tmpdir(), "gp-branch-bare-"))
    created.push(bare)
    git(bare, ["init", "-q", "--bare"])
    git(repo, ["remote", "add", "origin", bare])
    // 先推送（不带 -u）再 fetch：模拟「远端已有分支，但本地未设置上游」
    git(repo, ["push", "-q", "origin", "main"])
    git(repo, ["fetch", "-q", "origin"])

    await createOps().setBranchUpstream(repo, "main", "origin")

    expect(git(repo, ["rev-parse", "--abbrev-ref", "main@{upstream}"]).trim()).toBe("origin/main")
  }, 30_000)

  it("上游远程跟踪 ref 不存在：提示先 fetch 或 push -u", async () => {
    const repo = initRepo()
    const bare = mkdtempSync(join(tmpdir(), "gp-branch-bare2-"))
    created.push(bare)
    git(bare, ["init", "-q", "--bare"])
    git(repo, ["remote", "add", "origin", bare])

    await expect(createOps().setBranchUpstream(repo, "main", "origin"))
      .rejects.toThrow("不存在")
  }, 30_000)
})
