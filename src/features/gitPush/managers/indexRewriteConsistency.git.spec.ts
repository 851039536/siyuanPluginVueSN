// 索引一致性红线（真实 git）：历史改写后，索引必须与直接跑 `git log` 逐字段等价
//
// 背景（AGENTS 硬性约定 7）：索引只做「追加」，「命中已索引 hash 即停」的增量策略在
// amend / rebase / reset / drop 这类**历史改写**之后会把旧提交永久留在段里，
// `getLog` 又整段返回 —— 报告里同一改动出现两条、作者排行与增删行虚高，
// 且只有手动「重建索引」才消失。
//
// 本文件分两层，共 7 条用例：
//   ① 兜底层（4 条）：WorktreeOps 改历史 / 终端改历史后**重新加载**，断言索引 ≡ 当前分支的
//      `git log --numstat`。覆盖应用内 amend、终端 amend、终端 reset、正常前进（不应重建）。
//      这层验证的是 IndexedCommitLogOps 的「祖先兜底」——即使 manager 层一个失效调用都没有，
//      它也会靠这层把结果纠回来。
//   ② 主动失效层（3 条，第二个 describe）：直接驱动 GitPushManager 的真实入口
//      （rewriteCommitMessage / dropCommit / resetTo），断言**操作成功后索引立刻为空**，
//      不等下一次扫描兜底。删掉任一处 `invalidateCommitIndexAfterRewrite` 调用，对应用例立即变红。
import type { NumstatCommit } from "../reportMetrics"
import type { GitProject, GitPushStorage } from "../types/storage"
import type { Plugin } from "siyuan"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { parseNumstatBlocks } from "../reportMetrics"
import { DEFAULT_INDEX_META } from "../types/indexCache"
import { GitPushManager } from "../GitPushManager"
import { CommitIndex } from "./CommitIndex"
import { GitExecutor } from "./GitExecutor"
import { loadIndexedCommitLog } from "./IndexedCommitLogOps"
import { MemoryIndexIO } from "./memoryIndexIo.testutil"
import { ReportOps } from "./ReportOps"
import { WorktreeOps } from "./WorktreeOps"

/** 隔离全局/系统 git 配置，结果不随开发机变化（与 incrementalScan.git.spec.ts 同策略） */
const ISOLATED_ENV: NodeJS.ProcessEnv = (() => {
  const dir = mkdtempSync(join(tmpdir(), "gp-gitcfg-indexrewrite-"))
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

// GitExecutor 用 `...process.env` 构造子进程环境，故必须改到 process.env 上才生效
process.env.GIT_CONFIG_GLOBAL = ISOLATED_ENV.GIT_CONFIG_GLOBAL
process.env.GIT_CONFIG_SYSTEM = ISOLATED_ENV.GIT_CONFIG_SYSTEM
process.env.GIT_CONFIG_NOSYSTEM = "1"

/** 执行 git 并返回原始输出（不 trim：`\x1e` 分隔的日志首字符有意义） */
function gitRaw(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    env: ISOLATED_ENV,
  })
}

function git(cwd: string, args: string[]): string {
  return gitRaw(cwd, args).trim()
}

/** 当前分支的权威结果：`git log --numstat` 全量，转成「旧 → 新」的升序（与索引一致） */
function gitLogCommits(cwd: string): NumstatCommit[] {
  const raw = gitRaw(cwd, [
    "log", "--numstat", "--no-renames",
    "--pretty=format:%x1e%h%x1f%an%x1f%aI%x1f%s",
  ])
  return parseNumstatBlocks(raw).reverse()
}

/** 归一化比较用：索引只存这几个字段（message 已被 foldMessage 折叠） */
function normalize(commits: NumstatCommit[]) {
  return commits.map((c) => ({
    hash: c.hash,
    author: c.author,
    date: c.date,
    message: c.message,
    files: c.files.map((f) => ({ path: f.path, added: f.added, deleted: f.deleted })),
  }))
}

// 两个 describe 共用的临时仓库根与执行器（git 场景都需要真实进程）
let root = ""
const executor = new GitExecutor({} as GitPushStorage)
const worktree = new WorktreeOps(executor)
let repoSeq = 0

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "gp-indexrewrite-"))
}, 60_000)

afterAll(() => {
  try {
    rmSync(root, { recursive: true, force: true })
  } catch {
    /* 清理失败不掩盖断言 */
  }
})

/** 建一个带 3 条线性提交的临时仓库 */
function makeRepo(): string {
  const repo = join(root, `repo-${++repoSeq}`)
  execFileSync("git", ["init", "-q", "-b", "main", repo], {
    encoding: "utf8",
    windowsHide: true,
    env: ISOLATED_ENV,
  })
  git(repo, ["config", "user.email", "t@example.com"])
  git(repo, ["config", "user.name", "tester"])
  git(repo, ["config", "core.autocrlf", "false"])
  for (const n of [1, 2, 3]) {
    writeFileSync(join(repo, `f${n}.txt`), `line ${n}\n`)
    git(repo, ["add", "."])
    git(repo, ["commit", "-q", "-m", `feat: 提交 ${n}`])
  }
  return repo
}

describe("历史改写后索引仍与 git log 等价", () => {
  /** 每个用例一份全新索引，避免互相污染 */
  function makeHarness(repo: string) {
    const index = new CommitIndex(new MemoryIndexIO(), { ...DEFAULT_INDEX_META, projects: [] })
    const project = {
      id: "p1",
      name: "repo",
      path: repo,
      categoryId: "",
      addedAt: Date.now(),
    } as never
    const load = () => loadIndexedCommitLog(project, {}, {
      getIndex: async () => index,
      reportOps: new ReportOps(executor),
      getIndexMaxCommits: async () => 100_000,
      persistIndexMeta: async () => {},
      logIndexCall: () => {},
    })
    return { load, index }
  }

  it("兜底路径：应用内 amend（HEAD）后重扫，索引不得残留旧提交", async () => {
    // 本用例走 WorktreeOps + 再次 load，验证的是 IndexedCommitLogOps 的「祖先兜底」；
    // manager 层主动失效（invalidateCommitIndexAfterRewrite）的回归保护见文件末尾那个 describe。
    const repo = makeRepo()
    const harness = makeHarness(repo)
    await harness.load()

    const head = git(repo, ["rev-parse", "HEAD"])
    await worktree.rewriteCommitMessage(repo, head, "fix: 改写后的标题")

    const result = await harness.load()
    expect(normalize(result.commits)).toEqual(normalize(gitLogCommits(repo)))
  }, 120_000)

  it("外部终端 amend 后，索引不得残留旧提交", async () => {
    const repo = makeRepo()
    const harness = makeHarness(repo)
    await harness.load()

    // 模拟用户在自己的终端里改写 HEAD（应用完全不知情）
    git(repo, ["commit", "--amend", "-q", "-m", "fix: 终端改写"])

    const result = await harness.load()
    expect(normalize(result.commits)).toEqual(normalize(gitLogCommits(repo)))
  }, 120_000)

  it("外部 reset 回退到祖先提交后，索引不得残留被丢弃的提交", async () => {
    const repo = makeRepo()
    const harness = makeHarness(repo)
    await harness.load()

    git(repo, ["reset", "--hard", "-q", "HEAD~1"])

    const result = await harness.load()
    expect(normalize(result.commits)).toEqual(normalize(gitLogCommits(repo)))
  }, 120_000)

  it("正常前进的历史仍走增量追加，且与 git log 等价", async () => {
    const repo = makeRepo()
    const harness = makeHarness(repo)
    await harness.load()

    writeFileSync(join(repo, "f4.txt"), "line 4\n")
    git(repo, ["add", "."])
    git(repo, ["commit", "-q", "-m", "feat: 提交 4"])

    const result = await harness.load()
    expect(normalize(result.commits)).toEqual(normalize(gitLogCommits(repo)))
    // 前进历史不该被当成改写重建（否则大仓库每次刷新都要全量重扫）
    expect(result.source).toBe("incremental")
  }, 120_000)
})

// ── 主动失效层（manager）的回归保护 ──────────────────────────────────────
//
// 上面 4 条用例都走「WorktreeOps 改历史 + 再次 load」，验证的是 IndexedCommitLogOps
// 的祖先兜底：即使把 GitPushManager 里 5 个 `invalidateCommitIndexAfterRewrite` 调用点
// 全删掉，它们依旧全绿（质量用判定性实验证实过）。
//
// 下面 3 条直接驱动 GitPushManager 的真实入口（amend / drop / reset），断言
// **操作成功后索引立刻为空**，不等下一次扫描来兜底 —— 这才是「集中失效」的回归保护：
// 删掉对应入口那行调用，对应用例立即变红。
describe("历史改写成功后索引立即作废（主动失效）", () => {
  const PROJECT_ID = "p1"

  // Node 环境没有 appPaths：resetTo 里的「写操作日志初始化」必然失败并告警一次，
  // 这是预期的降级（日志不可用不影响重置与索引失效），屏蔽它免得真失败被噪音淹没。
  let warnSpy: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
  })
  afterEach(() => {
    warnSpy.mockRestore()
  })

  /**
   * 最小 Plugin 存储后端：loadData/saveData 落进内存 Map（同 GitPushManager.removeProject.spec）。
   *
   * 插件侧与桌面端的**结构差异**：插件侧 GitPushManager 构造函数会 `registerTabModel()` →
   * `plugin.addTab(...)` 注册独立页签（桌面端没有页签宿主，不调它），故这里补一个空实现；
   * 页签回调只有用户真正打开页签时才会执行，单测里不会触发。
   * `name` 供 BackupOps 懒加载备份目录时拼路径，给个固定值避免出现 undefined。
   */
  function makePlugin(seed: Record<string, unknown> = {}) {
    const data = new Map<string, unknown>(Object.entries(seed))
    return {
      name: "gp-test",
      addTab: () => {},
      loadData: async (key: string) => (data.has(key) ? structuredClone(data.get(key)) : null),
      saveData: async (key: string, value: unknown) => {
        data.set(key, structuredClone(value))
        return true
      },
    } as unknown as Plugin
  }

  function makeProject(repo: string): GitProject {
    return { id: PROJECT_ID, name: PROJECT_ID, path: repo, categoryId: "", addedAt: 1000 }
  }

  /**
   * 构造 manager 并注入内存索引。
   * Node 单测环境没有 appPaths，`getIndex()` 本来只会返回 null（也就不会失效任何东西）；
   * 这里替换的是「索引从哪来」这一个依赖，不触碰被测的失效逻辑本身。
   */
  function makeManager(repo: string, index: CommitIndex): GitPushManager {
    const manager = new GitPushManager(makePlugin({ "git-push-projects": [makeProject(repo)] }))
    manager.getIndex = async () => index
    return manager
  }

  /** 先把索引填成 3 条提交，并确认非空（否则「清空」断言会假绿） */
  async function primeIndex(repo: string, index: CommitIndex): Promise<void> {
    await loadIndexedCommitLog(makeProject(repo), {}, {
      getIndex: async () => index,
      reportOps: new ReportOps(executor),
      getIndexMaxCommits: async () => 100_000,
      persistIndexMeta: async () => {},
      logIndexCall: () => {},
    })
    expect(index.getLog(PROJECT_ID)).toHaveLength(3)
  }

  /** 索引已作废：报告读的 getLog 为空，旧 hash 也不该再被当成「已索引」 */
  function expectIndexCleared(index: CommitIndex): void {
    expect(index.getLog(PROJECT_ID)).toHaveLength(0)
    expect(index.getKnownHashes(PROJECT_ID).size).toBe(0)
  }

  it("rewriteCommitMessage（应用内 amend）成功后索引立即作废", async () => {
    const repo = makeRepo()
    const index = new CommitIndex(new MemoryIndexIO(), { ...DEFAULT_INDEX_META, projects: [] })
    await primeIndex(repo, index)
    const manager = makeManager(repo, index)
    try {
      const head = git(repo, ["rev-parse", "HEAD"])
      await manager.rewriteCommitMessage(repo, head, "fix: 改写后的标题")
      expectIndexCleared(index)
    } finally {
      manager.destroy()
    }
  }, 120_000)

  it("dropCommit（应用内删除历史提交）成功后索引立即作废", async () => {
    const repo = makeRepo()
    const index = new CommitIndex(new MemoryIndexIO(), { ...DEFAULT_INDEX_META, projects: [] })
    await primeIndex(repo, index)
    const manager = makeManager(repo, index)
    try {
      const target = git(repo, ["rev-parse", "HEAD~1"])
      await manager.dropCommit(repo, target)
      expectIndexCleared(index)
    } finally {
      manager.destroy()
    }
  }, 120_000)

  it("resetTo（应用内 reset --soft）成功后索引立即作废", async () => {
    const repo = makeRepo()
    const index = new CommitIndex(new MemoryIndexIO(), { ...DEFAULT_INDEX_META, projects: [] })
    await primeIndex(repo, index)
    const manager = makeManager(repo, index)
    try {
      // soft：不动工作区、不触发 bundle 备份（备份目录依赖 appPaths，Node 环境不可用）；
      // 与 hard 一样会移动 HEAD，走的是同一个 resetTo 入口与同一行失效调用
      await manager.resetTo(repo, "soft", "HEAD~1")
      expectIndexCleared(index)
    } finally {
      manager.destroy()
    }
  }, 120_000)
})
