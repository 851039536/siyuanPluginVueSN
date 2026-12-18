// commitDiff.git.spec.ts — 提交审阅流的数据源（真实 git）
//
// 覆盖：整次提交变更集、失败可区分、上下文展开、规模概览、重命名路径键、
// 二进制 / 删除 / 根提交 / 缺失 hash，以及 merge 仍按「无文件」处理。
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
  beforeAll,
  describe,
  expect,
  it,
} from "vitest"
import { GitExecutor } from "./GitExecutor"
import { WorktreeOps } from "./WorktreeOps"

const ISOLATED_ENV: NodeJS.ProcessEnv = (() => {
  const dir = mkdtempSync(join(tmpdir(), "gp-gitcfg-commitdiff-"))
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

const tenLines = (changed = false): string => Array.from(
  { length: 10 },
  (_, i) => `line${i + 1}${changed && i === 7 ? "-changed" : ""}`,
).join("\n") + "\n"

const created: string[] = []

function createRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), "gp-commitdiff-spec-"))
  created.push(repo)
  git(repo, ["init", "-q", "-b", "main"])
  git(repo, ["config", "user.email", "t@example.com"])
  git(repo, ["config", "user.name", "tester"])
  git(repo, ["config", "core.autocrlf", "false"])
  git(repo, ["config", "commit.gpgsign", "false"])
  return repo
}

let repo = ""
let ops: WorktreeOps
const commits: Record<string, string> = {}

beforeAll(() => {
  repo = createRepo()
  writeFileSync(join(repo, "a.txt"), tenLines())
  writeFileSync(join(repo, "b.txt"), "delete me\n")
  writeFileSync(join(repo, "old name.txt"), "rename me\nline2\n")
  writeFileSync(join(repo, "bin.dat"), Buffer.from([0, 1, 2, 3, 0, 255]))
  git(repo, ["add", "-A"])
  git(repo, ["commit", "-q", "-m", "c1 root"])
  commits.root = git(repo, ["rev-parse", "HEAD"]).trim()

  writeFileSync(join(repo, "a.txt"), tenLines(true))
  git(repo, ["commit", "-qam", "c2 modify a"])
  commits.modify = git(repo, ["rev-parse", "HEAD"]).trim()

  git(repo, ["mv", "old name.txt", "新 名字.txt"])
  writeFileSync(join(repo, "新 名字.txt"), "rename me\nline2\nline3\n")
  git(repo, ["add", "-A"])
  git(repo, ["commit", "-q", "-m", "c3 rename"])
  commits.rename = git(repo, ["rev-parse", "HEAD"]).trim()

  git(repo, ["rm", "-q", "b.txt"])
  git(repo, ["commit", "-q", "-m", "c4 delete b"])
  commits.remove = git(repo, ["rev-parse", "HEAD"]).trim()

  ops = new WorktreeOps(new GitExecutor({} as GitPushStorage))
}, 120000)

afterAll(() => {
  for (const dir of created) {
    try { rmSync(dir, { recursive: true, force: true }) } catch { /* 清理失败不掩盖断言 */ }
  }
})

describe("提交审阅流数据源", () => {
  it("整次提交的补丁按文件路径切分（根提交同样可用）", async () => {
    const map = await ops.getCommitChangesetDiff(repo, commits.root)
    expect(map).not.toBeNull()
    expect(Object.keys(map ?? {}).sort()).toEqual(["a.txt", "b.txt", "bin.dat", "old name.txt"])
    expect(map?.["a.txt"]).toContain("+line1")
    expect(map?.["a.txt"]).toContain("+line10")
  })

  it("上下文展开：默认 3 行，可按档位重取更大上下文", async () => {
    const short = await ops.getCommitFilePatchResult(repo, commits.modify, "a.txt")
    const wide = await ops.getCommitFilePatchResult(repo, commits.modify, "a.txt", 8)
    expect(short.status).toBe("ok")
    expect(wide.status).toBe("ok")
    expect(short.text).toContain("@@ -5,6 +5,6 @@")
    expect(wide.text).toContain("@@ -1,10 +1,10 @@")
  })

  it("规模概览与整包取数一致，可供失败后按规模加载", async () => {
    const overview = await ops.getCommitChangesetOverview(repo, commits.root)
    expect(overview?.["a.txt"]).toEqual({ add: 10, del: 0, binary: false })
    expect(overview?.["bin.dat"]?.binary).toBe(true)
  })

  it("重命名提交：文件清单与补丁键都使用新路径，可定位到改名后的补丁", async () => {
    const files = await ops.getCommitFiles(repo, commits.rename)
    const renamed = files.find((f) => f.path === "新 名字.txt")
    expect(renamed).toMatchObject({ status: "renamed", oldPath: "old name.txt" })
    const map = await ops.getCommitChangesetDiff(repo, commits.rename)
    expect(map).not.toBeNull()
    expect(renamed && map?.[renamed.path]).toContain("rename from old name.txt")
    expect(renamed && map?.[renamed.path]).toContain("+line3")
    // 整包失败后按规模自动加载时，概览键也必须落到新路径
    const overview = await ops.getCommitChangesetOverview(repo, commits.rename)
    expect(overview?.["新 名字.txt"]).toBeDefined()
    const patch = await ops.getCommitFilePatchResult(repo, commits.rename, "新 名字.txt", 0, "old name.txt")
    expect(patch.status).toBe("ok")
    expect(patch.text).toContain("rename to 新 名字.txt")
  })

  it("删除提交：整包缺键时应由单文件补丁补上，且状态不是空差异", async () => {
    const files = await ops.getCommitFiles(repo, commits.remove)
    expect(files.map((f) => f.path)).toEqual(["b.txt"])
    const map = await ops.getCommitChangesetDiff(repo, commits.remove)
    expect(map).not.toBeNull()
    const inChangeset = map?.["b.txt"]
    const single = await ops.getCommitFilePatchResult(repo, commits.remove, "b.txt")
    const text = inChangeset || single.text
    expect(text).toContain("deleted file mode")
    expect(text).toContain("-delete me")
  })

  it("二进制 / 缺失 hash：状态可区分；整包与概览失败返回 null", async () => {
    const missing = "f".repeat(40)
    expect(await ops.getCommitChangesetDiff(repo, missing)).toBeNull()
    expect(await ops.getCommitChangesetOverview(repo, missing)).toBeNull()
    const rootBin = await ops.getCommitFilePatchResult(repo, commits.root, "bin.dat")
    expect(rootBin.status).toBe("binary")

    const files = await ops.getCommitFiles(repo, missing)
    expect(files).toEqual([])
  })

  it("合并提交仍不产文件清单（不做合并补丁 / 不选父提交）", async () => {
    const base = git(repo, ["rev-parse", "HEAD"]).trim()
    git(repo, ["checkout", "-q", "-b", "feature"])
    writeFileSync(join(repo, "feature.txt"), "feature\n")
    git(repo, ["add", "feature.txt"])
    git(repo, ["commit", "-q", "-m", "feature side"])
    git(repo, ["checkout", "-q", "main"])
    writeFileSync(join(repo, "main.txt"), "main\n")
    git(repo, ["add", "main.txt"])
    git(repo, ["commit", "-q", "-m", "main side"])
    git(repo, ["merge", "--no-ff", "-q", "feature", "-m", "merge feature"])
    const mergeHash = git(repo, ["rev-parse", "HEAD"]).trim()
    expect(mergeHash).not.toBe(base)
    expect(await ops.getCommitFiles(repo, mergeHash)).toEqual([])
  })
})
