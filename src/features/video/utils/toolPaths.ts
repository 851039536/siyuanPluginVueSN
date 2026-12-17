/**
 * 外部工具路径的发现与持久化。
 *
 * 只接受真实存在的文件；没有自定义路径时尝试系统常见安装位置，
 * 最后回退到 PATH 中的命令名。两个 localStorage 键已在存储注册表登记。
 */
import { getVideoRuntime } from "./videoRuntime"

export const FFMPEG_PATH_KEY = "siyuan-ffmpeg-path"
export const YTDLP_PATH_KEY = "siyuan-ytdlp-path"

function candidatePaths(kind: "ffmpeg" | "ytdlp"): string[] {
  const runtime = getVideoRuntime()
  if (!runtime) return []
  const platform = runtime.os.platform()
  const exe = platform === "win32" ? ".exe" : ""
  if (platform === "win32") {
    if (kind === "ffmpeg") {
      return [
        `C:\\ffmpeg\\bin\\ffmpeg${exe}`,
        `C:\\Program Files\\ffmpeg\\bin\\ffmpeg${exe}`,
        `C:\\Program Files (x86)\\ffmpeg\\bin\\ffmpeg${exe}`,
        `D:\\ffmpeg\\bin\\ffmpeg${exe}`,
      ]
    }
    const localAppData = runtime.os.homedir ? runtime.os.homedir() : ""
    return [
      `C:\\yt-dlp\\yt-dlp${exe}`,
      `D:\\yt-dlp\\yt-dlp${exe}`,
      localAppData ? runtime.path.join(localAppData, "AppData", "Local", "Programs", "yt-dlp", `yt-dlp${exe}`) : "",
    ].filter(Boolean)
  }
  if (kind === "ffmpeg") {
    return ["/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg", "/opt/homebrew/bin/ffmpeg"]
  }
  return ["/usr/local/bin/yt-dlp", "/usr/bin/yt-dlp", "/opt/homebrew/bin/yt-dlp"]
}

function isExistingFile(filePath: string): boolean {
  const runtime = getVideoRuntime()
  if (!runtime) return false
  try {
    return runtime.fs.statSync(filePath).isFile()
  } catch {
    return false
  }
}

export function getToolPath(storageKey: string, commandName: string, kind: "ffmpeg" | "ytdlp"): string {
  try {
    const custom = localStorage.getItem(storageKey)?.trim()
    if (custom && isExistingFile(custom)) return custom
  } catch {
    // localStorage 不可用时继续探测默认路径
  }
  for (const candidate of candidatePaths(kind)) {
    if (isExistingFile(candidate)) return candidate
  }
  return commandName
}

export function saveToolPath(storageKey: string, input: string): boolean {
  const trimmed = String(input ?? "").trim()
  if (!trimmed || !isExistingFile(trimmed)) return false
  try {
    localStorage.setItem(storageKey, trimmed)
    return true
  } catch {
    return false
  }
}

export function clearToolPath(storageKey: string): void {
  try {
    localStorage.removeItem(storageKey)
  } catch {
    // 忽略无存储环境
  }
}

/** FFmpeg 同目录下寻找 ffprobe，避免自定义安装不在 PATH 时找不到。 */
export function getFFprobePath(ffmpegPath: string): string {
  const runtime = getVideoRuntime()
  if (!runtime) return "ffprobe"
  const hasSeparator = /[\\/]/.test(ffmpegPath)
  if (!hasSeparator) return "ffprobe"
  const exe = runtime.os.platform() === "win32" ? "ffprobe.exe" : "ffprobe"
  const candidate = runtime.path.join(runtime.path.dirname(ffmpegPath), exe)
  return isExistingFile(candidate) ? candidate : "ffprobe"
}
