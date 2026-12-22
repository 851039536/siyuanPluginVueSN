// 推送被拒后的结构化结果（真实 git）：正常路径只推一次，拒绝必须来自 git 的权威协商，
// 且只有当前分支的拒绝可交给后续同步流程。
import type { GitProject } from "../types/storage"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { GitExecutor } from "./GitExecutor"
import { ProjectWriteLock } from "./ProjectWriteLock"
import { RemoteOps } from "./RemoteOps"

const ISOLATED_ENV: NodeJS.ProcessEnv = (() => {
  const dir = mkdtempSync(join(tmpdir(), "gp-gitcfg-pushfirst-"))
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

function configure(cwd: string, who: string): void {
  git(cwd, ["config", "user.email", `${who}@test`])
  git(cwd, ["config", "user.name", who])
}

function commitFile(cwd: string, file: string, content: string, message: string): void {
  writeFileSync(join(cwd, file), content)
  git(cwd, ["add", "-A"])
  git(cwd, ["commit", "-qm", message])
}

describe("推送被拒的权威结果（真实 git）", { timeout: 120_000 }, () => {
  let root = ""
  let local = ""
  let ops: RemoteOps

  const project = {
    id: "p1",
    name: "push-first",
    get path() { return local },
    githubRemote: "origin",
  } as unknown as GitProject

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "gp-push-first-"))
    const remote = join(root, "origin.git")
    local = join(root, "local")
    const peer = join(root, "peer")

    git(root, ["init", "-q", "--bare", "-b", "main", remote])
    git(root, ["clone", "-q", remote, local])
    configure(local, "local")
    commitFile(local, "base.txt", "1", "base")
    git(local, ["push", "-q", "-u", "origin", "main"])

    git(root, ["clone", "-q", remote, peer])
    configure(peer, "peer")
    commitFile(peer, "remote.txt", "peer", "peer work")
    git(peer, ["push", "-q", "origin", "main"])

    commitFile(local, "local.txt", "local", "local work")

    const fakeStorage = {
      networkTimeout: { loadOrDefault: async () => 240 },
      localTimeout: { loadOrDefault: async () => 60 },
      gitConcurrency: { loadOrDefault: async () => 10 },
      pushBranchMode: {
        loadOrDefault: async () => "head",
        save: async () => true,
      },
    } as never
    const fakeStore = {
      getProjectById: async (id: string) => (id === project.id ? project : null),
    } as never
    ops = new RemoteOps(new GitExecutor(fakeStorage), fakeStore, fakeStorage, new ProjectWriteLock())
    await ops.loadPushBranchMode()
  }, 120000)

  afterAll(() => {
    try { rmSync(root, { recursive: true, force: true }) } catch { /* 清理失败不掩盖断言 */ }
  })

  it("非快进拒绝带出 ref 与原因，且当前分支标为可同步后重试", async () => {
    const result = await ops.pushToAll("p1")

    expect(result.github.ok).toBe(false)
    expect(result.github.rejections).toEqual([
      expect.objectContaining({
        ref: "refs/heads/main",
        kind: "nonFastForward",
        retryable: true,
      }),
    ])
    expect(result.github.stdout).not.toContain("[rejected]")

    const classified = await ops.classifyPushRejections("p1", { keys: ["github"], timeoutMs: 30000 })
    expect(classified.needsDecision).toBe(true)
    expect(classified.remotes).toEqual([
      // 被拒后尚未 fetch，远端新对象不在本地：分类只能是 unknown，由调用方交给判断拉取。
      expect.objectContaining({ key: "github", moved: true, relation: "unknown" }),
    ])
  }, 60000)
})
