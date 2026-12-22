// 「远程映射回写 projects」的纯函数单测。
//
// 背景：scheduler.refreshRemote 与 useRemoteMappingRefresh 各自实现过一份
// findIndex + 字段比对 + 换数组；抽成一个函数后，这里锁住三条契约：
//   · 映射真的变了 → 返回新数组（引用换掉，Vue 才能追踪）
//   · 映射没变 → 返回 null（调用方据此跳过渲染与状态重查）
//   · 项目已不在列表 → 返回 null（并发删除时不凭空插回）
import type { GitProject } from "../types/storage"
import { describe, expect, it } from "vitest"
import { applyRemoteMapping } from "./project"

function project(id: string, remotes: Partial<GitProject> = {}): GitProject {
  return {
    id,
    name: id,
    path: `E:/repos/${id}`,
    categoryId: "__ungrouped__",
    addedAt: 0,
    ...remotes,
  } as GitProject
}

describe("applyRemoteMapping", () => {
  it("远程映射变化：替换该项并返回新数组，原数组不被修改", () => {
    const list = [project("p1", { name: "新名字", starred: true }), project("p2")]
    const original = list[0]

    const next = applyRemoteMapping(
      list,
      "p1",
      project("p1", { name: "旧快照", starred: false, githubRemote: "origin" }),
    )

    expect(next).not.toBe(list)
    expect(next?.[0].githubRemote).toBe("origin")
    // 探测返回的是整份旧项目，只允许它改自己负责的远程字段。
    expect(next?.[0].name).toBe("新名字")
    expect(next?.[0].starred).toBe(true)
    expect(next?.[1]).toBe(list[1])
    // 原数组保持旧对象（调用方负责整体替换 projects.value）
    expect(list[0]).toBe(original)
    expect(list[0].githubRemote).toBeUndefined()
  })

  it("远程映射未变：返回 null（不触发渲染与状态重查）", () => {
    const list = [project("p1", { githubRemote: "origin", giteeRemote: "mirror" })]

    expect(applyRemoteMapping(list, "p1", project("p1", { githubRemote: "origin", giteeRemote: "mirror" }))).toBeNull()
  })

  it("只改非映射字段（如收藏）：也返回 null", () => {
    const list = [project("p1", { githubRemote: "origin" })]

    expect(applyRemoteMapping(list, "p1", { ...project("p1", { githubRemote: "origin" }), name: "改名" })).toBeNull()
  })

  it("项目已不在列表：返回 null（并发删除不复活）", () => {
    const list = [project("p2")]

    expect(applyRemoteMapping(list, "p1", project("p1", { githubRemote: "origin" }))).toBeNull()
  })
})
