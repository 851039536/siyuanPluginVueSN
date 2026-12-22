// src/features/gitPush/utils/platform.spec.ts — 平台远程映射 / 状态分类的纯函数回归
//
// 背景：同一项目常配置多个平台远程（gitee/cnb/github/gitea）互为镜像。
// 远程列表统一按 PLATFORM_META 顺序展示；「需拉取」的拉取短路判定已移除
// （后台检查逐远程都 fetch，避免多平台漏报 behind）。
import type { GitProject, GitRemoteInfo, RemotePushStatus } from "../types/storage"
import { describe, expect, it } from "vitest"
import {
  buildCompareUrl,
  classifyAheadBehind,
  classifyRemoteSync,
  getProjectRemoteNames,
  hasUnpushedCommits,
  isGiteaSiteHost,
  mayAttemptPush,
  normalizeGiteaSiteUrl,
  orderRemotesForBackgroundCheck,
  platformWebUrl,
  resolveGiteaSiteUrl,
  resolveRemoteMapping,
} from "./platform"

function makeProject(overrides: Partial<GitProject> = {}): GitProject {
  return {
    id: "p1",
    name: "p1",
    path: "E:/repos/p1",
    categoryId: "c1",
    addedAt: 0,
    ...overrides,
  } as GitProject
}

describe("getProjectRemoteNames —— 按 PLATFORM_META 固定顺序", () => {
  it("仍按 PLATFORM_META 固定顺序返回（UI 展示顺序不变，避免改动影响卡片）", () => {
    const project = makeProject({
      githubRemote: "github",
      giteeRemote: "gitee",
      giteaRemote: "gitea",
      cnbRemote: "cnb",
    })
    // PLATFORM_META 顺序：github → gitee → gitea → cnb
    expect(getProjectRemoteNames(project).map((r) => r.key)).toEqual(["github", "gitee", "gitea", "cnb"])
  })
})

describe("orderRemotesForBackgroundCheck —— 后台检查的国内优先顺序", () => {
  it("全部平台配置时按 gitee → cnb → github → gitea 排序", () => {
    const project = makeProject({
      githubRemote: "github",
      giteeRemote: "gitee",
      giteaRemote: "gitea",
      cnbRemote: "cnb",
    })

    expect(orderRemotesForBackgroundCheck(project).map((r) => r.key))
      .toEqual(["gitee", "cnb", "github", "gitea"])
  })

  it("只配置部分平台时按优先级子集排序，且不修改原列表顺序", () => {
    const project = makeProject({ githubRemote: "github", giteeRemote: "gitee" })

    expect(orderRemotesForBackgroundCheck(project).map((r) => r.key)).toEqual(["gitee", "github"])
    expect(getProjectRemoteNames(project).map((r) => r.key)).toEqual(["github", "gitee"])
  })

  it("无远程时返回空数组", () => {
    expect(orderRemotesForBackgroundCheck(makeProject())).toEqual([])
  })
})

describe("resolveRemoteMapping —— 检测结果 → 项目映射的唯一口径", () => {
  function remote(name: string, flags: Partial<GitRemoteInfo> = {}): GitRemoteInfo {
    return {
      name,
      url: `https://example.com/${name}.git`,
      isGithub: false,
      isGitee: false,
      isGitea: false,
      isCnb: false,
      ...flags,
    }
  }

  it("按平台检测标志取远程名（远程可以叫 github 而不是 origin）", () => {
    expect(resolveRemoteMapping([
      remote("github", { isGithub: true }),
      remote("gitee", { isGitee: true }),
    ])).toEqual({ githubRemote: "github", giteeRemote: "gitee" })
  })

  it("同平台多个命中取列表第一个（与 ProjectStore.applyRemotesToProject 同口径）", () => {
    expect(resolveRemoteMapping([
      remote("origin", { isGithub: true }),
      remote("github", { isGithub: true }),
    ])).toEqual({ githubRemote: "origin" })
  })

  it("未命中任何平台的远程不产生键（调用方据此判「映射没变」）", () => {
    expect(resolveRemoteMapping([remote("origin")])).toEqual({})
    expect(resolveRemoteMapping([])).toEqual({})
  })
})

describe("推送判据拆分 —— 计数口径 vs 尝试口径", () => {
  const synced: RemotePushStatus = { ahead: 0, behind: 0, noUpstream: false }
  const ahead: RemotePushStatus = { ahead: 2, behind: 0, noUpstream: false }
  const behind: RemotePushStatus = { ahead: 0, behind: 3, noUpstream: false }
  const diverged: RemotePushStatus = { ahead: 2, behind: 3, noUpstream: false }
  const newBranch: RemotePushStatus = { ahead: 5, behind: 0, noUpstream: true }
  const emptyRepo: RemotePushStatus = { ahead: 0, behind: 0, noUpstream: true }
  const errored: RemotePushStatus = { ahead: 0, behind: 0, noUpstream: false, error: "boom" }

  it("hasUnpushedCommits 只看 ahead，空仓库与错误状态均为 false", () => {
    expect(hasUnpushedCommits(ahead)).toBe(true)
    expect(hasUnpushedCommits(diverged)).toBe(true)
    expect(hasUnpushedCommits(newBranch)).toBe(true)
    expect(hasUnpushedCommits(synced)).toBe(false)
    expect(hasUnpushedCommits(behind)).toBe(false)
    expect(hasUnpushedCommits(emptyRepo)).toBe(false)
    expect(hasUnpushedCommits(errored)).toBe(false)
  })

  it("mayAttemptPush 对 noUpstream 保持放行（空仓库也可尝试建上游）", () => {
    expect(mayAttemptPush(ahead)).toBe(true)
    expect(mayAttemptPush(newBranch)).toBe(true)
    expect(mayAttemptPush(emptyRepo)).toBe(true)
    expect(mayAttemptPush(synced)).toBe(false)
    expect(mayAttemptPush(behind)).toBe(false)
    // error 由调用方叠加 !error 守卫，本判据本身不看 error
    expect(mayAttemptPush(errored)).toBe(false)
  })
})

describe("classifyRemoteSync / classifyAheadBehind —— 状态分类唯一真源", () => {
  it("按「错误 > 分叉 > 领先 > 落后 > 已同步」分类", () => {
    expect(classifyRemoteSync({ ahead: 0, behind: 0, noUpstream: false, error: "boom" })).toBe("error")
    expect(classifyRemoteSync({ ahead: 2, behind: 3, noUpstream: false })).toBe("diverged")
    expect(classifyRemoteSync({ ahead: 2, behind: 0, noUpstream: false })).toBe("ahead")
    expect(classifyRemoteSync({ ahead: 0, behind: 3, noUpstream: false })).toBe("behind")
    expect(classifyRemoteSync({ ahead: 0, behind: 0, noUpstream: false })).toBe("synced")
    // noUpstream + 有本地提交视为 ahead；空仓库仍 synced（无可推内容）
    expect(classifyRemoteSync({ ahead: 4, behind: 0, noUpstream: true })).toBe("ahead")
    expect(classifyRemoteSync({ ahead: 0, behind: 0, noUpstream: true })).toBe("synced")
  })

  it("只拿计数时同样分叉优先，且 0/0 为已同步", () => {
    expect(classifyAheadBehind(2, 3)).toBe("diverged")
    expect(classifyAheadBehind(2, 0)).toBe("ahead")
    expect(classifyAheadBehind(0, 3)).toBe("behind")
    expect(classifyAheadBehind(0, 0)).toBe("synced")
  })
})

describe("buildCompareUrl —— Compare / 创建 PR 深链", () => {
  it("GitHub：https 地址去 .git，并附加 expand=1", () => {
    expect(buildCompareUrl("github", "https://github.com/o/r.git", "main", "feat/x"))
      .toBe("https://github.com/o/r/compare/main...feat/x?expand=1")
  })

  it("Gitee / Gitea：支持 scp 短形式地址", () => {
    expect(buildCompareUrl("gitee", "git@gitee.com:o/r.git", "master", "dev"))
      .toBe("https://gitee.com/o/r/compare/master...dev")
    expect(buildCompareUrl("gitea", "git@gitea.example.com:o/r.git", "main", "dev"))
      .toBe("https://gitea.example.com/o/r/compare/main...dev")
  })

  it("分支名保留斜杠，其余特殊字符编码", () => {
    expect(buildCompareUrl("github", "https://github.com/o/r", "main", "fix/#12"))
      .toBe("https://github.com/o/r/compare/main...fix/%2312?expand=1")
  })

  it("仓库地址带尾部斜杠时不产生双斜杠", () => {
    expect(buildCompareUrl("gitee", "https://gitee.com/o/r/", "main", "dev"))
      .toBe("https://gitee.com/o/r/compare/main...dev")
  })

  it("ssh:// 形式地址归一化为 https（含端口与 .git）", () => {
    expect(buildCompareUrl("github", "ssh://git@github.com:22/o/r.git", "main", "feat/x"))
      .toBe("https://github.com/o/r/compare/main...feat/x?expand=1")
  })

  it("不支持的平台或缺失参数返回 null", () => {
    expect(buildCompareUrl("cnb", "https://cnb.cool/o/r", "main", "dev")).toBeNull()
    expect(buildCompareUrl("github", undefined, "main", "dev")).toBeNull()
    expect(buildCompareUrl("github", "", "main", "dev")).toBeNull()
    expect(buildCompareUrl("github", "git://github.com/o/r.git", "main", "dev")).toBeNull()
    expect(buildCompareUrl("github", "https://github.com/o/r", "", "dev")).toBeNull()
    expect(buildCompareUrl("github", "https://github.com/o/r", "main", "  ")).toBeNull()
  })
})

describe("Gitea 站点地址 —— 归一化、回退与官网入口", () => {
  it("空白或历史坏值回退原默认地址，默认值也做同样归一化", () => {
    expect(resolveGiteaSiteUrl("")).toBe("http://kaigitea.s.3q.hair")
    expect(resolveGiteaSiteUrl("  ")).toBe("http://kaigitea.s.3q.hair")
    expect(resolveGiteaSiteUrl("not-a-url")).toBe("http://kaigitea.s.3q.hair")
    expect(resolveGiteaSiteUrl("ftp://git.example.com")).toBe("http://kaigitea.s.3q.hair")
    expect(resolveGiteaSiteUrl("https://git.example.com/gitea/")).toBe("https://git.example.com/gitea")
  })

  it("保留端口与子路径，去掉尾部斜杠并规范主机大小写", () => {
    expect(normalizeGiteaSiteUrl("  https://Git.Example.com:8443/gitea///  "))
      .toBe("https://git.example.com:8443/gitea")
    expect(normalizeGiteaSiteUrl("http://example.com/")).toBe("http://example.com")
    expect(normalizeGiteaSiteUrl("https://example.com/a/b/")).toBe("https://example.com/a/b")
  })

  it("拒绝非 http/https、凭据、查询参数与锚点", () => {
    expect(normalizeGiteaSiteUrl("")).toBeNull()
    expect(normalizeGiteaSiteUrl("git@git.example.com:o/r.git")).toBeNull()
    expect(normalizeGiteaSiteUrl("ftp://git.example.com")).toBeNull()
    expect(normalizeGiteaSiteUrl("javascript:alert(1)")).toBeNull()
    expect(normalizeGiteaSiteUrl("https://user:pass@git.example.com")).toBeNull()
    expect(normalizeGiteaSiteUrl("https://git.example.com/repo?tab=1")).toBeNull()
    expect(normalizeGiteaSiteUrl("https://git.example.com/#top")).toBeNull()
  })

  it("平台官网只替换 Gitea，其他平台保持官方站点", () => {
    expect(platformWebUrl("gitea", "https://git.example.com/gitea/")).toBe("https://git.example.com/gitea")
    expect(platformWebUrl("gitea", "")).toBe("http://kaigitea.s.3q.hair")
    expect(platformWebUrl("github", "https://git.example.com")).toBe("https://github.com")
    expect(platformWebUrl("gitee", "https://git.example.com")).toBe("https://gitee.com")
    expect(platformWebUrl("cnb", "https://git.example.com")).toBe("https://cnb.cool")
  })

  it("识别配置站点主机：兼容无 gitea 字样域名、scp/ssh、端口与大小写", () => {
    const site = "https://git.kai.example/gitea/"
    expect(isGiteaSiteHost("https://git.kai.example/o/r.git", site)).toBe(true)
    expect(isGiteaSiteHost("git@git.kai.example:o/r.git", site)).toBe(true)
    expect(isGiteaSiteHost("ssh://git@GIT.KAI.EXAMPLE:2222/o/r.git", site)).toBe(true)
    expect(isGiteaSiteHost("https://other.example/o/r.git", site)).toBe(false)
    expect(isGiteaSiteHost("https://github.com/o/r.git", site)).toBe(false)
    expect(isGiteaSiteHost("not-a-remote", site)).toBe(false)
    // 未配置时默认站点也参与识别（不依赖设置是否已落盘）
    expect(isGiteaSiteHost("https://kaigitea.s.3q.hair/kai/r.git", "")).toBe(true)
  })
})
