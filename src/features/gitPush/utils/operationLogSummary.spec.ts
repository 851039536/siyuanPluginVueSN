import { describe, expect, it } from "vitest"
import type { AllPlatformResult, RemoteOpResult } from "../managers/RemoteOps"
import {
  summarizeAllRemoteResult,
  summarizeBfgCleanResult,
  summarizeSingleRemoteResult,
} from "./operationLogSummary"

const remote = (over: Partial<RemoteOpResult> = {}): RemoteOpResult => ({
  ok: false,
  stdout: "",
  stderr: "",
  ...over,
})

const skipped = (): RemoteOpResult => ({
  ok: false,
  stdout: "",
  stderr: "",
  skipped: true,
})

type AllPlatformOverrides = Partial<Record<"github" | "gitee" | "gitea" | "cnb", RemoteOpResult>> & {
  success?: boolean
  allSkipped?: boolean
}

const allPlatform = (over: AllPlatformOverrides = {}): AllPlatformResult => ({
  success: false,
  allSkipped: false,
  github: skipped(),
  gitee: skipped(),
  gitea: skipped(),
  cnb: skipped(),
  ...over,
})

describe("summarizeSingleRemoteResult", () => {
  it("成功/失败/取消分别归类并计数", () => {
    expect(summarizeSingleRemoteResult(remote({ ok: true }))).toEqual({
      outcome: "success", executed: 1, succeeded: 1, failed: 0, canceled: 0,
    })
    expect(summarizeSingleRemoteResult(remote({ stderr: "fatal: authentication failed" }))).toEqual({
      outcome: "failed", executed: 1, succeeded: 0, failed: 1, canceled: 0,
    })
    expect(summarizeSingleRemoteResult(remote({ stderr: "操作已取消", canceled: true }))).toEqual({
      outcome: "cancelled", executed: 1, succeeded: 0, failed: 0, canceled: 1,
    })
  })

  it("跳过/未配置远程/项目不存在等前置拒绝不记录", () => {
    expect(summarizeSingleRemoteResult(skipped())).toBeNull()
    expect(summarizeSingleRemoteResult(remote({ stderr: "该平台远程未配置" }))).toBeNull()
    expect(summarizeSingleRemoteResult(remote({ stderr: "项目未找到" }))).toBeNull()
  })
})

describe("summarizeAllRemoteResult", () => {
  it("全部成功才是 success；未配置平台不计入远程数", () => {
    expect(summarizeAllRemoteResult(allPlatform({
      github: remote({ ok: true }),
      gitee: remote({ ok: true }),
      success: true,
    }))).toEqual({ outcome: "success", executed: 2, succeeded: 2, failed: 0, canceled: 0 })
  })

  it("多远程一成一败是 partial；全失败是 failed", () => {
    expect(summarizeAllRemoteResult(allPlatform({
      github: remote({ ok: true }),
      gitee: remote({ stderr: "fatal: unable to access https://user:token@example.com/repo.git" }),
    }))).toEqual({ outcome: "partial", executed: 2, succeeded: 1, failed: 1, canceled: 0 })
    expect(summarizeAllRemoteResult(allPlatform({
      github: remote({ stderr: "fatal: rejected" }),
      cnb: remote({ stderr: "fatal: rejected" }),
    }))).toEqual({ outcome: "failed", executed: 2, succeeded: 0, failed: 2, canceled: 0 })
  })

  it("全部取消 = cancelled；已有成功且其余被取消 = partial", () => {
    expect(summarizeAllRemoteResult(allPlatform({
      github: remote({ stderr: "操作已取消", canceled: true }),
      gitee: remote({ stderr: "操作已取消", canceled: true }),
    }))).toEqual({ outcome: "cancelled", executed: 2, succeeded: 0, failed: 0, canceled: 2 })
    expect(summarizeAllRemoteResult(allPlatform({
      github: remote({ ok: true }),
      gitee: remote({ stderr: "操作已取消", canceled: true }),
    }))).toEqual({ outcome: "partial", executed: 2, succeeded: 1, failed: 0, canceled: 1 })
  })

  it("有失败且无成功时即使同时被取消也记 failed（不掩盖失败）", () => {
    expect(summarizeAllRemoteResult(allPlatform({
      github: remote({ stderr: "fatal: rejected" }),
      gitee: remote({ stderr: "操作已取消", canceled: true }),
    }))).toEqual({ outcome: "failed", executed: 2, succeeded: 0, failed: 1, canceled: 1 })
  })

  it("全部跳过/前置拒绝不记录", () => {
    expect(summarizeAllRemoteResult(allPlatform({ allSkipped: true }))).toBeNull()
    expect(summarizeAllRemoteResult(allPlatform({
      github: remote({ stderr: "项目未找到" }),
      gitee: remote({ stderr: "项目未找到" }),
      gitea: remote({ stderr: "项目未找到" }),
      cnb: remote({ stderr: "项目未找到" }),
    }))).toBeNull()
  })
})

describe("summarizeBfgCleanResult", () => {
  it("无警告为 success，noop 单独作为结果事实", () => {
    expect(summarizeBfgCleanResult({ noop: false, warnings: null })).toEqual({
      outcome: "success", noop: false, warningCount: 0,
    })
    expect(summarizeBfgCleanResult({ noop: true, warnings: null })).toEqual({
      outcome: "success", noop: true, warningCount: 0,
    })
  })

  it("运行期错误行或回写后收尾告警降级为 partial 并计数", () => {
    expect(summarizeBfgCleanResult({
      noop: false,
      warnings: { count: 2, sample: ["stderr: object write failed"] },
      postCleanWarnings: ["体积复测失败"],
    })).toEqual({ outcome: "partial", noop: false, warningCount: 3 })
  })
})
