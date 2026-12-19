// 克隆添加编排的真实文件系统 / Git 回归：不访问外网，用临时裸仓库作为源
import type { GitProject, GitPushStorage } from "../types/storage"
import type { GitExecutor } from "./GitExecutor"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { afterEach, describe, expect, it } from "vitest"
import { UNGROUPED_ID } from "../types/storage"
import { GitExecutor as RealGitExecutor } from "./GitExecutor"
import { ProjectCloneOps } from "./ProjectCloneOps"
import { ProjectStore } from "./ProjectStore"
import { RepoOps } from "./RepoOps"

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "gitdesk-clone-ops-"))
  tempDirs.push(dir)
  return dir
}

function makeBareRepo(parent: string, name: string): string {
  const repo = join(parent, name)
  execFileSync("git", ["init", "-q", "--bare", repo])
  return repo
}

function makeStore(initial: GitProject[] = []) {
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
  const executor = new RealGitExecutor({} as GitPushStorage)
  return { store: new ProjectStore(storage, executor), getSaved: () => saved, getSaves: () => saves }
}

function cloneDirNames(parent: string): string[] {
  return readdirSync(parent).filter(name => name.startsWith(".gitdesk-clone-"))
}

describe("ProjectCloneOps 克隆并新增项目", () => {
  it("本地裸仓库克隆成功后才写入项目记录", async () => {
    const root = makeTempDir()
    const remote = makeBareRepo(root, "demo.git")
    const clones = join(root, "clones")
    mkdirSync(clones)
    const { store } = makeStore()
    const ops = new ProjectCloneOps(new RepoOps(new RealGitExecutor({} as GitPushStorage)), store)
    const output: string[] = []
    const phases: string[] = []

    const added = await ops.cloneAndAddProject({
      name: "演示仓库",
      categoryId: "work",
      parentDir: clones,
      url: pathToFileURL(remote).href,
    }, chunk => output.push(chunk), phase => phases.push(phase))

    expect(added.name).toBe("演示仓库")
    expect(added.categoryId).toBe("work")
    expect(added.path).toBe(join(clones, "demo"))
    expect(existsSync(join(added.path, ".git", "HEAD"))).toBe(true)
    expect(await store.getProjects()).toHaveLength(1)
    expect(cloneDirNames(clones)).toEqual([])
    expect(output.join("")).not.toContain(remote)
    expect(output.join("")).not.toContain(".gitdesk-clone-")
    expect(phases).toEqual(["cloning", "adding"])
  })

  it("目标路径已属于项目时在克隆前拒绝", async () => {
    const root = makeTempDir()
    const clones = join(root, "clones")
    mkdirSync(clones)
    const { store, getSaves } = makeStore([{
      id: "p1",
      name: "已有",
      path: join(clones, "missing"),
      categoryId: UNGROUPED_ID,
      addedAt: 1,
    }])
    const ops = new ProjectCloneOps(new RepoOps(new RealGitExecutor({} as GitPushStorage)), store)

    await expect(ops.cloneAndAddProject({
      name: "另一个名字",
      categoryId: UNGROUPED_ID,
      parentDir: clones,
      url: pathToFileURL(join(root, "missing.git")).href,
    })).rejects.toThrow("项目路径已存在")

    expect(existsSync(join(clones, "missing"))).toBe(false)
    expect(getSaves()).toBe(0)
  })

  it("克隆失败不写项目，也不留下目标目录或临时目录", async () => {
    const root = makeTempDir()
    const clones = join(root, "clones")
    mkdirSync(clones)
    const { store, getSaves } = makeStore()
    const ops = new ProjectCloneOps(new RepoOps(new RealGitExecutor({} as GitPushStorage)), store)

    await expect(ops.cloneAndAddProject({
      name: "失败仓库",
      categoryId: UNGROUPED_ID,
      parentDir: clones,
      url: pathToFileURL(join(root, "does-not-exist.git")).href,
    })).rejects.toThrow()

    expect(existsSync(join(clones, "does-not-exist"))).toBe(false)
    expect(cloneDirNames(clones)).toEqual([])
    expect(getSaves()).toBe(0)
  })

  it("取消克隆后不写项目，并清理本次创建的临时目录", async () => {
    const root = makeTempDir()
    const clones = join(root, "clones")
    mkdirSync(clones)
    let cloneStarted!: () => void
    const started = new Promise<void>(resolve => { cloneStarted = resolve })
    const executor = {
      execGit: async (
        _cwd: string,
        args: string[],
        signal?: AbortSignal,
        _timeout?: number,
        onOutput?: (chunk: string) => void,
      ) => {
        if (args[0] !== "clone") return ""
        const staging = args[args.length - 1]
        writeFileSync(join(staging, "partial"), "incomplete")
        onOutput?.("Receiving objects: 1%\r")
        cloneStarted()
        await new Promise<void>((_resolve, reject) => {
          const fail = () => {
            const error = new Error("killed")
            error.name = "AbortError"
            reject(error)
          }
          if (signal?.aborted) fail()
          else signal?.addEventListener("abort", fail, { once: true })
        })
        return ""
      },
    } as unknown as GitExecutor
    const { store, getSaves } = makeStore()
    const ops = new ProjectCloneOps(new RepoOps(executor), store)
    const controller = new AbortController()

    const pending = ops.cloneAndAddProject({
      name: "取消仓库",
      categoryId: UNGROUPED_ID,
      parentDir: clones,
      url: "https://example.com/team/cancel.git",
      signal: controller.signal,
    })
    await started
    controller.abort()

    await expect(pending).rejects.toMatchObject({ name: "AbortError" })
    expect(existsSync(join(clones, "cancel"))).toBe(false)
    expect(cloneDirNames(clones)).toEqual([])
    expect(getSaves()).toBe(0)
  })

  it("同一目标正在克隆时拒绝第二个入口，不并发写同一个目录", async () => {
    const root = makeTempDir()
    const clones = join(root, "clones")
    mkdirSync(clones)
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let started!: () => void
    const cloneStarted = new Promise<void>(resolve => { started = resolve })
    const executor = {
      execGit: async (_cwd: string, args: string[]) => {
        if (args[0] !== "clone") return ""
        started()
        await gate
        return ""
      },
    } as unknown as GitExecutor
    const { store } = makeStore()
    const ops = new ProjectCloneOps(new RepoOps(executor), store)
    const first = ops.cloneAndAddProject({
      name: "第一个",
      categoryId: UNGROUPED_ID,
      parentDir: clones,
      url: "https://example.com/team/same.git",
    })
    await cloneStarted

    await expect(ops.cloneAndAddProject({
      name: "第二个",
      categoryId: UNGROUPED_ID,
      parentDir: clones,
      url: "https://example.com/team/same.git",
    })).rejects.toThrow("正在克隆")

    release()
    await expect(first).resolves.toMatchObject({ name: "第一个" })
  })

  it("克隆成功但落库失败时保留完整目录并在错误中给出路径", async () => {
    const root = makeTempDir()
    const remote = makeBareRepo(root, "keep.git")
    const clones = join(root, "clones")
    mkdirSync(clones)
    const { store } = makeStore()
    store.addProject = async () => { throw new Error("disk full") }
    const ops = new ProjectCloneOps(new RepoOps(new RealGitExecutor({} as GitPushStorage)), store)

    await expect(ops.cloneAndAddProject({
      name: "保留目录",
      categoryId: UNGROUPED_ID,
      parentDir: clones,
      url: pathToFileURL(remote).href,
    })).rejects.toThrow(`仓库已克隆到 "${join(clones, "keep")}"`)

    expect(existsSync(join(clones, "keep", ".git", "HEAD"))).toBe(true)
    expect(cloneDirNames(clones)).toEqual([])
  })
})
