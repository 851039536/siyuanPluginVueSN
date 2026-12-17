/**
 * 视频文件名与路径边界的纯函数。
 *
 * 这些规则不依赖 Node：界面、文件事务与子进程参数构造共用同一套校验，
 * 并可在单测中直接覆盖 Windows / Unix 两类路径形态。
 */

export const VIDEO_EXTENSIONS = [
  ".mp4",
  ".webm",
  ".ogg",
  ".avi",
  ".mov",
  ".wmv",
  ".flv",
  ".mkv",
  ".m4v",
] as const

export const AUDIO_EXTENSIONS = [
  ".mp3",
  ".wav",
  ".ogg",
  ".m4a",
  ".aac",
  ".opus",
  ".flac",
] as const

export const ENCRYPTED_EXTENSION = ".sn3"
export const LEGACY_ENCRYPTED_EXTENSIONS = [".sn", ".sn2"] as const
export const ENCRYPTED_EXTENSIONS = [ENCRYPTED_EXTENSION, ...LEGACY_ENCRYPTED_EXTENSIONS] as const
export const VIDEO_DIR_PARTS = ["data", "video"] as const
export const ROOT_CATEGORY = "__root__"
export const MAX_FILE_NAME_LENGTH = 255

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i
const INVALID_FILE_CHARS = /[<>:"/\\|?*\u0000-\u001f\u007f]/

export interface FileNameValidationResult {
  ok: boolean
  fileName?: string
  error?: string
}

/** 统一分隔符，便于比较工作区路径。 */
export function normalizeSlashes(filePath: string): string {
  return filePath.replace(/\\/g, "/")
}

/** 去掉末尾分隔符（根路径 "/" 与 Windows 盘符根除外）。 */
export function trimTrailingSlashes(filePath: string): string {
  const normalized = normalizeSlashes(filePath)
  const trimmed = normalized.replace(/\/+$/, "")
  if (trimmed) return trimmed
  return normalized.startsWith("/") ? "/" : trimmed
}

/** 取路径最后一段（同时识别 / 与 \）。 */
export function fileNameFromPath(filePath: string): string {
  const normalized = normalizeSlashes(filePath)
  const index = normalized.lastIndexOf("/")
  return index === -1 ? normalized : normalized.slice(index + 1)
}

/** 取小写扩展名（含点）；无扩展名时返回空串。 */
export function extensionOf(fileName: string): string {
  const base = fileNameFromPath(fileName)
  const index = base.lastIndexOf(".")
  if (index <= 0) return ""
  return base.slice(index).toLowerCase()
}

/**
 * 校验用户输入的文件名。
 * 只接受单一文件名；目录、盘符、保留设备名、隐藏首点与控制字符一律拒绝。
 */
export function validateFileName(
  input: string,
  allowedExtensions: readonly string[],
): FileNameValidationResult {
  const fileName = String(input ?? "").trim()
  if (!fileName) return { ok: false, error: "文件名不能为空" }
  if (fileName.length > MAX_FILE_NAME_LENGTH) return { ok: false, error: "文件名过长" }
  if (fileName === "." || fileName === ".." || fileName.startsWith(".")) {
    return { ok: false, error: "文件名不能以点开头" }
  }
  if (INVALID_FILE_CHARS.test(fileName)) {
    return { ok: false, error: "文件名不能包含路径分隔符或特殊字符" }
  }
  if (fileName.endsWith(".") || fileName.endsWith(" ")) {
    return { ok: false, error: "文件名不能以点或空格结尾" }
  }
  if (WINDOWS_RESERVED.test(fileName)) {
    return { ok: false, error: "文件名不能使用系统保留名称" }
  }
  const ext = extensionOf(fileName)
  if (!ext || !allowedExtensions.includes(ext)) {
    return { ok: false, error: `不支持的扩展名（允许：${allowedExtensions.join("、")}）` }
  }
  return { ok: true, fileName }
}

function comparisonKey(filePath: string): string {
  return trimTrailingSlashes(filePath).toLowerCase()
}

/** 目标是否严格位于 root 之内（含 root 自身返回 false）。 */
export function isPathInside(root: string, target: string): boolean {
  const rootKey = comparisonKey(root)
  const targetKey = comparisonKey(target)
  if (!rootKey) return false
  return targetKey.length > rootKey.length
    && targetKey.startsWith(rootKey)
    && targetKey.charAt(rootKey.length) === "/"
}

/** 两个路径是否指向同一位置（大小写不敏感，兼容 Windows）。 */
export function isSamePath(a: string, b: string): boolean {
  return comparisonKey(a) === comparisonKey(b)
}

/**
 * 把视频目录内的相对路径解析为完整路径；越界返回 null。
 * 输入可以是多级分类路径，但每一段都不得是 ".."、空段或绝对路径。
 */
export function resolveContainedPath(root: string, relativePath: string): string | null {
  const normalized = normalizeSlashes(relativePath)
  if (!normalized || normalized.startsWith("/") || /^[a-zA-Z]:\//.test(normalized)) return null
  const segments = normalized.split("/")
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) return null
  if (segments.some((segment) => INVALID_FILE_CHARS.test(segment))) return null
  const base = trimTrailingSlashes(root)
  const full = `${base}/${segments.join("/")}`
  return isPathInside(base, full) ? full : null
}

/** 在存在性判定下生成不冲突的文件名：name (1).ext、name (2).ext…… */
export function buildUniqueFileName(
  fileName: string,
  exists: (candidate: string) => boolean,
  maxAttempts: number = 1000,
): string | null {
  if (!exists(fileName)) return fileName
  const ext = extensionOf(fileName)
  const base = ext ? fileName.slice(0, -ext.length) : fileName
  for (let i = 1; i <= maxAttempts; i++) {
    const candidate = `${base} (${i})${ext}`
    if (!exists(candidate)) return candidate
  }
  return null
}

/** 临时文件名与目标使用相同扩展名，避免 FFmpeg 按后缀无法推断封装格式。 */
export function stagingFileName(extension: string, nonce: string): string {
  return `.video-staging-${nonce}${extension.startsWith(".") ? extension : `.${extension}`}`
}

/** 是否属于列表扫描范围（含三种加密/旧压缩后缀）。 */
export function isManagedVideoFileName(fileName: string): boolean {
  const ext = extensionOf(fileName)
  return (VIDEO_EXTENSIONS as readonly string[]).includes(ext)
    || (ENCRYPTED_EXTENSIONS as readonly string[]).includes(ext)
}

/** 是否属于普通视频扩展名（用于“未加密数量”的统计口径）。 */
export function isPlainVideoFileName(fileName: string): boolean {
  return (VIDEO_EXTENSIONS as readonly string[]).includes(extensionOf(fileName))
}
