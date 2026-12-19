import type { GitProject, GitPushStorage } from "../types/storage"
import type { GitExecutor } from "./GitExecutor"
import { describe, expect, it } from "vitest"
import { UNGROUPED_ID } from "../types/storage"
import { ProjectStore } from "./ProjectStore"

function project(overrides: Partial<GitProject> = {}): GitProject {
  return {
    id: "p1",
    name: "Repo",
    path: "E:/code/repo",
    categoryId: UNGROUPED_ID,
    addedAt: 1000,
    ...overrides,
  }
}

function makeStore(initial: GitProject[]) {
  let saved = initial
  let saves = 0
  const storage = {
    projects: {
      loadOrDefault: async () => saved,
      load: async () => saved,
      save: async (value: GitProject[]) => {
        saves++
        saved = value
        return true
      },
    },
    categories: {
      loadOrDefault: async () => [],
      load: async () => [],
      save: async () => true,
    },
    tags: {
      loadOrDefault: async () => [],
      load: async () => [],
      save: async () => true,
    },
  } as unknown as GitPushStorage
  const executor = { execGit: async () => "" } as unknown as GitExecutor
  return { store: new ProjectStore(storage, executor), getSaved: () => saved, getSaves: () => saves }
}

describe("ProjectStore.addProject 路径唯一性", () => {
  it("主路径或备选路径命中现有项目时拒绝，且不写盘", async () => {
    const { store, getSaves } = makeStore([
      project({ path: "E:/code/repo", localPaths: ["D:/copy/repo"] }),
    ])
    await expect(store.addProject("另一个名字", "d:\\copy\\repo\\")).rejects.toThrow("项目路径已存在")
    await expect(store.addProject("另一个名字", "E:/CODE/REPO")).rejects.toThrow("Repo")
    expect(getSaves()).toBe(0)
  })

  it("并发新增同一路径只有一次成功", async () => {
    const { store, getSaved, getSaves } = makeStore([])
    const results = await Promise.allSettled([
      store.addProject("A", "E:/code/same"),
      store.addProject("B", "e:\\code\\same\\"),
    ])
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1)
    expect(results.filter(result => result.status === "rejected")).toHaveLength(1)
    expect(getSaved()).toHaveLength(1)
    expect(getSaves()).toBe(1)
  })
})
