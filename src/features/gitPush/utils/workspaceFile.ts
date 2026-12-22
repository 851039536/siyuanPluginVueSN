// gitPush 工作区文件浏览 — 文件类型分类、图标映射与只读预览读取（纯本地 fs，无写盘）
//
// 预览读取的边界（防止大文件/二进制文件拖垮弹窗）：
// - 文本只读前 256 KB，超出标记 truncated；
// - 图片只预览 2 MB 以内，超出只显示元信息；
// - 前 8 KB 出现 NUL 字节即判定为二进制，不渲染内容。
// 读取一律走异步 API（fs.promises）：同步 IO 会阻塞渲染线程，大图/多图场景明显卡顿。
// 路径来自 git 输出，仍做一次越界校验（解析后必须落在项目根内），属外部数据边界。
import { getNodeFsPathOs } from "@/utils/nodeModules"
import { pathBasename } from "@/utils/pathUtils"

/** 可预览的文件大类（决定走文本渲染还是图片渲染） */
export type WorkspaceFileKind = "text" | "markdown" | "image"

/** 预览结果判别联合（kind 决定模板分支） */
export interface WorkspaceFilePreview {
  kind: "text" | "markdown" | "image" | "binary" | "oversized" | "missing" | "error"
  /** 文件字节数（missing/error 为 0） */
  size: number
  /** 文本内容（仅 text/markdown） */
  content?: string
  /** 图片 data URL（仅 image） */
  dataUrl?: string
  /** 文本是否因超出上限被截断 */
  truncated?: boolean
  /** 读取失败原因（仅 error） */
  error?: string
}

/** 文本预览读取上限（256 KB） */
export const TEXT_PREVIEW_LIMIT = 256 * 1024
/** 图片预览读取上限（2 MB） */
export const IMAGE_PREVIEW_LIMIT = 2 * 1024 * 1024
/** 二进制嗅探长度（前 8 KB 出现 NUL 即判二进制） */
const BINARY_SNIFF_BYTES = 8000

/** 图片扩展名 → MIME（svg 视为文本，走代码预览） */
const IMAGE_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  ico: "image/x-icon",
  avif: "image/avif",
}

/** 扩展名 → 图标（Iconify MDI，全集已离线预加载） */
const EXT_ICONS: Record<string, string> = {
  ts: "mdi:language-typescript",
  mts: "mdi:language-typescript",
  cts: "mdi:language-typescript",
  tsx: "mdi:language-typescript",
  js: "mdi:language-javascript",
  mjs: "mdi:language-javascript",
  cjs: "mdi:language-javascript",
  jsx: "mdi:language-javascript",
  vue: "mdi:vuejs",
  svelte: "mdi:language-javascript",
  json: "mdi:code-json",
  jsonc: "mdi:code-json",
  md: "mdi:language-markdown",
  markdown: "mdi:language-markdown",
  mdx: "mdi:language-markdown",
  css: "mdi:language-css3",
  scss: "mdi:language-css3",
  sass: "mdi:language-css3",
  less: "mdi:language-css3",
  html: "mdi:language-html5",
  htm: "mdi:language-html5",
  xml: "mdi:xml",
  svg: "mdi:svg",
  py: "mdi:language-python",
  java: "mdi:language-java",
  kt: "mdi:language-kotlin",
  kts: "mdi:language-kotlin",
  go: "mdi:language-go",
  rs: "mdi:language-rust",
  c: "mdi:language-c",
  h: "mdi:language-c",
  cpp: "mdi:language-cpp",
  cc: "mdi:language-cpp",
  hpp: "mdi:language-cpp",
  cs: "mdi:language-csharp",
  php: "mdi:language-php",
  rb: "mdi:language-ruby",
  swift: "mdi:language-swift",
  sh: "mdi:bash",
  bash: "mdi:bash",
  zsh: "mdi:bash",
  ps1: "mdi:powershell",
  yml: "mdi:file-cog-outline",
  yaml: "mdi:file-cog-outline",
  toml: "mdi:file-cog-outline",
  ini: "mdi:file-cog-outline",
  env: "mdi:file-cog-outline",
  lock: "mdi:file-lock-outline",
  png: "mdi:file-image-outline",
  jpg: "mdi:file-image-outline",
  jpeg: "mdi:file-image-outline",
  gif: "mdi:file-image-outline",
  webp: "mdi:file-image-outline",
  bmp: "mdi:file-image-outline",
  ico: "mdi:file-image-outline",
  avif: "mdi:file-image-outline",
  pdf: "mdi:file-pdf-box",
  zip: "mdi:folder-zip-outline",
  gz: "mdi:folder-zip-outline",
  tar: "mdi:folder-zip-outline",
  jar: "mdi:folder-zip-outline",
}

/** 特殊文件名 → 图标（优先于扩展名判定） */
const NAME_ICONS: Record<string, string> = {
  dockerfile: "mdi:docker",
  "docker-compose.yml": "mdi:docker",
  "docker-compose.yaml": "mdi:docker",
  makefile: "mdi:file-cog-outline",
  license: "mdi:license",
  "license.md": "mdi:license",
  ".gitignore": "mdi:git",
  ".gitattributes": "mdi:git",
  "package.json": "mdi:npm",
  "pnpm-lock.yaml": "mdi:lock-outline",
  "package-lock.json": "mdi:lock-outline",
  "yarn.lock": "mdi:lock-outline",
  "bun.lock": "mdi:lock-outline",
  "bun.lockb": "mdi:lock-outline",
}

/** 取小写扩展名（无扩展名返回空串） */
function extname(path: string): string {
  const name = pathBasename(path)
  const idx = name.lastIndexOf(".")
  return idx <= 0 ? "" : name.slice(idx + 1).toLowerCase()
}

/** 文件图标（未知类型回落通用文件图标；目录图标由树组件按展开态提供） */
export function workspaceFileIcon(path: string): string {
  const name = pathBasename(path).toLowerCase()
  const byName = NAME_ICONS[name]
  if (byName) return byName
  return EXT_ICONS[extname(name)] ?? "mdi:file-outline"
}

/** 文件大类：图片 / Markdown / 其余按文本处理（二进制在执行期嗅探） */
export function classifyWorkspaceFile(path: string): WorkspaceFileKind {
  const ext = extname(path)
  if (IMAGE_MIME[ext]) return "image"
  if (ext === "md" || ext === "markdown" || ext === "mdx") return "markdown"
  return "text"
}

/**
 * 前 8 KB 是否含 NUL 字节（文本文件不会出现，二进制几乎必然出现）。
 * 预览与全文搜索共用：搜索读文件时也据此跳过二进制，避免把 tar/图片等当文本扫。
 */
export function isBinaryWorkspaceBuffer(buf: Uint8Array): boolean {
  const len = Math.min(buf.length, BINARY_SNIFF_BYTES)
  for (let i = 0; i < len; i++) {
    if (buf[i] === 0) return true
  }
  return false
}

/** 字节内容 → data URL（图片预览与 Markdown 内联图片共用） */
function toDataUrl(mime: string, buf: Uint8Array): string {
  return `data:${mime};base64,${Buffer.from(buf).toString("base64")}`
}

/** 已由 path.resolve 归一化的绝对路径是否仍在项目根内（含根本身） */
function isWithinRoot(rootAbs: string, absPath: string, sep: string): boolean {
  return absPath === rootAbs || absPath.startsWith(rootAbs + sep)
}

/**
 * 把仓库相对路径解析为绝对路径（/ → 平台分隔符），并做越界校验。
 * @returns 绝对路径；Node 不可用或解析后落在项目根之外时返回 null
 */
export function resolveWorkspacePath(projectRoot: string, relPath: string): string | null {
  const node = getNodeFsPathOs()
  if (!node) return null
  const { path } = node
  const root = path.resolve(projectRoot)
  const absPath = path.resolve(root, relPath.split("/").join(path.sep))
  if (!isWithinRoot(root, absPath, path.sep)) return null
  return absPath
}

/**
 * 把 Markdown 里的**站内相对引用**解析为仓库相对路径（`/` 分隔）。
 *
 * 典型输入：`./assets/a.png`、`../docs/b.png`、`images/c.png?raw=1`、`d%20e.png`（URL 编码）。
 * 绝对 URL / 协议相对 `//host/x` / `data:` / `#anchor` 一律返回 null（不属站内文件）。
 *
 * @param projectRoot 项目根绝对路径
 * @param fromRelFile 引用所在的 Markdown 文件（相对仓库根）
 * @returns 仓库相对路径；越界（解析后落在项目根外）或 Node 不可用时返回 null
 */
export function resolveWorkspaceRelative(
  projectRoot: string,
  fromRelFile: string,
  ref: string,
): string | null {
  if (!ref || ref.startsWith("#") || ref.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(ref)) return null
  const node = getNodeFsPathOs()
  if (!node) return null
  const { path } = node

  // 去掉 query/hash 后解码（Markdown 里空格常写成 %20）
  const raw = ref.split("#")[0].split("?")[0]
  let decoded = raw
  try {
    decoded = decodeURIComponent(raw)
  } catch {
    // 非法转义序列：按原样处理
  }
  if (!decoded) return null

  // 相对路径基准 = 该 Markdown 文件所在目录（根级文件基准为仓库根）
  const dirPrefix = fromRelFile.includes("/") ? fromRelFile.slice(0, fromRelFile.lastIndexOf("/") + 1) : ""
  const rootAbs = path.resolve(projectRoot)
  const absPath = path.resolve(rootAbs, `${dirPrefix}${decoded}`.split("/").join(path.sep))
  if (!isWithinRoot(rootAbs, absPath, path.sep)) return null
  return path.relative(rootAbs, absPath).split(path.sep).join("/")
}

/**
 * 异步读取工作区图片为 data URL（Markdown 内联图片用）。
 *
 * 为什么异步：同步读盘会阻塞渲染线程，含多张大图的文档（单张可达 2 MB）
 * 会出现整段卡顿；调用方还需自行加数量/总量预算，避免一次内联过多图片。
 * 必须走 data URL：打包后 CSP 是 `img-src 'self' data: blob:`，`file://` 会被拦；
 * 而 `sanitizeHtml` 会剥掉 HTML 字符串里的 `data:` src，所以只能在渲染后从 DOM 侧注入。
 *
 * @returns data URL 与原始字节数；非图片扩展名 / 超过上限 / 读失败返回 null
 */
export async function readWorkspaceImageDataUrlAsync(
  projectRoot: string,
  relPath: string,
  limit = IMAGE_PREVIEW_LIMIT,
): Promise<{ dataUrl: string, bytes: number } | null> {
  const node = getNodeFsPathOs()
  const absPath = resolveWorkspacePath(projectRoot, relPath)
  if (!node || !absPath) return null
  const mime = IMAGE_MIME[extname(relPath)]
  if (!mime) return null
  try {
    const stat = await node.fs.promises.stat(absPath)
    if (stat.size > limit) return null
    const buf = await node.fs.promises.readFile(absPath)
    return { dataUrl: toDataUrl(mime, buf), bytes: buf.length }
  } catch {
    return null
  }
}

/** 根级 README 的候选名（小写、按优先级排列；命中索引越小越优先） */
const README_CANDIDATES = ["readme.md", "readme.markdown", "readme.mdx", "readme"]

/**
 * 打开文件浏览器时自动选中的文件（避免右侧 62% 宽度一亮就是空白）。
 *
 * 优先级：上次看过的文件（仍存在时，保持连续性）→ 根级 README（项目概览）→ 空串（保持空态）。
 * @param files 工作区文件相对路径列表
 * @param lastPath 上次看过的文件相对路径（不存在于 `files` 时自动跳过）
 */
export function pickInitialWorkspaceFile(files: readonly string[], lastPath = ""): string {
  if (lastPath && files.includes(lastPath)) return lastPath
  let best = ""
  let bestRank = README_CANDIDATES.length
  for (const path of files) {
    // 只认根级：子目录里的 README 往往不是「项目概览」
    if (path.includes("/")) continue
    const rank = README_CANDIDATES.indexOf(path.toLowerCase())
    if (rank !== -1 && rank < bestRank) {
      best = path
      bestRank = rank
    }
  }
  return best
}

/**
 * 只读预览工作区文件（异步读盘：同步 IO 会阻塞渲染线程）。
 * @param projectRoot 项目根绝对路径
 * @param relPath 相对仓库根的文件路径（/ 分隔，来自 git 输出）
 */
export async function readWorkspaceFilePreviewAsync(
  projectRoot: string,
  relPath: string,
): Promise<WorkspaceFilePreview> {
  const node = getNodeFsPathOs()
  const absPath = resolveWorkspacePath(projectRoot, relPath)
  if (!node || !absPath) {
    return { kind: "error", size: 0, error: "路径不可用或超出项目根目录" }
  }
  const fsp = node.fs.promises

  try {
    let size = 0
    try {
      size = (await fsp.stat(absPath)).size
    } catch (e) {
      if ((e as { code?: string } | null)?.code === "ENOENT") return { kind: "missing", size: 0 }
      throw e
    }
    const kind = classifyWorkspaceFile(relPath)

    if (kind === "image") {
      if (size > IMAGE_PREVIEW_LIMIT) return { kind: "oversized", size }
      const buf = await fsp.readFile(absPath)
      const mime = IMAGE_MIME[extname(relPath)] ?? "application/octet-stream"
      return {
        kind: "image",
        size,
        dataUrl: toDataUrl(mime, buf),
      }
    }

    // 文本只读前缀：不能先整份读入（几 GB 的日志会把渲染进程读爆）
    const truncated = size > TEXT_PREVIEW_LIMIT
    const limit = Math.min(size, TEXT_PREVIEW_LIMIT)
    const buf = Buffer.alloc(limit)
    let readBytes = 0
    const handle = await fsp.open(absPath, "r")
    try {
      readBytes = (await handle.read(buf, 0, limit, 0)).bytesRead
    } finally {
      await handle.close()
    }
    const slice = buf.subarray(0, readBytes)
    if (isBinaryWorkspaceBuffer(slice)) return { kind: "binary", size }
    return {
      kind,
      size,
      content: slice.toString("utf8"),
      truncated,
    }
  } catch (e) {
    return { kind: "error", size: 0, error: e instanceof Error ? e.message : String(e) }
  }
}
