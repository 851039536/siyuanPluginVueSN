/**
 * 文档分析功能 - 文档列表查询执行器（世代令牌 + SQL 组装 + 发布平台补全）
 */
import { onScopeDispose } from "vue"
import { sql } from "@/api"
import { reportOperation } from "@/utils/operationLog"
import { quoteSqlList } from "@/utils/sqlHelpers"
import type { DocI18n, DocInfo, FilterOptions, QueryState } from "../types/index"
import type { DocQueryConfig } from "../utils/categoryQueryConfig"
import { buildDocQuerySql, DEFAULT_DOC_QUERY_LIMIT } from "../utils/docQueryBuilder"
import { mapRowsToDocs } from "../utils/docRows"
import {
  collectYamlPlatformIds,
  computeUnpublishedPlatformNames,
} from "../utils/platformPublish"
import { sortDocs } from "../utils/sortDocs"
import { PLATFORM_META } from "./platformMeta"

/** useDocQuery 依赖注入（共享状态与运行态条件提供方） */
export interface UseDocQueryDeps {
  queryState: QueryState
  filterOptions: FilterOptions
  /** 笔记本过滤条件（已含 AND 前缀，空串表示不过滤） */
  buildNotebookCondition: () => string
  /** 笔记本 id → 名称 */
  buildNotebookMap: () => Map<string, string>
  /** 当前搜索筛选条件（已含 AND 前缀，空串表示不过滤） */
  buildSearchCondition: () => string
  /** 0B 排除书签列表 */
  getZeroByteExcludeBookmarks: () => string[]
  /** docAnalysis 分片 i18n（查询失败兜底文案） */
  i18n: DocI18n
}

/**
 * 文档查询执行器（须在组件 setup 中调用，onScopeDispose 依赖当前 effect 作用域回收）
 */
export function useDocQuery(deps: UseDocQueryDeps) {
  function setResults(docs: DocInfo[]) {
    deps.queryState.results = docs
  }

  /** 统一空结果状态：清空旧结果并标记已查询，避免 status 与 results 不一致 */
  function setEmptyState() {
    setResults([])
    deps.queryState.hasQueried = true
    deps.queryState.truncated = false
    deps.queryState.attributesIncomplete = false
    deps.queryState.status = "empty"
  }

  /** 统一重置查询视图：清空结果、清除错误并回到 idle 状态，供各过滤/重置入口复用 */
  function resetQueryState() {
    setResults([])
    deps.queryState.hasQueried = false
    deps.queryState.status = "idle"
    deps.queryState.errorMessage = ""
    deps.queryState.truncated = false
    deps.queryState.attributesIncomplete = false
  }

  /** 查询世代 token：新查询自增，使在途旧查询结果失效，避免竞态覆盖 */
  let queryToken = 0
  // 组件卸载后使在途查询失效，避免写入已废弃的响应式状态
  onScopeDispose(() => { queryToken++ })

  /** 查询文档并写入 queryState（失败/空结果均落到统一状态） */
  async function runDocQuery(config: DocQueryConfig) {
    const token = ++queryToken
    const startedAt = Date.now()
    const notebookId = deps.filterOptions.notebookId
    const scopeTarget = notebookId
      ? (deps.buildNotebookMap().get(notebookId) || notebookId)
      : deps.i18n.allNotebooks
    const logSpec = {
      module: "docAnalysis" as const,
      action: "docs.query",
      title: deps.i18n.logQueryDocs,
      target: scopeTarget,
    }
    deps.queryState.status = "loading"
    deps.queryState.errorMessage = ""
    deps.queryState.hasQueried = true
    deps.queryState.truncated = false
    deps.queryState.attributesIncomplete = false

    try {
      const searchCondition = deps.buildSearchCondition()
      const querySql = buildDocQuerySql({
        ...config,
        extraWhere: [config.extraWhere, searchCondition].filter(Boolean).join(" "),
      }, {
        notebookCondition: deps.buildNotebookCondition(),
        excludeBookmarks: deps.getZeroByteExcludeBookmarks(),
      })
      const rows = await sql(querySql)

      // 已有更新的查询发起，丢弃过期结果
      if (token !== queryToken) return

      if (!rows || rows.length === 0) {
        setResults([])
        deps.queryState.truncated = false
        deps.queryState.attributesIncomplete = false
        deps.queryState.status = "empty"
        reportOperation(logSpec, {
          outcome: "success",
          facts: [{ label: deps.i18n.logFactHits, value: "0" }],
          durationMs: Date.now() - startedAt,
        })
        return
      }
      deps.queryState.truncated = rows.length >= (config.limit || DEFAULT_DOC_QUERY_LIMIT)

      const docs = mapRowsToDocs(rows, deps.buildNotebookMap())
      const sorted = sortDocs(docs, deps.filterOptions.sortField, deps.filterOptions.sortOrder)
      await enrichWithPublishedPlatforms(sorted)
      if (token !== queryToken) return
      setResults(sorted)
      deps.queryState.status = "success"
      reportOperation(logSpec, {
        outcome: "success",
        facts: [{ label: deps.i18n.logFactHits, value: String(sorted.length) }],
        durationMs: Date.now() - startedAt,
      })
    } catch (error) {
      if (token !== queryToken) return
      reportOperation(logSpec, {
        outcome: "failed",
        error: deps.i18n.queryFailed,
        durationMs: Date.now() - startedAt,
      })
      console.error("[文档分析] 查询文档列表失败:", error)
      deps.queryState.errorMessage = (error as Error).message || deps.i18n.queryFailed
      deps.queryState.status = "error"
      deps.queryState.truncated = false
      deps.queryState.attributesIncomplete = false
      setResults([])
    }
  }

  /** 补全各文档「未发布平台」列表（与统计分析共用 yaml→平台提取逻辑） */
  async function enrichWithPublishedPlatforms(docs: DocInfo[]) {
    if (docs.length === 0) return
    try {
      const yamlRows = await sql(`SELECT block_id, name FROM attributes WHERE name LIKE '%yaml%' AND block_id IN (${quoteSqlList(docs.map((d) => d.id))}) LIMIT 10000`)
      deps.queryState.attributesIncomplete = (yamlRows?.length ?? 0) >= 10000
      const docPublishedMap = collectYamlPlatformIds(yamlRows ?? [], PLATFORM_META.value)
      for (const doc of docs) {
        doc.unpublishedPlatforms = computeUnpublishedPlatformNames(docPublishedMap.get(doc.id) || new Set(), PLATFORM_META.value)
      }
    } catch (e) {
      deps.queryState.attributesIncomplete = true
      console.error("[文档分析] 查询文档发布属性失败:", e)
    }
  }

  return { runDocQuery, setResults, setEmptyState, resetQueryState }
}
