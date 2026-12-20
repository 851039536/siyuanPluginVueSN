/**
 * 数据管理 - 可还原文件槽的 zip 路径校验与上限（纯函数，便于单测）
 *
 * 仅允许 `git-push-index/` 前缀下的相对路径，防止 zip-slip 把文件写到插件数据目录之外。
 */

export const RESTORABLE_FILE_PREFIX = "git-push-index/"

/** 单次还原允许写入的文件数上限（防止恶意 zip 生成海量小文件） */
export const MAX_RESTORE_FILES = 5000
/** 单次还原允许写入的文件总字节上限（256 MiB，防止 zip 炸弹写满磁盘） */
export const MAX_RESTORE_BYTES = 256 * 1024 * 1024
/** 上传 zip 体积上限（128 MiB，避免先把超大文件整体读入内存） */
export const MAX_BACKUP_ZIP_BYTES = 128 * 1024 * 1024

/** 统一 zip 条目分隔符（部分工具生成的反斜杠路径） */
export function normalizeZipPath(rawPath: string): string {
  return rawPath.replace(/\\/g, "/")
}

/**
 * 是否为可安全写回的文件槽条目路径。
 * 必须位于可还原前缀下，且剩余路径的每一段都是普通名称
 * （拒绝 `..`、`.`、空段，以及由此产生的绝对路径/目录逃逸）。
 */
export function isRestorableFilePath(rawPath: string): boolean {
  const rel = normalizeZipPath(rawPath)
  if (!rel.startsWith(RESTORABLE_FILE_PREFIX)) return false
  const rest = rel.slice(RESTORABLE_FILE_PREFIX.length)
  if (!rest) return false
  return rest.split("/").every((seg) => seg !== "" && seg !== "." && seg !== "..")
}

/** 还原条目数量/体积是否超限；合法返回 null，否则返回错误码 */
export function restoreLimitError(fileCount: number, totalBytes: number): "tooManyFiles" | "restoreTooLarge" | null {
  if (fileCount > MAX_RESTORE_FILES) return "tooManyFiles"
  if (totalBytes > MAX_RESTORE_BYTES) return "restoreTooLarge"
  return null
}
