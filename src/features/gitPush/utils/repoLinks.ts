// 仓库行号链接：GitHub / Gitee 的文件行永久链接、提交链接与纯文本行引用。
//
// 只在能确认 https web 根且有对应 ref 时生成永久链接；否则调用方回退到纯文本引用，
// 绝不把不支持的平台、缺失仓库链接或未提交的工作区内容拼成会指向错误位置的 URL。
import type { PlatformKey } from "../types/meta"
import type { GitProject } from "../types/storage"
import { resolveRepoWebRoot } from "./platform"

/** 已解析且可生成永久链接的仓库目标 */
export interface LineLinkTarget {
  platform: PlatformKey
  repoUrl: string
}

/**
 * DiffLines 需要的行链接上下文。
 *
 * old/new 两侧的 ref 分开传：提交 diff 只有新侧 commit hash，分支对比只有 target，
 * 工作区 diff 两侧都没有稳定 ref。哪一侧缺 ref，该侧选区就只提供纯文本引用。
 * oldPath 用于重命名文件时仍把旧侧引用指向旧路径。
 */
export interface DiffLineLinkContext {
  /** 当前显示的文件路径（相对仓库根，新侧路径） */
  path: string
  /** 重命名前的旧侧路径；缺省沿用 path */
  oldPath?: string
  /** 旧侧可用于永久链接的 ref（commit hash / base ref）；null = 只给纯引用 */
  oldRef?: string | null
  /** 新侧可用于永久链接的 ref（commit hash / target ref）；null = 只给纯引用 */
  newRef?: string | null
  /** 可生成永久链接的平台与仓库链接；null / 缺省 = 只给纯引用 */
  target?: LineLinkTarget | null
}

const SUPPORTED_LINK_PLATFORMS: ReadonlySet<string> = new Set(["github", "gitee"])

/** 归一化仓库相对路径：统一斜杠、去掉 ./，拒绝绝对路径与 .. 越界 */
function normalizeRepoPath(path: string): string | null {
  const raw = path.trim().replace(/\\/g, "/").replace(/^\.\/+/, "")
  if (!raw || raw.startsWith("/") || /^[A-Za-z]:\//.test(raw)) return null
  const parts = raw.split("/").filter((part) => part !== "" && part !== ".")
  if (parts.length === 0 || parts.some((part) => part === "..")) return null
  return parts.join("/")
}

/** 分支名保留 /，其余按 URL 规则编码 */
function encodeRef(ref: string): string {
  return encodeURIComponent(ref).replace(/%2F/g, "/")
}

/** 仓库根只接受 https；http / git:// 等不生成可能失效或不安全的行链接 */
function resolveHttpsWebRoot(repoUrl: string): string | null {
  const root = resolveRepoWebRoot(repoUrl)
  return root && /^https:\/\//i.test(root) ? root : null
}

/**
 * 从项目手填的仓库链接中选一个可生成永久链接的平台（GitHub 优先，其次 Gitee）。
 * 项目只配置了实际远程名而没有仓库链接时返回 null，由界面回退到纯文本引用。
 */
export function resolveProjectLineLinkTarget(
  project: Pick<GitProject, "githubUrl" | "giteeUrl">,
): LineLinkTarget | null {
  const candidates: Array<{ platform: PlatformKey, url: string | undefined }> = [
    { platform: "github", url: project.githubUrl },
    { platform: "gitee", url: project.giteeUrl },
  ]
  for (const candidate of candidates) {
    const url = candidate.url?.trim()
    if (!url || !resolveHttpsWebRoot(url)) continue
    return { platform: candidate.platform, repoUrl: url }
  }
  return null
}

/** 纯文本行引用：`path:line` 或 `path:start-end`（路径统一为 /） */
export function formatLineReference(
  path: string,
  startLine: number,
  endLine?: number,
): string {
  const normalized = normalizeRepoPath(path)
  if (!normalized || !Number.isInteger(startLine) || startLine < 1) return ""
  const end = endLine !== undefined && Number.isInteger(endLine) && endLine > startLine
    ? endLine
    : startLine
  return end > startLine ? `${normalized}:${startLine}-${end}` : `${normalized}:${startLine}`
}

/**
 * 构造文件行永久链接。
 *
 * GitHub / Gitee 均使用 `/blob/<ref>/<path>#Lx` 与 `#Lx-Ly`；其他平台返回 null。
 * Gitea / CNB 的锚点形态未经本仓库验证，宁可回退纯引用也不生成坏链。
 */
export function buildFileLineUrl(input: {
  platform: PlatformKey
  repoUrl?: string
  ref: string
  path: string
  startLine: number
  endLine?: number
}): string | null {
  if (!SUPPORTED_LINK_PLATFORMS.has(input.platform)) return null
  const ref = input.ref?.trim()
  if (!ref) return null
  const normalizedPath = normalizeRepoPath(input.path)
  if (!normalizedPath) return null
  if (!Number.isInteger(input.startLine) || input.startLine < 1) return null
  if (
    input.endLine !== undefined
    && (!Number.isInteger(input.endLine) || input.endLine < input.startLine)
  ) return null
  const end = input.endLine !== undefined && input.endLine > input.startLine
    ? input.endLine
    : input.startLine
  const webRoot = resolveHttpsWebRoot(input.repoUrl ?? "")
  if (!webRoot) return null
  const encodedUriPath = normalizedPath.split("/").map(encodeURIComponent).join("/")
  const anchor = end > input.startLine
    ? `#L${input.startLine}-L${end}`
    : `#L${input.startLine}`
  return `${webRoot}/blob/${encodeRef(ref)}/${encodedUriPath}${anchor}`
}

/** 构造提交永久链接；只接受 7–40 位十六进制 hash，Gitea / CNB 暂不生成 */
export function buildCommitUrl(
  platform: PlatformKey,
  repoUrl: string | undefined,
  hash: string,
): string | null {
  if (!SUPPORTED_LINK_PLATFORMS.has(platform)) return null
  const short = hash.trim()
  if (!/^[0-9a-f]{7,40}$/i.test(short)) return null
  const webRoot = resolveHttpsWebRoot(repoUrl ?? "")
  if (!webRoot) return null
  return `${webRoot}/commit/${short}`
}
