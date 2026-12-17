/**
 * 视频管理器数据访问层：目录扫描、流式加解密与提交事务。
 */
import type { Plugin } from "siyuan"
import type { VideoData } from "../types"
import {
  decryptFileContent,
  encryptFileContent,
  getVideoFileKind,
  getOriginalFileName,
  isEncryptedVideo,
  isNewEncryptedVideo,
} from "./crypto"
import {
  assertInsideVideoDirectory,
  categoryFromRelativePath,
  commitStagedFile,
  createStagingPath,
  getVideoDirectory,
  removeIfExists,
} from "./videoFs"
import {
  AUDIO_EXTENSIONS,
  ENCRYPTED_EXTENSION,
  extensionOf,
  isManagedVideoFileName,
  isPlainVideoFileName,
  ROOT_CATEGORY,
  VIDEO_EXTENSIONS,
} from "./videoPaths"
import type { VideoRuntime } from "./videoRuntime"
import { getVideoRuntime } from "./videoRuntime"
import { getWorkspacePath } from "./utils"

const MAX_SCAN_DEPTH = 16

export interface VideoLibraryResult {
  videos: VideoData[]
  categories: string[]
  error?: string
}

export interface FileOperationResult {
  outputPath: string
  fileName: string
  sourceRemoved: boolean
  warning?: string
}

export interface BatchOperationResult {
  success: number
  failed: number
  errors: string[]
  warnings: string[]
}

export async function getVideoStoragePath(): Promise<string> {
  return "data/video"
}

function requireRuntime(): VideoRuntime {
  const runtime = getVideoRuntime()
  if (!runtime) throw new Error("当前环境不支持本地视频文件处理")
  return runtime
}

async function walkVideoDirectory(
  runtime: VideoRuntime,
  videoRoot: string,
  currentDir: string,
  relativeDir: string,
  depth: number,
  output: VideoData[],
): Promise<void> {
  const entries = await runtime.fs.promises.readdir(currentDir, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue
    const fullPath = runtime.path.join(currentDir, entry.name)
    if (entry.isDirectory()) {
      if (depth >= MAX_SCAN_DEPTH) continue
      const nextRelative = relativeDir ? `${relativeDir}/${entry.name}` : entry.name
      try {
        await walkVideoDirectory(runtime, videoRoot, fullPath, nextRelative, depth + 1, output)
      } catch (error) {
        console.warn("跳过无法读取的视频子目录:", fullPath, error)
      }
      continue
    }
    if (!entry.isFile() || !isManagedVideoFileName(entry.name)) continue
    try {
      const stat = await runtime.fs.promises.stat(fullPath)
      output.push({
        name: entry.name,
        path: fullPath,
        category: relativeDir ? categoryFromRelativePath(relativeDir) : ROOT_CATEGORY,
        size: stat.size,
        modTime: stat.mtimeMs,
        kind: getVideoFileKind(entry.name),
      })
    } catch (error) {
      console.warn("跳过无法读取的视频文件:", fullPath, error)
    }
  }
  void videoRoot
}

/**
 * 单次扫描同时返回视频与分类。
 * 目录不存在视为空；根目录读取失败则显式返回 error，供界面区别于“暂无视频”。
 */
export async function getVideoLibrary(_plugin?: Plugin): Promise<VideoLibraryResult> {
  const runtime = getVideoRuntime()
  if (!runtime) {
    return {
      videos: [],
      categories: [],
      error: "当前环境不支持读取本地视频目录",
    }
  }
  const workspace = await getWorkspacePath()
  if (!workspace) {
    return { videos: [], categories: [], error: "无法获取工作区路径" }
  }
  const videoRoot = runtime.path.join(workspace, "data", "video")
  try {
    await runtime.fs.promises.access(videoRoot)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { videos: [], categories: [] }
    }
    return { videos: [], categories: [], error: (error as Error).message }
  }

  const videos: VideoData[] = []
  try {
    await walkVideoDirectory(runtime, videoRoot, videoRoot, "", 0, videos)
  } catch (error) {
    return { videos: [], categories: [], error: (error as Error).message }
  }
  videos.sort((a, b) => b.modTime - a.modTime || a.name.localeCompare(b.name))
  const categories = Array.from(new Set(videos.map((video) => video.category))).sort((a, b) => {
    if (a === ROOT_CATEGORY) return -1
    if (b === ROOT_CATEGORY) return 1
    return a.localeCompare(b)
  })
  return { videos, categories }
}

export async function getVideoList(plugin?: Plugin): Promise<VideoData[]> {
  const library = await getVideoLibrary(plugin)
  if (library.error) throw new Error(library.error)
  return library.videos
}

export async function getVideoCategories(plugin?: Plugin): Promise<string[]> {
  const library = await getVideoLibrary(plugin)
  if (library.error) throw new Error(library.error)
  return library.categories
}

export interface AudioItem {
  name: string
  path: string
  size: number
}

/** 读取 `data/video` 根目录下的音频，供“视频音频合并”选择（不分页、不递归）。 */
export async function getAudioList(): Promise<AudioItem[]> {
  try {
    const runtime = requireRuntime()
    const dir = await getVideoDirectory(runtime)
    const entries = await runtime.fs.promises.readdir(dir, { withFileTypes: true })
    const result: AudioItem[] = []
    for (const entry of entries) {
      if (!entry.isFile()) continue
      if (!(AUDIO_EXTENSIONS as readonly string[]).includes(extensionOf(entry.name))) continue
      const fullPath = runtime.path.join(dir, entry.name)
      try {
        const stat = await runtime.fs.promises.stat(fullPath)
        result.push({ name: entry.name, path: fullPath, size: stat.size })
      } catch {
        // 跳过读取失败的文件
      }
    }
    return result.sort((a, b) => a.name.localeCompare(b.name))
  } catch {
    return []
  }
}

async function verifyNonEmpty(runtime: VideoRuntime, targetPath: string): Promise<void> {
  const stat = await runtime.fs.promises.stat(targetPath)
  if (stat.size <= 0) throw new Error("生成的文件为空")
}

async function removeSourceAfterCommit(
  runtime: VideoRuntime,
  sourcePath: string,
): Promise<{ sourceRemoved: boolean; warning?: string }> {
  try {
    await runtime.fs.promises.unlink(sourcePath)
    return { sourceRemoved: true }
  } catch (error) {
    return {
      sourceRemoved: false,
      warning: `产物已保存，但原文件删除失败（${(error as Error).message}），两份文件均已保留`,
    }
  }
}

/**
 * 流式加密单个普通视频为 `.sn3`。
 * 临时文件通过认证并提交后才尝试删除源文件；删除失败时保留两份并回报。
 */
export async function encryptVideoFile(
  videoPath: string,
  password: string,
): Promise<FileOperationResult> {
  const runtime = requireRuntime()
  const sourcePath = await assertInsideVideoDirectory(runtime, videoPath)
  if (!isPlainVideoFileName(sourcePath)) {
    throw new Error("只能加密普通视频文件")
  }
  const desiredPath = `${sourcePath}${ENCRYPTED_EXTENSION}`
  const stagedPath = createStagingPath(runtime, desiredPath)
  try {
    await encryptFileContent(sourcePath, stagedPath, password, runtime)
    await verifyNonEmpty(runtime, stagedPath)
    const committed = await commitStagedFile(runtime, stagedPath, desiredPath, false)
    const removal = await removeSourceAfterCommit(runtime, sourcePath)
    return {
      outputPath: committed.outputPath,
      fileName: committed.fileName,
      ...removal,
    }
  } catch (error) {
    await removeIfExists(runtime, stagedPath).catch(() => undefined)
    throw error
  }
}

/**
 * 解密 `.sn3` 或解包旧 `.sn/.sn2`。
 * 输出使用不冲突的新文件名，绝不覆盖已有明文。
 */
export async function decryptVideoFile(
  videoPath: string,
  password?: string,
): Promise<FileOperationResult> {
  const runtime = requireRuntime()
  const sourcePath = await assertInsideVideoDirectory(runtime, videoPath)
  if (!isEncryptedVideo(sourcePath)) {
    throw new Error("该文件不是加密或压缩视频")
  }
  const desiredPath = runtime.path.join(
    runtime.path.dirname(sourcePath),
    getOriginalFileName(runtime.path.basename(sourcePath)),
  )
  if (!(VIDEO_EXTENSIONS as readonly string[]).includes(extensionOf(desiredPath))) {
    throw new Error("无法确定还原后的视频格式")
  }
  const stagedPath = createStagingPath(runtime, desiredPath)
  try {
    await decryptFileContent(sourcePath, stagedPath, runtime, { password })
    await verifyNonEmpty(runtime, stagedPath)
    const committed = await commitStagedFile(runtime, stagedPath, desiredPath, false)
    const removal = await removeSourceAfterCommit(runtime, sourcePath)
    return {
      outputPath: committed.outputPath,
      fileName: committed.fileName,
      ...removal,
    }
  } catch (error) {
    await removeIfExists(runtime, stagedPath).catch(() => undefined)
    throw error
  }
}

const MIME_BY_EXTENSION: Record<string, string> = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".ogg": "video/ogg",
  ".mov": "video/quicktime",
  ".mkv": "video/x-matroska",
  ".avi": "video/x-msvideo",
}

function createPlaybackUrl(data: Uint8Array, fileName: string): string {
  const mime = MIME_BY_EXTENSION[extensionOf(fileName)] || "video/mp4"
  const copy = new Uint8Array(data.byteLength)
  copy.set(data)
  const blob = new Blob([copy.buffer as ArrayBuffer], { type: mime })
  return URL.createObjectURL(blob)
}

/**
 * 生成可播放的 Blob URL。
 * 新格式需要密码；加解密临时文件无论成功失败都会删除，Blob URL 由调用方释放。
 */
export async function getVideoUrl(videoPath: string, password?: string): Promise<string> {
  const runtime = requireRuntime()
  const sourcePath = await assertInsideVideoDirectory(runtime, videoPath)
  const kind = getVideoFileKind(sourcePath)
  if (kind === "video") {
    const data = await runtime.fs.promises.readFile(sourcePath)
    return createPlaybackUrl(data, sourcePath)
  }
  if (kind === "encrypted" && !password) {
    throw new Error("请输入解密密码")
  }
  const tempDir = await runtime.fs.promises.mkdtemp(runtime.path.join(runtime.os.tmpdir(), "siyuan-video-"))
  const originalName = getOriginalFileName(runtime.path.basename(sourcePath))
  const tempPath = runtime.path.join(tempDir, originalName)
  try {
    await decryptFileContent(sourcePath, tempPath, runtime, { password })
    const data = await runtime.fs.promises.readFile(tempPath)
    return createPlaybackUrl(data, originalName)
  } finally {
    await removeIfExists(runtime, tempPath).catch(() => undefined)
    await runtime.fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/**
 * 批量加密所有普通视频。单个失败不阻断后续文件；
 * 产物已提交但原文件删除失败的条目计入成功并附 warning。
 */
export async function encryptAllVideos(
  plugin: Plugin,
  password: string,
  onProgress?: (current: number, total: number, fileName: string) => void,
): Promise<BatchOperationResult> {
  if (!password) throw new Error("请输入加密密码")
  const videos = await getVideoList(plugin)
  const targets = videos.filter((video) => isPlainVideoFileName(video.name))
  const result: BatchOperationResult = { success: 0, failed: 0, errors: [], warnings: [] }
  for (let i = 0; i < targets.length; i++) {
    const video = targets[i]
    onProgress?.(i + 1, targets.length, video.name)
    try {
      const operation = await encryptVideoFile(video.path, password)
      result.success++
      if (operation.warning) result.warnings.push(`${video.name}: ${operation.warning}`)
    } catch (error) {
      result.failed++
      result.errors.push(`${video.name}: ${(error as Error).message}`)
    }
  }
  return result
}

/**
 * 批量解密/解包。旧格式无需密码；只要批次含 `.sn3` 就必须提供密码。
 */
export async function decryptAllVideos(
  plugin: Plugin,
  password: string,
  onProgress?: (current: number, total: number, fileName: string) => void,
): Promise<BatchOperationResult> {
  const videos = await getVideoList(plugin)
  const targets = videos.filter((video) => isEncryptedVideo(video.name))
  if (targets.some((video) => isNewEncryptedVideo(video.name)) && !password) {
    throw new Error("请输入解密密码")
  }
  const result: BatchOperationResult = { success: 0, failed: 0, errors: [], warnings: [] }
  for (let i = 0; i < targets.length; i++) {
    const video = targets[i]
    onProgress?.(i + 1, targets.length, video.name)
    try {
      const operation = await decryptVideoFile(video.path, password)
      result.success++
      if (operation.warning) result.warnings.push(`${video.name}: ${operation.warning}`)
    } catch (error) {
      result.failed++
      result.errors.push(`${video.name}: ${(error as Error).message}`)
    }
  }
  return result
}

export { getVideoDirectory }
