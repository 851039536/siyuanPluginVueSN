// 远程映射自愈回归：`.git/config` 变化后必须「先重算映射、再按新映射重查状态」
//
// 锁住用户实际踩过的坑：远程是终端里 `git remote add` 加的 ⇒ 项目 `*Remote` 字段为空 ⇒
// 卡片推送灰、且 tooltip 误报「没有待推送的提交」。修复后：
//   A. 映射变化 → 替换项目对象并强制重查 pushStatus（否则 ahead 仍按空远程算）；
//   B. 映射未变化 → 不替换数组、不重查状态（改 user.name 等 config 写入不该有额外进程）；
//   C. 同一项目在节流窗口内重复触发只探测一次（一次 remote add 可能连写多次 config）。
import type { GitProject } from "../types/storage"
import {
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { ref } from "vue"
import { useRemoteMappingRefresh } from "./useRemoteMappingRefresh"

function makeProject(patch: Partial<GitProject> = {}): GitProject {
  return {
    id: "p1",
    name: "p1",
    path: "E:/repos/p1",
    categoryId: "c1",
    addedAt: 0,
    ...patch,
  } as GitProject
}

function setup(opts: {
  current?: GitProject
  updated?: GitProject | null
  now?: () => number
} = {}) {
  const projects = ref<GitProject[]>([opts.current ?? makeProject()])
  const refreshRemotes = vi.fn(async () => (opts.updated === undefined ? null : opts.updated))
  const loadPushStatus = vi.fn(async () => {})
  const mapping = useRemoteMappingRefresh({
    manager: { refreshRemotes },
    projects,
    scheduler: { loadPushStatus },
    now: opts.now,
  })
  return {
    projects,
    refreshRemotes,
    loadPushStatus,
    mapping,
  }
}

describe("useRemoteMappingRefresh", () => {
  it("映射变化：替换项目对象并强制重查推送状态", async () => {
    const updated = makeProject({ githubRemote: "github" })
    const { projects, loadPushStatus, mapping } = setup({ current: makeProject(), updated })
    const before = projects.value

    await mapping.refresh("p1")

    // 数组引用必须换新（Vue ref 会对元素做代理，toEqual 比较内容；数组引用证明触发了响应式更新）
    expect(projects.value).not.toBe(before)
    expect(projects.value[0]).toEqual(updated)
    expect(loadPushStatus).toHaveBeenCalledWith("p1", { force: true })
  })

  it("映射未变化：不替换数组、不重查状态", async () => {
    const updated = makeProject({ githubRemote: "github" })
    const { projects, loadPushStatus, mapping } = setup({ current: updated, updated })
    const before = projects.value

    await mapping.refresh("p1")

    expect(projects.value).toBe(before)
    expect(loadPushStatus).not.toHaveBeenCalled()
  })

  it("探测返回 null（项目已删除 / 路径失效）：静默忽略", async () => {
    const { projects, loadPushStatus, mapping } = setup({ updated: null })
    const before = projects.value

    await mapping.refresh("p1")

    expect(projects.value).toBe(before)
    expect(loadPushStatus).not.toHaveBeenCalled()
  })

  it("项目不在列表里：不写入任何状态", async () => {
    const updated = makeProject({ githubRemote: "github" })
    const { projects, loadPushStatus, mapping } = setup({ updated })

    await mapping.refresh("missing")

    expect(projects.value).toHaveLength(1)
    expect(loadPushStatus).not.toHaveBeenCalled()
  })

  it("同一项目节流窗口内只探测一次，窗口外恢复", async () => {
    let now = 10_000
    const updated = makeProject({ githubRemote: "github" })
    const { refreshRemotes, mapping } = setup({ updated, now: () => now })

    await mapping.refresh("p1")
    expect(refreshRemotes).toHaveBeenCalledTimes(1)

    now += 500
    await mapping.refresh("p1")
    expect(refreshRemotes).toHaveBeenCalledTimes(1)

    now += 2000
    await mapping.refresh("p1")
    expect(refreshRemotes).toHaveBeenCalledTimes(2)
  })

  it("探测在飞时重复触发不会并发发第二条 git remote -v", async () => {
    const updated = makeProject({ githubRemote: "github" })
    let release!: (project: GitProject) => void
    const first = new Promise<GitProject>((resolve) => {
      release = resolve
    })
    const refreshRemotes = vi.fn(() => first)
    const loadPushStatus = vi.fn(async () => {})
    const mapping = useRemoteMappingRefresh({
      manager: { refreshRemotes },
      projects: ref([makeProject()]),
      scheduler: { loadPushStatus },
    })

    const running = mapping.refresh("p1")
    await mapping.refresh("p1")
    expect(refreshRemotes).toHaveBeenCalledTimes(1)

    release(updated)
    await running
    expect(loadPushStatus).toHaveBeenCalledTimes(1)
  })
})
