import { describe, expect, it } from "vitest"
import {
  buildCommitUrl,
  buildFileLineUrl,
  formatLineReference,
  resolveProjectLineLinkTarget,
} from "./repoLinks"

describe("resolveProjectLineLinkTarget", () => {
  it("优先 GitHub，其次 Gitee；ssh / scp 链接归一化为 https web 根", () => {
    expect(resolveProjectLineLinkTarget({
      githubUrl: "git@github.com:owner/repo.git",
      giteeUrl: "https://gitee.com/owner/repo",
    })).toEqual({ platform: "github", repoUrl: "git@github.com:owner/repo.git" })
    expect(resolveProjectLineLinkTarget({
      giteeUrl: "https://gitee.com/owner/repo",
    })).toEqual({ platform: "gitee", repoUrl: "https://gitee.com/owner/repo" })
  })

  it("缺失链接、非 https 或非法协议时回退到纯引用", () => {
    expect(resolveProjectLineLinkTarget({})).toBeNull()
    expect(resolveProjectLineLinkTarget({ githubUrl: "http://github.com/o/r" })).toBeNull()
    expect(resolveProjectLineLinkTarget({ giteeUrl: "javascript:alert(1)" })).toBeNull()
    expect(resolveProjectLineLinkTarget({ githubUrl: "git://github.com/o/r.git" })).toBeNull()
  })
})

describe("buildFileLineUrl", () => {
  it("构造 GitHub / Gitee 的分支行、commit ref 与行区间链接", () => {
    expect(buildFileLineUrl({
      platform: "github",
      repoUrl: "https://github.com/owner/repo.git",
      ref: "feature/line-links",
      path: "src/my file.ts",
      startLine: 12,
      endLine: 20,
    })).toBe("https://github.com/owner/repo/blob/feature/line-links/src/my%20file.ts#L12-L20")

    expect(buildFileLineUrl({
      platform: "gitee",
      repoUrl: "git@gitee.com:owner/repo.git",
      ref: "master",
      path: "./src\\app.ts",
      startLine: 7,
    })).toBe("https://gitee.com/owner/repo/blob/master/src/app.ts#L7")

    expect(buildFileLineUrl({
      platform: "github",
      repoUrl: "ssh://git@github.com:22/owner/repo.git",
      ref: "0123456789abcdef0123456789abcdef01234567",
      path: "文档/说明.md",
      startLine: 3,
      endLine: 3,
    })).toBe("https://github.com/owner/repo/blob/0123456789abcdef0123456789abcdef01234567/%E6%96%87%E6%A1%A3/%E8%AF%B4%E6%98%8E.md#L3")
  })

  it("不支持平台、缺失信息、越界路径或非法行号返回 null", () => {
    expect(buildFileLineUrl({
      platform: "gitea",
      repoUrl: "https://gitea.example.com/o/r",
      ref: "main",
      path: "a.ts",
      startLine: 1,
    })).toBeNull()
    expect(buildFileLineUrl({
      platform: "github",
      repoUrl: "https://github.com/o/r",
      ref: "main",
      path: "../a.ts",
      startLine: 1,
    })).toBeNull()
    expect(buildFileLineUrl({
      platform: "github",
      repoUrl: "https://github.com/o/r",
      ref: "main",
      path: "/a.ts",
      startLine: 1,
    })).toBeNull()
    expect(buildFileLineUrl({
      platform: "github",
      repoUrl: "https://github.com/o/r",
      ref: "main",
      path: "a.ts",
      startLine: 0,
    })).toBeNull()
    expect(buildFileLineUrl({
      platform: "github",
      repoUrl: "https://github.com/o/r",
      ref: "main",
      path: "a.ts",
      startLine: 3,
      endLine: 1,
    })).toBeNull()
    expect(buildFileLineUrl({
      platform: "github",
      repoUrl: "http://github.com/o/r",
      ref: "main",
      path: "a.ts",
      startLine: 1,
    })).toBeNull()
  })
})

describe("buildCommitUrl", () => {
  it("构造 GitHub / Gitee 提交链接并校验 hash", () => {
    expect(buildCommitUrl("github", "https://github.com/o/r", "abcdef1234567"))
      .toBe("https://github.com/o/r/commit/abcdef1234567")
    expect(buildCommitUrl("gitee", "git@gitee.com:o/r.git", "ABCDEF1"))
      .toBe("https://gitee.com/o/r/commit/ABCDEF1")
    expect(buildCommitUrl("github", "https://github.com/o/r", "not-a-hash")).toBeNull()
    expect(buildCommitUrl("gitea", "https://gitea.example.com/o/r", "abcdef1")).toBeNull()
  })
})

describe("formatLineReference", () => {
  it("生成单行 / 区间引用并统一斜杠", () => {
    expect(formatLineReference("src\\app.ts", 12)).toBe("src/app.ts:12")
    expect(formatLineReference("./src/app.ts", 12, 20)).toBe("src/app.ts:12-20")
    expect(formatLineReference("src/app.ts", 5, 5)).toBe("src/app.ts:5")
    expect(formatLineReference("src/app.ts", 5, 2)).toBe("src/app.ts:5")
  })

  it("非法行号与越界路径返回空串", () => {
    expect(formatLineReference("src/app.ts", 0)).toBe("")
    expect(formatLineReference("../app.ts", 1)).toBe("")
    expect(formatLineReference("", 1)).toBe("")
  })
})
