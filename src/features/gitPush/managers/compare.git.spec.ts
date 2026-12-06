// 分支对比（F8）对**真实 git 仓库**的语义单测。
//
// 重点验证「三点 diff + 两点提交列表」的口径差：
//   · diff 从共同祖先起算（基线独有改动不应出现）；
//   · 提交列表只列目标侧独有提交（基线独有提交不应出现）。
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
import { CompareOps } from "./CompareOps"
import { GitExecutor } from "./GitExecutor"

const ISOLATED_ENV: NodeJS.ProcessEnv = (() => {
  const dir = mkdtempSync(join(tmpdir(), "gp-gitcfg-compare-"))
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

function createOps(): CompareOps {
  return new CompareOps(new GitExecutor({} as GitPushStorage))
}

const created: string[] = []

/** main 与 feature 各有一条独有提交，且 feature 改了 a.txt */
function initDivergedRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), "gp-compare-spec-"))
  created.push(repo)
  git(repo, ["init", "-q", "-b", "main"])
  git(repo, ["config", "user.email", "t@example.com"])
  git(repo, ["config", "user.name", "tester"])
  git(repo, ["config", "core.autocrlf", "false"])
  git(repo, ["config", "commit.gpgsign", "false"])
  writeFileSync(join(repo, "a.txt"), "base\n")
  git(repo, ["add", "."])
  git(repo, ["commit", "-q", "-m", "chore: base"])

  git(repo, ["checkout", "-q", "-b", "feature"])
  writeFileSync(join(repo, "feature.txt"), "feature\n")
  git(repo, ["add", "."])
  git(repo, ["commit", "-q", "-m", "feat: feature file"])
  writeFileSync(join(repo, "a.txt"), "feature\n")
  git(repo, ["commit", "-q", "-am", "feat: feature edit"])

  git(repo, ["checkout", "-q", "main"])
  writeFileSync(join(repo, "main-only.txt"), "main\n")
  git(repo, ["add", "."])
  git(repo, ["commit", "-q", "-m", "chore: main only"])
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

describe("CompareOps —— 摘要", () => {
  it("提交列表只含目标侧独有提交（两点语义）", async () => {
    const repo = initDivergedRepo()

    const summary = await createOps().compareRefs(repo, "main", "feature")

    expect(summary.commits).toHaveLength(2)
    const subjects = summary.commits.map((entry) => entry.subject)
    expect(subjects).toEqual(expect.arrayContaining(["feat: feature edit", "feat: feature file"]))
    expect(subjects).not.toContain("chore: main only")
  }, 30_000)

  it("文件清单从共同祖先起算（三点语义）：不含基线独有文件", async () => {
    const repo = initDivergedRepo()

    const summary = await createOps().compareRefs(repo, "main", "feature")

    const paths = summary.files.map((entry) => entry.path).sort()
    expect(paths).toEqual(["a.txt", "feature.txt"])
    expect(paths).not.toContain("main-only.txt")
    const added = summary.files.find((entry) => entry.path === "feature.txt")
    expect(added?.status).toBe("added")
  }, 30_000)

  it("同一个 ref 对比返回空结果（不是报错）", async () => {
    const repo = initDivergedRepo()
    const summary = await createOps().compareRefs(repo, "main", "main")
    expect(summary).toEqual({ commits: [], files: [] })
  }, 30_000)

  it("非法 ref 明确报错", async () => {
    const repo = initDivergedRepo()
    await expect(createOps().compareRefs(repo, "main", "no-such-branch"))
      .rejects.toThrow("对比目标不存在")
  }, 30_000)
})

describe("CompareOps —— 单文件补丁", () => {
  it("返回该文件的三点补丁", async () => {
    const repo = initDivergedRepo()

    const result = await createOps().compareFile(repo, "main", "feature", "a.txt")

    expect(result.status).toBe("ok")
    expect(result.text).toContain("-base")
    expect(result.text).toContain("+feature")
  }, 30_000)

  it("路径不在差异内时返回 empty", async () => {
    const repo = initDivergedRepo()
    const result = await createOps().compareFile(repo, "main", "feature", "main-only.txt")
    expect(result.status).toBe("empty")
    expect(result.text).toBe("")
  }, 30_000)
})
