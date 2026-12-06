// 交互式变基对**真实 git 仓库**的语义单测。
//
// 只有在真 git 上才能验证：
//   · reword / squash / fixup 是否按 todo 语义重建（提交条数、消息、tree）；
//   · 重排与 drop 是否需要重放补丁（最终 tree 是否与手工预期一致）；
//   · drop 真正删除改动后，工作区是否被同步（不残留成未提交变更）；
//   · 脏工作区 / 合并中 / 根提交是否被守卫拦住。
import type { GitPushStorage } from "../types/storage"
import { execFileSync } from "node:child_process"
import {
  existsSync,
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
import { RebaseOps } from "./RebaseOps"
import { WorktreeOps } from "./WorktreeOps"

const ISOLATED_ENV: NodeJS.ProcessEnv = (() => {
  const dir = mkdtempSync(join(tmpdir(), "gp-gitcfg-rebase-"))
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

function createOps(): RebaseOps {
  const executor = new GitExecutor({} as GitPushStorage)
  return new RebaseOps(executor, new WorktreeOps(executor))
}

const created: string[] = []

function initRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), "gp-rebase-spec-"))
  created.push(repo)
  git(repo, ["init", "-q", "-b", "main"])
  git(repo, ["config", "user.email", "t@example.com"])
  git(repo, ["config", "user.name", "tester"])
  git(repo, ["config", "core.autocrlf", "false"])
  git(repo, ["config", "commit.gpgsign", "false"])
  return repo
}

function commit(repo: string, file: string, content: string, message: string): string {
  writeFileSync(join(repo, file), content)
  git(repo, ["add", file])
  git(repo, ["commit", "-q", "-m", message])
  return git(repo, ["rev-parse", "HEAD"]).trim()
}

/** 区间外的基准提交：交互式变基不支持根提交，所有用例都需要一个可用的 base */
function baseCommit(repo: string): string {
  return commit(repo, "base.txt", "base\n", "chore: base")
}

function subjects(repo: string): string[] {
  return git(repo, ["log", "--format=%s"]).trim().split("\n")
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

describe("RebaseOps —— 交互式变基", () => {
  it("reword 中间提交：只改消息，条数与内容不变", async () => {
    const repo = initRepo()
    baseCommit(repo)
    const c1 = commit(repo, "a.txt", "one\n", "chore: c1")
    const c2 = commit(repo, "a.txt", "two\n", "feat: c2")
    const c3 = commit(repo, "b.txt", "bee\n", "feat: c3")
    const oldTree = git(repo, ["rev-parse", "HEAD^{tree}"]).trim()

    await createOps().run(repo, c1, [
      { hash: c1, action: "pick" },
      { hash: c2, action: "reword", message: "feat: c2 rewritten" },
      { hash: c3, action: "pick" },
    ])

    expect(git(repo, ["rev-list", "--count", "HEAD"]).trim()).toBe("4")
    expect(subjects(repo)).toEqual(["feat: c3", "feat: c2 rewritten", "chore: c1", "chore: base"])
    // 内容（tree）不变：reword 不重算文件
    expect(git(repo, ["rev-parse", "HEAD^{tree}"]).trim()).toBe(oldTree)
    expect(git(repo, ["show", "HEAD:a.txt"])).toBe("two\n")
  }, 30_000)

  it("squash：合并到上一条并保留两条消息，提交条数减少", async () => {
    const repo = initRepo()
    baseCommit(repo)
    const c1 = commit(repo, "a.txt", "one\n", "chore: c1")
    const c2 = commit(repo, "b.txt", "bee\n", "feat: c2")
    const c3 = commit(repo, "a.txt", "two\n", "feat: c3")
    const oldTree = git(repo, ["rev-parse", "HEAD^{tree}"]).trim()

    await createOps().run(repo, c1, [
      { hash: c1, action: "pick" },
      { hash: c2, action: "squash" },
      { hash: c3, action: "pick" },
    ])

    expect(git(repo, ["rev-list", "--count", "HEAD"]).trim()).toBe("3")
    expect(git(repo, ["log", "-1", "--format=%B", "HEAD~1"])).toContain("chore: c1")
    expect(git(repo, ["log", "-1", "--format=%B", "HEAD~1"])).toContain("feat: c2")
    expect(git(repo, ["rev-parse", "HEAD^{tree}"]).trim()).toBe(oldTree)
  }, 30_000)

  it("fixup：合并提交但保留上一条消息", async () => {
    const repo = initRepo()
    baseCommit(repo)
    const c1 = commit(repo, "a.txt", "one\n", "chore: c1")
    const c2 = commit(repo, "b.txt", "bee\n", "feat: c2")

    await createOps().run(repo, c1, [
      { hash: c1, action: "pick" },
      { hash: c2, action: "fixup" },
    ])

    expect(git(repo, ["rev-list", "--count", "HEAD"]).trim()).toBe("2")
    expect(git(repo, ["log", "-1", "--format=%B"]).trim()).toBe("chore: c1")
  }, 30_000)

  it("drop 中间提交：真正丢弃其改动，并同步工作区", async () => {
    const repo = initRepo()
    baseCommit(repo)
    const c1 = commit(repo, "a.txt", "one\n", "chore: c1")
    const c2 = commit(repo, "b.txt", "bee\n", "feat: add b")
    const c3 = commit(repo, "a.txt", "two\n", "feat: c3")

    await createOps().run(repo, c1, [
      { hash: c1, action: "pick" },
      { hash: c2, action: "drop" },
      { hash: c3, action: "pick" },
    ])

    expect(git(repo, ["rev-list", "--count", "HEAD"]).trim()).toBe("3")
    expect(subjects(repo)).toEqual(["feat: c3", "chore: c1", "chore: base"])
    expect(git(repo, ["ls-tree", "--name-only", "HEAD"]).split("\n")).not.toContain("b.txt")
    // 工作区已同步：被丢弃提交新增的文件不应残留
    expect(existsSync(join(repo, "b.txt"))).toBe(false)
    expect(git(repo, ["status", "--porcelain"]).trim()).toBe("")
    expect(git(repo, ["show", "HEAD:a.txt"])).toBe("two\n")
  }, 30_000)

  it("重排相邻提交：补丁按新顺序重放，最终 tree 与原来一致", async () => {
    const repo = initRepo()
    baseCommit(repo)
    const c1 = commit(repo, "a.txt", "one\n", "chore: c1")
    const c2 = commit(repo, "b.txt", "bee\n", "feat: add b")
    const c3 = commit(repo, "a.txt", "two\n", "feat: c3")
    const oldTree = git(repo, ["rev-parse", "HEAD^{tree}"]).trim()

    // 新顺序：c1 → c3 → c2（把"新增 b"挪到最后）
    await createOps().run(repo, c1, [
      { hash: c1, action: "pick" },
      { hash: c3, action: "pick" },
      { hash: c2, action: "pick" },
    ])

    expect(subjects(repo)).toEqual(["feat: add b", "feat: c3", "chore: c1", "chore: base"])
    expect(git(repo, ["rev-parse", "HEAD^{tree}"]).trim()).toBe(oldTree)
    expect(git(repo, ["show", "HEAD:a.txt"])).toBe("two\n")
  }, 30_000)

  it("脏工作区拒绝变基（避免 reset 覆盖未提交内容）", async () => {
    const repo = initRepo()
    baseCommit(repo)
    const c1 = commit(repo, "a.txt", "one\n", "chore: c1")
    commit(repo, "b.txt", "bee\n", "feat: c2")
    writeFileSync(join(repo, "a.txt"), "dirty\n")

    await expect(createOps().run(repo, c1, [
      { hash: c1, action: "pick" },
      { hash: git(repo, ["rev-parse", "HEAD"]).trim(), action: "pick" },
    ])).rejects.toThrow("工作区有未提交的变更")
  }, 30_000)

  it("合并进行中拒绝变基", async () => {
    const repo = initRepo()
    baseCommit(repo)
    const c1 = commit(repo, "a.txt", "one\n", "chore: c1")
    const c2 = commit(repo, "b.txt", "bee\n", "feat: c2")
    writeFileSync(join(repo, ".git", "MERGE_HEAD"), `${c1}\n`)

    await expect(createOps().run(repo, c1, [
      { hash: c1, action: "pick" },
      { hash: c2, action: "pick" },
    ])).rejects.toThrow("合并")
  }, 30_000)

  it("根提交拒绝变基", async () => {
    const repo = initRepo()
    const c1 = commit(repo, "a.txt", "one\n", "chore: c1")

    await expect(createOps().run(repo, c1, [
      { hash: c1, action: "pick" },
    ])).rejects.toThrow("根提交")
  }, 30_000)

  it("选择集合与区间不一致时拒绝（防弹窗数据过期）", async () => {
    const repo = initRepo()
    baseCommit(repo)
    const c1 = commit(repo, "a.txt", "one\n", "chore: c1")
    commit(repo, "b.txt", "bee\n", "feat: c2")

    await expect(createOps().run(repo, c1, [
      { hash: c1, action: "pick" },
    ])).rejects.toThrow("不一致")
  }, 30_000)
})
