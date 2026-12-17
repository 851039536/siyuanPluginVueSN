/**
 * 视频目录内的文件事务。
 *
 * 产物先写临时文件，验证成功后再提交；默认永不覆盖已有文件。
 * 需要覆盖时先备份目标，替换失败可恢复。
 */
import type { VideoRuntime } from "./videoRuntime"
import {
  buildUniqueFileName,
  isPathInside,
  normalizeSlashes,
  resolveContainedPath,
  ROOT_CATEGORY,
  stagingFileName,
  VIDEO_DIR_PARTS,
  validateFileName,
  VIDEO_EXTENSIONS,
} from "./videoPaths"
import { getWorkspacePath } from "./utils"

export interface CommitResult {
  outputPath: string
  fileName: string
  overwritten: boolean
  renamedForCollision: boolean
}

/** 解析当前工作区的视频根目录；拿不到工作区时抛错。 */
export async function getVideoDirectory(runtime: VideoRuntime): Promise<string> {
  const workspace = await getWorkspacePath()
  if (!workspace) throw new Error("无法获取工作区路径")
  return runtime.path.join(workspace, ...VIDEO_DIR_PARTS)
}

export async function ensureVideoDirectory(runtime: VideoRuntime): Promise<string> {
  const dir = await getVideoDirectory(runtime)
  await runtime.fs.promises.mkdir(dir, { recursive: true })
  return dir
}

/** 将用户输入的文件名校验并解析到当前工作区视频目录。 */
export async function resolveOutputPath(
  runtime: VideoRuntime,
  input: string,
  allowedExtensions: readonly string[] = VIDEO_EXTENSIONS,
): Promise<string> {
  const validation = validateFileName(input, allowedExtensions)
  if (!validation.ok || !validation.fileName) {
    throw new Error(validation.error || "文件名无效")
  }
  const workspace = await getWorkspacePath()
  if (!workspace) throw new Error("无法获取工作区路径")
  const root = normalizeSlashes(runtime.path.join(workspace, ...VIDEO_DIR_PARTS))
  const resolved = resolveContainedPath(root, validation.fileName)
  if (!resolved) throw new Error("输出路径超出视频目录")
  return runtime.path.resolve(resolved)
}

/** 确认待处理输入位于视频目录内，防止外部路径进入 FFmpeg 写操作。 */
export async function assertInsideVideoDirectory(
  runtime: VideoRuntime,
  targetPath: string,
): Promise<string> {
  const dir = await getVideoDirectory(runtime)
  const resolved = runtime.path.resolve(targetPath)
  if (!isPathInside(dir, resolved)) {
    throw new Error("只能处理视频目录内的文件")
  }
  return resolved
}

/** 在目标文件所在目录创建同后缀的临时文件路径（不创建文件本身）。 */
export function createStagingPath(
  runtime: VideoRuntime,
  targetPath: string,
): string {
  const dir = runtime.path.dirname(targetPath)
  const ext = runtime.path.extname(targetPath).toLowerCase()
  const nonce = `${Date.now()}-${runtime.crypto.randomBytes(6).toString("hex")}`
  return runtime.path.join(dir, stagingFileName(ext, nonce))
}

async function pathExists(runtime: VideoRuntime, targetPath: string): Promise<boolean> {
  try {
    await runtime.fs.promises.access(targetPath)
    return true
  } catch {
    return false
  }
}

export async function removeIfExists(runtime: VideoRuntime, targetPath: string): Promise<void> {
  try {
    await runtime.fs.promises.unlink(targetPath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  }
}

/**
 * 提交临时文件。
 * - 默认遇到同名目标时自动追加 `(1)` 等后缀，绝不覆盖；
 * - overwrite=true 时用备份-替换-清理流程，失败则恢复原文件。
 */
export async function commitStagedFile(
  runtime: VideoRuntime,
  stagedPath: string,
  desiredPath: string,
  overwrite: boolean = false,
): Promise<CommitResult> {
  const dir = runtime.path.dirname(desiredPath)
  let targetPath = desiredPath
  let renamedForCollision = false

  if (await pathExists(runtime, targetPath)) {
    if (!overwrite) {
      const uniqueName = buildUniqueFileName(
        runtime.path.basename(targetPath),
        (candidate) => runtime.fs.existsSync(runtime.path.join(dir, candidate)),
      )
      if (!uniqueName) throw new Error("同名文件过多，无法生成安全的输出文件名")
      targetPath = runtime.path.join(dir, uniqueName)
      renamedForCollision = true
    } else {
      const backupPath = runtime.path.join(
        dir,
        `.video-backup-${Date.now()}-${runtime.crypto.randomBytes(4).toString("hex")}`,
      )
      await runtime.fs.promises.rename(targetPath, backupPath)
      try {
        await runtime.fs.promises.rename(stagedPath, targetPath)
      } catch (error) {
        try {
          await runtime.fs.promises.rename(backupPath, targetPath)
        } catch {
          // 恢复失败时至少不要删除备份文件
          throw new Error(`替换文件失败且原文件已备份到 ${backupPath}`)
        }
        throw error
      }
      await removeIfExists(runtime, backupPath)
      return {
        outputPath: targetPath,
        fileName: runtime.path.basename(targetPath),
        overwritten: true,
        renamedForCollision: false,
      }
    }
  }

  try {
    await runtime.fs.promises.rename(stagedPath, targetPath)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === "EEXIST" || code === "ENOTEMPTY") {
      const uniqueName = buildUniqueFileName(
        runtime.path.basename(targetPath),
        (candidate) => runtime.fs.existsSync(runtime.path.join(dir, candidate)),
      )
      if (!uniqueName) throw new Error("同名文件过多，无法生成安全的输出文件名")
      targetPath = runtime.path.join(dir, uniqueName)
      renamedForCollision = true
      await runtime.fs.promises.rename(stagedPath, targetPath)
    } else {
      throw error
    }
  }

  return {
    outputPath: targetPath,
    fileName: runtime.path.basename(targetPath),
    overwritten: false,
    renamedForCollision,
  }
}

/** 将绝对路径转为列表分类；位于视频根时返回根分类标记。 */
export function categoryFromRelativePath(relativePath: string): string {
  const normalized = normalizeSlashes(relativePath).replace(/^\/+|\/+$/g, "")
  return normalized || ROOT_CATEGORY
}
