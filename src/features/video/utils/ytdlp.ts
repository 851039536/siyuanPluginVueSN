/**
 * yt-dlp 下载模块。
 *
 * 使用参数数组启动、按行解析输出，并以 `after_move:filepath` 给出的最终路径为准；
 * Promise 只在进程退出或启动失败时结算一次，错误输出不会让进程继续在后台下载。
 */
import { getErrorMessage } from "@/utils/stringUtils"
import { assertInsideVideoDirectory } from "./videoFs"
import {
  getToolPath,
  YTDLP_PATH_KEY,
  clearToolPath,
  saveToolPath,
} from "./toolPaths"
import { probeExecutable, runProcess } from "./processRunner"
import { getVideoRuntime } from "./videoRuntime"
import { getWorkspacePath } from "./utils"

export interface YtdlpResult {
  success: boolean
  outputPath?: string
  fileName?: string
  error?: string
  progress?: number
  aborted?: boolean
}

export interface YtdlpDownloadParams {
  url: string
  outputPath?: string
  quality?: "best" | "1080p" | "720p" | "480p" | "360p"
  format?: "mp4" | "webm" | "mkv" | "best"
  subtitle?: boolean
  signal?: AbortSignal
  onProgress?: (progress: number, status: string) => void
}

export function getCurrentYtdlpPath(): string {
  return getToolPath(YTDLP_PATH_KEY, "yt-dlp", "ytdlp")
}

export function setYtdlpPath(path: string): boolean {
  return saveToolPath(YTDLP_PATH_KEY, path)
}

export function clearYtdlpPath(): void {
  clearToolPath(YTDLP_PATH_KEY)
}

export async function isYtdlpAvailable(): Promise<boolean> {
  return probeExecutable(getCurrentYtdlpPath(), ["--version"])
}

/** 测试任意候选路径能否实际启动 yt-dlp（设置对话框使用，不写入配置）。 */
export async function testYtdlpExecutable(candidatePath: string): Promise<boolean> {
  const candidate = String(candidatePath ?? "").trim()
  if (!candidate) return false
  return probeExecutable(candidate, ["--version"])
}

export async function getYtdlpVersion(): Promise<string> {
  const result = await runProcess(getCurrentYtdlpPath(), ["--version"], { timeoutMs: 10000 })
  if (!result.success) return "unknown"
  return result.stdout.trim().split("\n")[0] || "unknown"
}

function getQualityFormat(quality: string): string {
  const qualityMap: Record<string, string> = {
    "best": "bestvideo[height<=?1080]+bestaudio/best",
    "1080p": "bestvideo[height<=1080]+bestaudio/best",
    "720p": "bestvideo[height<=720]+bestaudio/best",
    "480p": "bestvideo[height<=480]+bestaudio/best",
    "360p": "bestvideo[height<=360]+bestaudio/best",
  }
  return qualityMap[quality] || qualityMap.best
}

function isHttpUrl(input: string): boolean {
  try {
    const parsed = new URL(input)
    return parsed.protocol === "http:" || parsed.protocol === "https:"
  } catch {
    return false
  }
}

function mapDiagnosticError(stderr: string, fallback: string): string {
  if (/HTTP Error 404/i.test(stderr)) return "视频不存在或无法访问"
  if (/sign in|login required|confirm your age/i.test(stderr)) return "该视频需要登录才能下载"
  return fallback || "下载失败"
}

/**
 * 下载视频。进度来自完整的百分比输出行；结果文件名来自 yt-dlp 移动完成后的真实路径。
 */
export async function downloadVideo(params: YtdlpDownloadParams): Promise<YtdlpResult> {
  const url = params.url.trim()
  if (!url) return { success: false, error: "请输入视频 URL" }
  if (!isHttpUrl(url)) return { success: false, error: "仅支持 http/https 视频链接" }

  const runtime = getVideoRuntime()
  if (!runtime) return { success: false, error: "当前环境不支持视频下载" }
  try {
    const workspace = await getWorkspacePath()
    if (!workspace) throw new Error("无法获取工作区路径")
    const defaultDir = runtime.path.join(workspace, "data", "video")
    const outputDir = params.outputPath
      ? await assertInsideVideoDirectory(runtime, params.outputPath)
      : defaultDir
    await runtime.fs.promises.mkdir(outputDir, { recursive: true })

    const format = params.format || "mp4"
    const quality = params.quality || "best"
    const args: string[] = [
      url,
      "-o",
      runtime.path.join(outputDir, "%(title)s.%(ext)s"),
      "--no-playlist",
      "--no-quiet",
      "--no-simulate",
      "--newline",
      "--progress",
      "--no-overwrite-files",
      "--print",
      "after_move:filepath",
    ]
    if (format === "best") {
      args.push("-f", "bestvideo+bestaudio/best")
    } else {
      args.push("-f", getQualityFormat(quality))
      args.push("--merge-output-format", format)
    }
    if (params.subtitle) {
      args.push("--write-subs", "--sub-lang", "zh-Hans,en", "--embed-subs")
    }

    let finalPath = ""
    const result = await runProcess(getCurrentYtdlpPath(), args, {
      signal: params.signal,
      onStdoutLine: (line) => {
        const progressMatch = line.match(/^\[download\]\s+(\d+(?:\.\d+)?)%/)
        if (progressMatch) {
          const percent = Number.parseFloat(progressMatch[1])
          if (Number.isFinite(percent)) {
            params.onProgress?.(Math.min(100, Math.max(0, percent)), "下载中...")
          }
          return
        }
        const candidate = line.trim()
        if (candidate && !candidate.startsWith("[")) {
          finalPath = candidate
        }
      },
    })

    if (result.aborted) {
      return { success: false, aborted: true, error: "下载已取消" }
    }
    if (!result.success) {
      return {
        success: false,
        error: mapDiagnosticError(result.stderr, getErrorMessage(result.error) || "下载失败"),
      }
    }

    if (!finalPath) {
      return { success: false, error: "无法确认下载结果文件" }
    }
    try {
      const stat = await runtime.fs.promises.stat(finalPath)
      if (!stat.isFile() || stat.size <= 0) throw new Error("输出文件为空")
    } catch {
      return { success: false, error: "下载已完成，但未找到输出文件" }
    }
    params.onProgress?.(100, "下载完成！")
    return {
      success: true,
      outputPath: finalPath,
      fileName: runtime.path.basename(finalPath),
      progress: 100,
    }
  } catch (error) {
    return {
      success: false,
      error: getErrorMessage(error) || "下载失败",
    }
  }
}

/** 获取视频元数据（不下载）。 */
export async function getVideoInfo(url: string): Promise<{
  title?: string
  duration?: number
  uploader?: string
  thumbnail?: string
} | null> {
  if (!isHttpUrl(url)) return null
  try {
    const result = await runProcess(
      getCurrentYtdlpPath(),
      [url, "--dump-json", "--no-playlist", "--skip-download"],
      { timeoutMs: 30000 },
    )
    if (!result.success) return null
    const info = JSON.parse(result.stdout.trim())
    return {
      title: info.title,
      duration: info.duration,
      uploader: info.uploader,
      thumbnail: info.thumbnail,
    }
  } catch (error) {
    console.error("获取视频信息失败:", error)
    return null
  }
}

export function getSupportedSites(): string[] {
  return [
    "YouTube",
    "Bilibili",
    "Twitter/X",
    "Vimeo",
    "Instagram",
    "Facebook",
    "TikTok",
    "优酷",
    "腾讯视频",
    "爱奇艺",
    "抖音",
    "快手",
    "网易云音乐",
    "QQ音乐",
  ]
}
