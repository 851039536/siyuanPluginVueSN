// 「按代码块暂存 / 取消暂存 / 丢弃」对**真实 git 仓库**的语义单测（F1）。
//
// 为什么必须用真实仓库：这三条路径的正确性全部由 `git apply --check` + 正/反向应用决定，
// 纯函数断言只能证明补丁文本长得对，证明不了「apply 到 index 后工作区不动」「反向应用只还原
// 选中的那一段」。故这里走完整链路：真实 diff → parsePatch → buildHunkPatch → WorktreeOps。
//
// ⚠️ 与 discardFiles.git.spec.ts 一样直连 WorktreeOps（siyuan 已由 vitest 别名指向垫片）。
import type { GitPushStorage } from "../types/storage"
import { execFileSync } from "node:child_process"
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
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest"
import { buildHunkPatch, buildSelectedPatch } from "../utils/hunkPatch"
import { parsePatch } from "../utils/patchModel"
import { GitExecutor } from "./GitExecutor"
import { WorktreeOps } from "./WorktreeOps"

const ISOLATED_ENV: NodeJS.ProcessEnv = (() => {
  const dir = mkdtempSync(join(tmpdir(), "gp-gitcfg-hunk-"))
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

// 子进程环境隔离写进本 worker（vitest 默认按文件隔离 worker，互不影响）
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

/** 40 行的原文：两处改动相隔足够远，git 会切成两个 hunk */
const BASE_TEXT: string = Array.from({ length: 40 }, (_, i) => `line-${i + 1}\n`).join("")

/** 把第 n 行（1 起）替换成给定内容 */
function withLine(text: string, lineNo: number, next: string): string {
  const lines = text.split("\n")
  lines[lineNo - 1] = next
  return lines.join("\n")
}

/** 取当前某个范围的单文件补丁（默认未暂存） */
function diffOf(repo: string, staged = false): string {
  return git(repo, ["diff", ...(staged ? ["--cached"] : []), "--", "a.txt"])
}

/** 从真实 diff 里取出第 index 个 hunk 的可应用补丁 */
function patchAt(diffText: string, index: number): string {
  const patches = parsePatch(diffText)
  expect(patches).toHaveLength(1)
  return buildHunkPatch(patches[0], index)
}

describe("按代码块暂存 / 取消暂存 / 丢弃", () => {
  let repo: string

  beforeAll(() => {
    repo = mkdtempSync(join(tmpdir(), "gp-hunk-spec-"))
    git(repo, ["init", "-q", "-b", "main"])
    git(repo, ["config", "user.email", "t@example.com"])
    git(repo, ["config", "user.name", "tester"])
    git(repo, ["config", "core.autocrlf", "false"])
    git(repo, ["config", "commit.gpgsign", "false"])
    writeFileSync(join(repo, "a.txt"), BASE_TEXT)
    git(repo, ["add", "."])
    git(repo, ["commit", "-q", "-m", "chore: init"])
  }, 30_000)

  afterAll(() => {
    try {
      rmSync(repo, {
        recursive: true,
        force: true,
      })
    } catch {
      /* 忽略 */
    }
  })

  beforeEach(() => {
    git(repo, ["reset", "-q", "HEAD"])
    git(repo, ["checkout", "--", "."])
    git(repo, ["clean", "-q", "-f", "-d"])
  }, 20_000)

  it("两个 hunk 只暂存其一：index 只含选中块，工作区两处改动都还在", async () => {
    writeFileSync(join(repo, "a.txt"), withLine(withLine(BASE_TEXT, 2, "line-2-edited"), 35, "line-35-edited"))

    const diff = diffOf(repo)
    const patches = parsePatch(diff)
    expect(patches[0].hunks).toHaveLength(2)

    await createOps().stageHunk(repo, patchAt(diff, 0))

    // 暂存区只有第一处改动；工作区两处都在（暂存不动工作区）
    const cached = diffOf(repo, true)
    expect(cached).toContain("line-2-edited")
    expect(cached).not.toContain("line-35-edited")
    const worktree = readFileSync(join(repo, "a.txt"), "utf8")
    expect(worktree).toContain("line-2-edited")
    expect(worktree).toContain("line-35-edited")
    // git 视角：MM（index 与工作区各有改动）
    expect(git(repo, ["status", "--porcelain"]).trim()).toBe("MM a.txt")
  })

  it("取消暂存单个 hunk：index 退回该块，改动回到工作区", async () => {
    writeFileSync(join(repo, "a.txt"), withLine(withLine(BASE_TEXT, 2, "line-2-edited"), 35, "line-35-edited"))
    await createOps().stageHunk(repo, patchAt(diffOf(repo), 0))

    const stagedDiff = diffOf(repo, true)
    await createOps().unstageHunk(repo, patchAt(stagedDiff, 0))

    expect(diffOf(repo, true)).toBe("")
    const worktree = readFileSync(join(repo, "a.txt"), "utf8")
    expect(worktree).toContain("line-2-edited")
    expect(worktree).toContain("line-35-edited")
  })

  it("丢弃未暂存的单个 hunk：只还原该块，index 不受影响", async () => {
    writeFileSync(join(repo, "a.txt"), withLine(withLine(BASE_TEXT, 2, "line-2-edited"), 35, "line-35-edited"))

    // 丢弃第二个 hunk（index 1）
    await createOps().discardHunk(repo, patchAt(diffOf(repo), 1))

    const worktree = readFileSync(join(repo, "a.txt"), "utf8")
    expect(worktree).toContain("line-2-edited")
    expect(worktree).not.toContain("line-35-edited")
    // 丢弃不碰 index：仍是一处未暂存改动
    expect(diffOf(repo, true)).toBe("")
  })

  it("补丁生成后文件被外部改写：整段拒绝，index 保持干净", async () => {
    writeFileSync(join(repo, "a.txt"), withLine(BASE_TEXT, 2, "line-2-edited"))
    const patch = patchAt(diffOf(repo), 0)

    // 外部改写：把整份文件换成完全不同的内容，原补丁的上下文已不存在
    writeFileSync(join(repo, "a.txt"), "totally\ndifferent\ncontent\n")

    await expect(createOps().stageHunk(repo, patch)).rejects.toThrow("代码块无法应用")
    expect(diffOf(repo, true)).toBe("")
  })

  it("只暂存选中的新增行：未选中的删除行降为上下文，原文保留在 index", async () => {
    writeFileSync(join(repo, "a.txt"), withLine(BASE_TEXT, 2, "line-2-edited"))
    const patches = parsePatch(diffOf(repo))
    const addLine = patches[0].hunks[0].lines.find((line) => line.kind === "add" && line.text === "line-2-edited")
    expect(addLine).toBeDefined()

    // 只选「+」行：`-line-2` 未选中 ⇒ 降级为上下文，等价于「只加不删」
    const patch = buildSelectedPatch(patches[0], new Set([addLine!.id]), new Set([0]))
    // 子集补丁无法通过工作区反向校验（工作区已删旧行），这正是 partial 跳过该校验的场景
    await createOps().stageHunk(repo, patch, { worktreeCheck: false })

    const staged = git(repo, ["show", ":a.txt"])
    expect(staged).toContain("line-2-edited")
    // 旧行仍在 index 里（删除没被暂存）
    expect(staged).toContain("line-2\n")
    // 工作区保持用户改后的样子
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toContain("line-2-edited")
  })
})
