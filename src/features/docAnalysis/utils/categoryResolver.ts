/**
 * 文档分析功能 - 统计分类下钻查询计划解析（纯函数，便于单测）
 *
 * 把原 `queryByStatsCategory` 的 if 链收敛为「分类 → 查询计划」的无副作用映射，
 * 副作用（请求、状态切换、过期分析拦截）全部留在 composable 内。
 */
import { quoteSqlList } from "@/utils/sqlHelpers"
import type { DocQueryConfig } from "./categoryQueryConfig"
import {
  EXISTS_MAP,
  SIZE_CONDITIONS,
  buildTimeConfig,
} from "./categoryQueryConfig"
import { buildIdInClause, buildIdNotInClause } from "./sqlHelpers"
import { DOC_DEPTH_EXPR, IMAGE_SUBQUERY, REF_SUBQUERY } from "./sqlConstants"

/** 上次分析产出的 ID 集（按含义命名，避免位次耦合） */
export interface CategoryIdSets {
  fullPublish: Set<string>
  noPublish: Set<string>
  tagged: Set<string>
  incomingRef: Set<string>
  orphan: Set<string>
}

/** 解析上下文 */
export interface CategoryResolveContext {
  /** 重名文档标题（已按排除名单过滤） */
  duplicateTitles: string[]
  /** 上次分析产出的 ID 集 */
  idSets: CategoryIdSets
}

/** 查询计划 */
export interface CategoryQueryPlan {
  /** null 表示「无匹配结果」，调用方应置空态 */
  config: DocQueryConfig | null
  /** 是否依赖上次分析产物（笔记本过滤变化时需提示重新分析） */
  requiresFreshAnalysis?: boolean
}

/** ID 集分类 → 上下文键名（避免与上下文其它字段混淆） */
const ID_SET_KEYS: Record<string, keyof CategoryIdSets> = {
  fullPublish: "fullPublish",
  noPublish: "noPublish",
  hasTag: "tagged",
  incomingRef: "incomingRef",
  orphanDoc: "orphan",
}

/** 解析统计分类对应的查询计划（顺序即优先级，与改造前 if 链一致） */
export function resolveCategoryPlan(
  category: string,
  ctx: CategoryResolveContext,
): CategoryQueryPlan {
  // 重名：按标题集合过滤（无重名直接空态）
  if (category === "duplicate") {
    if (ctx.duplicateTitles.length === 0) return { config: null }
    return {
      config: {
        extraWhere: `AND b.content IN (${quoteSqlList(ctx.duplicateTitles)})`,
        orderBy: "b.content ASC, content_size ASC",
      },
    }
  }

  // 大小分档
  if (SIZE_CONDITIONS[category]) {
    return {
      config: { extraWhere: SIZE_CONDITIONS[category], orderBy: "word_count ASC" },
    }
  }

  // 时间分档（实时生成条件，避免时间戳冻结）
  const timeConfig = buildTimeConfig(category)
  if (timeConfig) return { config: timeConfig }

  // 深度分档
  if (category === "deep") {
    return {
      config: { extraWhere: `AND ${DOC_DEPTH_EXPR} >= 5`, orderBy: "doc_depth DESC" },
    }
  }
  if (category.startsWith("depth_")) {
    const depth = Number.parseInt(category.slice(6), 10)
    if (Number.isNaN(depth)) return { config: null }
    return {
      config: { extraWhere: `AND ${DOC_DEPTH_EXPR} = ${depth}`, orderBy: "b.updated DESC" },
    }
  }

  // 引用 / 图片（特殊 JOIN）
  if (category === "hasRef") {
    return {
      config: {
        extraSelect: "COALESCE(r.ref_count, 0) as ref_count, 0 as image_count,",
        extraJoin: `INNER JOIN (${REF_SUBQUERY}) r ON b.id = r.root_id`,
        orderBy: "r.ref_count DESC",
      },
    }
  }
  if (category === "hasImage") {
    return {
      config: {
        extraSelect: "0 as ref_count, COALESCE(img.image_count, 0) as image_count,",
        extraJoin: `INNER JOIN (${IMAGE_SUBQUERY}) img ON b.id = img.root_id`,
        orderBy: "img.image_count DESC",
      },
    }
  }

  // ID 集分类（依赖上次分析产物）
  const idSetKey = ID_SET_KEYS[category]
  if (idSetKey) {
    return {
      config: { extraWhere: buildIdInClause(ctx.idSets[idSetKey]) },
      requiresFreshAnalysis: true,
    }
  }

  // 部分发布：已发布到至少一个平台、但未覆盖全部平台
  if (category === "partialPublish") {
    const { fullPublish, noPublish } = ctx.idSets
    const extraWhere = fullPublish.size === 0 && noPublish.size === 0
      ? "AND 1 = 0"
      : buildIdNotInClause(new Set([...fullPublish, ...noPublish]))
    return { config: { extraWhere }, requiresFreshAnalysis: true }
  }

  // 无标签 = 总文档 - 有标签
  if (category === "noTag") {
    return {
      config: { extraWhere: buildIdNotInClause(ctx.idSets.tagged) },
      requiresFreshAnalysis: true,
    }
  }

  // EXISTS 模式（书签 / 别名 / 备注）
  if (EXISTS_MAP[category]) {
    const config: DocQueryConfig = { extraWhere: EXISTS_MAP[category] }
    if (category === "hasBookmark") {
      config.bookmarkInner = true
      config.orderBy = "bm.bookmark ASC"
    }
    return { config }
  }

  return { config: null }
}
