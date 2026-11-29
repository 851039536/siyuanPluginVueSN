import type {
  DataFileEntry,
  LatestDataScanResult,
  LocalBackupInfo,
} from "../types"
/**
 * 备份目录与数据目录扫描实现
 *
 * 从 BackupManager 拆出的纯扫描逻辑：本地备份归档扫描（scanBackupDir）
 * 与数据目录递归扫描（scanDirectory），以 fs/path 依赖注入方式供 BackupManager 委托调用。
 */
import { getErrorMessage } from "@/utils/stringUtils"
import { BackupError } from "../types"
import { isArchiveFile } from "../utils"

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
 */
export async function scanLatestData(
  deps: ScannerDeps,
  dirPath: string,
  skipDirs: Set<string>,
): Promise<LatestDataScanResult> {
  const {
    fs,
    path,
  } = deps
  let latest: LatestDataScanResult["latest"] = null
  let fileCount = 0
  let skippedCount = 0

  async function walk(currentDir: string, relativeDir: string): Promise<void> {
    let entries
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true })
    } catch (err: unknown) {
      throw new BackupError("scanDirFailed", `${currentDir} → ${getErrorMessage(err)}`)
    }

    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name)
      const relativePath = relativeDir ? `${relativeDir}/${entry.name}` : entry.name

      if (entry.isDirectory()) {
        if (!skipDirs.has(entry.name)) {
          await walk(fullPath, relativePath)
        }
      } else if (entry.isFile()) {
        fileCount++
        try {
          const stats = await fs.stat(fullPath)
          const mtime = stats.mtime.getTime()
          if (!latest || mtime > latest.mtime) {
            latest = {
              relativePath,
              mtime,
              size: stats.size,
            }
          }
        } catch {
          skippedCount++
        }
      }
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
