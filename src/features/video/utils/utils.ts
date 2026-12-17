/**
 * 视频模块共享的轻量格式化工具。
 */
import { getWorkspaceDir } from "@/api"

/**
 * 格式化文件大小。
 * 大小未知（例如浏览器环境无法 stat）时返回破折号，而不是误导性的 0 B。
 */
export function formatFileSize(bytes?: number | null): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return "—"
  if (bytes === 0) return "0 B"
  const units = ["B", "KB", "MB", "GB", "TB"]
  let size = bytes
  let unitIndex = 0
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024
    unitIndex++
  }
  return `${size.toFixed(1)} ${units[unitIndex]}`
}

/**
 * 计算压缩率：正数表示体积减小，负数表示反而变大。
 * 原始大小未知或为 0 时返回破折号。
 */
export function calculateCompressionRate(
  originalSize: number,
  compressedSize: number,
): string {
  if (!Number.isFinite(originalSize) || !Number.isFinite(compressedSize) || originalSize <= 0) {
    return "—"
  }
  const rate = ((originalSize - compressedSize) / originalSize) * 100
  return `${rate.toFixed(1)}%`
}

/** 获取当前工作区绝对路径；失败时返回空串。 */
export async function getWorkspacePath(): Promise<string> {
  try {
    return await getWorkspaceDir()
  } catch (error) {
    console.error("获取工作区路径失败:", error)
    return ""
  }
}
