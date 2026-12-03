// 仓库清理「当前项目」解析单测（纯函数，无 DOM / 无 git）
import { describe, expect, it } from "vitest"
import { resolveRepoCleanProjectId } from "./repoCleanContext"

/** 项目列表最小样本（只需 id 参与判定） */
const PROJECTS = [{ id: "a" }, { id: "b" }]

describe("resolveRepoCleanProjectId", () => {
  it("上下文项目有效时优先于持久化偏好", () => {
    expect(resolveRepoCleanProjectId(PROJECTS, "a", "b")).toBe("b")
  })

  it("上下文项目无效时回退到持久化偏好", () => {
    expect(resolveRepoCleanProjectId(PROJECTS, "a", "deleted")).toBe("a")
    expect(resolveRepoCleanProjectId(PROJECTS, "a", "")).toBe("a")
  })

  it("两者都无效时回退到项目列表首个", () => {
    expect(resolveRepoCleanProjectId(PROJECTS, "deleted", "also-deleted")).toBe("a")
    expect(resolveRepoCleanProjectId(PROJECTS, "", "")).toBe("a")
  })

  it("无项目时返回空串（不把悬空 id 传下去）", () => {
    expect(resolveRepoCleanProjectId([], "a", "b")).toBe("")
  })
})
