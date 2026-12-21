// 敏感信息扫描的真实 git 回归：提交归属、行号、脱敏、HEAD 标记、空仓库、取消、命中上限、范围
//
// 与 RepoCleanOps.git.spec.ts 一样隔离全局/系统 git 配置，避免开发机配置影响结果。
import type { GitPushStorage } from "../types/storage"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { GitExecutor } from "./GitExecutor"
import { SecretScanOps } from "./SecretScanOps"

/** 隔离全局/系统 git 配置（executor 用 process.env，故本文件在 worker 内改环境） */
const CFG_DIR = mkdtempSync(join(tmpdir(), "gp-secret-cfg-"))
const GLOBAL_CFG = join(CFG_DIR, "gitconfig")
const SYSTEM_CFG = join(CFG_DIR, "gitsystemconfig")
writeFileSync(GLOBAL_CFG, "")
writeFileSync(SYSTEM_CFG, "")
const PREV_ENV = {
  GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL,
  GIT_CONFIG_SYSTEM: process.env.GIT_CONFIG_SYSTEM,
  GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM,
}
beforeAll(() => {
  process.env.GIT_CONFIG_GLOBAL = GLOBAL_CFG
  process.env.GIT_CONFIG_SYSTEM = SYSTEM_CFG
  process.env.GIT_CONFIG_NOSYSTEM = "1"
})
afterAll(() => {
  for (const [key, value] of Object.entries(PREV_ENV)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

const ROOT = mkdtempSync(join(tmpdir(), "gp-secret-repo-"))
afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true })
  rmSync(CFG_DIR, { recursive: true, force: true })
})

/**
 * 拼接构造敏感样本：完整令牌字面量会被 GitHub 推送保护（GH013）等外部扫描器拦下，
 * 拆成片段后运行时拼接，值与直接写字面量完全一致。
 */
const fake = (...parts: string[]): string => parts.join("")

const GITHUB_TOKEN = fake("ghp_", "0123456789abcdefghijklmnopqrstuvwxyz")
const GITHUB_TOKEN_2 = fake("ghp_", "zyxwvutsrqponmlkjihgfedcba9876543210")
const AWS_SECRET = "A1b2C3d4A1b2C3d4A1b2C3d4A1b2C3d4A1b2C3d4"

function git(cwd: string, args: string[], input?: string): string {
  return execFileSync("git", args, { cwd, input, encoding: "utf8", env: process.env })
}

function newRepo(name: string): string {
  const repo = join(ROOT, name)
  execFileSync("git", ["init", "-q", "-b", "main", repo], { encoding: "utf8", env: process.env })
  git(repo, ["config", "user.name", "test"])
  git(repo, ["config", "user.email", "test@example.com"])
  return repo
}

function commit(repo: string, message: string): string {
  git(repo, ["add", "-A"])
  git(repo, ["commit", "-q", "-m", message])
  return git(repo, ["rev-parse", "HEAD"]).trim()
}

function ops(): SecretScanOps {
  return new SecretScanOps(new GitExecutor({} as GitPushStorage))
}

describe("SecretScanOps：历史扫描", () => {
  it("命中被删除的 .env：规则/路径/行号/提交正确，且 inHead=false", async () => {
    const repo = newRepo("deleted-env")
    writeFileSync(join(repo, ".env"), `AWS_SECRET_ACCESS_KEY=${AWS_SECRET}\nGITHUB_TOKEN=${GITHUB_TOKEN}\n`)
    const firstCommit = commit(repo, "add env")
    rmSync(join(repo, ".env"))
    commit(repo, "remove env")

    const result = await ops().scan(repo)

    expect(result.empty).toBe(false)
    expect(result.findings.length).toBeGreaterThanOrEqual(3)

    const github = result.findings.find((finding) => finding.ruleId === "githubToken")
    expect(github).toBeTruthy()
    expect(github?.path).toBe(".env")
    expect(github?.line).toBe(2)
    expect(github?.commit).toBe(firstCommit)
    expect(github?.commitSubject).toBe("add env")
    expect(github?.inHead).not.toBe(true)
    expect(github?.context).toContain("GITHUB_TOKEN")
    expect(github?.context).toContain(github?.masked ?? "")
    expect(github?.context).not.toContain(GITHUB_TOKEN)

    const aws = result.findings.find((finding) => finding.ruleId === "awsSecretKey")
    expect(aws?.masked).not.toContain(AWS_SECRET)

    const envFile = result.findings.find((finding) => finding.ruleId === "envFile")
    expect(envFile?.action).toBe("deleteFile")
    expect(envFile?.deleteFileGlob).toBe(".env")

    // 明文只允许出现在 replaceRule（执行载荷）里，界面展示字段必须是脱敏值
    expect(github?.masked).not.toContain(GITHUB_TOKEN)
    expect(JSON.stringify({ ...github, replaceRule: undefined })).not.toContain(GITHUB_TOKEN)
  })

  it("命中仍在 HEAD 的令牌：inHead=true", async () => {
    const repo = newRepo("in-head")
    writeFileSync(join(repo, "config.ts"), `export const GITHUB_TOKEN = "${GITHUB_TOKEN}"\n`)
    commit(repo, "add config")

    const result = await ops().scan(repo)
    const github = result.findings.find((finding) => finding.ruleId === "githubToken")
    expect(github?.inHead).toBe(true)
  })

  it("多文件 HEAD 复核合并为一条 cat-file --batch", async () => {
    const repo = newRepo("in-head-batch")
    writeFileSync(join(repo, "a.ts"), `export const A = "${GITHUB_TOKEN}"\n`)
    writeFileSync(join(repo, "b.ts"), `export const B = "${GITHUB_TOKEN_2}"\n`)
    commit(repo, "add two configs")

    const executor = new GitExecutor({} as GitPushStorage)
    const streaming = vi.spyOn(executor, "execGitStreaming")
    const result = await new SecretScanOps(executor).scan(repo)

    expect(result.findings.some((finding) => finding.inHead === true)).toBe(true)
    expect(streaming).toHaveBeenCalledTimes(1)
    expect(streaming.mock.calls[0]?.[1]).toEqual(["cat-file", "--batch"])
  })

  it("复扫不把 BFG 的替换标记当成新命中", async () => {
    const repo = newRepo("removed-marker")
    writeFileSync(
      join(repo, "appsettings.json"),
      '{"Conn":"server=10.0.0.1;uid=app;pwd=***REMOVED***;"}\n',
    )
    commit(repo, "cleaned history")

    const result = await ops().scan(repo)
    expect(result.findings.some((finding) => finding.masked.startsWith("***R"))).toBe(false)
  })

  it("id_rsa：文件规则给按名删除，PEM 规则给手动处理", async () => {
    const repo = newRepo("ssh-key")
    writeFileSync(join(repo, "id_rsa"), fake("-----BEGIN RSA ", "PRIVATE KEY-----\nMIIEfakekeymaterial\n-----END RSA ", "PRIVATE KEY-----\n"))
    commit(repo, "add key")

    const result = await ops().scan(repo)
    const ssh = result.findings.find((finding) => finding.ruleId === "sshKeyFile")
    const pem = result.findings.find((finding) => finding.ruleId === "privateKeyPem")
    expect(ssh?.action).toBe("deleteFile")
    expect(ssh?.deleteFileGlob).toBe("id_rsa")
    expect(pem?.action).toBe("manual")
    expect(pem?.inHead).toBe(true)
  })

  it("占位符与代码表达式不误报（.env 文件本身仍按敏感文件报）", async () => {
    const repo = newRepo("placeholders")
    writeFileSync(
      join(repo, ".env"),
      [
        'PASSWORD="changeme"',
        'TOKEN="${TOKEN}"',
        "API_KEY=process.env.API_KEY",
        'SECRET="your-secret-here"',
      ].join("\n"),
    )
    commit(repo, "add placeholders")

    const result = await ops().scan(repo)
    expect(result.findings.some((finding) => finding.ruleId === "genericCredential")).toBe(false)
    expect(result.findings.some((finding) => finding.ruleId === "githubToken")).toBe(false)
    expect(result.findings.some((finding) => finding.ruleId === "envFile")).toBe(true)
  })

  it("超长单行（压缩 bundle）跳过并计数，避免卡死渲染线程", async () => {
    const repo = newRepo("long-line")
    const padding = "a".repeat(300 * 1024)
    writeFileSync(join(repo, "bundle.js"), `const pad="${padding}";const GITHUB_TOKEN="${GITHUB_TOKEN}"\n`)
    commit(repo, "add bundle")

    const result = await ops().scan(repo)
    expect(result.skippedLongLines).toBe(1)
    expect(result.findings.some((finding) => finding.ruleId === "githubToken")).toBe(false)
  })

  it("二进制文件不做内容匹配并计数，路径级规则仍命中", async () => {
    const repo = newRepo("binary")
    // NUL 字节让 git 判为二进制；令牌藏在内容里，不应被当成新增行匹配
    writeFileSync(
      join(repo, "server.p12"),
      Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(`token=${GITHUB_TOKEN}`), Buffer.from([0])]),
    )
    commit(repo, "add keystore")

    const result = await ops().scan(repo)
    expect(result.skippedBinaryFiles).toBe(1)
    expect(result.findings.some((finding) => finding.ruleId === "githubToken")).toBe(false)
    const keyFile = result.findings.find((finding) => finding.ruleId === "keyMaterialFile")
    expect(keyFile?.action).toBe("deleteFile")
    expect(keyFile?.deleteFileGlob).toBe("server.p12")
  })

  it("单文件新增内容超过 2MB 后停止匹配并计数", async () => {
    const repo = newRepo("large-text")
    const paddingLine = "a".repeat(1000)
    const body = Array.from({ length: 2600 }, () => paddingLine).join("\n")
    writeFileSync(join(repo, "generated.txt"), `${body}\nTOKEN=${GITHUB_TOKEN}\n`)
    commit(repo, "add generated file")

    const result = await ops().scan(repo)
    expect(result.skippedLargeFiles).toBe(1)
    expect(result.findings.some((finding) => finding.ruleId === "githubToken")).toBe(false)
  })

  it("空仓库返回 empty=true，不抛错", async () => {
    const repo = newRepo("empty")
    const result = await ops().scan(repo)
    expect(result.empty).toBe(true)
    expect(result.findings).toEqual([])
    expect(result.scannedCommits).toBe(0)
  })

  it("无敏感信息的普通仓库返回空命中，但 empty=false", async () => {
    const repo = newRepo("clean")
    writeFileSync(join(repo, "readme.md"), "# hello\n")
    commit(repo, "docs")

    const result = await ops().scan(repo)
    expect(result.empty).toBe(false)
    expect(result.findings).toEqual([])
  })

  it("预取消的 signal 直接 reject（不会误报成「无法读取仓库」）", async () => {
    const repo = newRepo("cancel")
    writeFileSync(join(repo, "a.txt"), "hello\n")
    commit(repo, "init")

    const controller = new AbortController()
    controller.abort()
    await expect(ops().scan(repo, {}, {}, controller.signal)).rejects.toThrow("操作已取消")
  })

  it("命中上限：maxFindings=1 时只返回 1 条并标记 limitReached", async () => {
    const repo = newRepo("cap")
    writeFileSync(join(repo, "config.txt"), `TOKEN_A=${GITHUB_TOKEN}\nTOKEN_B=${GITHUB_TOKEN_2}\n`)
    commit(repo, "two tokens")

    const result = await ops().scan(repo, { maxFindings: 1 })
    expect(result.limitReached).toBe(true)
    expect(result.findings).toHaveLength(1)
  })

  it("recent 范围：只扫最近 N 个提交并标记 truncated", async () => {
    const repo = newRepo("recent")
    writeFileSync(join(repo, "a.txt"), `TOKEN=${GITHUB_TOKEN}\n`)
    commit(repo, "first")
    writeFileSync(join(repo, "a.txt"), `TOKEN=${GITHUB_TOKEN_2}\n`)
    commit(repo, "second")

    const result = await ops().scan(repo, { scope: "recent", recentCommits: 1 })
    expect(result.scope).toBe("recent")
    expect(result.truncated).toBe(true)
    expect(result.totalCommits).toBe(2)
    expect(result.scannedCommits).toBe(1)
    expect(result.findings.some((finding) => finding.ruleId === "githubToken")).toBe(true)
  })
})
