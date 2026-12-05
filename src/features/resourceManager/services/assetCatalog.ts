// 资源目录服务：两阶段加载（文件清单 → 引用索引）+ 单飞 + TTL 缓存。
//
// 设计要点：
// 1. 阶段一只枚举磁盘文件，调用方可立即渲染列表（数万文件也只需一次目录遍历）。
// 2. 阶段二只用一条 `assets` 聚合 SQL 拿引用计数；不调用内核 getUnusedAssets
//    （它会全库扫描，面板每次打开都跑一遍会明显拖慢首屏）。
//    「权威未使用清单」仍由用户主动打开的「未使用资源」页签单独获取。
// 3. 同一时刻的并发调用复用同一轮扫描；90s 内命中缓存，写入类操作显式 invalidate。

import type { AssetCatalogSnapshot } from "../types"
import { sql } from "@/api"
import { buildAssetItems } from "../utils/assetList"
import { listAssetFiles } from "./assetFs"

/** 目录缓存有效期：覆盖「重开 Dock / 切换页签」等短间隔重复加载 */
export const CATALOG_CACHE_TTL_MS = 90_000

/** 引用聚合查询行数上限（超出部分不进入统计，避免超大工作区拖死内核） */
const REF_QUERY_LIMIT = 200_000

/** 重查询超时：大库上 GROUP BY 可能跑很久，超时后降级而不是无限等待 */
const HEAVY_TIMEOUT_MS = 10 * 60 * 1000

interface RefRow {
  path: string
  refCount: number
  docCount: number
}

let cached: { at: number, snapshot: AssetCatalogSnapshot } | null = null
let inFlight: Promise<AssetCatalogSnapshot> | null = null

/** 清除缓存（上传/删除/重命名/压缩写回等写入路径必须调用） */
export function invalidateAssetCatalog(): void {
  cached = null
}

/** 读取当前缓存快照（未过期才返回），供切换页签时秒开 */
export function getCachedAssetCatalog(): AssetCatalogSnapshot | null {
  if (!cached) return null
  if (Date.now() - cached.at > CATALOG_CACHE_TTL_MS) {
    cached = null
    return null
  }
  return cached.snapshot
}

/** 给重查询加超时：`Promise.allSettled` 之外再兜一层，避免内核卡死导致面板永久 loading */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("asset catalog query timeout")), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

/** 把 SQL 结果转成强类型引用行；非数组（查询失败）返回 null */
function toRefRows(rows: unknown): RefRow[] | null {
  if (!Array.isArray(rows)) return null
  const result: RefRow[] = []
  for (const raw of rows) {
    if (!raw || typeof raw !== "object") continue
    const row = raw as Record<string, unknown>
    if (typeof row.path !== "string" || !row.path) continue
    const refCount = Number(row.ref_count)
    const docCount = Number(row.doc_count)
    result.push({
      path: row.path,
      refCount: Number.isFinite(refCount) ? refCount : 0,
      docCount: Number.isFinite(docCount) ? docCount : 0,
    })
  }
  return result
}

/** 阶段二：引用计数（单条聚合 SQL）；失败返回 null 进入降级模式 */
async function loadReferenceData(): Promise<RefRow[] | null> {
  try {
    const rows = await withTimeout(
      sql(
        `SELECT path, COUNT(DISTINCT block_id) AS ref_count, COUNT(DISTINCT root_id) AS doc_count `
        + `FROM assets WHERE path LIKE 'assets/%' GROUP BY path LIMIT ${REF_QUERY_LIMIT}`,
      ),
      HEAVY_TIMEOUT_MS,
    )
    return toRefRows(rows)
  }
  catch (e: unknown) {
    console.warn("[resourceManager] 引用计数查询失败，进入降级模式:", e)
    return null
  }
}

export interface LoadAssetCatalogOptions {
  /** 跳过缓存强制重扫 */
  force?: boolean
  /** 阶段一完成即回调（引用信息尚未合并，用于首屏立即渲染） */
  onFiles?: (snapshot: AssetCatalogSnapshot) => void
}

/**
 * 加载资源目录。
 *
 * - 命中未过期缓存直接返回（不发任何请求）。
 * - 阶段一完成后通过 `onFiles` 回调，调用方可以先出列表；返回值始终是完整快照。
 * - 引用阶段失败时 `degraded=true`，条目仍保留，`unreferenced` 标记为未知而不是「未引用」。
 */
export async function loadAssetCatalog(options: LoadAssetCatalogOptions = {}): Promise<AssetCatalogSnapshot> {
  if (!options.force) {
    const hit = getCachedAssetCatalog()
    if (hit) return hit
  }
  if (inFlight) return inFlight

  inFlight = (async () => {
    const files = await listAssetFiles()

    const partial = buildAssetItems(files.entries, [], null, false, false)
    const partialSnapshot: AssetCatalogSnapshot = {
      items: partial,
      degraded: false,
      source: files.source,
      phase: "files",
      loadedAt: Date.now(),
    }
    try {
      options.onFiles?.(partialSnapshot)
    }
    catch (e: unknown) {
      console.error("[resourceManager] onFiles 回调异常:", e)
    }

    const rows = await loadReferenceData()
    const snapshot: AssetCatalogSnapshot = {
      // 引用可用时以「引用数为 0」作为未引用提示（索引级近似，权威清单在「未使用资源」页签）；
      // 引用不可用时一律标为未知，不能把「还没查到」误报成「未引用」。
      items: buildAssetItems(files.entries, rows ?? [], null, false, rows !== null),
      degraded: rows === null,
      source: files.source,
      phase: "complete",
      loadedAt: Date.now(),
    }
    cached = {
      at: Date.now(),
      snapshot,
    }
    return snapshot
  })().finally(() => {
    inFlight = null
  })

  return inFlight
}
