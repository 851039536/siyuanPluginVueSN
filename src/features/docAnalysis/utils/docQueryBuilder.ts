/**
 * 文档分析功能 - 文档列表查询 SQL 组装（纯函数，便于单测）
 */
import type { DocQueryConfig } from "./categoryQueryConfig"
import { buildBookmarkExcludeClause } from "./sqlHelpers"
import {
  BOOKMARK_SUBQUERY,
  DOC_SELECT,
  DOC_SELECT_NO_SIZE,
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

/** 组装文档列表查询 SQL（内容字符量/引用/图片/书签 JOIN + 排除书签 + 排序 + 上限） */
export function buildDocQuerySql(config: DocQueryConfig, ctx: DocQueryBuildContext): string {
  const sizeJoin = config.skipSizeJoin
    ? ""
    : `LEFT JOIN (${SIZE_WORDCOUNT_SUBQUERY}) sw ON b.id = sw.root_id`
  const bookmarkJoinType = config.bookmarkInner ? "INNER JOIN" : "LEFT JOIN"
  const bookmarkJoin = `${bookmarkJoinType} (${BOOKMARK_SUBQUERY}) bm ON b.id = bm.block_id`
  const docSelect = config.skipSizeJoin ? DOC_SELECT_NO_SIZE : DOC_SELECT
  const refJoin = `LEFT JOIN (${REF_SUBQUERY}) r ON b.id = r.root_id`
  const imageJoin = `LEFT JOIN (${IMAGE_SUBQUERY}) img ON b.id = img.root_id`
  const excludeClause = config.excludeBookmarked
    ? buildBookmarkExcludeClause(ctx.excludeBookmarks, "b.id")
    : ""

  return `
    SELECT ${docSelect},
      COALESCE(r.ref_count, 0) as ref_count,
      COALESCE(img.image_count, 0) as image_count,
      COALESCE(bm.bookmark, '') as bookmark
    FROM blocks b ${sizeJoin} ${bookmarkJoin} ${refJoin} ${imageJoin}
    WHERE b.type = 'd' ${ctx.notebookCondition} ${excludeClause} ${config.extraWhere || ""}
    ORDER BY ${config.orderBy || "b.updated DESC"}
    LIMIT ${config.limit || DEFAULT_DOC_QUERY_LIMIT}
  `
}
