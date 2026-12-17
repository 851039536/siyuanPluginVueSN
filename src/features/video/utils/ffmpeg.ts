/**
 * FFmpeg 视频处理模块。
 *
 * 所有命令以参数数组传给子进程（shell: false）；输出先写临时文件，校验后再提交，
 * 默认不覆盖已有文件。取消、失败与成功路径都会清理临时产物。
 */
import { getErrorMessage } from "@/utils/stringUtils"
import {
  assertInsideVideoDirectory,
  commitStagedFile,
  createStagingPath,
  removeIfExists,
  resolveOutputPath,
} from "./videoFs"
import {
  normalizeSlashes,
  validateFileName,
  VIDEO_EXTENSIONS,
} from "./videoPaths"
import { getFFprobePath, getToolPath, clearToolPath, saveToolPath, FFMPEG_PATH_KEY } from "./toolPaths"
import { probeExecutable, runProcess } from "./processRunner"
import type { ProcessRunOptions } from "./processRunner"
import type { VideoRuntime } from "./videoRuntime"
import { getVideoRuntime } from "./videoRuntime"

export { calculateCompressionRate, formatFileSize } from "./utils"

export interface FFmpegResult {
  success: boolean
  outputPath?: string
  error?: string
  aborted?: boolean
  progress?: number
}

export interface FFmpegBaseParams {
  onProgress?: (progress: number) => void
  signal?: AbortSignal
  overwrite?: boolean
}

export interface MergeVideosParams extends FFmpegBaseParams {
  videoPaths: string[]
  outputPath: string
}

export interface MergeVideoAudioParams extends FFmpegBaseParams {
  videoPath: string
  audioPath: string
  outputPath: string
}

export interface CompressVideoParams extends FFmpegBaseParams {
  inputPath: string
  outputPath: string
  bitrate?: string
  crf?: number
}

function requireRuntime(): VideoRuntime {
  const runtime = getVideoRuntime()
  if (!runtime) throw new Error("当前环境不支持本地视频处理")
  return runtime
}

export function getCurrentFFmpegPath(): string {
  return getToolPath(FFMPEG_PATH_KEY, "ffmpeg", "ffmpeg")
}

export function setFFmpegPath(path: string): boolean {
  return saveToolPath(FFMPEG_PATH_KEY, path)
}

export function clearFFmpegPath(): void {
  clearToolPath(FFMPEG_PATH_KEY)
}

/** 真实执行 `ffmpeg -version` 判断可用性，不再仅凭存在 require 返回 true。 */
export async function isFFmpegAvailable(): Promise<boolean> {
  return probeExecutable(getCurrentFFmpegPath(), ["-version"])
}

/** 测试任意候选路径能否实际启动 FFmpeg（设置对话框使用，不写入配置）。 */
export async function testFFmpegExecutable(candidatePath: string): Promise<boolean> {
  const candidate = String(candidatePath ?? "").trim()
  if (!candidate) return false
  return probeExecutable(candidate, ["-version"])
}

export function validateBitrate(bitrate: string): string {
  const value = String(bitrate).trim()
  if (!/^\d+(?:\.\d+)?\s*[kKmM]?$/.test(value)) {
    throw new Error("比特率格式无效（示例：1000k、2M）")
  }
  const numeric = Number.parseFloat(value)
  if (!Number.isFinite(numeric) || numeric <= 0) {
    throw new Error("比特率必须大于 0")
  }
  return value.replace(/\s+/g, "")
}

export function validateCrf(crf: number): number {
  if (!Number.isInteger(crf) || crf < 0 || crf > 51) {
    throw new Error("CRF 必须是 0–51 的整数")
  }
  return crf
}

async function verifyStagedOutput(runtime: VideoRuntime, stagedPath: string): Promise<void> {
  const stat = await runtime.fs.promises.stat(stagedPath)
  if (stat.size <= 0) throw new Error("FFmpeg 未生成有效输出文件")
}

async function probeDuration(runtime: VideoRuntime, inputPath: string): Promise<number> {
  const ffprobe = getFFprobePath(getCurrentFFmpegPath())
  const result = await runProcess(
    ffprobe,
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", inputPath],
    { timeoutMs: 10000 },
  )
  if (!result.success) return 0
  const duration = Number.parseFloat(result.stdout.trim().split("\n")[0] || "")
  return Number.isFinite(duration) && duration > 0 ? duration : 0
}

export function createFfmpegProgressHandler(
  durationSeconds: number,
  onProgress?: (progress: number) => void,
): (line: string) => void {
  return (line: string) => {
    if (!onProgress || durationSeconds <= 0) return
    const separator = line.indexOf("=")
    if (separator === -1) return
    const key = line.slice(0, separator).trim()
    const value = line.slice(separator + 1).trim()
    if (key !== "out_time_us" && key !== "out_time_ms") return
    const micros = Number.parseInt(value, 10)
    if (!Number.isFinite(micros) || micros < 0) return
    const percent = Math.min(99, Math.floor((micros / 1_000_000 / durationSeconds) * 100))
    onProgress(Math.max(0, percent))
  }
}

async function runFfmpeg(
  runtime: VideoRuntime,
  args: string[],
  options: ProcessRunOptions & { durationSeconds?: number, onProgress?: (progress: number) => void } = {},
): Promise<FFmpegResult> {
  const result = await runProcess(getCurrentFFmpegPath(), args, {
    signal: options.signal,
    timeoutMs: options.timeoutMs,
    onStdoutLine: createFfmpegProgressHandler(options.durationSeconds || 0, options.onProgress),
  })
  if (result.aborted) return { success: false, aborted: true, error: "操作已取消" }
  if (!result.success) {
    return { success: false, error: getErrorMessage(result.error) || "FFmpeg 处理失败" }
  }
  return { success: true }
}

async function runWithStaging(
  runtime: VideoRuntime,
  desiredPath: string,
  overwrite: boolean,
  onProgress: ((progress: number) => void) | undefined,
  worker: (stagedPath: string) => Promise<FFmpegResult>,
): Promise<FFmpegResult> {
  const stagedPath = createStagingPath(runtime, desiredPath)
  try {
    const result = await worker(stagedPath)
    if (!result.success) return result
    await verifyStagedOutput(runtime, stagedPath)
    const committed = await commitStagedFile(runtime, stagedPath, desiredPath, overwrite)
    onProgress?.(100)
    return {
      success: true,
      outputPath: committed.outputPath,
      progress: 100,
    }
  } catch (error) {
    return { success: false, error: getErrorMessage(error) || "视频处理失败" }
  } finally {
    await removeIfExists(runtime, stagedPath).catch(() => undefined)
  }
}

async function resolveCheckedOutput(
  runtime: VideoRuntime,
  outputPath: string,
): Promise<string> {
  const resolved = await assertInsideVideoDirectory(runtime, outputPath)
  const nameCheck = validateFileName(runtime.path.basename(resolved), VIDEO_EXTENSIONS)
  if (!nameCheck.ok) throw new Error(nameCheck.error || "输出文件名无效")
  return resolved
}

function escapeConcatPath(filePath: string): string {
  return normalizeSlashes(filePath).replace(/'/g, "'\\''")
}

/**
 * 按顺序拼接多个视频（concat demuxer，流复制）。
 */
export async function mergeVideos(params: MergeVideosParams): Promise<FFmpegResult> {
  try {
    if (params.videoPaths.length < 2) throw new Error("请至少选择两个视频进行合并")
    const runtime = requireRuntime()
    const outputPath = await resolveCheckedOutput(runtime, params.outputPath)
    const inputPaths = await Promise.all(
      params.videoPaths.map((item) => assertInsideVideoDirectory(runtime, item)),
    )
    if (new Set(inputPaths.map((item) => runtime.path.resolve(item).toLowerCase())).size !== inputPaths.length) {
      throw new Error("不能重复选择同一个视频")
    }
    for (const input of inputPaths) {
      await runtime.fs.promises.access(input)
    }
    const durations = await Promise.all(inputPaths.map((item) => probeDuration(runtime, item)))
    const totalDuration = durations.every((value) => value > 0)
      ? durations.reduce((sum, value) => sum + value, 0)
      : 0

    const nonce = `${Date.now()}-${runtime.crypto.randomBytes(4).toString("hex")}`
    const listPath = runtime.path.join(runtime.path.dirname(outputPath), `.video-concat-${nonce}.txt`)
    const listContent = inputPaths.map((item) => `file '${escapeConcatPath(item)}'`).join("\n")
    try {
      await runtime.fs.promises.writeFile(listPath, listContent, { encoding: "utf8", flag: "wx" })
      return await runWithStaging(runtime, outputPath, Boolean(params.overwrite), params.onProgress, (stagedPath) =>
        runFfmpeg(runtime, [
          "-hide_banner",
          "-nostats",
          "-progress",
          "pipe:1",
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          listPath,
          "-c",
          "copy",
          "-n",
          stagedPath,
        ], {
          signal: params.signal,
          onProgress: params.onProgress,
          durationSeconds: totalDuration,
        }))
    } finally {
      await removeIfExists(runtime, listPath).catch(() => undefined)
    }
  } catch (error) {
    return { success: false, error: getErrorMessage(error) || "视频合并失败" }
  }
}

/**
 * 将音频轨道合并进视频（视频流复制，音频转 AAC）。
 */
export async function mergeVideoAudio(params: MergeVideoAudioParams): Promise<FFmpegResult> {
  try {
    const runtime = requireRuntime()
    const outputPath = await resolveCheckedOutput(runtime, params.outputPath)
    const videoPath = await assertInsideVideoDirectory(runtime, params.videoPath)
    const audioPath = await assertInsideVideoDirectory(runtime, params.audioPath)
    await runtime.fs.promises.access(videoPath)
    await runtime.fs.promises.access(audioPath)
    const duration = await probeDuration(runtime, videoPath)
    return await runWithStaging(runtime, outputPath, Boolean(params.overwrite), params.onProgress, (stagedPath) =>
      runFfmpeg(runtime, [
        "-hide_banner",
        "-nostats",
        "-progress",
        "pipe:1",
        "-i",
        videoPath,
        "-i",
        audioPath,
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-shortest",
        "-n",
        stagedPath,
      ], {
        signal: params.signal,
        onProgress: params.onProgress,
        durationSeconds: duration,
      }))
  } catch (error) {
    return { success: false, error: getErrorMessage(error) || "视频音频合并失败" }
  }
}

/**
 * 使用 libx264 压缩视频；支持 CRF（0–51）或目标比特率二选一。
 */
export async function compressVideo(params: CompressVideoParams): Promise<FFmpegResult> {
  try {
    const runtime = requireRuntime()
    const outputPath = await resolveCheckedOutput(runtime, params.outputPath)
    const inputPath = await assertInsideVideoDirectory(runtime, params.inputPath)
    await runtime.fs.promises.access(inputPath)

    const args = ["-hide_banner", "-nostats", "-progress", "pipe:1", "-i", inputPath, "-c:v", "libx264"]
    if (params.bitrate !== undefined && params.bitrate !== "") {
      args.push("-b:v", validateBitrate(params.bitrate))
    } else {
      args.push("-crf", String(validateCrf(params.crf ?? 23)))
    }
    args.push("-c:a", "aac", "-b:a", "128k", "-preset", "medium", "-n")

    const duration = await probeDuration(runtime, inputPath)
    return await runWithStaging(runtime, outputPath, Boolean(params.overwrite), params.onProgress, (stagedPath) =>
      runFfmpeg(runtime, [...args, stagedPath], {
        signal: params.signal,
        onProgress: params.onProgress,
        durationSeconds: duration,
      }))
  } catch (error) {
    return { success: false, error: getErrorMessage(error) || "视频压缩失败" }
  }
}

/** 校验输出文件名并解析到 `data/video` 下的绝对路径。 */
export async function buildVideoPath(fileName: string): Promise<string> {
  const runtime = requireRuntime()
  return resolveOutputPath(runtime, fileName, VIDEO_EXTENSIONS)
}
