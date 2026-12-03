/**
 * 统一备份管理器
 *
 * 支持两种备份模式：
 * 1. 归档扫描（getWorkspaceFiles）— 复用 scanBackupDir 规则，供 S3 上传本地备份归档
 * 2. ZIP 流式打包（performFullBackup）— 供本地压缩备份使用
 * 扫描实现（scanBackupDir/scanDirectory/SKIP_DIRS）拆分至 backupScanner.ts，此处仅委托调用。
 */
import type { Buffer } from "node:buffer"
import type {
  DataFileEntry,
  LatestDataScanResult,
  LocalBackupInfo,
} from "../types"
import type { ScanLatestOptions, ScannerDeps } from "./backupScanner"
import JSZip from "jszip"
import {
  getNodeCrypto,
  getNodeModules,
  getNodeStream,
} from "@/utils/nodeModules"
import { getErrorMessage } from "@/utils/stringUtils"
import {
  BackupError,
  DEFAULT_BACKUP_DIR,
  MSG_DESKTOP_ONLY,
} from "../types"
import {
  createLazyReadStream,
  isArchiveFile,
  makeBackupTimestamp,
} from "../utils"
import {
  DATE_DIR_RE,
  scanBackupDir as scanBackupDirImpl,
  scanDirectory as scanDirectoryImpl,
  scanLatestData as scanLatestDataImpl,
  SKIP_DIRS,
  statChangedPaths as statChangedPathsImpl,
} from "./backupScanner"
import { DataChangeWatcher } from "./dataChangeWatcher"
import { isRelevantNativeSyncFile } from "./nativeSyncScope"

// ========== 类型定义 ==========

export interface BackupProgress {
  phase: "scanning" | "packing" | "compressing" | "saving" | "uploading"
  currentFile: string
  filesProcessed: number
  totalFiles: number
  percent: number
}

export interface BackupResult {
  success: boolean
  fileName: string
  filePath: string
  size: number
  totalFiles: number
  /** 打包时因无法读取而被跳过的文件数 */
  skippedCount: number
}

interface BackupInfo {
  timestamp: number
  backupTime: string
  version: string
  workspaceRoot: string
  workspaceDataPath: string
  backupDir: string
  totalFiles: number
  /** 打包时因无法读取而被跳过的文件相对路径列表 */
  skippedFiles: string[]
}

export interface BackupOptions {
  /** 是否按日期创建子文件夹（默认 false） */
  useDateFolder?: boolean
  onProgress?: (progress: BackupProgress) => void
}

/** 上传候选文件（扫描条目的路径投影，避免字段双写） */
export type WorkspaceFile = Pick<DataFileEntry, "fullPath" | "relativePath">

// ========== 工具函数 ==========

/** 生成备份文件名（含可选的 data-YYYYMMDD 日期子文件夹前缀） */
function buildBackupFileName(now: Date, useDateFolder = false): string {
  const ts = makeBackupTimestamp(now) // "YYYYMMDD-HHmmss"
  const datePart = ts.slice(0, 8)
  const prefix = useDateFolder ? `${datePart}/` : ""
  return `data-${prefix}${ts}.zip`
}

/** 将备份结果转换为本地列表展示条目（消除调用方对 BackupResult → LocalBackupInfo 的手工字段映射） */
export function toLocalBackupInfo(result: BackupResult, time?: string): LocalBackupInfo {
  return {
    name: result.fileName,
    path: result.filePath,
    time: time || new Date().toLocaleString(),
    size: result.size,
  }
}

/** 本地 ZIP 压缩级别（DEFLATE 默认档） */
const COMPRESSION_LEVEL = 6

/** 统一上报备份进度：固定五字段结构，避免各处重复拼装对象 */
function emitProgress(
  onProgress: ((progress: BackupProgress) => void) | undefined,
  phase: BackupProgress["phase"],
  percent: number,
  filesProcessed: number,
  totalFiles: number,
  currentFile = "",
): void {
  onProgress?.({
    phase,
    currentFile,
    filesProcessed,
    totalFiles,
    percent,
  })
}

// ========== BackupManager ==========

export class BackupManager {
  private workspaceRoot: string
  private fs: any
  /** 原始 fs 模块（createReadStream/createWriteStream 用） */
  private fsRaw: any
  private path: any

  constructor(workspaceRoot: string) {
    this.workspaceRoot = workspaceRoot

    const node = getNodeModules()
    if (!node) {
      throw new TypeError(MSG_DESKTOP_ONLY)
    }
    this.fs = node.fs.promises
    this.fsRaw = node.fs
    this.path = node.path
  }

  private _customBackupDir = DEFAULT_BACKUP_DIR

  get backupDir(): string {
    return this.path.join(this.workspaceRoot, this._customBackupDir)
  }

  setBackupDir(dir: string): void {
    this._customBackupDir = dir || DEFAULT_BACKUP_DIR
  }

  /** 数据目录路径（本地 ZIP 备份/扫描的对象），即 {workspaceRoot}/data */
  get dataPath(): string {
    return this.path.join(this.workspaceRoot, "data")
  }

  /** 本地数据仓库路径（思源快照仓库），即 {workspaceRoot}/repo */
  get repoPath(): string {
    return this.path.join(this.workspaceRoot, "repo")
  }

  /**
   * 读取本地最新快照 ID（repo/refs/latest）。
   * 快照列表接口会列出本地仓库里所有索引（含已下载但尚未签出的云端索引），
   * 只有 refs/latest 代表当前数据真正对应的快照；仓库不存在/读取失败返回 null。
   */
  async getLatestLocalSnapshotId(): Promise<string | null> {
    try {
      const id = String(await this.fs.readFile(this.path.join(this.repoPath, "refs", "latest"), "utf8")).trim()
      return id || null
    } catch {
      return null
    }
  }

  /** 更新工作区根目录 */
  updateWorkspacePaths(workspaceRoot: string): void {
    this.workspaceRoot = workspaceRoot
  }

  // ========== 文件扫描（S3 全量上传） ==========

  /**
   * 收集 data-backup/ 目录中的备份归档列表（供 S3 上传使用）
   * 复用 scanBackupDir 的归档识别规则（顶层归档 + data-YYYYMMDD 一层），
   * 只上传本地备份已打包的归档文件；目录不存在时返回空列表
   */
  async getWorkspaceFiles(
    onProgress?: (progress: BackupProgress) => void,
  ): Promise<WorkspaceFile[]> {
    emitProgress(onProgress, "scanning", 0, 0, 0)

    const archives = await this.scanBackupDir()
    const files = archives.map((a) => ({
      fullPath: a.path,
      relativePath: a.name,
    }))

    emitProgress(onProgress, "scanning", 100, files.length, files.length)

    return files
  }

  /**
   * 只读扫描 data/ 最新修改文件（供工作区 vs 云端备份对比使用）。
   * 不读取文件内容、不写盘；data 目录不存在时抛 dirNotFound。
   * `options.threshold` 传入时命中即早退（只保证「比阈值新」，不保证全局最新）。
   */
  async scanLatestData(options: ScanLatestOptions = {}): Promise<LatestDataScanResult> {
    await this.validatePath(this.dataPath)
    return scanLatestDataImpl(this.scannerDeps(), this.dataPath, new Set(SKIP_DIRS), options)
  }

  /**
   * 只 stat 监听到的变更路径（增量检查，不做目录遍历）。
   * `changeAt` 为最近一次监听事件时刻，用于「文件已删除」时的兜底时间。
   */
  async statChangedPaths(relativePaths: string[], changeAt: number): Promise<LatestDataScanResult> {
    await this.validatePath(this.dataPath)
    return statChangedPathsImpl(this.scannerDeps(), this.dataPath, relativePaths, changeAt)
  }

  /**
   * 创建 data/ 变更监听器（生命周期由调用方持有，退出时 stop）。
   * 传原始 fs 模块而非 fs.promises —— `watch` 只在同步 API 上提供。
   */
  createDataChangeWatcher(): DataChangeWatcher {
    return new DataChangeWatcher({
      fs: this.fsRaw,
      path: this.path,
      root: this.dataPath,
      skipDirs: new Set(SKIP_DIRS),
      // 监听专用于「思源同步 S3」检查：只收集真正会被同步的路径
      isRelevantPath: isRelevantNativeSyncFile,
    })
  }

  // ========== 本地 ZIP 模式：全量打包备份 ==========

  async performFullBackup(options: BackupOptions = {}): Promise<BackupResult> {
    const {
      useDateFolder = false,
      onProgress,
    } = options

    // 统一时间基准：backup-info.json 与文件名/日期子文件夹同源，避免打包耗时导致跨秒/跨日撕裂
    const now = new Date()

    // 本地 ZIP 备份扫描 data/ 子目录，打包到 data-backup/；
    // S3 上传 getWorkspaceFiles() 收集 data-backup/ 中的归档文件上传到云端。
    const backupSourcePath = this.dataPath
    await this.validatePath(backupSourcePath)

    const skipDirs = new Set(SKIP_DIRS)
    const zip = new JSZip()

    // 阶段1：扫描文件
    emitProgress(onProgress, "scanning", 0, 0, 0)

    const allFiles: DataFileEntry[] = []
    // 单文件 stat 失败不中止整次备份：登记为跳过文件，最终随 BackupResult 上报
    const skippedFiles: string[] = []
    await scanDirectoryImpl(this.scannerDeps(), backupSourcePath, "", skipDirs, allFiles, (relativePath, err) => {
      skippedFiles.push(relativePath)
      console.warn(`[S3备份] 无法读取文件信息，已跳过: ${relativePath}`, getErrorMessage(err))
    })

    const totalFiles = allFiles.length
    // 空数据目录多为路径配置错误，拒绝产出空 ZIP 占用备份保留槽位
    if (totalFiles === 0) {
      throw new BackupError("dataEmpty", backupSourcePath)
    }

    // 阶段2：登记文件（流式输入：仅探测可访问性并挂载惰性读取流，内容在压缩阶段逐个消费）
    // 登记本批次全部惰性读取流：压缩中断时统一销毁，避免底层 fd 泄漏
    const lazyStreams: { destroy: (err?: Error) => void }[] = []
    for (let i = 0; i < allFiles.length; i++) {
      const file = allFiles[i]
      emitProgress(
        onProgress,
        "packing",
        Math.round(((i + 1) / totalFiles) * 70),
        i + 1,
        totalFiles,
        file.relativePath,
      )
      try {
        // 预探测可访问性：扫描与打包之间文件可能被删除/占用，此处兜底登记为跳过
        await this.fs.access(file.fullPath)
        const lazy = createLazyReadStream(this.fsRaw, file.fullPath)
        lazyStreams.push(lazy)
        zip.file(file.relativePath, lazy)
      } catch (err) {
        skippedFiles.push(file.relativePath)
        console.warn(`[S3备份] 无法读取文件: ${file.fullPath}`, err)
      }
    }

    const backupInfo: BackupInfo = {
      timestamp: now.getTime(),
      backupTime: now.toISOString(),
      version: "2.0",
      workspaceRoot: this.workspaceRoot,
      workspaceDataPath: backupSourcePath,
      backupDir: this.backupDir,
      totalFiles,
      skippedFiles,
    }

    return await this.finalizeAndSaveBackup(zip, backupInfo, useDateFolder, now, onProgress, lazyStreams)
  }

  /** 压缩并流式写盘保存备份（公共逻辑）；lazyStreams 供压缩中断时统一销毁 */
  private async finalizeAndSaveBackup(
    zip: JSZip,
    backupInfo: BackupInfo,
    useDateFolder: boolean,
    now: Date,
    onProgress?: (progress: BackupProgress) => void,
    lazyStreams: { destroy: (err?: Error) => void }[] = [],
  ): Promise<BackupResult> {
    const { totalFiles } = backupInfo
    zip.file("backup-info.json", JSON.stringify(backupInfo, null, 2))

    // 阶段3：压缩（generateNodeStream 流式写盘，避免整包 Buffer 驻留内存）
    emitProgress(onProgress, "compressing", 75, totalFiles, totalFiles)

    const fileName = buildBackupFileName(now, useDateFolder)
    const zipFilePath = this.path.join(this.backupDir, fileName)
    // recursive: true 自动创建中间目录（包括日期子文件夹）
    await this.fs.mkdir(this.path.dirname(zipFilePath), { recursive: true })

    try {
      await new Promise<void>((resolve, reject) => {
        const output = this.fsRaw.createWriteStream(zipFilePath)
        // pipeline：任一端出错即同时销毁上下游并回调统一错误，避免句柄泄漏
        // （旧实现 .pipe(output) 在源流出错时不销毁 output，Windows 下 unlink 必失败）
        const streamMod = getNodeStream()
        if (!streamMod) {
          reject(new TypeError(MSG_DESKTOP_ONLY))
          return
        }
        streamMod.stream.pipeline(
          zip.generateNodeStream(
            {
              type: "nodebuffer",
              streamFiles: true,
              compression: "DEFLATE",
              compressionOptions: { level: COMPRESSION_LEVEL },
            },
            (metadata) => {
              emitProgress(
                onProgress,
                "compressing",
                75 + Math.round(metadata.percent * 0.2),
                totalFiles,
                totalFiles,
                metadata.currentFile ?? "",
              )
            },
          ),
          output,
          (err: NodeJS.ErrnoException | null) => {
            if (err) {
              reject(err)
            } else {
              resolve()
            }
          },
        )
      })
    } catch (err) {
      // 压缩中断：统一销毁全部惰性读取流（防止底层 fd 泄漏），再清理半成品 ZIP
      for (const lazy of lazyStreams) {
        try {
          lazy.destroy()
        } catch {
          /* 忽略单个流销毁失败 */
        }
      }
      await this.cleanupFailedZip(zipFilePath)
      throw err
    }

    // 阶段4：保存完成
    emitProgress(onProgress, "saving", 95, totalFiles, totalFiles)

    const stats = await this.fs.stat(zipFilePath)

    emitProgress(onProgress, "saving", 100, totalFiles, totalFiles)

    return {
      success: true,
      fileName,
      filePath: zipFilePath,
      size: stats.size,
      // 实际入包文件数（排除了无法读取而跳过的文件），与日志/提示文案保持一致
      totalFiles: totalFiles - backupInfo.skippedFiles.length,
      skippedCount: backupInfo.skippedFiles.length,
    }
  }

  /**
   * 清理压缩失败的半成品 ZIP
   * unlink 失败（防病毒软件/索引服务短暂占用等）时降级为改名 .part，
   * 确保损坏包不会被 isArchiveFile 识别为有效归档而进入备份列表与上传队列
   */
  private async cleanupFailedZip(zipFilePath: string): Promise<void> {
    try {
      await this.fs.unlink(zipFilePath)
    } catch {
      try {
        await this.fs.rename(zipFilePath, `${zipFilePath}.part`)
      } catch (renameErr: unknown) {
        console.warn(`[S3备份] 清理失败半成品备份失败: ${zipFilePath}`, getErrorMessage(renameErr))
      }
    }
  }

  // ========== 本地备份文件管理 ==========

  async deleteBackupFile(backupFilePath: string): Promise<void> {
    // 防护：本方法只应删除扫描所得的备份归档，拒绝任意路径误删
    if (!isArchiveFile(backupFilePath)) {
      throw new BackupError("refuseNonArchive", backupFilePath)
    }
    await this.fs.unlink(backupFilePath)

    // useDateFolder 场景：删除后若插件自建的日期子目录已空则一并清理
    const parentDir = this.path.dirname(backupFilePath)
    if (DATE_DIR_RE.test(this.path.basename(parentDir))) {
      try {
        const rest = await this.fs.readdir(parentDir)
        if (rest.length === 0) {
          await this.fs.rmdir(parentDir)
        }
      } catch {
        // 目录清理失败不影响删除结果
      }
    }
  }

  /** 扫描本地备份目录，收集归档文件（实现拆分至 backupScanner.ts，此处仅委托） */
  scanBackupDir(): Promise<LocalBackupInfo[]> {
    return scanBackupDirImpl(this.scannerDeps(), this.backupDir)
  }

  /** 扫描依赖快照（fs.promises 与 path 注入 backupScanner） */
  private scannerDeps(): ScannerDeps {
    return {
      fs: this.fs,
      path: this.path,
    }
  }

  // ========== 文件校验 ==========

  /**
   * 计算文件的 SHA-256 校验值
   * 流式读取，不阻塞 UI，支持大文件
   */
  async computeFileHash(filePath: string): Promise<string> {
    const cryptoMod = getNodeCrypto()
    if (!cryptoMod) {
      throw new TypeError(MSG_DESKTOP_ONLY)
    }
    const hash = cryptoMod.crypto.createHash("sha256")
    return new Promise((resolve, reject) => {
      const stream = this.fsRaw.createReadStream(filePath)
      stream.on("data", (chunk: Buffer) => hash.update(chunk))
      stream.once("end", () => resolve(hash.digest("hex")))
      stream.once("error", (err: Error) => {
        // 显式销毁，确保错误路径立即释放文件句柄
        stream.destroy()
        reject(err)
      })
    })
  }

  // ========== 私有方法 ==========

  private async validatePath(p: string): Promise<void> {
    try {
      await this.fs.access(p)
    } catch {
      throw new BackupError("dirNotFound", p)
    }
  }
}
