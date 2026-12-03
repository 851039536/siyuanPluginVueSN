import type {
  DataFileEntry,
  LatestDataFile,
  LatestDataScanResult,
  LocalBackupInfo,
} from "../types"
/**
 * 备份目录与数据目录扫描实现
 *
 * 从 BackupManager 拆出的纯扫描逻辑：本地备份归档扫描（scanBackupDir）
 * 与数据目录递归扫描（scanDirectory / scanLatestData），以 fs/path 依赖注入方式
 * 供 BackupManager 委托调用。
 */
import { runWithConcurrency } from "@/utils/s3/concurrency"
import { getErrorMessage } from "@/utils/stringUtils"
import { BackupError } from "../types"
import { isArchiveFile } from "../utils"
import { isSafeRelativePath } from "./watchPaths"

/** 单目录内并发 stat 的路数（libuv 线程池默认 4 线程，取 8 让线程池始终有活） */
export const SCAN_CONCURRENCY = 8

/** 「哪些路径参与比较」的过滤规则（思源同步检查与全量备份扫描解耦） */
export interface LatestScanPathFilter {
  /** 目录是否跳过递归（默认不跳过） */
  isIgnoredDir?: (relativePath: string) => boolean,
  /** 文件是否参与比较（默认全部参与） */
  isRelevantFile?: (relativePath: string) => boolean,
}

/** 只读扫描 data/ 的选项 */
export interface ScanLatestOptions {
  /**
   * 早退阈值（通常是云端快照 created）：发现比它更新的文件即停止遍历。
   * 置位时 `latest` 只保证「比阈值新」，不保证是全局最新（结论仍正确）。
   */
  threshold?: number | null
  /** 并发路数（默认 SCAN_CONCURRENCY） */
  concurrency?: number
  /** 路径过滤规则（思源同步检查会传入官方同步范围的过滤器） */
  pathFilter?: LatestScanPathFilter
}

/**
 * 扫描时始终跳过的目录（思源临时目录/回收站/内核健康检查目录）
 * filesys_status_check：思源内核周期性写入又删除 check_consistency 探测文件，
 * 扫描时存在、压缩时已消失会导致惰性读流 ENOENT 使整次备份失败，且无备份价值
 */
export const SKIP_DIRS = ["temp", ".recycle", "filesys_status_check"] as const

/** 插件生成的日期子文件夹命名规则（useDateFolder 开启时的 data-YYYYMMDD 目录） */
export const DATE_DIR_RE = /^data-\d{8}$/

/** 扫描依赖：Node fs.promises 与 path 模块（由 BackupManager 注入） */
export interface ScannerDeps {
  fs: any
  path: any
}

/**
 * 扫描本地备份目录，收集归档文件
 * - 顶层归档 + 插件日期子文件夹（data-YYYYMMDD）内一层归档（useDateFolder 场景）
 * - 子目录条目 name 为 "子目录/文件名" 相对形式
 * - 按修改时间倒序（新的在前），供列表展示与保留数清理使用
 */
export async function scanBackupDir(deps: ScannerDeps, backupDir: string): Promise<LocalBackupInfo[]> {
  const {
    fs,
    path,
  } = deps
  const collected: { name: string, path: string, mtimeMs: number, size: number }[] = []

  /** 收集单个归档文件的元信息（无法读取的文件静默跳过） */
  const collect = async (name: string, filePath: string): Promise<void> => {
    try {
      const stats = await fs.stat(filePath)
      collected.push({
        name,
        path: filePath,
        mtimeMs: stats.mtime.getTime(),
        size: stats.size,
      })
    } catch {
      // 跳过无法读取的文件
    }
  }

  let entries
  try {
    entries = await fs.readdir(backupDir, { withFileTypes: true })
  } catch {
    return []
  }

  for (const entry of entries) {
    if (entry.isFile() && isArchiveFile(entry.name)) {
      await collect(entry.name, path.join(backupDir, entry.name))
    } else if (entry.isDirectory() && DATE_DIR_RE.test(entry.name)) {
      // 仅递归插件自建的日期子文件夹一层，避免把用户嵌套目录卷入列表与清理
      const subDir = path.join(backupDir, entry.name)
      let subFiles: string[] = []
      try {
        subFiles = await fs.readdir(subDir)
      } catch {
        continue
      }
      for (const f of subFiles) {
        if (isArchiveFile(f)) {
          await collect(`${entry.name}/${f}`, path.join(subDir, f))
        }
      }
    }
  }

  // 按 mtime 倒序（原文件名排序在混合命名下不保证时间顺序）
  collected.sort((a, b) => b.mtimeMs - a.mtimeMs)

  return collected.map((f) => ({
    name: f.name,
    path: f.path,
    time: new Date(f.mtimeMs).toLocaleString(),
    size: f.size,
    timestamp: f.mtimeMs,
  }))
}

/**
 * 只读扫描数据目录，找出修改时间最新的文件（供工作区 vs 云端备份对比使用）。
 * 与 scanDirectory 共用跳过目录规则，但不收集全量文件列表，只保留最大 mtime 与计数；
 * 目录不可读时抛错（避免把「读取失败」误报成「没有更新」），单文件 stat 失败仅计数跳过。
 *
 * 性能：目录内文件以 `concurrency` 路并发 stat（串行 await 是原来的主要开销）；
 * 传入 `threshold` 时一旦命中就停止遍历与递归，把「本地有更新」的代价压到命中处。
 */
export async function scanLatestData(
  deps: ScannerDeps,
  dirPath: string,
  skipDirs: Set<string>,
  options: ScanLatestOptions = {},
): Promise<LatestDataScanResult> {
  const {
    fs,
    path,
  } = deps
  const threshold = options.threshold ?? null
  const concurrency = Math.max(1, options.concurrency ?? SCAN_CONCURRENCY)
  const pathFilter = options.pathFilter
  let latest: LatestDataScanResult["latest"] = null
  let fileCount = 0
  let skippedCount = 0
  /** 命中阈值后置位：停止深入子目录，并让排队中的 stat 任务直接返回 */
  let hitThreshold = false

  /** 记录候选文件（阈值命中与否都要保留，UI 需要展示「哪个文件比云端新」） */
  const consider = (candidate: LatestDataFile): void => {
    if (!latest || candidate.mtime > latest.mtime) {
      latest = candidate
    }
  }

  async function walk(currentDir: string, relativeDir: string): Promise<void> {
    if (hitThreshold) {
      return
    }
    let entries
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true })
    } catch (err: unknown) {
      throw new BackupError("scanDirFailed", `${currentDir} → ${getErrorMessage(err)}`)
    }

    // 先分类再并发：stat 只针对文件，目录（含跳过目录）不进 stat 队列
    const files: { fullPath: string; relativePath: string }[] = []
    const subDirs: { fullPath: string; relativePath: string }[] = []
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name)
      const relativePath = relativeDir ? `${relativeDir}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        // 官方同步同样跳过点号目录 / 临时目录；兴趣范围外直接不递归
        if (skipDirs.has(entry.name) || pathFilter?.isIgnoredDir?.(relativePath)) {
          continue
        }
        subDirs.push({
          fullPath,
          relativePath,
        })
      } else if (entry.isFile()) {
        if (pathFilter?.isRelevantFile && !pathFilter.isRelevantFile(relativePath)) {
          continue
        }
        files.push({
          fullPath,
          relativePath,
        })
      }
    }

    fileCount += files.length
    await runWithConcurrency(files, concurrency, async (file) => {
      if (hitThreshold) {
        return
      }
      try {
        const stats = await fs.stat(file.fullPath)
        const mtime = stats.mtime.getTime()
        consider({
          relativePath: file.relativePath,
          mtime,
          size: stats.size,
        })
        if (threshold !== null && mtime > threshold) {
          hitThreshold = true
        }
      } catch {
        skippedCount++
      }
    })

    for (const dir of subDirs) {
      if (hitThreshold) {
        return
      }
      await walk(dir.fullPath, dir.relativePath)
    }
  }

  await walk(dirPath, "")
  return {
    latest,
    fileCount,
    skippedCount,
  }
}

/**
 * 只 stat 监听到的变更路径（增量检查的 O(变更数) 路径，不做目录遍历）。
 * - 已删除 / 不可读的路径按 `changeAt` 计：删除本身也是「本地有未同步修改」，
 *   用事件时刻兜底而不是把该变更丢掉（丢掉会误报「已同步」）。
 * - 目录事件（fs.watch 也会上报目录）不参与比较，也不计入 fileCount。
 * - 不安全路径（`..` / 绝对路径 / 盘符）直接丢弃，不计入结果。
 */
export async function statChangedPaths(
  deps: ScannerDeps,
  dirPath: string,
  relativePaths: string[],
  changeAt: number,
): Promise<LatestDataScanResult> {
  const {
    fs,
    path,
  } = deps
  let latest: LatestDataScanResult["latest"] = null
  let fileCount = 0
  let skippedCount = 0
  const candidates = relativePaths.filter(isSafeRelativePath)

  const consider = (candidate: LatestDataFile): void => {
    if (!latest || candidate.mtime > latest.mtime) {
      latest = candidate
    }
  }

  await runWithConcurrency(candidates, SCAN_CONCURRENCY, async (relativePath) => {
    try {
      const stats = await fs.stat(path.join(dirPath, relativePath))
      // fs.watch 也会上报目录事件；目录 mtime 随子项增删变化，不代表数据内容变更
      if (!stats.isFile()) {
        return
      }
      fileCount++
      consider({
        relativePath,
        mtime: stats.mtime.getTime(),
        size: stats.size,
      })
    } catch {
      fileCount++
      skippedCount++
      consider({
        relativePath,
        mtime: changeAt,
        size: 0,
      })
    }
  })

  return {
    latest,
    fileCount,
    skippedCount,
  }
}

/**
 * 统一递归扫描目录
 * - 跳过 skipDirs 中指定的目录
 * - 收集所有文件的完整路径和相对路径（含 mtime/size）
 * - 单个文件 stat 失败不中止整次扫描，交回调登记为「跳过文件」由调用方汇总上报
 */
export async function scanDirectory(
  deps: ScannerDeps,
  dirPath: string,
  zipPath: string,
  skipDirs: Set<string>,
  result: DataFileEntry[],
  onFileError: (relativePath: string, error: unknown) => void,
): Promise<void> {
  const {
    fs,
    path,
  } = deps
  let entries
  try {
    entries = await fs.readdir(dirPath, { withFileTypes: true })
  } catch (err: unknown) {
    // 目录不可读意味着整棵子树被静默遗漏（备份会产出不完整 ZIP），
    // 因此这里不吞错，由调用方中止本次备份并提示用户
    throw new BackupError("scanDirFailed", `${dirPath} → ${getErrorMessage(err)}`)
  }

  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name)
    const relativePath = zipPath ? `${zipPath}/${entry.name}` : entry.name

    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name)) {
        continue
      }
      await scanDirectory(deps, fullPath, relativePath, skipDirs, result, onFileError)
    } else if (entry.isFile()) {
      try {
        const stats = await fs.stat(fullPath)
        result.push({
          fullPath,
          relativePath,
          mtime: stats.mtime.getTime(),
          size: stats.size,
        })
      } catch (err: unknown) {
        // 单文件不可读（被占用/权限不足/扫描后被删）不应让整次备份失败：
        // 登记为跳过文件，最终通过 BackupResult.skippedCount 与日志如实上报
        onFileError(relativePath, err)
      }
    }
  }
}
