import type { GitProject, GitPushManager } from "../types"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { showMessage } from "siyuan"
import { useProjectCrud } from "./useProjectCrud"

vi.mock("siyuan", () => ({ showMessage: vi.fn() }))

function project(starred = false): GitProject {
  return {
    id: "p1",
    name: "p1",
    path: "E:/repos/p1",
    categoryId: "__ungrouped__",
    addedAt: 1,
    starred,
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makeCrud(setStarred: GitPushManager["setStarred"], diskStarred = false) {
  let getProjects = async (): Promise<GitProject[]> => [project(diskStarred)]
  const manager = {
    getCategories: async () => [],
    getProjects: () => getProjects(),
    getAllTags: async () => [],
    setStarred,
  } as unknown as GitPushManager
  return {
    crud: useProjectCrud(manager),
    setReader(next: () => Promise<GitProject[]>) {
      getProjects = next
    },
  }
}

describe("首页收藏保存状态", () => {
  beforeEach(() => {
    vi.mocked(showMessage).mockClear()
  })

  it("点击立即显示目标但保持保存中；期间忽略重复点击并覆盖重载的旧磁盘值", async () => {
    const pending = deferred<GitProject | null>()
    const setStarred = vi.fn(() => pending.promise)
    const { crud } = makeCrud(setStarred)
    await crud.loadProjects()

    const saving = crud.toggleStar("p1")
    await crud.toggleStar("p1")
    expect(setStarred).toHaveBeenCalledTimes(1)
    expect(setStarred).toHaveBeenCalledWith("p1", true)
    expect(crud.projects.value[0].starred).toBe(true)
    expect(crud.starSaving.get("p1")).toBe(true)

    // 写入尚未确认时读到旧磁盘：界面保留目标，不能闪回。
    await crud.loadProjects()
    expect(crud.projects.value[0].starred).toBe(true)
    expect(crud.starSaving.has("p1")).toBe(true)

    pending.resolve(project(true))
    await saving
    expect(crud.projects.value[0].starred).toBe(true)
    expect(crud.starSaving.has("p1")).toBe(false)
  })

  it("落盘失败：恢复旧值、给出提示并释放保存中状态", async () => {
    const setStarred = vi.fn().mockRejectedValue(new Error("disk full"))
    const { crud } = makeCrud(setStarred)
    await crud.loadProjects()

    await crud.toggleStar("p1")

    expect(crud.projects.value[0].starred).toBe(false)
    expect(crud.starSaving.has("p1")).toBe(false)
    expect(showMessage).toHaveBeenCalledWith("收藏操作失败: disk full", 3000, "error")
  })

  it("保存返回的实际状态与目标相同才确认成功", async () => {
    const setStarred = vi.fn().mockResolvedValue(project(true))
    const { crud } = makeCrud(setStarred)
    await crud.loadProjects()

    await crud.toggleStar("p1")

    expect(crud.projects.value[0].starred).toBe(true)
    expect(crud.starSaving.has("p1")).toBe(false)
    expect(showMessage).not.toHaveBeenCalled()
  })

  it("保存后的实际值不符合目标：显示真实值并提示，不伪装成功", async () => {
    const setStarred = vi.fn().mockResolvedValue(project(false))
    const { crud } = makeCrud(setStarred)
    await crud.loadProjects()

    await crud.toggleStar("p1")

    expect(crud.projects.value[0].starred).toBe(false)
    expect(crud.starSaving.has("p1")).toBe(false)
    expect(showMessage).toHaveBeenCalledWith("收藏操作失败: 保存后的状态与目标不一致", 3000, "error")
  })

  it("保存前项目已从列表删除：不把它塞回列表", async () => {
    const pending = deferred<GitProject | null>()
    const setStarred = vi.fn(() => pending.promise)
    const { crud } = makeCrud(setStarred)
    await crud.loadProjects()
    const saving = crud.toggleStar("p1")
    crud.projects.value = []

    pending.resolve(null)
    await saving

    expect(crud.projects.value).toEqual([])
    expect(crud.starSaving.has("p1")).toBe(false)
  })

  it("列表读到一半时收藏保存完成，抵达的旧快照也不能把已确认的星标改回去", async () => {
    const read = deferred<GitProject[]>()
    const { crud, setReader } = makeCrud(vi.fn().mockResolvedValue(project(true)))
    await crud.loadProjects()
    setReader(() => read.promise)

    const reloading = crud.loadProjects()
    await crud.toggleStar("p1")
    expect(crud.projects.value[0].starred).toBe(true)
    expect(crud.starSaving.has("p1")).toBe(false)

    read.resolve([project(false)])
    await reloading

    expect(crud.projects.value[0].starred).toBe(true)
  })
})
