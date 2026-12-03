// 真实 git 输出回归：验证 parseBlobTimes 对 `git log --all --raw --no-renames --no-abbrev --format=%ct`
// 输出格式的假设（提交头 epoch 行 + raw diff 行），避免 git 版本/配置差异导致时间列静默失效。
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import { parseBlobTimes } from "./blobTimes"

/** 隔离全局/系统 git 配置，固定语言与时区（与 managers/*.git.spec.ts 同口径） */
const ISOLATED_ENV: NodeJS.ProcessEnv = (() => {
  const dir = mkdtempSync(join(tmpdir(), "gp-blobtimes-cfg-"))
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

const REPO = mkdtempSync(join(tmpdir(), "gp-blobtimes-repo-"))

function git(args: string[], env?: NodeJS.ProcessEnv): string {
  return execFileSync("git", args, {
    cwd: REPO,
    env: { ...ISOLATED_ENV, ...env },
    encoding: "utf8",
  })
}

/** 固定提交时间（ISO → git 环境变量） */
const FIRST_DATE = "2024-01-02T03:04:05Z"
const SECOND_DATE = "2024-03-04T05:06:07Z"

afterAll(() => {
  rmSync(REPO, { recursive: true, force: true })
})

describe("parseBlobTimes × 真实 git log 输出", () => {
  it("同一内容两次提交：首次/最后引入时间与提交数都能解析", () => {
    git(["init", "-q", "-b", "main"])
    git(["config", "user.name", "test"])
    git(["config", "user.email", "test@example.com"])

    writeFileSync(join(REPO, "big.bin"), "A".repeat(2048))
    git(["add", "big.bin"])
    git(["commit", "-q", "-m", "add big"], {
      GIT_AUTHOR_DATE: FIRST_DATE,
      GIT_COMMITTER_DATE: FIRST_DATE,
    })

    writeFileSync(join(REPO, "big.bin"), "B".repeat(2048))
    git(["add", "big.bin"])
    git(["commit", "-q", "-m", "update big"], {
      GIT_AUTHOR_DATE: SECOND_DATE,
      GIT_COMMITTER_DATE: SECOND_DATE,
    })

    // 当前 HEAD 里的 blob hash（= 第二次提交引入的内容）
    const blobHash = git(["rev-parse", "HEAD:big.bin"]).trim()

    const raw = git(["log", "--all", "--raw", "--no-renames", "--no-abbrev", "--format=%ct"])
    const result = parseBlobTimes(raw, new Set([blobHash]))

    const firstEpoch = Math.floor(Date.parse(FIRST_DATE) / 1000)
    const secondEpoch = Math.floor(Date.parse(SECOND_DATE) / 1000)
    expect(result.get(blobHash)).toEqual({
      firstEpoch: secondEpoch,
      lastEpoch: secondEpoch,
      count: 1,
    })
    // 旧内容（第一次提交的 blob）也应能被单独解析：首次=最后=第一次提交时间
    const oldHash = git(["rev-parse", "HEAD~1:big.bin"]).trim()
    expect(parseBlobTimes(raw, new Set([oldHash])).get(oldHash)).toEqual({
      firstEpoch,
      lastEpoch: firstEpoch,
      count: 1,
    })
  })

  it("HEAD 树输出格式可用于标记「仍在最新提交」（manager 侧解析口径）", () => {
    const raw = git(["ls-tree", "-r", "HEAD"])
    const hashes = new Set<string>()
    for (const line of raw.split("\n")) {
      const meta = (line.split("\t")[0] ?? "").trim().split(/\s+/)
      if (meta.length >= 3 && meta[1] === "blob") hashes.add(meta[2])
    }
    const headHash = git(["rev-parse", "HEAD:big.bin"]).trim()
    expect(hashes.has(headHash)).toBe(true)
  })
})
