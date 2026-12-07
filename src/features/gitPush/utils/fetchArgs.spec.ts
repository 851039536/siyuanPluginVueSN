// fetchArgs.spec.ts —— 后台「需同步」单分支 fetch 参数构造
import { describe, expect, it } from "vitest"
import { buildBranchFetchArgs, isMissingRemoteRefError, isUnknownOptionError } from "./fetchArgs"

describe("buildBranchFetchArgs", () => {
  it("只更新当前分支的跟踪 ref（单分支 refspec）", () => {
    const args = buildBranchFetchArgs("origin", "main")
    expect(args[0]).toBe("fetch")
    expect(args).toContain("+refs/heads/main:refs/remotes/origin/main")
  })

  it("不传 --prune：后台检查不负责清理其他跟踪 ref", () => {
    expect(buildBranchFetchArgs("origin", "main")).not.toContain("--prune")
  })

  it("基础开关齐全：不拉 tag、不递归子模块", () => {
    const args = buildBranchFetchArgs("origin", "main")
    expect(args).toContain("--no-tags")
    expect(args).toContain("--no-recurse-submodules")
  })

  it("默认带可选开关（不写 FETCH_HEAD、不触发 auto-gc）", () => {
    const args = buildBranchFetchArgs("origin", "main")
    expect(args).toContain("--no-write-fetch-head")
    expect(args).toContain("--no-auto-gc")
  })

  it("optionalFlags=false 时只保留基础开关（老 git 回退路径）", () => {
    const args = buildBranchFetchArgs("origin", "release/1.0", { optionalFlags: false })
    expect(args).not.toContain("--no-write-fetch-head")
    expect(args).not.toContain("--no-auto-gc")
    expect(args).toContain("--no-tags")
    expect(args).toContain("+refs/heads/release/1.0:refs/remotes/origin/release/1.0")
  })
})

describe("isUnknownOptionError", () => {
  it("识别 git 的未知开关报错", () => {
    expect(isUnknownOptionError("error: unknown option `no-write-fetch-head'")).toBe(true)
    expect(isUnknownOptionError("fatal: unrecognized option '--no-auto-gc'")).toBe(true)
  })

  it("网络/权限类错误不误判为「不支持该开关」", () => {
    expect(isUnknownOptionError("fatal: unable to access 'https://example.com/repo.git'")).toBe(false)
  })
})

describe("isMissingRemoteRefError", () => {
  it("识别首次推送时远端没有该分支的报错", () => {
    expect(isMissingRemoteRefError("fatal: couldn't find remote ref refs/heads/feature")).toBe(true)
    expect(isMissingRemoteRefError("error: remote ref does not exist")).toBe(true)
  })

  it("网络/权限类错误不得误判为「远端没有该分支」", () => {
    expect(isMissingRemoteRefError("fatal: unable to access 'https://example.com/repo.git'")).toBe(false)
    expect(isMissingRemoteRefError("fatal: Authentication failed")).toBe(false)
  })
})
