// src/features/s3Backup/modules/backupScanner.spec.ts — 数据目录扫描（并发 / 阈值早退 / 增量 stat）
import { join, normalize } from "node:path"
import { describe, expect, it } from "vitest"
import { BackupError } from "../types"
import {
  scanLatestData,
  statChangedPaths,
} from "./backupScanner"
import { NATIVE_SYNC_PATH_FILTER } from "./nativeSyncScope"

const ROOT = join("/virtual", "workspace", "data")
const SKIP_DIRS = new Set(["temp", ".recycle", "filesys_status_check"])

/**
 * 由「绝对路径 → mtime(ms)」构造只读 fs.promises 替身。
 * 目录结构从路径前缀推导，stat / readdir 调用次数分别记账，用于断言早退是否真的生效。
 */
function makeFs(files: Record<string, number>, options: { failDirs?: string[] } = {}) {
  const statCalls: string[] = []
  const readdirCalls: string[] = []
  const key = (p: string) => normalize(p).replace(/\\/g, "/")
  const entries = Object.entries(files).map(([full, mtime]) => ({ full: key(full), mtime }))
  const failDirs = new Set((options.failDirs ?? []).map(key))

  const fs = {
    async readdir(dir: string) {
      const dirKey = key(dir)
      readdirCalls.push(dirKey)
      if (failDirs.has(dirKey)) {
        throw new Error("EACCES: permission denied")
      }
      const names = new Map<string, "dir" | "file">()
      const prefix = `${dirKey}/`
      for (const entry of entries) {
        if (!entry.full.startsWith(prefix)) {
          continue
        }
        const rest = entry.full.slice(prefix.length)
        const slash = rest.indexOf("/")
        if (slash === -1) {
          names.set(rest, "file")
        } else if (!names.has(rest.slice(0, slash))) {
          names.set(rest.slice(0, slash), "dir")
        }
      }
      // 插入顺序 = files 的声明顺序，测试据此控制遍历次序
      return [...names].map(([name, kind]) => ({
        name,
        isDirectory: () => kind === "dir",
        isFile: () => kind === "file",
      }))
    },
    async stat(p: string) {
      const pathKey = key(p)
      statCalls.push(pathKey)
      const match = entries.find((entry) => entry.full === pathKey)
      if (match) {
        return { mtime: new Date(match.mtime), size: 1, isFile: () => true }
      }
      // 目录本身不是文件条目：按 Node 语义返回 isFile=false（目录事件由 fs.watch 上报）
      const isDir = entries.some((entry) => entry.full.startsWith(`${pathKey}/`))
      if (isDir) {
        return { mtime: new Date(1), size: 0, isFile: () => false }
      }
      throw new Error("ENOENT: no such file or directory")
    },
  }

  return { fs, statCalls, readdirCalls, key }
}

describe("scanLatestData", () => {
  it("递归取最大 mtime，并统计文件数", async () => {
    const { fs } = makeFs({
      [join(ROOT, "a.sy")]: 1000,
      [join(ROOT, "b.sy")]: 3000,
      [join(ROOT, "sub", "c.sy")]: 2000,
    })
    const result = await scanLatestData({ fs, path: { join } }, ROOT, SKIP_DIRS)
    expect(result.latest).toEqual({
      relativePath: "b.sy",
      mtime: 3000,
      size: 1,
    })
    expect(result.fileCount).toBe(3)
    expect(result.skippedCount).toBe(0)
  })

  it("跳过 temp / .recycle / filesys_status_check（其最新时间不参与比较）", async () => {
    const { fs } = makeFs({
      [join(ROOT, "temp", "a.sy")]: 9000,
      [join(ROOT, ".recycle", "b.sy")]: 9000,
      [join(ROOT, "filesys_status_check", "check_consistency")]: 9000,
      [join(ROOT, "assets", "c.png")]: 500,
    })
    const result = await scanLatestData({ fs, path: { join } }, ROOT, SKIP_DIRS)
    expect(result.latest?.relativePath).toBe("assets/c.png")
    expect(result.fileCount).toBe(1)
  })

  it("pathFilter 只统计思源同步范围内的文件（视图状态 / 本地配置不计入）", async () => {
    const { fs } = makeFs({
      [join(ROOT, "storage", "view-state.json")]: 9000,
      [join(ROOT, ".siyuan", "conf.json")]: 8000,
      [join(ROOT, "notes", ".hidden.sy")]: 7000,
      [join(ROOT, "notes", "a.sy")]: 1000,
    })
    const result = await scanLatestData({ fs, path: { join } }, ROOT, SKIP_DIRS, {
      threshold: 5000,
      pathFilter: NATIVE_SYNC_PATH_FILTER,
    })
    // 不参与同步的文件即使更新也不能命中阈值，否则结论会永久是「本地较新」
    expect(result.latest).toEqual({
      relativePath: "notes/a.sy",
      mtime: 1000,
      size: 1,
    })
    expect(result.fileCount).toBe(1)
  })

  it("pathFilter 下 .siyuan/syncignore 仍参与比较（它是会同步的规则文件）", async () => {
    const { fs } = makeFs({
      [join(ROOT, ".siyuan", "syncignore")]: 6000,
      [join(ROOT, "notes", "a.sy")]: 1000,
    })
    const result = await scanLatestData({ fs, path: { join } }, ROOT, SKIP_DIRS, {
      threshold: 5000,
      pathFilter: NATIVE_SYNC_PATH_FILTER,
    })
    expect(result.latest).toEqual({
      relativePath: ".siyuan/syncignore",
      mtime: 6000,
      size: 1,
    })
  })

  it("阈值命中即停止遍历：新目录排在前时只 stat 一个文件", async () => {    const files: Record<string, number> = {
      // 目录顺序由声明顺序决定：newer/ 在前
      [join(ROOT, "newer", "fresh.sy")]: 10_000,
    }
    for (let i = 0; i < 200; i++) {
      files[join(ROOT, "older", `${i}.sy`)] = 1000
    }
    const { fs, statCalls } = makeFs(files)

    const result = await scanLatestData({ fs, path: { join } }, ROOT, SKIP_DIRS, { threshold: 5000 })
    expect(result.latest).toEqual({
      relativePath: "newer/fresh.sy",
      mtime: 10_000,
      size: 1,
    })
    expect(statCalls).toHaveLength(1)

    // 无阈值时必须走完全部文件才能给出「全局最新」
    const full = makeFs(files)
    const fullResult = await scanLatestData({ fs: full.fs, path: { join } }, ROOT, SKIP_DIRS)
    expect(fullResult.latest?.mtime).toBe(10_000)
    expect(fullResult.fileCount).toBe(201)
  })

  it("全量扫描即使无阈值也不漏掉并发批次里的最大值", async () => {
    const files: Record<string, number> = {}
    for (let i = 0; i < 64; i++) {
      files[join(ROOT, "many", `${i}.sy`)] = i * 10
    }
    const { fs } = makeFs(files)
    const result = await scanLatestData({ fs, path: { join } }, ROOT, SKIP_DIRS, { threshold: null })
    expect(result.latest?.mtime).toBe(630)
    expect(result.fileCount).toBe(64)
  })

  it("空目录返回 latest=null / fileCount=0（调用方据此判 emptyWorkspace）", async () => {
    const { fs } = makeFs({})
    const result = await scanLatestData({ fs, path: { join } }, ROOT, SKIP_DIRS)
    expect(result).toEqual({
      latest: null,
      fileCount: 0,
      skippedCount: 0,
    })
  })

  it("目录不可读抛 BackupError(scanDirFailed)，不把读取失败当作「没有更新」", async () => {
    const sub = join(ROOT, "locked")
    const { fs } = makeFs({ [join(sub, "a.sy")]: 1000 }, { failDirs: [sub] })
    await expect(scanLatestData({ fs, path: { join } }, ROOT, SKIP_DIRS)).rejects.toMatchObject({
      name: "BackupError",
      code: "scanDirFailed",
    })
    await expect(scanLatestData({ fs, path: { join } }, ROOT, SKIP_DIRS)).rejects.toBeInstanceOf(BackupError)
  })
})

describe("statChangedPaths", () => {
  it("只 stat 给定路径，取其中最新；不遍历目录", async () => {
    const { fs, statCalls, readdirCalls } = makeFs({
      [join(ROOT, "a.sy")]: 1000,
      [join(ROOT, "b.sy")]: 4000,
      [join(ROOT, "unrelated.sy")]: 9000,
    })
    const result = await statChangedPaths({ fs, path: { join } }, ROOT, ["a.sy", "b.sy"], 5000)
    expect(result.latest).toEqual({
      relativePath: "b.sy",
      mtime: 4000,
      size: 1,
    })
    expect(result.fileCount).toBe(2)
    expect(result.skippedCount).toBe(0)
    expect(statCalls).toHaveLength(2)
    expect(readdirCalls).toHaveLength(0)
  })

  it("已删除 / 不可读的路径用事件时刻兜底（删除也是「本地有未同步修改」）", async () => {
    const { fs } = makeFs({ [join(ROOT, "a.sy")]: 1000 })
    const result = await statChangedPaths({ fs, path: { join } }, ROOT, ["a.sy", "gone.sy"], 5000)
    expect(result.latest).toEqual({
      relativePath: "gone.sy",
      mtime: 5000,
      size: 0,
    })
    expect(result.skippedCount).toBe(1)
    expect(result.fileCount).toBe(2)
  })

  it("真实文件比事件时刻更新时取真实 mtime", async () => {
    const { fs } = makeFs({ [join(ROOT, "a.sy")]: 9000 })
    const result = await statChangedPaths({ fs, path: { join } }, ROOT, ["a.sy", "gone.sy"], 5000)
    expect(result.latest?.relativePath).toBe("a.sy")
    expect(result.latest?.mtime).toBe(9000)
  })

  it("目录事件（stat 非文件）不参与比较、不计入 fileCount", async () => {
    const { fs } = makeFs({ [join(ROOT, "assets", "a.png")]: 1000 })
    const result = await statChangedPaths(
      { fs, path: { join } },
      ROOT,
      ["assets", "assets/a.png"],
      5000,
    )
    expect(result.latest).toEqual({
      relativePath: "assets/a.png",
      mtime: 1000,
      size: 1,
    })
    expect(result.fileCount).toBe(1)
  })

  it("过滤越界路径（../、绝对路径、盘符）且不计入 fileCount", async () => {
    const { fs, statCalls } = makeFs({ [join(ROOT, "a.sy")]: 1000 })
    const result = await statChangedPaths(
      { fs, path: { join } },
      ROOT,
      ["a.sy", "../evil.txt", "/etc/passwd", "C:/Windows/win.ini"],
      5000,
    )
    expect(result.fileCount).toBe(1)
    expect(result.latest?.relativePath).toBe("a.sy")
    expect(statCalls).toHaveLength(1)
  })
})
