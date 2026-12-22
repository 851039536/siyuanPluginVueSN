// Gitea 换址扫描/执行：只迁移旧主机上的链接与远程，确认后写入并复核期间的手动修改
import type { GitProject, GitRemoteInfo } from "../types/storage"
import type { GiteaSiteUpdatePlan } from "../types/giteaSiteUpdate"
import { describe, expect, it } from "vitest"
import { GiteaSiteOps } from "./GiteaSiteOps"
import type { ProjectStore } from "./ProjectStore"
import type { RepoOps } from "./RepoOps"
import type { ProjectWriteLock } from "./ProjectWriteLock"

const OLD = "http://kaigitea.s.3q.hair"
const NEW = "https://git.kai.example/gitea"

function makeProject(overrides: Partial<GitProject>): GitProject {
  return {
    id: "p1",
    name: "项目一",
    path: "E:/repos/p1",
    categoryId: "c1",
    addedAt: 0,
    ...overrides,
  }
}

function remote(name: string, url: string, overrides: Partial<GitRemoteInfo> = {}): GitRemoteInfo {
  return {
    name,
    url,
    isGithub: false,
    isGitee: false,
    isGitea: false,
    isCnb: false,
    ...overrides,
  }
}

function makeOps(
  projects: GitProject[],
  remotesByPath: Record<string, GitRemoteInfo[] | Error>,
  initialUrls: Record<string, Record<string, string>> = {},
  hooks: {
    updateProjectMeta?: (id: string, patch: Partial<GitProject>) => Promise<GitProject | null>
    setRemoteUrl?: (path: string, name: string, url: string) => Promise<void>
  } = {},
) {
  const detectedPaths: string[] = []
  const urls = new Map<string, Map<string, string>>()
  for (const [path, byName] of Object.entries(initialUrls)) {
    urls.set(path, new Map(Object.entries(byName)))
  }
  const setCalls: Array<{ path: string; name: string; url: string }> = []
  const store = {
    getProjects: async () => projects,
    getProjectById: async (id: string) => projects.find((p) => p.id === id),
    detectRemotesStrict: async (path: string) => {
      detectedPaths.push(path)
      const result = remotesByPath[path]
      if (result instanceof Error) throw result
      return result ?? []
    },
    updateProjectMeta: async (id: string, patch: Partial<GitProject>) => {
      if (hooks.updateProjectMeta) return hooks.updateProjectMeta(id, patch)
      const project = projects.find((p) => p.id === id)
      if (!project) return null
      Object.assign(project, patch)
      return project
    },
  } as unknown as ProjectStore
  const repoOps = {
    getRemoteUrl: async (path: string, name: string) => urls.get(path)?.get(name) ?? "",
    setRemoteUrl: async (path: string, name: string, url: string) => {
      if (hooks.setRemoteUrl) await hooks.setRemoteUrl(path, name, url)
      setCalls.push({ path, name, url })
      urls.get(path)?.set(name, url)
    },
  } as unknown as RepoOps
  const writeLock = {
    runExclusive: async <T>(_path: string, fn: () => Promise<T>) => fn(),
  } as unknown as ProjectWriteLock
  return { ops: new GiteaSiteOps(store, repoOps, writeLock), detectedPaths, setCalls, urls }
}

describe("GiteaSiteOps.scan", () => {
  it("只扫描登记过 Gitea 链接/远程的项目，并分别列出仓库链接与匹配的远程", async () => {
    const p1 = makeProject({
      giteaUrl: `${OLD}/kai/GitDesk.git`,
      giteaRemote: "origin",
    })
    const p2 = makeProject({ id: "p2", name: "未登记 Gitea", path: "E:/repos/p2" })
    const p3 = makeProject({ id: "p3", name: "仅链接", path: "E:/repos/p3", giteaUrl: `${OLD}/kai/Other.git` })
    const { ops, detectedPaths } = makeOps([p1, p2, p3], {
      "E:/repos/p1": [
        remote("origin", `${OLD}/kai/GitDesk.git`),
        remote("github", "https://github.com/kai/GitDesk.git", { isGithub: true }),
      ],
      "E:/repos/p2": [remote("origin", `${OLD}/kai/Hidden.git`)],
      "E:/repos/p3": new Error("not a git repository"),
    })

    const plan = await ops.scan(OLD, NEW)

    expect(detectedPaths).toEqual(["E:/repos/p1", "E:/repos/p3"])
    expect(plan.items).toEqual([
      {
        projectId: "p1",
        projectName: "项目一",
        path: "E:/repos/p1",
        link: { from: `${OLD}/kai/GitDesk.git`, to: `${NEW}/kai/GitDesk.git` },
        remotes: [{ name: "origin", from: `${OLD}/kai/GitDesk.git`, to: `${NEW}/kai/GitDesk.git` }],
      },
      {
        projectId: "p3",
        projectName: "仅链接",
        path: "E:/repos/p3",
        link: { from: `${OLD}/kai/Other.git`, to: `${NEW}/kai/Other.git` },
        remotes: [],
      },
    ])
    expect(plan.unreadable).toEqual([{ projectId: "p3", projectName: "仅链接" }])
    // 扫描是只读的
    expect(p1.giteaUrl).toBe(`${OLD}/kai/GitDesk.git`)
  })
})

describe("GiteaSiteOps.apply", () => {
  it("确认后同时更新项目链接与对应 git remote，不动其他平台的远程", async () => {
    const project = makeProject({
      giteaUrl: `${OLD}/kai/GitDesk.git`,
      giteaRemote: "origin",
    })
    const { ops, setCalls, urls } = makeOps(
      [project],
      {
        "E:/repos/p1": [
          remote("origin", `${OLD}/kai/GitDesk.git`),
          remote("github", "https://github.com/kai/GitDesk.git", { isGithub: true }),
        ],
      },
      { "E:/repos/p1": { origin: `${OLD}/kai/GitDesk.git`, github: "https://github.com/kai/GitDesk.git" } },
    )
    const plan = await ops.scan(OLD, NEW)

    const result = await ops.apply(plan)

    expect(project.giteaUrl).toBe(`${NEW}/kai/GitDesk.git`)
    expect(setCalls).toEqual([{ path: "E:/repos/p1", name: "origin", url: `${NEW}/kai/GitDesk.git` }])
    expect(urls.get("E:/repos/p1")?.get("github")).toBe("https://github.com/kai/GitDesk.git")
    expect(result).toMatchObject({
      updatedProjectIds: ["p1"],
      updatedLinks: 1,
      updatedRemotes: 1,
      skipped: 0,
      failed: [],
    })
  })

  it("执行前复核当前值：期间被手动改掉的链接/远程和变化的路径会跳过，不覆盖新值", async () => {
    const linkStale = makeProject({ id: "p1", name: "链接已被改", path: "E:/repos/p1", giteaRemote: "origin" })
    const pathChanged = makeProject({ id: "p2", name: "路径已改", path: "E:/repos/old", giteaUrl: `${OLD}/kai/Two.git` })
    const { ops, setCalls, urls } = makeOps(
      [linkStale, pathChanged],
      {
        "E:/repos/p1": [remote("origin", `${OLD}/kai/One.git`)],
        "E:/repos/old": [remote("origin", `${OLD}/kai/Two.git`)],
      },
      { "E:/repos/p1": { origin: `${OLD}/kai/One.git` } },
    )
    // 先拿到计划，再由用户/其他界面改掉扫描时的值
    linkStale.giteaUrl = `${OLD}/kai/One.git`
    const plan: GiteaSiteUpdatePlan = await ops.scan(OLD, NEW)
    linkStale.giteaUrl = "https://manually.changed/one"
    urls.get("E:/repos/p1")?.set("origin", "https://manually.changed/one.git")
    pathChanged.path = "E:/repos/new"

    const result = await ops.apply(plan)

    expect(setCalls).toEqual([])
    expect(linkStale.giteaUrl).toBe("https://manually.changed/one")
    expect(pathChanged.giteaUrl).toBe(`${NEW}/kai/Two.git`)
    expect(result).toMatchObject({
      updatedProjectIds: ["p2"],
      updatedLinks: 1,
      updatedRemotes: 0,
      skipped: 3,
    })
  })

  it("单项失败进入 failed 且不阻断其他更新", async () => {
    const project = makeProject({ giteaUrl: `${OLD}/kai/GitDesk.git`, giteaRemote: "origin" })
    const p2 = makeProject({
      id: "p2",
      name: "另一项目",
      path: "E:/repos/p2",
      giteaUrl: `${OLD}/kai/Two.git`,
    })
    const { ops } = makeOps(
      [project, p2],
      { "E:/repos/p1": [remote("origin", `${OLD}/kai/GitDesk.git`)], "E:/repos/p2": [] },
      { "E:/repos/p1": { origin: `${OLD}/kai/GitDesk.git` } },
      {
        updateProjectMeta: async (id, patch) => {
          if (id === "p1") throw new Error("disk full")
          const target = p2
          Object.assign(target, patch)
          return target
        },
      },
    )
    const plan = await ops.scan(OLD, NEW)

    const result = await ops.apply(plan)

    expect(project.giteaUrl).toBe(`${OLD}/kai/GitDesk.git`)
    expect(p2.giteaUrl).toBe(`${NEW}/kai/Two.git`)
    // 链接更新失败不阻断同一项目的远程更新
    expect(result.updatedLinks).toBe(1)
    expect(result.updatedRemotes).toBe(1)
    expect(result.updatedProjectIds).toEqual(["p1", "p2"])
    expect(result.failed).toHaveLength(1)
    expect(result.failed[0]?.projectName).toBe("项目一")
    expect(result.failed[0]?.message).toContain("disk full")
  })
})
