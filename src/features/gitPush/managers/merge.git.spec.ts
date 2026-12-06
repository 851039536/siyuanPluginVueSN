// 本地合并（F4）对**真实 git 仓库**的语义单测。
//
// 覆盖两条最容易被“看起来成功”骗过的路径：
//   · merge-tree 预览不落盘（预览后工作区必须仍然干净）；
//   · 冲突不抛错而是回到 UI（返回 conflicts），且 continue 只在冲突全部解决后才生成合并提交。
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
import { MergeOps } from "./MergeOps"

const ISOLATED_ENV: NodeJS.ProcessEnv = (() => {
  const dir = mkdtempSync(join(tmpdir(), "gp-gitcfg-merge-"))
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

function createOps(): MergeOps {
  return new MergeOps(new GitExecutor({} as GitPushStorage))
}

const created: string[] = []

function initRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), "gp-merge-spec-"))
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

/** 建一个与 main 有分叉的 feature 分支；`conflict=true` 时两分支改同一行 */
function diverge(repo: string, conflict: boolean): void {
  git(repo, ["checkout", "-q", "-b", "feature"])
  writeFileSync(join(repo, "a.txt"), "feature\n")
  writeFileSync(join(repo, "feature.txt"), "f\n")
  git(repo, ["add", "."])
  git(repo, ["commit", "-q", "-m", "feat: feature"])
  git(repo, ["checkout", "-q", "main"])
  writeFileSync(join(repo, "main.txt"), "m\n")
  if (conflict) {
    writeFileSync(join(repo, "a.txt"), "main\n")
    git(repo, ["add", "a.txt"])
  }
  git(repo, ["add", "."])
  git(repo, ["commit", "-q", "-m", "chore: main side"])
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

describe("MergeOps —— 预览", () => {
  it("干净分叉：预览 supported、无冲突，且不修改工作区", async () => {
    const repo = initRepo()
    diverge(repo, false)

    const preview = await createOps().previewMerge(repo, "feature")

    expect(preview.supported).toBe(true)
    expect(preview.conflicts).toEqual([])
    // 预览必须只读：工作区干净且没有进入合并态
    expect(git(repo, ["status", "--porcelain"]).trim()).toBe("")
    expect(git(repo, ["rev-parse", "--abbrev-ref", "HEAD"]).trim()).toBe("main")
  }, 30_000)

  it("冲突分叉：预览列出冲突路径", async () => {
    const repo = initRepo()
    diverge(repo, true)

    const preview = await createOps().previewMerge(repo, "feature")

    expect(preview.supported).toBe(true)
    expect(preview.conflicts).toContain("a.txt")
    expect(git(repo, ["status", "--porcelain"]).trim()).toBe("")
  }, 30_000)
})

describe("MergeOps —— 执行与继续", () => {
  it("干净合并：生成合并提交（两个父提交），分支内容合入", async () => {
    const repo = initRepo()
    diverge(repo, false)

    const result = await createOps().mergeBranch(repo, "feature")

    expect(result.merged).toBe(true)
    expect(result.conflicts).toEqual([])
    const parents = git(repo, ["log", "-1", "--format=%P"]).trim().split(" ")
    expect(parents).toHaveLength(2)
    expect(git(repo, ["show", "HEAD:feature.txt"]).trim()).toBe("f")
  }, 30_000)

  it("冲突合并：返回冲突列表且保持合并中；解决后 continue 生成合并提交", async () => {
    const repo = initRepo()
    diverge(repo, true)
    const ops = createOps()

    const result = await ops.mergeBranch(repo, "feature")
    expect(result.merged).toBe(false)
    expect(result.conflicts).toContain("a.txt")
    // 冲突态已建立
    expect(git(repo, ["rev-parse", "--verify", "MERGE_HEAD"]).trim()).toBeTruthy()

    // 未解决时继续应被拒绝
    await expect(ops.continueMerge(repo)).rejects.toThrow("未解决冲突")

    // 解决冲突并标记已解决
    writeFileSync(join(repo, "a.txt"), "resolved\n")
    git(repo, ["add", "a.txt"])

    await ops.continueMerge(repo)

    expect(git(repo, ["log", "-1", "--format=%P"]).trim().split(" ")).toHaveLength(2)
    expect(git(repo, ["status", "--porcelain"]).trim()).toBe("")
  }, 30_000)

  it("工作区有改动时拒绝合并", async () => {
    const repo = initRepo()
    diverge(repo, false)
    writeFileSync(join(repo, "dirty.txt"), "x\n")
    git(repo, ["add", "dirty.txt"])
    writeFileSync(join(repo, "dirty.txt"), "y\n")

    await expect(createOps().mergeBranch(repo, "feature")).rejects.toThrow("未提交的变更")
  }, 30_000)

  it("无共同祖先时拒绝合并（不暴露 --allow-unrelated-histories）", async () => {
    const repo = initRepo()
    // orphan 分支与 main 不共享任何提交
    git(repo, ["checkout", "-q", "--orphan", "other"])
    writeFileSync(join(repo, "b.txt"), "other\n")
    git(repo, ["add", "b.txt"])
    git(repo, ["commit", "-q", "-m", "chore: other root"])
    git(repo, ["checkout", "-q", "main"])

    await expect(createOps().mergeBranch(repo, "other")).rejects.toThrow("没有共同祖先")
  }, 30_000)

  it("已有进行中的合并时拒绝再次合并", async () => {
    const repo = initRepo()
    diverge(repo, true)
    const ops = createOps()
    await ops.mergeBranch(repo, "feature")

    await expect(ops.mergeBranch(repo, "feature")).rejects.toThrow("已有进行中的合并")
    git(repo, ["merge", "--abort"])
  }, 30_000)
})
