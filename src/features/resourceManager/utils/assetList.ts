// 资源目录纯函数层：分类判定、路径归一、目录合并、搜索/筛选/排序、统计与虚拟网格范围计算。
//
// 本文件刻意不 import `@/api` / `siyuan` / Vue，保证可在纯 Node 环境（vitest）直接加载。

import type {
  AssetFileEntry,
  AssetItem,
  AssetKind,
  AssetRefInfo,
  AssetSortBy,
  AssetStatsEntry,
  SortDirection,
} from "../types"

// ==================== 扩展名分组 ====================

const IMAGE_EXT = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "svg",
  "webp",
  "bmp",
  "ico",
  "tiff",
  "avif",
  "heic",
  "heif",
])

const DOCUMENT_EXT = new Set([
  "pdf",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "md",
  "txt",
  "csv",
  "epub",
  "odt",
  "ods",
  "odp",
  "rtf",
  "json",
  "xml",
  "html",
  "htm",
  "log",
])

const AUDIO_EXT = new Set(["mp3", "wav", "flac", "aac", "ogg", "oga", "m4a", "wma", "opus", "aiff", "ape"])

const VIDEO_EXT = new Set(["mp4", "webm", "mkv", "mov", "avi", "flv", "wmv", "m4v", "mpeg", "mpg", "ogv", "3gp", "ts"])

const ARCHIVE_EXT = new Set(["zip", "rar", "7z", "tar", "gz", "bz2", "xz", "tgz", "zst", "cab", "iso"])

/** 全部资源大类（固定顺序，供统计头与筛选下拉复用） */
export const ASSET_KINDS: AssetKind[] = ["image", "document", "audio", "video", "archive", "other"]

/** 大文件判定阈值：1 MB */
export const LARGE_FILE_THRESHOLD = 1024 * 1024

// ==================== 路径工具 ====================

/** 安全解码 URL 编码路径（非法编码时原样返回） */
export function decodeAssetPath(path: string): string {
  try {
    return decodeURI(path)
  }
  catch {
    return path
  }
}

/**
 * 归一化资源路径作为合并键：去前导斜杠、去 `data/` 前缀、解码 URL 编码。
 *
 * 只做「同一文件的不同书写形态」归一，不做大小写折叠 ——
 * Linux 下 `A.png` 与 `a.png` 是两个文件，折叠会吞掉其中一个。
 */
export function canonicalAssetPath(path: string): string {
  let out = path.trim()
  while (out.startsWith("/")) out = out.slice(1)
  if (out.startsWith("data/")) out = out.slice(5)
  return decodeAssetPath(out)
}

/** 取文件名（最后一个 `/` 之后） */
export function assetFileName(path: string): string {
  const slash = path.lastIndexOf("/")
  return slash >= 0 ? path.slice(slash + 1) : path
}

/** 取小写扩展名（不含点）；无扩展名返回空串 */
export function assetExt(path: string): string {
  const name = assetFileName(path)
  const dot = name.lastIndexOf(".")
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ""
}

/** 按扩展名判定资源大类 */
export function resolveAssetKind(path: string): AssetKind {
  const ext = assetExt(path)
  if (IMAGE_EXT.has(ext)) return "image"
  if (DOCUMENT_EXT.has(ext)) return "document"
  if (AUDIO_EXT.has(ext)) return "audio"
  if (VIDEO_EXT.has(ext)) return "video"
  if (ARCHIVE_EXT.has(ext)) return "archive"
  return "other"
}

/** 是否图片（供压缩/预览等按能力分支） */
export function isImageAsset(item: AssetItem | AssetFileEntry): boolean {
  return item.kind === "image"
}

// ==================== 目录合并 ====================

/**
 * 合并「磁盘文件清单 + assets 表引用计数 + 内核未使用集合」为资源条目。
 *
 * - 以 `canonicalAssetPath` 为键：磁盘名（已解码）与 assets 表路径（可能编码）归一后对齐。
 * - 只在 assets 表中出现、磁盘上不存在的路径也会保留（size=0），
 *   避免云同步未下载/索引滞后的资源从列表里消失；它们是否为「丢失」由内核 getMissingAssets 判定。
 * - `unusedAvailable=false` 表示内核未使用查询失败，此时退化为「引用计数为 0 即未引用」。
 * - `refAvailable=false` 表示引用阶段尚未完成/失败：此时一律标记为「引用未知」（unreferenced=false），
 *   不能把「还没查到」误报成「未引用」，否则用户会误删仍在使用的资源。
 */
export function buildAssetItems(
  files: AssetFileEntry[],
  refRows: { path: string, refCount: number, docCount: number }[],
  unusedPaths: string[] | null,
  unusedAvailable: boolean,
  refAvailable = true,
): AssetItem[] {
  const map = new Map<string, AssetItem>()

  for (const file of files) {
    const key = canonicalAssetPath(file.path)
    if (!key || map.has(key)) continue
    map.set(key, {
      ...file,
      refCount: 0,
      docCount: 0,
      unreferenced: false,
    })
  }

  const refIndex = new Map<string, AssetRefInfo>()
  for (const row of refRows) {
    const key = canonicalAssetPath(row.path)
    if (!key) continue
    const prev = refIndex.get(key)
    // 同一资源可能以不同编码形态出现在多行，取最大值而非相加，避免重复计数
    refIndex.set(key, {
      refCount: Math.max(prev?.refCount ?? 0, row.refCount || 0),
      docCount: Math.max(prev?.docCount ?? 0, row.docCount || 0),
    })
  }

  for (const [key, info] of refIndex) {
    const existing = map.get(key)
    if (existing) {
      existing.refCount = info.refCount
      existing.docCount = info.docCount
      continue
    }
    // 索引中存在但磁盘上找不到：生成占位条目（kind 由扩展名推断，size 未知）
    const name = assetFileName(key)
    map.set(key, {
      path: key,
      diskPath: key,
      name,
      ext: assetExt(key),
      kind: resolveAssetKind(key),
      size: 0,
      mtime: 0,
      refCount: info.refCount,
      docCount: info.docCount,
      unreferenced: false,
    })
  }

  const unusedSet = new Set((unusedPaths ?? []).map(canonicalAssetPath))
  for (const [key, item] of map) {
    if (unusedAvailable) item.unreferenced = unusedSet.has(key)
    else item.unreferenced = refAvailable ? item.refCount === 0 : false
  }

  return [...map.values()].sort((a, b) => a.path.localeCompare(b.path))
}

// ==================== 搜索 / 筛选 / 排序 ====================

export interface AssetFilterOptions {
  /** 关键词（匹配文件名与完整路径，大小写不敏感） */
  query?: string
  /** 大类筛选；"all" 或空表示不限 */
  kind?: AssetKind | "all"
  /**
   * 分类目录筛选：
   * - 空串 = 「待分类」视图：排除所有已归类目录下的资源
   * - 非空 = 只保留该分类目录前缀下的资源
   */
  categoryKey?: string
  /** 已归类目录前缀（如 `assets/images/`），用于「待分类」排除 */
  categoryPrefixes?: string[]
  onlyUnreferenced?: boolean
  onlyLarge?: boolean
  largeThreshold?: number
}

/** 判断路径是否位于某个分类目录前缀下（大小写不敏感，与分类 key 归一规则一致） */
function isUnderAnyPrefix(path: string, prefixes: string[]): boolean {
  const lower = path.toLowerCase()
  return prefixes.some((prefix) => prefix && lower.startsWith(prefix))
}

/** 资源筛选：搜索词 + 大类 + 分类目录 + 未引用 + 大文件 */
export function filterAssets(items: AssetItem[], options: AssetFilterOptions = {}): AssetItem[] {
  const query = (options.query ?? "").trim().toLowerCase()
  const kind = options.kind ?? "all"
  const categoryKey = options.categoryKey ?? ""
  const prefixes = options.categoryPrefixes ?? []
  const threshold = options.largeThreshold ?? LARGE_FILE_THRESHOLD

  return items.filter((item) => {
    if (kind !== "all" && item.kind !== kind) return false
    if (options.onlyUnreferenced && !item.unreferenced) return false
    if (options.onlyLarge && item.size < threshold) return false

    if (categoryKey) {
      if (!item.path.toLowerCase().startsWith(`assets/${categoryKey.toLowerCase()}/`)) return false
    }
    else if (prefixes.length > 0 && isUnderAnyPrefix(item.path, prefixes)) {
      return false
    }

    if (query) {
      const haystack = `${item.path} ${item.name}`.toLowerCase()
      // 空格分词：多个关键词需同时命中（AND），符合「搜索越写越窄」的直觉
      const tokens = query.split(/\s+/).filter(Boolean)
      if (!tokens.every((token) => haystack.includes(token))) return false
    }

    return true
  })
}

/**
 * 排序：返回新数组，不修改入参。
 *
 * 同值时按路径兜底排序，保证刷新/重排后顺序稳定（避免卡片在相同体积下乱跳）。
 */
export function sortAssets(items: AssetItem[], by: AssetSortBy, dir: SortDirection): AssetItem[] {
  const factor = dir === "desc" ? -1 : 1
  const compare = (a: AssetItem, b: AssetItem): number => {
    switch (by) {
      case "size":
        return (a.size - b.size) * factor
      case "refCount":
        return (a.refCount - b.refCount) * factor
      case "mtime":
        return (a.mtime - b.mtime) * factor
      case "name":
      default: {
        const byName = a.name.localeCompare(b.name, "zh-Hans-CN", {
          numeric: true,
          sensitivity: "base",
        })
        return byName * factor
      }
    }
  }
  return [...items].sort((a, b) => compare(a, b) || a.path.localeCompare(b.path))
}

// ==================== 统计 ====================

export type AssetStats = Record<AssetKind, AssetStatsEntry>

/** 6 大类数量/体积统计（用于统计头与「可回收空间」估算） */
export function summarizeByKind(items: AssetItem[]): AssetStats {
  const stats = {} as AssetStats
  for (const kind of ASSET_KINDS) {
    stats[kind] = { count: 0, bytes: 0 }
  }
  for (const item of items) {
    const entry = stats[item.kind]
    entry.count += 1
    entry.bytes += item.size
  }
  return stats
}

/** 全量体积合计 */
export function totalAssetBytes(items: AssetItem[]): number {
  return items.reduce((sum, item) => sum + item.size, 0)
}

// ==================== 虚拟网格 ====================

/** 虚拟网格列数：按容器宽度与最小卡片宽度计算，至少 1 列 */
export function computeColumns(containerWidth: number, minCardWidth: number, gap: number): number {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return 1
  return Math.max(1, Math.floor((containerWidth + gap) / (minCardWidth + gap)))
}

export interface VirtualRangeParams {
  scrollTop: number
  viewportHeight: number
  rowHeight: number
  columns: number
  totalItems: number
  /** 可视区上下额外渲染的行数，默认 2 */
  overscan?: number
}

export interface VirtualRange {
  /** 起始条目下标（含） */
  startIndex: number
  /** 结束条目下标（不含） */
  endIndex: number
  /** 当前渲染块的纵向偏移（像素） */
  offsetY: number
  /** 撑开滚动条的总高度（像素） */
  totalHeight: number
}

/**
 * 计算窗口化渲染范围。
 *
 * 行高固定（卡片宽度 + 固定页脚高度），因此不需要动态测量；
 * Dock 宽度变化时由调用方重算列数与行高，范围随之更新。
 */
export function computeVirtualRange(params: VirtualRangeParams): VirtualRange {
  const {
    scrollTop,
    viewportHeight,
    rowHeight,
    columns,
    totalItems,
  } = params
  const overscan = params.overscan ?? 2
  const safeRowHeight = Math.max(1, rowHeight)
  const safeColumns = Math.max(1, columns)
  const totalRows = Math.ceil(totalItems / safeColumns)
  const totalHeight = totalRows * safeRowHeight

  if (totalItems <= 0) {
    return {
      startIndex: 0,
      endIndex: 0,
      offsetY: 0,
      totalHeight: 0,
    }
  }

  const firstVisibleRow = Math.min(totalRows, Math.floor(Math.max(0, scrollTop) / safeRowHeight))
  const visibleRows = Math.max(1, Math.ceil(Math.max(0, viewportHeight) / safeRowHeight))
  const startRow = Math.max(0, firstVisibleRow - overscan)
  const endRow = Math.min(totalRows, firstVisibleRow + visibleRows + overscan)

  return {
    startIndex: Math.min(totalItems, startRow * safeColumns),
    endIndex: Math.min(totalItems, endRow * safeColumns),
    offsetY: startRow * safeRowHeight,
    totalHeight,
  }
}

// ==================== 重命名校验 ====================

/** 文件名非法字符（与 Windows 保留字符一致：跨平台都不可用） */
const INVALID_FILE_NAME_CHARS = /[\\/:*?"<>|]/

export type RenameCheck =
  | { ok: true, name: string, changed: boolean, extChanged: boolean, autoExt: boolean }
  | { ok: false, reason: "empty" | "invalidChars" }

/**
 * 校验并规范化重命名输入（只接受文件名，不接受目录）。
 *
 * - 输入为空 → `empty`
 * - 含路径分隔符或保留字符 → `invalidChars`（也拦住「输入整条路径」的用法）
 * - 未写扩展名 → 自动补原扩展名（`autoExt`）
 * - 扩展名变化 → `extChanged`（由 UI 二次确认，避免改坏图片渲染）
 */
export function checkAssetFileName(input: string, oldPath: string): RenameCheck {
  const raw = input.trim()
  if (!raw) {
    return { ok: false, reason: "empty" }
  }
  if (INVALID_FILE_NAME_CHARS.test(raw) || raw === "." || raw === "..") {
    return {
      ok: false,
      reason: "invalidChars",
    }
  }

  const oldName = assetFileName(oldPath)
  const oldExt = assetExt(oldName)
  const dot = raw.lastIndexOf(".")
  const hasExt = dot > 0
  const inputExt = hasExt ? raw.slice(dot + 1).toLowerCase() : ""

  const name = hasExt || !oldExt ? raw : `${raw}.${oldExt}`
  const nextExt = hasExt ? inputExt : oldExt

  return {
    ok: true,
    name,
    changed: name !== oldName,
    extChanged: Boolean(nextExt && oldExt && nextExt !== oldExt),
    autoExt: !hasExt && Boolean(oldExt),
  }
}
