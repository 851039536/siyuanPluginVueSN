// execGitLines 真实 git 回归：流式逐行投递、无 10MB maxBuffer 上限、取消与失败路径
//
// 为什么单独测：仓库体检改用这条通道的前提是「大输出不再被 execFile 杀掉」。
// 这里用一个 >10MB 的 blob 直接证明上限不存在（execGit 在同样输入上会抛 maxBuffer）。
import type { GitPushStorage } from "../types/storage"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import { GitExecutor } from "./GitExecutor"

/** 隔离全局/系统 git 配置（与其它 *.git.spec.ts 同口径） */
const ISOLATED_ENV: NodeJS.ProcessEnv = (() => {
  const dir = mkdtempSync(join(tmpdir(), "gp-exec-lines-cfg-"))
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
    LANG: "C",
  }
})()

const REPO = mkdtempSync(join(tmpdir(), "gp-exec-lines-repo-"))

function git(args: string[]): string {
  return execFileSync("git", args, { cwd: REPO, env: ISOLATED_ENV, encoding: "utf8" })
}

function executor(): GitExecutor {
  return new GitExecutor({} as GitPushStorage)
}

afterAll(() => {
  rmSync(REPO, { recursive: true, force: true })
})

/** 收集一次 execGitLines 的全部行 */
async function lines(args: string[], maxLineLength?: number): Promise<string[]> {
  const out: string[] = []
  await executor().execGitLines(REPO, args, {
    onLine: (line) => out.push(line),
    maxLineLength,
    timeoutMs: 30000,
  })
  return out
}

describe("execGitLines", () => {
  it("按行投递、顺序稳定、非 ASCII 路径不截断（setEncoding 跨块安全）", async () => {
    git(["init", "-q", "-b", "main"])
    git(["config", "user.name", "测试"])
    git(["config", "user.email", "test@example.com"])
    writeFileSync(join(REPO, "中文-🚀.txt"), "hi\n")
    git(["add", "-A"])
    git(["commit", "-q", "-m", "首个提交 🚀"])

    const subjects = await lines(["log", "--format=%s"])
    expect(subjects).toEqual(["首个提交 🚀"])

    const names = await lines(["ls-files"])
    expect(names).toEqual(["中文-🚀.txt"])
  })

  it("输出超过 execFile 的 10MB maxBuffer 也不会失败（体检的关键前提）", async () => {
    // 11MB 的单行内容：execGit 会抛 maxBuffer；流式通道只需放宽单行上限
    const big = Buffer.alloc(11 * 1024 * 1024, 0x41)
    const path = join(REPO, "big.bin")
    writeFileSync(path, big)
    git(["add", "big.bin"])
    const hash = git(["hash-object", "big.bin"]).trim()

    const out: string[] = []
    const result = await executor().execGitLines(REPO, ["cat-file", "blob", hash], {
      onLine: (line) => out.push(line),
      maxLineLength: 32 * 1024 * 1024,
      timeoutMs: 60000,
    })
    expect(result.lineCount).toBe(1)
    expect(result.bytes).toBe(big.length)
    expect(out[0]).toHaveLength(big.length)
  })

  it("onLine 抛错会终止命令并 reject（解析失败不悬挂）", async () => {
    await expect(executor().execGitLines(REPO, ["log", "--format=%s"], {
      onLine: () => {
        throw new Error("parse fail")
      },
      timeoutMs: 30000,
    })).rejects.toThrow("parse fail")
  })

  it("非零退出码带 stderr 尾报告失败", async () => {
    await expect(executor().execGitLines(REPO, ["rev-parse", "--verify", "no-such-ref"], {
      onLine: () => undefined,
      timeoutMs: 30000,
    })).rejects.toThrow("git 命令执行失败（exit code:")
  })

  it("已中止的 signal 直接拒绝，不启动子进程", async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(executor().execGitLines(REPO, ["log", "--format=%H"], {
      onLine: () => undefined,
      signal: controller.signal,
    })).rejects.toThrow("操作已取消")
  })

  it("destroy 后拒绝新命令", async () => {
    const exec = executor()
    exec.destroy()
    await expect(exec.execGitLines(REPO, ["log", "--format=%H"], {
      onLine: () => undefined,
    })).rejects.toThrow("插件已卸载")
  })
})
