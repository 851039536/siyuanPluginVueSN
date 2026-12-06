// 文件历史与 blame（F9）对**真实 git 仓库**的语义单测。
//
// 重点验证：`--follow` 能跨重命名列出历史；blame 自动跟随重命名，
// 未改动的行归给最早引入它们的提交；行数上限与路径非法时的行为。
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
import { FileHistoryOps } from "./FileHistoryOps"
import { GitExecutor } from "./GitExecutor"

const ISOLATED_ENV: NodeJS.ProcessEnv = (() => {
  const dir = mkdtempSync(join(tmpdir(), "gp-gitcfg-history-"))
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

function createOps(): FileHistoryOps {
  return new FileHistoryOps(new GitExecutor({} as GitPushStorage))
}

const created: string[] = []

/**
 * a.txt（3 行）→ 改名 b.txt → 只改第 1 行。
 * 这样 blame 能同时看到「最新提交」与「最早引入该行的提交」两个 hash。
 */
function initRenamedRepo(): { repo: string, commits: { add: string, rename: string, edit: string } } {
  const repo = mkdtempSync(join(tmpdir(), "gp-history-spec-"))
  created.push(repo)
  git(repo, ["init", "-q", "-b", "main"])
  git(repo, ["config", "user.email", "t@example.com"])
  git(repo, ["config", "user.name", "tester"])
  git(repo, ["config", "core.autocrlf", "false"])
  git(repo, ["config", "commit.gpgsign", "false"])

  writeFileSync(join(repo, "a.txt"), "line1\nline2\nline3\n")
  git(repo, ["add", "."])
  git(repo, ["commit", "-q", "-m", "chore: add a"])
  const add = git(repo, ["rev-parse", "HEAD"]).trim()

  git(repo, ["mv", "a.txt", "b.txt"])
  git(repo, ["commit", "-q", "-m", "refactor: rename to b"])
  const rename = git(repo, ["rev-parse", "HEAD"]).trim()

  writeFileSync(join(repo, "b.txt"), "line1-changed\nline2\nline3\n")
  git(repo, ["commit", "-q", "-am", "fix: edit line1"])
  const edit = git(repo, ["rev-parse", "HEAD"]).trim()

  return { repo, commits: { add, rename, edit } }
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

describe("FileHistoryOps —— 文件历史", () => {
  it("--follow 跨重命名列出全部提交（新 → 旧），并记录当时的路径", async () => {
    const { repo } = initRenamedRepo()

    const result = await createOps().listFileHistory(repo, "b.txt")

    expect(result.commits.map((entry) => entry.subject)).toEqual([
      "fix: edit line1",
      "refactor: rename to b",
      "chore: add a",
    ])
    // 改名前的提交带旧路径，便于 `git show <hash> -- a.txt`
    expect(result.commits.map((entry) => entry.path)).toEqual(["b.txt", "b.txt", "a.txt"])
    expect(result.truncated).toBe(false)
  }, 30_000)

  it("条数上限生效并标记 truncated", async () => {
    const { repo } = initRenamedRepo()

    const result = await createOps().listFileHistory(repo, "b.txt", 2)

    expect(result.commits).toHaveLength(2)
    expect(result.truncated).toBe(true)
  }, 30_000)

  it("路径不在版本控制内时返回空列表（不报错）", async () => {
    const { repo } = initRenamedRepo()

    await expect(createOps().listFileHistory(repo, "no-such-file.txt"))
      .resolves.toEqual({ commits: [], truncated: false })
  }, 30_000)
})

describe("FileHistoryOps —— blame", () => {
  it("逐行归属：改动行给最新提交，未改动行给最早引入的提交", async () => {
    const { repo, commits } = initRenamedRepo()

    const result = await createOps().blameFile(repo, "b.txt")

    expect(result.truncated).toBe(false)
    expect(result.lines.map((line) => line.lineNumber)).toEqual([1, 2, 3])
    expect(result.lines.map((line) => line.text)).toEqual(["line1-changed", "line2", "line3"])
    expect(result.lines[0].hash).toBe(commits.edit)
    // 重命名本身不改内容：未改动行仍归给最初的提交
    expect(result.lines[1].hash).toBe(commits.add)
    expect(result.lines[2].hash).toBe(commits.add)
    expect(result.lines.every((line) => line.author === "tester")).toBe(true)
  }, 30_000)

  it("行数上限：只取前 N 行并标记 truncated", async () => {
    const { repo } = initRenamedRepo()

    const result = await createOps().blameFile(repo, "b.txt", 2)

    expect(result.lines.map((line) => line.lineNumber)).toEqual([1, 2])
    expect(result.truncated).toBe(true)
  }, 30_000)

  it("未纳入版本控制的文件明确报错", async () => {
    const { repo } = initRenamedRepo()

    await expect(createOps().blameFile(repo, "no-such-file.txt"))
      .rejects.toThrow(/no such path|不存在/)
  }, 30_000)

  it("空路径被拒绝", async () => {
    const { repo } = initRenamedRepo()

    await expect(createOps().listFileHistory(repo, "  ")).rejects.toThrow("文件路径不能为空")
    await expect(createOps().blameFile(repo, "")).rejects.toThrow("文件路径不能为空")
  }, 30_000)
})

describe("FileHistoryOps —— 历史提交的单文件补丁", () => {
  it("用该提交中的路径取补丁（改名后/改名前的提交都能对上）", async () => {
    const { repo, commits } = initRenamedRepo()

    const latest = await createOps().filePatch(repo, commits.edit, "b.txt")
    expect(latest.status).toBe("ok")
    expect(latest.text).toContain("+line1-changed")

    // 初始提交时文件还叫 a.txt：用旧路径才能取到补丁
    const initial = await createOps().filePatch(repo, commits.add, "a.txt")
    expect(initial.status).toBe("ok")
    expect(initial.text).toContain("+line1")
    expect(initial.text).toContain("a/a.txt")
  }, 30_000)

  it("路径与提交不匹配时返回空补丁", async () => {
    const { repo, commits } = initRenamedRepo()

    // 初始提交里没有 b.txt，用当前路径取不到改动
    await expect(createOps().filePatch(repo, commits.add, "b.txt"))
      .resolves.toEqual({ status: "empty", text: "" })
  }, 30_000)

  it("空 hash 被拒绝", async () => {
    const { repo } = initRenamedRepo()
    await expect(createOps().filePatch(repo, "  ", "b.txt")).rejects.toThrow("提交 hash 不能为空")
  }, 30_000)
})
