// src/features/gitPush/utils/pushError.spec.ts — 远程失败提示的可操作性回归
//
// 只锁两件事：① 常见失败都能给出「原因 + 下一步」且第一行就是结论（输出面板摘要取它）；
// ② 未命中模式时原文透传，不吞掉 git 的真实报错。
import {
  describe,
  expect,
  it,
} from "vitest"
import { enhanceRemoteError, SYNTHETIC_ERROR_LINE_RE } from "./pushError"

describe("enhanceRemoteError（push）", () => {
  it("非快进被拒：给刷新/拉取/强推的动作指引", () => {
    const out = enhanceRemoteError("push", "! [rejected] main -> main (fetch first)\nerror: failed to push some refs to 'origin'")
    expect(out.split("\n")[0]).toContain("推送被拒绝")
    expect(out).toContain("刷新远程")
    expect(out).toContain("强制推送")
    expect(out).toContain("原始错误: ! [rejected]")
  })

  it("分支保护 / 钩子拒绝：指向平台保护规则", () => {
    const out = enhanceRemoteError("push", "remote: error: GH006: Protected branch update failed")
    expect(out.split("\n")[0]).toContain("受保护")
    expect(out).toContain("保护规则")
  })

  it("认证失败（含无终端提示）：指向推送账号/令牌权限", () => {
    for (const raw of [
      "fatal: Authentication failed for 'https://example.com/a.git/'",
      "fatal: could not read Username for 'https://example.com': terminal prompts disabled",
      "remote: Permission denied",
    ]) {
      const out = enhanceRemoteError("push", raw)
      expect(out.split("\n")[0]).toContain("认证未通过")
      expect(out).toContain("推送账号")
      expect(out).toContain(raw)
    }
  })

  it("仓库不存在 / 无权限访问", () => {
    const out = enhanceRemoteError("push", "remote: Repository not found.")
    expect(out.split("\n")[0]).toContain("不存在或当前账号无权访问")
  })

  it("detached HEAD 被 git 拒绝", () => {
    const out = enhanceRemoteError("push", "fatal: You are not currently on a branch.")
    expect(out).toContain("detached HEAD")
  })

  it("未命中任何模式：原文透传", () => {
    const raw = "fatal: something entirely unexpected"
    expect(enhanceRemoteError("push", raw)).toBe(raw)
  })
})

describe("enhanceRemoteError（pull）", () => {
  it("快进被拒：指向合并远程提交", () => {
    const out = enhanceRemoteError("pull", "fatal: Not possible to fast-forward, aborting.")
    expect(out.split("\n")[0]).toContain("拉取失败")
    expect(out).toContain("合并远程提交")
  })

  it("无法确定分支：提示 detached/空仓库", () => {
    const out = enhanceRemoteError("pull", "fatal: did not specify a branch.")
    expect(out).toContain("detached HEAD")
  })

  it("普通错误原文透传", () => {
    expect(enhanceRemoteError("pull", "could not resolve host: example.com"))
      .toBe("could not resolve host: example.com")
  })
})

describe("SYNTHETIC_ERROR_LINE_RE", () => {
  it("只匹配执行器合成的原因行，不匹配 git 原始报错", () => {
    expect(SYNTHETIC_ERROR_LINE_RE.test("git 命令执行失败（exit code: 1）")).toBe(true)
    expect(SYNTHETIC_ERROR_LINE_RE.test("git 命令超时（timed out, 240000ms，已终止子进程）")).toBe(true)
    expect(SYNTHETIC_ERROR_LINE_RE.test("! [rejected] main -> main (fetch first)")).toBe(false)
    expect(SYNTHETIC_ERROR_LINE_RE.test("fatal: Authentication failed")).toBe(false)
  })
})
