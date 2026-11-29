// 批量丢弃（全部 / 选中）对**真实 git 仓库**的语义单测。
//
// 为什么必须用真实仓库：`discardFiles` 的正确性完全建立在三条 git 命令的分组顺序上
// （reset → checkout → clean），任何一条顺序错、或把「新增文件」误分到 checkout 组，
// 都会表现为「批量丢弃整批失败」或「暂存内容被原样写回工作区」。纯函数断言测不出这些。
//
// ⚠️ 本目录其它 .git.spec.ts 刻意绕开 WorktreeOps（怕拉起插件依赖）；这里必须直连，
//    因为它要验证的正是 WorktreeOps.discardFiles 的命令编排。siyuan 已在 vitest 别名里
//    指向 host/siyuanShim，Node 环境可加载。
import type { DiscardTarget, GitPushStorage } from "../types/storage"
import { execFileSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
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
import { GitExecutor } from "./GitExecutor"
import { WorktreeOps } from "./WorktreeOps"

const ISOLATED_ENV: NodeJS.ProcessEnv = (() => {
  const dir = mkdtempSync(join(tmpdir(), "gp-gitcfg-discard-"))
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

// GitExecutor 不覆盖子进程环境（无账号解析器时直接继承 process.env），
// 故把隔离配置写进本 worker 进程，测试之间不会互相影响（vitest 默认按文件隔离 worker）。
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

/** 构造生产同款 WorktreeOps（GitExecutor 只在 execGit 内部用 storage 之外的状态） */
function createOps(): WorktreeOps {
  return new WorktreeOps(new GitExecutor({} as GitPushStorage))
}

describe("批量丢弃语义", () => {
  let repo: string

  beforeAll(() => {
    repo = mkdtempSync(join(tmpdir(), "gp-discard-spec-"))
    git(repo, ["init", "-q", "-b", "main"])
    git(repo, ["config", "user.email", "t@example.com"])
    git(repo, ["config", "user.name", "tester"])
    git(repo, ["config", "core.autocrlf", "false"])
    git(repo, ["config", "commit.gpgsign", "false"])
    writeFileSync(join(repo, "a.txt"), "one\n")
    mkdirSync(join(repo, "sub"), { recursive: true })
    writeFileSync(join(repo, "sub", "b.txt"), "two\n")
    git(repo, ["add", "."])
    git(repo, ["commit", "-q", "-m", "chore: init"])
    // 显式放宽建仓超时：全量 `pnpm test` 会并发拉起 50+ 个 worker，每个都 spawn git，
    // 默认 10s 的 hook 超时在 Windows + 杀软扫描下会偶发超时（同目录另外两个 .git.spec 已有此现象）。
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

  /** 每个用例都从干净工作区开始：清掉未跟踪文件、还原已跟踪改动（同样放宽超时，理由见上） */
  beforeEach(() => {
    git(repo, ["reset", "-q", "HEAD"])
    git(repo, ["checkout", "--", "."])
    git(repo, ["clean", "-q", "-f", "-d"])
  }, 20_000)

  it("混合批次（已暂存修改 / 未暂存修改 / 已暂存新增 / 未跟踪）一次清空", async () => {
    writeFileSync(join(repo, "a.txt"), "staged-change\n")
    git(repo, ["add", "a.txt"])
    writeFileSync(join(repo, "sub", "b.txt"), "unstaged-change\n")
    writeFileSync(join(repo, "c.txt"), "added\n")
    git(repo, ["add", "c.txt"])
    writeFileSync(join(repo, "d.txt"), "untracked\n")

    const targets: DiscardTarget[] = [
      { path: "a.txt", status: "modified", staged: true },
      { path: "sub/b.txt", status: "modified", staged: false },
      { path: "c.txt", status: "added", staged: true },
      { path: "d.txt", status: "untracked", staged: false },
    ]

    await createOps().discardFiles(repo, targets)

    // 工作区必须完全干净：任何残留都说明某条分组命令没覆盖到
    expect(git(repo, ["status", "--porcelain"]).trim()).toBe("")
    // 已跟踪文件回到 HEAD 内容（不是暂存区内容——这正是 reset 必须先于 checkout 的原因）
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("one\n")
    expect(readFileSync(join(repo, "sub", "b.txt"), "utf8")).toBe("two\n")
    // 新增 / 未跟踪文件被从磁盘删除
    expect(existsSync(join(repo, "c.txt"))).toBe(false)
    expect(existsSync(join(repo, "d.txt"))).toBe(false)
  })

  it("只丢选中项：未选中的改动原样保留", async () => {
    writeFileSync(join(repo, "a.txt"), "keep-me\n")
    writeFileSync(join(repo, "sub", "b.txt"), "discard-me\n")

    await createOps().discardFiles(repo, [
      { path: "sub/b.txt", status: "modified", staged: false },
    ])

    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("keep-me\n")
    expect(readFileSync(join(repo, "sub", "b.txt"), "utf8")).toBe("two\n")
    expect(git(repo, ["status", "--porcelain"]).trim()).toBe("M a.txt")
  })

  it("整目录未跟踪：clean -d 一并删除", async () => {
    mkdirSync(join(repo, "newdir", "nested"), { recursive: true })
    writeFileSync(join(repo, "newdir", "x.txt"), "x\n")
    writeFileSync(join(repo, "newdir", "nested", "y.txt"), "y\n")

    await createOps().discardFiles(repo, [
      { path: "newdir", status: "untracked", staged: false },
    ])

    expect(existsSync(join(repo, "newdir"))).toBe(false)
    expect(git(repo, ["status", "--porcelain"]).trim()).toBe("")
  })

  it("含冲突文件时整批拒绝，且不产生任何变更", async () => {
    writeFileSync(join(repo, "a.txt"), "should-survive\n")

    await expect(createOps().discardFiles(repo, [
      { path: "a.txt", status: "modified", staged: false },
      { path: "conflicted.txt", status: "unmerged", staged: false },
    ])).rejects.toThrow(/冲突/)

    // 前置校验必须在任何写操作之前：a.txt 的改动不能被顺手丢掉
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("should-survive\n")
  })
})
