// 资源文件枚举服务：桌面端走 Node `fs` 快路径（可拿到 size/mtime），失败回退内核 `readDir`。
//
// 为什么不用 `readDir` 作为主路径：内核返回的 `IResReadDir` 只有 name/isDir/isSymlink/updated，
// 没有体积；而按体积排序、容量统计、大文件筛选都依赖 size。桌面端资源管理本来就是主力场景，
// 因此以 `fs.promises.readdir(withFileTypes) + stat` 为准，浏览器/移动端才回退内核接口。

import type { AssetFileEntry } from "../types"
import { getNodeModules } from "@/utils/nodeModules"
import { readWorkspaceDir } from "@/utils/workspaceDir"
import { scanAssetDir } from "../utils"
import {
  assetExt,
  assetFileName,
  resolveAssetKind,
} from "../utils/assetList"

/** stat 并发上限：实测 32 路可把数万文件的补齐压到秒级，再高会与内核 IO 抢带宽 */
const STAT_CONCURRENCY = 32

/** 系统垃圾文件（大小写不敏感），不应出现在资源列表里 */
const IGNORED_FILE_NAMES = new Set([".ds_store", "thumbs.db", "desktop.ini"])

export interface AssetFileListResult {
  entries: AssetFileEntry[]
  source: "local-fs" | "kernel"
}

/** 构造资源条目（size/mtime 未知时传 0） */
function toEntry(path: string, size: number, mtime: number): AssetFileEntry {
  const name = assetFileName(path)
  return {
    path,
    diskPath: path,
    name,
    ext: assetExt(path),
    kind: resolveAssetKind(path),
    size,
    mtime,
  }
}

/** 是否为应忽略的垃圾文件 */
function isIgnoredFile(name: string): boolean {
  const lower = name.toLowerCase()
  return IGNORED_FILE_NAMES.has(lower) || lower.startsWith(".")
}

/** 有界并发映射：保持结果顺序，任一任务失败由调用方在 fn 内自行兜底 */
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = Array.from<R>({ length: items.length })
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++
      results[index] = await fn(items[index])
    }
  })
  await Promise.all(workers)
  return results
}

/**
 * 递归枚举资源目录，返回相对 `data/assets` 的路径（`assets/...` 形态）。
 *
 * 只读遍历，不触碰内核文件锁；符号链接跳过，避免环状目录导致无限递归。
 */
async function walkAssetDir(
  fs: typeof import("node:fs"),
  path: typeof import("node:path"),
  absDir: string,
  relDir: string,
  out: string[],
): Promise<void> {
  let entries: import("node:fs").Dirent[]
  try {
    entries = await fs.promises.readdir(absDir, { withFileTypes: true })
  }
  catch {
    // 单目录不可读（权限/瞬时占用）不应中断整轮枚举
    return
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue
    const name = entry.name
    if (name === "." || name === "..") continue
    const rel = relDir ? `${relDir}/${name}` : name
    if (entry.isDirectory()) {
      await walkAssetDir(fs, path, path.join(absDir, name), rel, out)
    }
    else if (entry.isFile() && !isIgnoredFile(name)) {
      out.push(rel)
    }
  }
}

/** 桌面端 fs 快路径；不可用或根目录不可读时返回 null 交给内核回退 */
async function listWithNodeFs(): Promise<AssetFileEntry[] | null> {
  const mods = getNodeModules()
  if (!mods) return null
  const workspace = await readWorkspaceDir()
  if (!workspace) return null

  const {
    fs,
    path,
  } = mods
  const root = path.join(workspace, "data", "assets")
  try {
    const info = await fs.promises.stat(root)
    if (!info.isDirectory()) return []
  }
  catch {
    // 目录不存在 = 工作区还没有资源，属于合法空态
    return []
  }

  const relFiles: string[] = []
  await walkAssetDir(fs, path, root, "", relFiles)

  const entries = await mapWithConcurrency(relFiles, STAT_CONCURRENCY, async (rel) => {
    const abs = path.join(root, rel.split("/").join(path.sep))
    try {
      const st = await fs.promises.stat(abs)
      return toEntry(`assets/${rel}`, st.size, st.mtimeMs)
    }
    catch {
      // stat 失败（并发删除/权限）仍保留条目，体积未知按 0 展示
      return toEntry(`assets/${rel}`, 0, 0)
    }
  })

  return entries.sort((a, b) => a.path.localeCompare(b.path))
}

/**
 * 枚举全部资源文件。
 *
 * 优先桌面 fs 快路径；拿不到工作区路径或 fs 模块时回退内核 `readDir` 递归
 * （此时 size/mtime 为 0，排序与统计按「未知」展示）。
 */
export async function listAssetFiles(): Promise<AssetFileListResult> {
  const local = await listWithNodeFs()
  if (local) {
    return {
      entries: local,
      source: "local-fs",
    }
  }

  const paths = await scanAssetDir("/data/assets")
  return {
    entries: paths
      .filter((filePath) => !isIgnoredFile(assetFileName(filePath)))
      .map((filePath) => toEntry(filePath, 0, 0))
      .sort((a, b) => a.path.localeCompare(b.path)),
    source: "kernel",
  }
}
