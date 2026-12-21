// ProjectFsWatcher 集成单测：对**真实 git 仓库**断言 .git 文件监听确实能感知各类 git 操作。
//
// 为什么必须是真实 git + 真实 fs.watch（而非 mock）：
//   本模块的全部价值都建立在「git 操作会改写 .git 下文件、而 fs.watch 能收到事件」这一前提上。
//   该前提是**平台相关**的（Windows 的 fs.watch 语义与 inotify 不同，且对目录/文件的
//   监听能力有差异），mock 掉 fs 只能验证「我调用了 watch」，无法证明「事件真的会来」。
//   故此处用真仓库跑真操作，直接断言回调被触发。
//
// 覆盖重点：
//   ① commit 改 index + refs → 必须触发
//   ② commit 能合并成**一次**通知（防抖生效，否则一次提交会引发 3~5 轮重载）
//   ③ 切分支改 HEAD → 必须触发
//   ④ 纯工作区改动（未 add/commit）→ **不**触发（这是有意的边界，由轮询层覆盖）
//   ⑤ destroy 后不再触发（防止卸载后回调打到已销毁的宿主）
//   ⑥ fetch 改 refs/remotes → 必须触发，且变化路径只能分类为 pushStatus
//      （非递归监听 refs 收不到 refs/remotes/origin/main 这类深层文件变化，这正是 P1-1 的修复点）
import { execFileSync } from "node:child_process"
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  afterEach,
  describe,
  expect,
  it,
} from "vitest"
import { ProjectFsWatcher } from "./ProjectFsWatcher"
import { classifyWorkspacePath, supportsRecursiveWorkspaceWatch } from "./ProjectFsWatcher"
import { classifyGitDirChanges, hasGitConfigChange } from "./gitDirDomains"

/** 屏蔽开发者真实 git 配置的隔离环境（与本目录其它 *.git.spec.ts 同策略） */
const ISOLATED_ENV: NodeJS.ProcessEnv = (() => {
  const dir = mkdtempSync(join(tmpdir(), "gp-gitcfg-watch-"))
  const globalCfg = join(dir, "gitconfig")
  const systemCfg = join(dir, "gitsystemconfig")
  writeFileSync(globalCfg, "")
  writeFileSync(systemCfg, "")
  return {
    ...process.env,
    GIT_CONFIG_GLOBAL: globalCfg,
    GIT_CONFIG_SYSTEM: systemCfg,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "T",
    GIT_AUTHOR_EMAIL: "t@example.com",
    GIT_COMMITTER_NAME: "T",
    GIT_COMMITTER_EMAIL: "t@example.com",
    TZ: "UTC",
    LC_ALL: "C",
    LANG: "C",
  }
})()

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    env: ISOLATED_ENV,
  })
}

/** 创建含一次提交的临时仓库，返回其路径与 gitdir */
function makeRepo(): { path: string, gitDir: string } {
  const path = mkdtempSync(join(tmpdir(), "gp-watch-repo-"))
  git(path, ["init", "-q", "-b", "main"])
  writeFileSync(join(path, "a.txt"), "1\n")
  git(path, ["add", "-A"])
  git(path, ["commit", "-q", "-m", "init"])
  const gitDir = git(path, ["rev-parse", "--absolute-git-dir"]).trim()
  return { path, gitDir }
}

/** 等待条件成立（轮询断言，避免依赖固定 sleep 时长导致的偶发失败） */
async function waitFor(cond: () => boolean, timeoutMs = 5000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (cond()) return true
    await new Promise((r) => setTimeout(r, 50))
  }
  return cond()
}

describe("ProjectFsWatcher（真实 fs.watch + 真实 git）", () => {
  const repos: string[] = []
  const watchers: ProjectFsWatcher[] = []

  afterEach(() => {
    for (const w of watchers) w.destroy()
    watchers.length = 0
    for (const r of repos) {
      try { rmSync(r, { recursive: true, force: true }) } catch { /* 清理失败不掩盖断言结果 */ }
    }
    repos.length = 0
  })

  /** 建仓库 + 建监听，返回事件收集器（同时收集每次通知带上的变化路径） */
  function setup(projectId = "p1", debounceMs = 150) {
    const repo = makeRepo()
    repos.push(repo.path)
    const events: string[] = []
    const paths: string[] = []
    const watcher = new ProjectFsWatcher(debounceMs, (id, changed) => {
      events.push(id)
      paths.push(...changed)
    })
    watchers.push(watcher)
    const ok = watcher.watch(projectId, repo.gitDir)
    return {
      repo,
      events,
      paths,
      watcher,
      ok,
    }
  }

  it("能在真实仓库上建立监听（.git 下确实存在可监听目标）", () => {
    const { ok, watcher } = setup()
    expect(ok).toBe(true)
    expect(watcher.watchedCount).toBe(1)
  })

  it("commit 会被感知（改 index + refs）", async () => {
    const { repo, events } = setup()
    writeFileSync(join(repo.path, "b.txt"), "2\n")
    git(repo.path, ["add", "-A"])
    git(repo.path, ["commit", "-q", "-m", "second"])

    const fired = await waitFor(() => events.length > 0)
    expect(fired).toBe(true)
    expect(events[0]).toBe("p1")
  })

  it("一次 commit 合并为单次通知（防抖生效，不产生 3~5 轮重载）", async () => {
    const { repo, events } = setup("p2", 400)
    writeFileSync(join(repo.path, "c.txt"), "3\n")
    git(repo.path, ["add", "-A"])
    git(repo.path, ["commit", "-q", "-m", "third"])

    await waitFor(() => events.length > 0)
    // 等过防抖窗口，确认没有后续补发
    await new Promise((r) => setTimeout(r, 700))
    expect(events.length).toBe(1)
  })

  it("切分支会被感知（改 HEAD）", async () => {
    const { repo, events } = setup("p3")
    git(repo.path, ["checkout", "-q", "-b", "feature"])

    const fired = await waitFor(() => events.length > 0)
    expect(fired).toBe(true)
  })

  it("纯工作区改动不触发（有意边界：该场景由轮询层覆盖）", async () => {
    const { repo, events } = setup("p4", 150)
    // 只改文件，不 add / 不 commit —— 不写 .git 下任何文件
    writeFileSync(join(repo.path, "d.txt"), "4\n")

    await new Promise((r) => setTimeout(r, 800))
    expect(events.length).toBe(0)
  })

  it("destroy 后不再触发（防止卸载后回调打到已销毁宿主）", async () => {
    const { repo, events, watcher } = setup("p5", 100)
    watcher.destroy()
    writeFileSync(join(repo.path, "e.txt"), "5\n")
    git(repo.path, ["add", "-A"])
    git(repo.path, ["commit", "-q", "-m", "after-destroy"])

    await new Promise((r) => setTimeout(r, 700))
    expect(events.length).toBe(0)
    expect(watcher.watchedCount).toBe(0)
  })

  it("unwatch 单个项目后该项目不再触发", async () => {
    const { repo, events, watcher } = setup("p6", 100)
    watcher.unwatch("p6")
    expect(watcher.isWatching("p6")).toBe(false)

    writeFileSync(join(repo.path, "f.txt"), "6\n")
    git(repo.path, ["add", "-A"])
    git(repo.path, ["commit", "-q", "-m", "after-unwatch"])

    await new Promise((r) => setTimeout(r, 600))
    expect(events.length).toBe(0)
  })

  it("gitdir 不存在时返回 false（调用方据此降级到轮询层）", () => {
    const watcher = new ProjectFsWatcher(100, () => {})
    watchers.push(watcher)
    expect(watcher.watch("bad", join(tmpdir(), "definitely-not-a-gitdir-xyz"))).toBe(false)
    expect(watcher.watchedCount).toBe(0)
  })

  /**
   * P1-1 核心回归：fetch 必须被感知，且变化路径**只**能分类为 pushStatus。
   *
   * 旧实现的监听目标里没有 refs/remotes，且对目录是非递归监听（收不到
   * `refs/remotes/origin/main` 这种深层文件的变化），于是「fetch 之后 ahead/behind 不刷新」
   * 只能等 15~120s 轮询。这里用真实 fetch 锁住该链路。
   */
  it("fetch 被感知，且变化路径只分类为 pushStatus", async () => {
    // 注意顺序：`git remote add` 会写 .git/config，必须**在建立监听之前**完成，
    // 否则 config 的改动会和 fetch 事件混进同一个防抖窗口，掩盖「仅 fetch」的分类结论
    const repo = makeRepo()
    repos.push(repo.path)
    const peer = mkdtempSync(join(tmpdir(), "gp-watch-peer-"))
    repos.push(peer)
    git(peer, ["clone", "-q", repo.path, "."])
    writeFileSync(join(peer, "remote.txt"), "r\n")
    git(peer, ["add", "-A"])
    git(peer, ["commit", "-q", "-m", "remote-commit"])
    git(repo.path, ["remote", "add", "origin", peer])

    const events: string[] = []
    const paths: string[] = []
    const watcher = new ProjectFsWatcher(200, (id, changed) => {
      events.push(id)
      paths.push(...changed)
    })
    watchers.push(watcher)
    expect(watcher.watch("p9", repo.gitDir)).toBe(true)

    git(repo.path, ["fetch", "-q", "origin"])

    const fired = await waitFor(() => events.length > 0)
    expect(fired).toBe(true)
    // 必须看到远程跟踪引用的变化（不是只靠 FETCH_HEAD 兜底）
    expect(paths.some((p) => p.startsWith("refs/remotes/"))).toBe(true)

    const kinds = classifyGitDirChanges(paths)
    expect(kinds).toContain("pushStatus")
    // 关键：一次 fetch 不该让卡片重载日志/分支/stash（3 个进程/卡）
    expect(kinds).not.toContain("log")
    expect(kinds).not.toContain("branches")
    expect(kinds).not.toContain("stash")
  }, 60000)

  it("commit 的变化路径分类包含 log / branches / stash", async () => {
    const { repo, events, paths } = setup("p10", 200)
    writeFileSync(join(repo.path, "g.txt"), "7\n")
    git(repo.path, ["add", "-A"])
    git(repo.path, ["commit", "-q", "-m", "classified"])

    await waitFor(() => events.length > 0)
    const kinds = classifyGitDirChanges(paths)
    expect(kinds).toContain("log")
    expect(kinds).toContain("branches")
    expect(kinds).toContain("stash")
    expect(kinds).toContain("workingTree")
  }, 60000)

  it("新建分支被感知（refs/heads 下的新文件）", async () => {
    const { repo, events, paths } = setup("p11", 200)
    git(repo.path, ["branch", "brand-new"])

    const fired = await waitFor(() => events.length > 0)
    expect(fired).toBe(true)
    expect(paths.some((p) => p.startsWith("refs/heads/"))).toBe(true)
    expect(classifyGitDirChanges(paths)).toContain("branches")
  }, 60000)

  /**
   * 远程映射自愈的触发源：在终端/其它工具里 `git remote add` 只写 `.git/config`，
   * 监听必须能感知，否则卡片推送会一直是灰的（映射没落库 ⇒ hasAnyRemote=false）。
   */
  it("git remote add 被感知：变化路径含 config，且不会误标为 pushStatus", async () => {
    const { repo, events, paths } = setup("p12", 200)

    git(repo.path, ["remote", "add", "github", "git@github.com:o/r.git"])

    const fired = await waitFor(() => events.length > 0)
    expect(fired).toBe(true)
    expect(hasGitConfigChange(paths)).toBe(true)
    const kinds = classifyGitDirChanges(paths)
    expect(kinds).toContain("workingTree")
    expect(kinds).toContain("branches")
    // pushStatus 由 config 处理器在**重算映射之后**重查，不能在这里先按旧映射查一次
    expect(kinds).not.toContain("pushStatus")
  }, 60000)
})

const workspaceTimings = {
  quietMs: 60,
  highChurnQuietMs: 100,
  maxWaitMs: 250,
  minIntervalMs: 40,
}

/** 真实工作区根监听的集成测试；Linux 明确不在支持范围，不能靠抛错判定。 */
describe.skipIf(!supportsRecursiveWorkspaceWatch(process.platform))("ProjectFsWatcher 工作区根（真实 fs.watch）", () => {
  const roots: string[] = []
  const watchers: ProjectFsWatcher[] = []

  afterEach(() => {
    for (const watcher of watchers) watcher.destroy()
    watchers.length = 0
    for (const root of roots) {
      try { rmSync(root, { recursive: true, force: true }) } catch { /* 清理失败不掩盖断言 */ }
    }
    roots.length = 0
  })

  function makeRoot(prefix = "gp-ws-watch-"): string {
    const root = mkdtempSync(join(tmpdir(), prefix))
    roots.push(root)
    return root
  }

  function attach(root: string, onChange: (id: string, paths: string[], ws: boolean) => void): ProjectFsWatcher {
    const watcher = new ProjectFsWatcher(80, onChange, { timings: workspaceTimings })
    watchers.push(watcher)
    expect(watcher.watchWorkspace("p", root)).toBe(true)
    return watcher
  }

  it("编辑器保存已跟踪文件的内容会触发工作区信号", async () => {
    const root = makeRoot()
    const events: Array<{ paths: string[], ws: boolean }> = []
    attach(root, (_id, paths, ws) => events.push({ paths, ws }))
    writeFileSync(join(root, "tracked.txt"), "v1\n")

    expect(await waitFor(() => events.length > 0)).toBe(true)
    expect(events[0]).toEqual({ paths: [], ws: true })
  })

  it("一次连续保存的多个事件合并为一次通知", async () => {
    const root = makeRoot()
    const events: boolean[] = []
    attach(root, (_id, _paths, ws) => events.push(ws))
    for (let i = 0; i < 12; i++) writeFileSync(join(root, `save-${i}.txt`), `${i}\n`)

    expect(await waitFor(() => events.length > 0)).toBe(true)
    await new Promise((r) => setTimeout(r, 240))
    expect(events.length).toBe(1)
  })

  it("高频构建目录仍会上报（降级调度，不按名字丢弃已跟踪文件）", async () => {
    const root = makeRoot()
    mkdirSync(join(root, "dist"))
    const events: boolean[] = []
    attach(root, (_id, _paths, ws) => events.push(ws))
    writeFileSync(join(root, "dist", "tracked.js"), "export {}\n")

    expect(await waitFor(() => events.length > 0)).toBe(true)
    expect(events[0]).toBe(true)
  })

  it("当前仓库根下 .git 元数据由 GitDir 源负责，根监听不重复上报", async () => {
    const root = makeRoot()
    mkdirSync(join(root, ".git"))
    const events: boolean[] = []
    attach(root, (_id, _paths, ws) => events.push(ws))
    writeFileSync(join(root, ".git", "index"), "internal\n")

    await new Promise((r) => setTimeout(r, 320))
    expect(events.length).toBe(0)
  })

  it("destroy 后不再回调", async () => {
    const root = makeRoot()
    const events: boolean[] = []
    const watcher = attach(root, (_id, _paths, ws) => events.push(ws))
    watcher.destroy()
    writeFileSync(join(root, "after-destroy.txt"), "x\n")

    await new Promise((r) => setTimeout(r, 260))
    expect(events.length).toBe(0)
    expect(watcher.workspaceWatchedCount).toBe(0)
  })

  it("同一项目的 .git 与工作区事件合并到一个通知，并保留 Git 路径分类依据", async () => {
    const repo = makeRepo()
    roots.push(repo.path)
    const events: Array<{ paths: string[], ws: boolean }> = []
    const watcher = new ProjectFsWatcher(120, (_id, paths, ws) => events.push({ paths, ws }), {
      timings: workspaceTimings,
    })
    watchers.push(watcher)
    expect(watcher.watchWorkspace("p", repo.path)).toBe(true)
    expect(watcher.watch("p", repo.gitDir)).toBe(true)

    writeFileSync(join(repo.path, "a.txt"), "changed\n")
    git(repo.path, ["add", "a.txt"])

    expect(await waitFor(() => events.length > 0)).toBe(true)
    await new Promise((r) => setTimeout(r, 180))
    expect(events.length).toBe(1)
    expect(events[0].ws).toBe(true)
    expect(events[0].paths.some((p) => p === "index" || p.startsWith("index/"))).toBe(true)
  }, 30000)
})

describe("classifyWorkspacePath", () => {
  it("只忽略当前仓库根的 .git，不忽略嵌套仓库的工作树", () => {
    expect(classifyWorkspacePath(".git/index")).toBe("ignored")
    expect(classifyWorkspacePath(".GIT\\index")).toBe("ignored")
    expect(classifyWorkspacePath("sub/.git/HEAD")).toBe("changed")
    expect(classifyWorkspacePath("")).toBe("changed")
  })

  it("构建目录只作为高频线索，不会被静默丢弃", () => {
    expect(classifyWorkspacePath("node_modules/a/index.js")).toBe("high-churn")
    expect(classifyWorkspacePath("packages/app/dist/a.js")).toBe("high-churn")
    expect(classifyWorkspacePath("src/a.ts")).toBe("changed")
  })
})
