import { describe, expect, it } from "vitest"
import {
  cloneUrlForDisplay,
  normalizeCloneUrl,
  redactCloneOutput,
  repoDirNameFromUrl,
} from "./cloneSource"

describe("cloneSource", () => {
  it("从常见 HTTPS、SCP 与带 .git 后缀的地址推导目录名", () => {
    expect(repoDirNameFromUrl("https://github.com/me/GitDesk.git")).toBe("GitDesk")
    expect(repoDirNameFromUrl("https://github.com/me/GitDesk.git/")).toBe("GitDesk")
    expect(repoDirNameFromUrl("git@github.com:me/GitDesk.git")).toBe("GitDesk")
    expect(repoDirNameFromUrl("https://gitee.com/me/repo?token=secret")).toBe("repo")
  })

  it("拒绝命令行选项、外部 helper 协议与未知网络协议", () => {
    expect(() => normalizeCloneUrl("")).toThrow("不能为空")
    expect(() => normalizeCloneUrl("--upload-pack=whoami")).toThrow("不能以")
    expect(() => normalizeCloneUrl("ext::sh -c whoami")).toThrow("传输方式")
    expect(() => normalizeCloneUrl("weird::payload")).toThrow("传输方式")
    expect(() => normalizeCloneUrl("ftp://example.com/repo.git")).toThrow("仅支持")
    expect(normalizeCloneUrl("git@github.com:me/repo.git")).toBe("git@github.com:me/repo.git")
    expect(normalizeCloneUrl("https://example.com/me/repo.git")).toBe("https://example.com/me/repo.git")
  })

  it("Windows 不可用的目录名在克隆前拒绝", () => {
    expect(() => repoDirNameFromUrl("https://example.com/me/CON.git")).toThrow("不可用")
    expect(() => repoDirNameFromUrl("https://example.com/me/repo.")).toThrow("不可用")
    expect(() => repoDirNameFromUrl("https://example.com/me/bad%3Cname")).not.toThrow()
    expect(() => repoDirNameFromUrl("https://example.com/me/bad<name")).toThrow("不可用")
  })

  it("展示地址与日志隐藏 URL 里的凭据和查询参数", () => {
    const raw = "https://token:secret@example.com/team/repo.git?access_token=abc#frag"
    expect(cloneUrlForDisplay(raw)).toBe("https://example.com/team/repo.git")
    expect(redactCloneOutput(`Cloning into 'repo'... ${raw} failed`, raw))
      .toBe("Cloning into 'repo'... https://example.com/team/repo.git failed")
    expect(cloneUrlForDisplay("git@example.com:team/repo.git")).toBe("git@example.com:team/repo.git")
  })
})
