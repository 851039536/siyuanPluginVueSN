// RepoOps.scanForGitRepos 多扫描目录回归（只造 .git 目录，不跑 git）
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import type { GitExecutor } from "./GitExecutor"
import { RepoOps } from "./RepoOps"

const ROOT = mkdtempSync(join(tmpdir(), "gp-repoops-scan-"))

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true })
})

function makeDir(...parts: string[]): string {
  const dir = join(ROOT, ...parts)
  mkdirSync(dir, { recursive: true })
  return dir
}

function makeRepo(...parts: string[]): string {
  const dir = join(ROOT, ...parts)
  mkdirSync(join(dir, ".git"), { recursive: true })
  return dir
}

function ops(): RepoOps {
  return new RepoOps({} as GitExecutor)
}

describe("RepoOps.scanForGitRepos（多个扫描目录）", () => {
  it("一次返回多个根下的仓库并保持根顺序", async () => {
    const a = makeRepo("multi-a")
    const b = makeRepo("multi-b")

    const result = await ops().scanForGitRepos([a, b])

    expect(result).toEqual([
      { name: "multi-a", path: a },
      { name: "multi-b", path: b },
    ])
  })

  it("父目录与其内部仓库同时作为根时，同一仓库只出现一次", async () => {
    const parent = makeDir("overlap-parent")
    const nested = makeRepo("overlap-parent", "nested-repo")

    const result = await ops().scanForGitRepos([parent, nested])

    expect(result).toEqual([{ name: "nested-repo", path: nested }])
  })

  it("空白路径忽略；有路径不存在时错误带上该路径", async () => {
    const a = makeRepo("error-a")
    const missing = join(ROOT, "missing")

    expect(await ops().scanForGitRepos(["", "   ", a])).toEqual([{ name: "error-a", path: a }])
    await expect(ops().scanForGitRepos([a, missing])).rejects.toThrow(missing)
  })
})
