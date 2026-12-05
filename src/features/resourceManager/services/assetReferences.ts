// 资源引用服务：反向引用查询与引用改写的统一出口。
//
// 优先使用内核新接口（findAssetReferences / relinkAsset，覆盖块属性、数据库属性视图、PDF 标注）；
// 老内核（无该接口）自动回退到 `assets` 表 + `blocks.markdown` 正则改写。
// 能力探测结果按会话缓存，失败后不再反复打日志/发请求。

import type { AssetReferenceView } from "../types"
import { fetchSyncPost } from "siyuan"
import {
  sql,
  updateBlock,
} from "@/api"
import {
  buildPathVariants,
  buildVariantPairs,
  escapeRegExp,
  escapeSqlString,
  queryBlocksByMarkdown,
  safeDecodeURI,
} from "../utils"

/** 单次引用查询上限 */
const REF_QUERY_LIMIT = 500
/** 引用改写时单次查询块数上限 */
const BLOCK_QUERY_LIMIT = 1000
/** 引用改写分批并发大小 */
const UPDATE_BATCH_SIZE = 10

export interface AssetReferenceQueryResult {
  refs: AssetReferenceView[]
  /** true = 官方接口不可用，走了 SQL 回退（结果可能漏掉属性视图/PDF 标注） */
  degraded: boolean
}

/** 官方接口可用性缓存：null = 尚未探测 */
let officialFindAvailable: boolean | null = null
let officialRelinkAvailable: boolean | null = null

/** 把官方 references 数组转为视图模型 */
function toReferenceViews(data: unknown): AssetReferenceView[] | null {
  if (!data || typeof data !== "object") return null
  const references = (data as { references?: unknown }).references
  if (!Array.isArray(references)) return null

  const views: AssetReferenceView[] = []
  for (const raw of references) {
    if (!raw || typeof raw !== "object") continue
    const ref = raw as Record<string, unknown>
    const blockId = typeof ref.blockID === "string" ? ref.blockID : ""
    const rootId = typeof ref.rootID === "string" ? ref.rootID : ""
    if (!blockId && !rootId) continue
    const type = ref.type === "attribute" ? "attribute" : ref.type === "block" ? "block" : "other"
    const rawText = typeof ref.reference === "string" ? ref.reference : ""
    views.push({
      blockId: blockId || rootId,
      rootId: rootId || blockId,
      docPath: typeof ref.path === "string" ? ref.path : "",
      hPath: typeof ref.path === "string" ? ref.path : "",
      snippet: rawText.slice(0, 120),
      type,
    })
  }
  return views
}

/** SQL 回退：assets 表按 path 等值查引用块，再补文档 hpath/正文片段 */
async function findReferencesBySql(path: string): Promise<AssetReferenceView[] | null> {
  const rows: { block_id: string, root_id: string, docpath: string }[] = []
  for (const variant of buildPathVariants(path)) {
    const result = await sql(
      `SELECT block_id, root_id, docpath FROM assets WHERE path = '${escapeSqlString(variant)}' LIMIT ${REF_QUERY_LIMIT}`,
    ) as { block_id?: string, root_id?: string, docpath?: string }[] | null
    if (!result) return null
    for (const row of result) {
      const blockId = row.block_id || ""
      const rootId = row.root_id || ""
      if (!blockId && !rootId) continue
      rows.push({
        block_id: blockId || rootId,
        root_id: rootId || blockId,
        docpath: row.docpath || "",
      })
    }
  }

  const rootIds = [...new Set(rows.map((row) => row.root_id).filter(Boolean))]
  const docInfo = new Map<string, { hpath: string, content: string }>()
  if (rootIds.length > 0) {
    const quoted = rootIds.map((id) => `'${escapeSqlString(id)}'`).join(",")
    const blocks = await sql(
      `SELECT id, hpath, content FROM blocks WHERE id IN (${quoted}) LIMIT ${REF_QUERY_LIMIT}`,
    ) as { id?: string, hpath?: string, content?: string }[] | null
    if (Array.isArray(blocks)) {
      for (const block of blocks) {
        if (!block.id) continue
        docInfo.set(block.id, {
          hpath: block.hpath || "",
          content: block.content || "",
        })
      }
    }
  }

  return rows.map((row) => {
    const info = docInfo.get(row.root_id)
    return {
      blockId: row.block_id,
      rootId: row.root_id,
      docPath: info?.hpath || row.docpath || "",
      hPath: info?.hpath || row.docpath || "",
      snippet: (info?.content || "").slice(0, 120),
      type: "block" as const,
    }
  })
}

export interface FindReferencesOptions {
  /**
   * 深度扫描：调用内核 findAssetReferences（会遍历全库、读取解析 .sy，另扫 storage/av）。
   * 默认关闭 —— 日常「引用详情」先用索引快查，用户明确要求覆盖属性视图/PDF 标注时再开。
   */
  deep?: boolean
}

/**
 * 查询某资源被哪些块/文档引用。
 *
 * - 默认走 `assets` 索引 + `blocks` 补 hpath（毫秒级，覆盖正文/链接引用）。
 * - `deep: true` 时走内核全量扫描（覆盖块属性/数据库/PDF 标注，但大库要几十秒）。
 */
export async function findAssetReferences(
  path: string,
  options: FindReferencesOptions = {},
): Promise<AssetReferenceQueryResult> {
  if (!options.deep) {
    const fast = await findReferencesBySql(path)
    return {
      refs: fast ?? [],
      degraded: fast === null,
    }
  }

  if (officialFindAvailable !== false) {
    try {
      const response = await fetchSyncPost("/api/asset/findAssetReferences", { path })
      if (response.code === 0) {
        officialFindAvailable = true
        const views = toReferenceViews(response.data)
        if (views) {
          return { refs: views, degraded: false }
        }
      }
      else {
        officialFindAvailable = false
      }
    }
    catch {
      officialFindAvailable = false
    }
  }

  const fallback = await findReferencesBySql(path)
  return {
    refs: fallback ?? [],
    degraded: true,
  }
}

/** 引用改写：优先内核 relinkAsset，返回 null 表示接口不可用 */
export async function relinkByKernel(
  oldPath: string,
  newPath: string,
  dryRun = false,
): Promise<number | null> {
  if (officialRelinkAvailable === false) return null
  try {
    const response = await fetchSyncPost("/api/asset/relinkAsset", {
      oldPath,
      newPath,
      dryRun,
    })
    if (response.code !== 0) {
      officialRelinkAvailable = false
      return null
    }
    officialRelinkAvailable = true
    const updated = (response.data as { updated?: unknown } | null)?.updated
    return typeof updated === "number" ? updated : 0
  }
  catch {
    officialRelinkAvailable = false
    return null
  }
}

/**
 * 老内核回退：按 markdown 全路径三形态 + 文件名兜底改写引用。
 *
 * @returns 更新的块数；`null` 表示查询失败（文件已改但引用未同步，调用方必须提示用户）
 */
export async function updateReferencesByMarkdown(oldPath: string, newPath: string): Promise<number | null> {
  const oldBase = safeDecodeURI(oldPath)
  const newBase = safeDecodeURI(newPath)
  const variants = buildVariantPairs(oldBase, newBase)

  const blockMap = new Map<string, string>()
  for (const variant of variants) {
    const rows = await queryBlocksByMarkdown(variant.from, BLOCK_QUERY_LIMIT)
    if (!rows) return null
    for (const row of rows) {
      if (!blockMap.has(row.id)) blockMap.set(row.id, row.markdown)
    }
  }

  // 文件名兜底：引用可能仍指向历史旧目录（历史移动遗留的失效引用）
  const baseName = oldBase.split("/").pop() ?? ""
  const namePairs = baseName ? buildVariantPairs(baseName, newBase) : []
  for (const pair of namePairs) {
    const rows = await queryBlocksByMarkdown(`/${pair.from}`, BLOCK_QUERY_LIMIT)
    if (!rows) continue
    for (const row of rows) {
      if (!blockMap.has(row.id)) blockMap.set(row.id, row.markdown)
    }
  }

  const updates = [...blockMap.entries()]
    .map(([id, markdown]) => {
      let next = markdown
      for (const variant of variants) next = next.split(variant.from).join(variant.to)
      for (const pair of namePairs) {
        const pattern = new RegExp(`assets/(?:[^)\\s"']*/)?${escapeRegExp(pair.from)}`, "g")
        next = next.replace(pattern, (match) => (match === pair.to ? match : pair.to))
      }
      return {
        id,
        next,
        changed: next !== markdown,
      }
    })
    .filter((update) => update.changed)

  let updatedCount = 0
  for (let i = 0; i < updates.length; i += UPDATE_BATCH_SIZE) {
    const batch = updates.slice(i, i + UPDATE_BATCH_SIZE)
    const results = await Promise.all(batch.map(async (update) => {
      try {
        const res = await updateBlock("markdown", update.next, update.id)
        return Array.isArray(res) && res.length > 0
      }
      catch {
        return false
      }
    }))
    updatedCount += results.filter(Boolean).length
  }
  return updatedCount
}

/**
 * 引用改写统一入口：**优先走索引 + markdown 改写（快）**，只有该路径失败时才用内核 relink 兜底。
 *
 * 为什么不优先 relinkAsset：它内部是 assetRelinkPlan.scan()，会遍历整个工作区、
 * 逐个读取解析 .sy 文件；移动一张图片要几十秒，体验不可接受。
 * 索引改写覆盖正文/链接引用；属性视图、PDF 标注等少数场景如需精确改写，
 * 由用户显式触发（后续可加「深度修复」入口），不放进日常移动链路。
 *
 * @returns 更新的块数量；`null` 表示索引查询失败且内核兜底也不可用
 */
export async function relinkAssetReferences(oldPath: string, newPath: string): Promise<number | null> {
  const byMarkdown = await updateReferencesByMarkdown(oldPath, newPath)
  if (byMarkdown !== null) return byMarkdown
  return await relinkByKernel(oldPath, newPath)
}
