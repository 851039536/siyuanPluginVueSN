/**
 * 全局关系列表数据层 composable
 *
 * 数据来源（与 SiYuan v3.9.0 内核语义对齐）：
 * 1. 主列表：SQL 聚合 `refs` 表，按「无向文档对」分组并给出两方向引用数
 * 2. 统计：独立聚合 SQL，不受列表 500 行截断影响
 * 3. 详情：SQL 读 `refs.content` 锚文本 + `getBacklink2` 官方 API 补充反链/提及文档
 *
 * ⚠️ 关系模型为文档对（A→B 与 B→A 合并为一条 `A ↔ B`），因此列表行数 = 关系对数。
 */
import {
  computed,
  ref,
} from "vue"
import {
  getBacklink,
  mergeBacklinkDocs,
  sqlOrThrow,
  type IRefFile,
} from "@/api"
import { openBlock } from "@/utils/domUtils"
import { reportOperation, runLoggedOperation } from "@/utils/operationLog"
import { escapeSql } from "@/utils/sqlHelpers"
import { getErrorMessage } from "@/utils/stringUtils"
import {
  DETAIL_ANCHOR_LIMIT,
  DETAIL_BACKLINK_LIMIT,
  MAX_RELATION_ROWS,
  mapRelationRow,
  mapRelationStats,
  parseAnchorText,
  resolveRelationDisplay,
  sliceWithTruncation,
} from "../utils"
import type {
  DirectionFilter,
  GlobalRelationRow,
  GlobalRelationStats,
  GlobalRelationsI18n,
  RelationDirection,
} from "../types"

/** 统计初值（加载完成前 / 空库时的展示） */
const EMPTY_STATS: GlobalRelationStats = {
  total: 0,
  docs: 0,
  bidirectional: 0,
  unidirectional: 0,
}

/**
 * 主列表查询：无向文档对聚合
 *
 * refs 表真实结构（SiYuan v3.9.0）：
 *   block_id / root_id                 → 引用方块 / 引用方文档
 *   def_block_id / def_block_root_id   → 被引用块 / 被引用方文档
 * blocks 表中文档块（type='d'）的标题存于 content，路径存于 hpath（name 为空）。
 *
 * `aId/bId` 用文档 id 字典序规范化，使 A→B 与 B→A 落入同一分组；
 * `aToB/bToA` 分别累计两个方向的引用数，从而在同一次聚合里判定双向。
 * 多取一条（LIMIT + 1）用于判断是否超过 MAX_RELATION_ROWS。
 */
const RELATION_PAIRS_SQL = `
  WITH pairs AS (
    SELECT
      CASE WHEN root_id < def_block_root_id THEN root_id ELSE def_block_root_id END AS aId,
      CASE WHEN root_id < def_block_root_id THEN def_block_root_id ELSE root_id END AS bId,
      CASE WHEN root_id < def_block_root_id THEN 1 ELSE 0 END AS ab
    FROM refs
    WHERE root_id <> def_block_root_id
  ),
  agg AS (
    SELECT aId, bId, SUM(ab) AS aToB, SUM(1 - ab) AS bToA
    FROM pairs
    GROUP BY aId, bId
  )
  SELECT
    agg.aId           AS aId,
    agg.bId           AS bId,
    agg.aToB          AS aToB,
    agg.bToA          AS bToA,
    ba.content        AS aName,
    ba.hpath          AS aHPath,
    bb.content        AS bName,
    bb.hpath          AS bHPath
  FROM agg
  JOIN blocks ba ON ba.id = agg.aId
  JOIN blocks bb ON bb.id = agg.bId
  ORDER BY (agg.aToB + agg.bToA) DESC, ba.content ASC, bb.content ASC
  LIMIT ${MAX_RELATION_ROWS + 1}
`

/**
 * 统计查询：全库文档对口径，不受列表截断影响
 *
 * 「双向关系对数」= 两个方向都 > 0 的文档对数；与列表行数同口径。
 * `valid` 与列表查询使用同一套 JOIN blocks 过滤（丢弃文档已删除 / 目标为空的悬空引用），
 * 保证卡片数字与列表可见行严格同源。
 */
const RELATION_STATS_SQL = `
  WITH pairs AS (
    SELECT
      CASE WHEN root_id < def_block_root_id THEN root_id ELSE def_block_root_id END AS aId,
      CASE WHEN root_id < def_block_root_id THEN def_block_root_id ELSE root_id END AS bId,
      CASE WHEN root_id < def_block_root_id THEN 1 ELSE 0 END AS ab
    FROM refs
    WHERE root_id <> def_block_root_id
  ),
  agg AS (
    SELECT aId, bId, SUM(ab) AS aToB, SUM(1 - ab) AS bToA
    FROM pairs
    GROUP BY aId, bId
  ),
  valid AS (
    SELECT agg.aId AS aId, agg.bId AS bId, agg.aToB AS aToB, agg.bToA AS bToA
    FROM agg
    JOIN blocks ba ON ba.id = agg.aId
    JOIN blocks bb ON bb.id = agg.bId
  )
  SELECT
    COUNT(*)                                               AS total,
    SUM(CASE WHEN aToB > 0 AND bToA > 0 THEN 1 ELSE 0 END) AS bidirectional,
    SUM(CASE WHEN aToB > 0 AND bToA > 0 THEN 0 ELSE 1 END) AS unidirectional,
    (SELECT COUNT(*) FROM (SELECT aId AS id FROM valid UNION SELECT bId AS id FROM valid)) AS docs
  FROM valid
`

/** 主列表查询结果：关系行 + 是否因超限被截断 */
interface RelationPairsQueryResult {
  rows: GlobalRelationRow[]
  truncated: boolean
}

/** 单个方向的锚文本查询结果 */
interface AnchorTextsResult {
  anchorTexts: string[]
  anchorTruncated: boolean
}

/** 单个方向的反链文档查询结果 */
interface BacklinkDocsResult {
  backlinkDocs: IRefFile[]
  backlinkTruncated: boolean
}

/**
 * 查询全库文档对关系（refs 聚合）
 *
 * 使用 `sqlOrThrow`：SQL 失败（旧版本缺表 / 语句错误）会抛出内核 msg，
 * 由 refresh 写入 error，避免被误渲染成「没有关系」。
 */
async function queryRelationPairs(): Promise<RelationPairsQueryResult> {
  const data = await sqlOrThrow(RELATION_PAIRS_SQL)
  const mapped = (Array.isArray(data) ? data : [])
    .map((item) => mapRelationRow(item as Record<string, unknown>))
  const { items, truncated } = sliceWithTruncation(mapped, MAX_RELATION_ROWS)
  return { rows: items, truncated }
}

/** 查询全库关系统计（文档对口径） */
async function queryRelationStats(): Promise<GlobalRelationStats> {
  const data = await sqlOrThrow(RELATION_STATS_SQL)
  const first = Array.isArray(data) ? data[0] : null
  return mapRelationStats(first as Record<string, unknown> | null)
}

/**
 * 查询某个方向的引用锚文本（SQL refs.content，按内容去重）
 *
 * 取 `DETAIL_ANCHOR_LIMIT + 1` 条用于判定截断；空锚文本在解析后过滤，
 * 但截断判定基于原始行数，避免空行把「超限」掩盖成「未超限」。
 */
async function queryDirectionAnchorTexts(
  fromId: string,
  toId: string,
): Promise<AnchorTextsResult> {
  const stmt = `
    SELECT DISTINCT content
    FROM refs
    WHERE root_id = '${escapeSql(fromId)}'
      AND def_block_root_id = '${escapeSql(toId)}'
    LIMIT ${DETAIL_ANCHOR_LIMIT + 1}
  `
  const data = await sqlOrThrow(stmt)
  const rows = Array.isArray(data) ? data : []
  const texts = rows
    .map((item) => parseAnchorText((item as { content?: unknown }).content))
    .filter((text) => text.length > 0)
  return {
    anchorTexts: texts.slice(0, DETAIL_ANCHOR_LIMIT),
    anchorTruncated: rows.length > DETAIL_ANCHOR_LIMIT,
  }
}

/**
 * 查询某个方向目标文档的反链 + 提及文档（getBacklink2 官方 API）
 *
 * 先判 `getBacklink` 的 null（请求失败）再合并，避免把失败当成「无反链」。
 */
async function queryDirectionBacklinks(toId: string): Promise<BacklinkDocsResult> {
  const res = await getBacklink(toId)
  if (res === null) {
    throw new Error("getBacklink2 failed")
  }
  const { items, truncated } = sliceWithTruncation(
    mergeBacklinkDocs(res),
    DETAIL_BACKLINK_LIMIT,
  )
  return { backlinkDocs: items, backlinkTruncated: truncated }
}

/**
 * 计算某条关系需要展示的方向明细骨架
 *
 * 单向关系只有 1 个方向（真实引用方向）；双向关系固定 A→B、B→A 两个方向。
 */
function buildDirectionSeeds(
  row: GlobalRelationRow,
): Array<Pick<RelationDirection, "from" | "to" | "refCount">> {
  if (!row.bidirectional) {
    const { source, target } = resolveRelationDisplay(row)
    return [{ from: source, to: target, refCount: row.refCount }]
  }
  const seeds: Array<Pick<RelationDirection, "from" | "to" | "refCount">> = []
  if (row.aToB > 0) {
    seeds.push({ from: row.docA, to: row.docB, refCount: row.aToB })
  }
  if (row.bToA > 0) {
    seeds.push({ from: row.docB, to: row.docA, refCount: row.bToA })
  }
  return seeds
}

export function useGlobalRelations(
  i18n: GlobalRelationsI18n,
) {
  const loading = ref(false)
  const error = ref("")
  const rows = ref<GlobalRelationRow[]>([])
  const searchQuery = ref("")
  const directionFilter = ref<DirectionFilter>("all")
  const truncated = ref(false)
  const stats = ref<GlobalRelationStats>({ ...EMPTY_STATS })

  /** 刷新序号：连点刷新时只允许最后一次响应写入状态 */
  let requestSeq = 0

  // 搜索 + 方向过滤后的关系列表（文档对模型：任一侧命中即保留）
  const filtered = computed(() => {
    const q = searchQuery.value.trim().toLowerCase()
    let list = rows.value
    if (directionFilter.value === "bidirectional") {
      list = list.filter((r) => r.bidirectional)
    } else if (directionFilter.value === "unidirectional") {
      list = list.filter((r) => !r.bidirectional)
    }
    if (q) {
      list = list.filter(
        (r) =>
          r.docA.name.toLowerCase().includes(q)
          || r.docB.name.toLowerCase().includes(q)
          || r.docA.hPath.toLowerCase().includes(q)
          || r.docB.hPath.toLowerCase().includes(q),
      )
    }
    return list
  })

  /**
   * 刷新全局关系列表与统计（两条聚合 SQL 并行）
   * @param explicit 是否为用户显式查询（刷新按钮）；面板打开时的自动加载不写操作日志
   */
  async function refresh(explicit = false): Promise<void> {
    const seq = ++requestSeq
    loading.value = true
    error.value = ""
    const runQuery = async (): Promise<GlobalRelationStats | null> => {
      const [pairs, nextStats] = await Promise.all([
        queryRelationPairs(),
        queryRelationStats(),
      ])
      if (seq !== requestSeq) return null
      rows.value = pairs.rows
      truncated.value = pairs.truncated
      stats.value = nextStats
      return nextStats
    }
    try {
      if (explicit) {
        await runLoggedOperation({
          module: "globalRelations",
          action: "relations.query",
          title: i18n.logQuery,
          target: i18n.logTargetAll,
        }, runQuery, {
          classifyResult: result => result
            ? {
              facts: [
                { label: i18n.totalRelations, value: String(result.total) },
                { label: i18n.involvedDocs, value: String(result.docs) },
                { label: i18n.bidirectionalCount, value: String(result.bidirectional) },
                { label: i18n.unidirectionalCount, value: String(result.unidirectional) },
              ],
            }
            : undefined,
          classifyError: () => ({ error: i18n.loadFailed }),
        })
      } else {
        await runQuery()
      }
    } catch (e: unknown) {
      if (seq !== requestSeq) return
      error.value = getErrorMessage(e) || i18n.loadFailed
      console.error("[globalRelations] 查询全局关系失败:", e)
    } finally {
      if (seq === requestSeq) {
        loading.value = false
      }
    }
  }

  /**
   * 按需加载并展开某条关系：按方向并行加载锚文本 + 反链/提及
   */
  async function toggleDetails(row: GlobalRelationRow): Promise<void> {
    if (row.detailsExpanded) {
      row.detailsExpanded = false
      return
    }
    row.detailsExpanded = true
    if (row.detailsLoading || row.directions) return
    row.detailsLoading = true
    row.detailsFailed = false
    // 显式查询某条关系的详情：目标用双方文档标题（无标题时用不透明 ID），事实只记明细数量
    const relationTarget = `${row.docA.name || row.docA.id} ↔ ${row.docB.name || row.docB.id}`
    try {
      const loaded = await runLoggedOperation({
        module: "globalRelations",
        action: "relations.detail",
        title: i18n.logQueryDetail,
        target: relationTarget,
      }, () => Promise.all(
        buildDirectionSeeds(row).map(async (seed) => {
          const [anchors, backlinks] = await Promise.all([
            queryDirectionAnchorTexts(seed.from.id, seed.to.id),
            queryDirectionBacklinks(seed.to.id),
          ])
          return { ...seed, ...anchors, ...backlinks }
        }),
      ), {
        classifyResult: directions => ({
          facts: [
            { label: i18n.logFactDirections, value: String(directions.length) },
            {
              label: i18n.logFactAnchors,
              value: String(directions.reduce((sum, item) => sum + item.anchorTexts.length, 0)),
            },
            {
              label: i18n.logFactBacklinks,
              value: String(directions.reduce((sum, item) => sum + item.backlinkDocs.length, 0)),
            },
          ],
        }),
        classifyError: () => ({ error: i18n.loadDetailFailed }),
      })
      row.directions = loaded
      // 注意：空结果不是失败 —— 「无锚文本」「无反链」由模板的专门空态文案承载，
      // 只有请求真的抛错才置 detailsFailed。
    } catch (e: unknown) {
      console.error("[globalRelations] 加载关系详情失败:", e)
      row.detailsFailed = true
    } finally {
      row.detailsLoading = false
    }
  }

  /** 从已加载的关系行/方向明细里反查文档标题（找不到返回空串，由调用方回退到 ID） */
  function resolveDocTitle(docId: string): string {
    if (!docId) return ""
    for (const row of rows.value) {
      if (row.docA.id === docId) return row.docA.name
      if (row.docB.id === docId) return row.docB.name
      for (const direction of row.directions ?? []) {
        if (direction.from.id === docId) return direction.from.name
        if (direction.to.id === docId) return direction.to.name
        for (const doc of direction.backlinkDocs) {
          if (doc.id === docId) return doc.name
        }
      }
    }
    return ""
  }

  /** 跳转打开文档（复用统一入口 @/utils/domUtils 的 openBlock），只记文档标题/ID */
  function openDoc(docId: string): void {
    if (!docId) return
    const title = resolveDocTitle(docId)
    const spec = {
      module: "globalRelations" as const,
      action: "relations.openDoc",
      title: i18n.logOpenDoc,
      target: title || docId,
      facts: [{ label: i18n.logFactDocId, value: docId }],
    }
    try {
      openBlock(docId)
      reportOperation(spec, { outcome: "success" })
    } catch (error) {
      reportOperation(spec, { outcome: "failed", error: i18n.logOpenDocFailed })
      throw error
    }
  }

  return {
    loading,
    error,
    searchQuery,
    directionFilter,
    stats,
    filtered,
    truncated,
    maxRows: MAX_RELATION_ROWS,
    refresh,
    toggleDetails,
    openDoc,
  }
}
