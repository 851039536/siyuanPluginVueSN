/**
 * 文档分析功能 - 文档列表查询 SQL 组装（纯函数，便于单测）
 */
import type { DocQueryConfig } from "./categoryQueryConfig"
import type { FilterOptions } from "../types/index"
import { escapeSql } from "@/utils/sqlHelpers"
import { buildBookmarkExcludeClause } from "./sqlHelpers"
import {
  BOOKMARK_SUBQUERY,
  DOC_SELECT,
  IMAGE_SUBQUERY,
  REF_SUBQUERY,
  SIZE_WORDCOUNT_SUBQUERY,
} from "./sqlConstants"

/** 默认返回上限（防止一次拉取过多文档） */
export const DEFAULT_DOC_QUERY_LIMIT = 2000

/** SQL 组装上下文（由调用方提供运行态条件） */
export interface DocQueryBuildContext {
  /** 笔记本过滤条件（已含 AND 前缀；空串表示不过滤） */
  notebookCondition: string
  /** 0B 排除书签列表（仅 config.excludeBookmarked 为真时生效） */
  excludeBookmarks: string[]
}

/** 组装搜索区条件（标题/全文/书签/字符量范围）；所有列表查询共用，下钻也不会忽略当前筛选 */
export function buildDocSearchWhere(options: FilterOptions): string {
  let conds = ""
  const titleKeyword = options.titleKeyword.trim()
  const contentKeyword = options.contentKeyword.trim()
  const bookmarkName = options.bookmarkName.trim()
  const wordCountMin = Math.max(0, Number(options.wordCountMin) || 0)
  const wordCountMax = Math.max(0, Number(options.wordCountMax) || 0)

  if (titleKeyword) conds += `AND b.content LIKE '%${escapeSql(titleKeyword)}%' `
  if (contentKeyword) conds += `AND b.id IN (SELECT DISTINCT root_id FROM blocks WHERE content LIKE '%${escapeSql(contentKeyword)}%' AND type != 'd') `
  if (bookmarkName) conds += `AND b.id IN (SELECT block_id FROM attributes WHERE name='bookmark' AND value='${escapeSql(bookmarkName)}') `
  if (wordCountMin > 0) conds += `AND COALESCE(sw.total_word_count, 0) >= ${wordCountMin} `
  if (wordCountMax > 0) conds += `AND COALESCE(sw.total_word_count, 0) <= ${wordCountMax} `
  return conds
}

/** 组装文档列表查询 SQL（内容字符量/引用/图片/书签 JOIN + 排除书签 + 排序 + 上限） */
export function buildDocQuerySql(config: DocQueryConfig, ctx: DocQueryBuildContext): string {
  const sizeJoin = `LEFT JOIN (${SIZE_WORDCOUNT_SUBQUERY}) sw ON b.id = sw.root_id`
  const bookmarkJoinType = config.bookmarkInner ? "INNER JOIN" : "LEFT JOIN"
  const bookmarkJoin = `${bookmarkJoinType} (${BOOKMARK_SUBQUERY}) bm ON b.id = bm.block_id`
  const refJoin = `LEFT JOIN (${REF_SUBQUERY}) r ON b.id = r.root_id`
  const imageJoin = `LEFT JOIN (${IMAGE_SUBQUERY}) img ON b.id = img.root_id`
  const excludeClause = config.excludeBookmarked
    ? buildBookmarkExcludeClause(ctx.excludeBookmarks, "b.id")
    : ""

  return `
    SELECT ${DOC_SELECT},
      COALESCE(r.ref_count, 0) as ref_count,
      COALESCE(img.image_count, 0) as image_count,
      COALESCE(bm.bookmark, '') as bookmark
    FROM blocks b ${sizeJoin} ${bookmarkJoin} ${refJoin} ${imageJoin}
    WHERE b.type = 'd' ${ctx.notebookCondition} ${excludeClause} ${config.extraWhere || ""}
    ORDER BY ${config.orderBy || "b.updated DESC"}
    LIMIT ${config.limit || DEFAULT_DOC_QUERY_LIMIT}
  `
}
