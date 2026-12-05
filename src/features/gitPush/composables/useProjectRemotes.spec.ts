// useProjectRemotes —— 「检测到远程即落库」回归
//
// 背景（用户实际踩过的坑）：在编辑弹窗里，`load()` 只把 `git remote -v` 的结果显示在
// 「Git 远程」行，不写项目映射。于是在终端里 `git remote add` 之后，弹窗明明看得到远程，
// 卡片推送却仍是灰的 —— 用户只能删掉远程再重加，或手动点保存。
//
// 本文件锁住：
//   A. 检测结果与已存映射不一致 ⇒ 自动落库并通知父层；
//   B. 映射已一致 ⇒ 不写盘、不通知（弹窗每次打开都会 load，不能白写项目 JSON）；
//   C. 草稿路径（与项目已保存路径不同）⇒ 绝不落库（不能把别的仓库远程写到本项目）。
import type { GitProject, GitRemoteInfo } from "../types/storage"
import type { GitPushManager } from "../types"
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { effectScope } from "vue"
import { useProjectRemotes } from "./useProjectRemotes"

// composable 在 effectScope 中执行时没有组件实例，onUnmounted 会打 Vue warn；
// 本测试只关心落库判据，静音该已知告警。
let warnSpy: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
})
afterEach(() => {
  warnSpy.mockRestore()
})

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

function githubRemote(name = "github"): GitRemoteInfo[] {
  return [{
    name,
    url: "git@github.com:me/repo.git",
    isGithub: true,
    isGitee: false,
    isCnb: false,
    isGitea: false,
  }]
}

interface SetupOptions {
  /** 弹窗中当前解析出的路径（默认 = 项目已保存路径） */
  path?: string
  project?: GitProject
  remotes?: GitRemoteInfo[]
  /** applyRemotes 是否抛错 */
  applyFails?: boolean
}

function setup(opts: SetupOptions = {}) {
  const project = opts.project ?? makeProject()
  const path = opts.path ?? project.path
  const applyRemotes = vi.fn(async () => {
    if (opts.applyFails) {
      throw new Error("write failed")
    }
    return project
  })
  const detectRemotes = vi.fn(async () => opts.remotes ?? githubRemote())
  const manager = {
    detectRemotes,
    applyRemotes,
  } as unknown as GitPushManager
  const onApplied = vi.fn()

  const scope = effectScope()
  const remotes = scope.run(() => useProjectRemotes({
    projectId: () => project.id,
    manager: () => manager,
    i18n: () => ({}),
    alive: () => true,
    project: () => project,
    getPath: () => path,
    pathKey: () => path,
    enabled: () => true,
    onApplied,
  }))!

  return {
    remotes,
    applyRemotes,
    detectRemotes,
    onApplied,
    scope,
    project,
  }
}

describe("useProjectRemotes —— 打开弹窗时的远程映射落库", () => {
  it("检测到新远程：立即落库并通知父层，不需要保存或删了重加", async () => {
    const { remotes, applyRemotes, onApplied, scope } = setup({
      project: makeProject({ githubUrl: "git@github.com:me/repo.git" }),
    })

    await remotes.load()

    expect(applyRemotes).toHaveBeenCalledTimes(1)
    expect(applyRemotes).toHaveBeenCalledWith("p1", githubRemote())
    expect(onApplied).toHaveBeenCalledTimes(1)
    scope.stop()
  })

  it("映射已经一致：不写盘、不通知（避免每次打开弹窗都白写一次项目 JSON）", async () => {
    const { remotes, applyRemotes, onApplied, scope } = setup({
      project: makeProject({ githubRemote: "github" }),
    })

    await remotes.load()

    expect(applyRemotes).not.toHaveBeenCalled()
    expect(onApplied).not.toHaveBeenCalled()
    scope.stop()
  })

  it("草稿路径（与项目已保存路径不同）：只更新界面列表，绝不落库", async () => {
    const { remotes, applyRemotes, onApplied, scope } = setup({
      path: "E:/demo/repo",
      project: makeProject(),
      remotes: githubRemote("github"),
    })

    await remotes.load()

    expect(applyRemotes).not.toHaveBeenCalled()
    expect(onApplied).not.toHaveBeenCalled()
    // 界面仍应显示检测结果
    expect(remotes.rows.value.map((r) => r.name)).toEqual(["GitHub"])
    scope.stop()
  })

  it("落库失败：保持弹窗可用，不通知父层（保存路径会再提示错误）", async () => {
    const { remotes, applyRemotes, onApplied, scope } = setup({ applyFails: true })

    await remotes.load()

    expect(applyRemotes).toHaveBeenCalledTimes(1)
    expect(onApplied).not.toHaveBeenCalled()
    expect(remotes.error.value).toBe("")
    scope.stop()
  })
})
