// 多远程落后同步（真实 git）：fetch 可以重叠，工作区 merge 必须串行。
import type { GitPushStorage, GitProject } from "../types/storage"
import type { ProjectStore } from "./ProjectStore"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { GitExecutor } from "./GitExecutor"
import { ProjectWriteLock } from "./ProjectWriteLock"
import { SmartPullOps } from "./SmartPullOps"

const ISOLATED_ENV: NodeJS.ProcessEnv = (() => {
  const dir = mkdtempSync(join(tmpdir(), "gp-gitcfg-pullbehind-"))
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
  }).trim()
}

function configure(cwd: string): void {
  git(cwd, ["config", "user.email", "test@test"])
  git(cwd, ["config", "user.name", "test"])
}

function commitFile(cwd: string, file: string, content: string, message: string): void {
  writeFileSync(join(cwd, file), content)
  git(cwd, ["add", "-A"])
  git(cwd, ["commit", "-qm", message])
}

describe("多远程落后同步（真实 git）", { timeout: 120_000 }, () => {
  let root = ""
  let local = ""
  let ops: SmartPullOps
  let executor: GitExecutor
  let activeFetch = 0
  let maxFetch = 0
  let activeMerge = 0
  let maxMerge = 0

  const project = {
    id: "p1",
    name: "multi-behind",
    get path() { return local },
    githubRemote: "origin",
    giteeRemote: "upstream",
  } as unknown as GitProject

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "gp-pull-behind-"))
    const origin = join(root, "origin.git")
    const upstream = join(root, "upstream.git")
    local = join(root, "local")
    const peer = join(root, "peer")

    git(root, ["init", "-q", "--bare", "-b", "main", origin])
    git(root, ["init", "-q", "--bare", "-b", "main", upstream])
    git(root, ["clone", "-q", origin, local])
    configure(local)
    commitFile(local, "base.txt", "1", "base")
    git(local, ["push", "-q", "-u", "origin", "main"])
    git(local, ["remote", "add", "upstream", upstream])
    git(local, ["push", "-q", "upstream", "main"])

    git(root, ["clone", "-q", origin, peer])
    configure(peer)
    git(peer, ["remote", "add", "upstream", upstream])
    commitFile(peer, "a.txt", "a", "remote a")
    git(peer, ["push", "-q", "origin", "main"])
    git(peer, ["push", "-q", "upstream", "main"])
    commitFile(peer, "b.txt", "b", "remote b")
    git(peer, ["push", "-q", "upstream", "main"])

    executor = new GitExecutor({} as GitPushStorage)
    const rawExec = executor.execGit.bind(executor)
    executor.execGit = (async (cwd, args, signal, timeoutMs, onOutput, options) => {
      if (args[0] === "fetch") {
        activeFetch++
        maxFetch = Math.max(maxFetch, activeFetch)
        try {
          await new Promise((resolve) => setTimeout(resolve, 80))
          return await rawExec(cwd, args, signal, timeoutMs, onOutput, options)
        } finally {
          activeFetch--
        }
      }
      if (args[0] === "merge") {
        activeMerge++
        maxMerge = Math.max(maxMerge, activeMerge)
        try {
          return await rawExec(cwd, args, signal, timeoutMs, onOutput, options)
        } finally {
          activeMerge--
        }
      }
      return rawExec(cwd, args, signal, timeoutMs, onOutput, options)
    }) as GitExecutor["execGit"]

    const store = { getProjectById: async () => project } as unknown as ProjectStore
    ops = new SmartPullOps(executor, store, new ProjectWriteLock())
  }, 120000)

  afterAll(() => {
    try { rmSync(root, { recursive: true, force: true }) } catch { /* 清理失败不掩盖断言 */ }
  })

  it("两个远程的分支并行取回，工作区按顺序快进到最终远端", async () => {
    const expected = git(join(root, "upstream.git"), ["rev-parse", "main"])

    const result = await ops.pullBehindTargets("p1", ["github", "gitee"])

    expect(result.success).toBe(true)
    expect(result.github.ok).toBe(true)
    expect(result.gitee.ok).toBe(true)
    expect(git(local, ["rev-parse", "HEAD"])).toBe(expected)
    expect(maxFetch).toBeGreaterThanOrEqual(2)
    expect(maxMerge).toBe(1)
  }, 60000)
})
