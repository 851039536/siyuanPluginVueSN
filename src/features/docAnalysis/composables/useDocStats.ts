/**
 * 文档分析功能 - 统计维度逻辑（状态 + 分析 + 分类下钻）
 */
import type { Plugin } from "siyuan"
import { showMessage } from "siyuan"
import { computed, onScopeDispose, reactive, ref } from "vue"
import { sql } from "@/api"
import { reportOperation } from "@/utils/operationLog"
import type {
  DepthStats,
  DocStats,
  DuplicateNameGroup,
  FilterOptions,
  QueryState,
} from "../types/index"
import { makeDefaultDocStats } from "../types/index"
import type { DocAnalysisStorage } from "../types/storage"
import { PLATFORM_META } from "./platformMeta"
import {
  analyzeBookmarks,
  analyzeContentQuality,
  analyzeContentScan,
  analyzeDepth,
  analyzePlatformPublish,
  analyzeUpdateTime,
  analyzeWordCount,
} from "../utils/docStatsAnalyzer"
import { filterDuplicateGroups } from "../utils/duplicateFilter"
import type { DocQueryConfig } from "../utils/categoryQueryConfig"
import { quoteSql } from "@/utils/sqlHelpers"
import { buildBookmarkExcludeClause } from "../utils/sqlHelpers"
import { SIZE_WORDCOUNT_SUBQUERY } from "../utils/sqlConstants"
import { resolveCategoryPlan } from "../utils/categoryResolver"
import { resolveI18n } from "../utils/docI18n"
import { usePersistedRef } from "./usePersistedRef"

/** useDocStats 依赖注入接口（由 useDocAnalysis 提供共享状态与查询执行器） */
export interface UseDocStatsDeps {
  filterOptions: FilterOptions
  queryState: QueryState
  buildNotebookCondition: () => string
  /** 笔记本 id → 名称（操作日志范围目标用） */
  buildNotebookMap: () => Map<string, string>
  runDocQuery: (config: DocQueryConfig) => Promise<void>
  setEmptyState: () => void
  resetQueryState: () => void
  /** 获取 0B 排除书签列表（带这些书签的文档整体剔除出统计口径） */
  getZeroByteExcludeBookmarks: () => string[]
}

/**
 * 统计逻辑 composable（须在 useDocAnalysis 内部调用，effect scope 由 index.vue setup 提供）
 */
export function useDocStats(plugin: Plugin, storage: DocAnalysisStorage, deps: UseDocStatsDeps) {
  /** 文案解析（缺失时返回空串并告警，不向界面暴露键名） */
  function t(key: string): string {
    return resolveI18n((plugin.i18n as any)?.docAnalysis || {}, key)
  }

  const docStats = reactive<DocStats>(makeDefaultDocStats())
  const depthStats = ref<DepthStats>({ depthDistribution: [], maxDepth: 0, avgDepth: 0 })
  const statsLoading = ref(false)
  const hasAnalyzed = ref(false)
  /** 统计存在因单次上限截断的维度 */
  const statsPartial = ref(false)
  const statsFilter = ref<string>("")
  const duplicateGroups = ref<DuplicateNameGroup[]>([])
  /** 重名排除名称（加载后变更自动持久化） */
  const {
    state: duplicateNameFilter,
    load: loadDuplicateNameFilter,
    saveValue: saveDuplicateNameFilter,
  } = usePersistedRef(storage.duplicateNameFilter, {
    defaultValue: () => [],
    onError: () => showMessage(t("saveConfigFailed"), 3000, "error"),
  })
  const platformUnpublishedCounts = ref<Record<string, number>>({})

  // 分析产物 ID 集（供分类下钻查询；由 analyzeDocStats 填充）
  let orphanDocIds: Set<string> = new Set()
  let incomingRefDocIds: Set<string> = new Set()
  let taggedDocIds: Set<string> = new Set()
  let fullPublishDocIds: Set<string> = new Set()
  let noPublishDocIds: Set<string> = new Set()
  /** 上次成功分析时的笔记本过滤 ID（null 表示尚未分析），用于检测统计是否已过期 */
  const analyzedNotebookId = ref<string | null>(null)
  /** 当前笔记本与上次成功分析时不符：统计数字来自旧范围，需提示重新分析 */
  const statsStale = computed(() =>
    hasAnalyzed.value && analyzedNotebookId.value !== deps.filterOptions.notebookId,
  )

  /** 分析世代 token：新分析自增，使在途旧分析结果失效，避免竞态覆盖 */
  let analyzeToken = 0
  // 组件卸载后使在途分析失效，避免写入已废弃的响应式状态
  onScopeDispose(() => { analyzeToken++ })

  // ============================================================
  // 统计维度分析（委托 analyze* 工具函数）
  // ============================================================

  async function analyzeDocStats() {
    const token = ++analyzeToken
    const startedAt = Date.now()
    const notebookId = deps.filterOptions.notebookId
    const scopeTarget = notebookId
      ? (deps.buildNotebookMap().get(notebookId) || notebookId)
      : t("allNotebooks")
    const logSpec = {
      module: "docAnalysis" as const,
      action: "analyze.run",
      title: t("logAnalyze"),
      target: scopeTarget,
    }
    statsLoading.value = true
    statsPartial.value = false
    try {
      const nc = deps.buildNotebookCondition()
      // 本次分析先写入独立草稿，令牌校验通过后再一次性提交，避免旧分析回写共享状态
      const draftStats = makeDefaultDocStats()
      const draftDepthStats: DepthStats = { depthDistribution: [], maxDepth: 0, avgDepth: 0 }
      Object.assign(docStats, makeDefaultDocStats())

      // 0B 排除书签：带被勾选书签的文档整体剔除出全部统计维度（ncWithExclude 统一口径，避免各维度 totalDocs 漂移）
      const ncWithExclude = `${nc} ${buildBookmarkExcludeClause(deps.getZeroByteExcludeBookmarks())}`.trim()

      const [
        sizeRows,
        dupRows,
        timeOk,
        depthOk,
        bookmarksOk,
        platformResult,
        qualityResult,
        scanResult,
        wordCountOk,
      ] = await Promise.all([
        sql(`
          SELECT
            COUNT(*) as total,
            SUM(CASE WHEN COALESCE(sw.total_size, 0) = 0 THEN 1 ELSE 0 END) as zero_count,
            SUM(CASE WHEN COALESCE(sw.total_size, 0) > 0 AND COALESCE(sw.total_size, 0) < 1024 THEN 1 ELSE 0 END) as small_count,
            SUM(CASE WHEN COALESCE(sw.total_size, 0) >= 1024 AND COALESCE(sw.total_size, 0) < 10240 THEN 1 ELSE 0 END) as medium_count,
            SUM(CASE WHEN COALESCE(sw.total_size, 0) >= 10240 AND COALESCE(sw.total_size, 0) < 102400 THEN 1 ELSE 0 END) as large_count,
            SUM(CASE WHEN COALESCE(sw.total_size, 0) >= 102400 THEN 1 ELSE 0 END) as xlarge_count
          FROM blocks b LEFT JOIN (${SIZE_WORDCOUNT_SUBQUERY}) sw ON b.id = sw.root_id
          WHERE b.type = 'd' ${ncWithExclude}
        `),
        sql(`SELECT b.content as doc_title, COUNT(*) as cnt FROM blocks b WHERE b.type = 'd' ${ncWithExclude} GROUP BY b.content HAVING COUNT(*) > 1 ORDER BY cnt DESC LIMIT 500`),
        analyzeUpdateTime(ncWithExclude, draftStats),
        analyzeDepth(ncWithExclude, draftStats, draftDepthStats),
        analyzeBookmarks(ncWithExclude, draftStats),
        analyzePlatformPublish(ncWithExclude, draftStats, PLATFORM_META.value),
        analyzeContentQuality(ncWithExclude, draftStats),
        analyzeContentScan(ncWithExclude, draftStats),
        analyzeWordCount(ncWithExclude, draftStats),
      ])

      // 已有更新的分析发起，丢弃过期结果
      if (token !== analyzeToken) return

      // 汇总大小统计
      if (sizeRows?.[0]) {
        const r = sizeRows[0]
        draftStats.totalDocs = r.total || 0
        draftStats.zeroByteDocs = r.zero_count || 0
        draftStats.smallDocs = r.small_count || 0
        draftStats.mediumDocs = r.medium_count || 0
        draftStats.largeDocs = r.large_count || 0
        draftStats.xlargeDocs = r.xlarge_count || 0
      }

      // 汇总重名统计（组数/总数由 duplicateGroups 派生，见 effectiveDuplicateGroups）
      const nextDuplicateGroups = dupRows?.length
        ? dupRows.map((r: any) => ({ title: r.doc_title || "无标题", count: r.cnt || 0 }))
        : []

      // 后处理：无书签 = 总文档 - 有书签（bookmarkedDocs 已在 analyzeBookmarks 动态统计）
      draftStats.noBookmarkDocs = Math.max(0, draftStats.totalDocs - draftStats.bookmarkedDocs)

      const partialFailed = !timeOk || !depthOk || !bookmarksOk || !wordCountOk
        || platformResult.failed || qualityResult.failed || scanResult.failed
      const partialData = (dupRows?.length ?? 0) >= 500
        || platformResult.limited || qualityResult.limited || scanResult.limited

      // 令牌仍有效，一次性提交本地结果
      Object.assign(docStats, draftStats)
      depthStats.value = draftDepthStats
      platformUnpublishedCounts.value = platformResult.platformUnpublishedCounts
      duplicateGroups.value = nextDuplicateGroups
      fullPublishDocIds = platformResult.fullPublishDocIds
      noPublishDocIds = platformResult.noPublishDocIds
      taggedDocIds = qualityResult.taggedDocIds
      incomingRefDocIds = scanResult.incomingRefDocIds
      orphanDocIds = scanResult.orphanDocIds
      statsPartial.value = partialData

      hasAnalyzed.value = true
      analyzedNotebookId.value = deps.filterOptions.notebookId
      // 任一子维度失败汇总为一次提示，不打断其余维度的结果
      if (partialFailed) showMessage(t("analyzePartialFailed"), 3000, "error")
      // 业务边界记录一次分析结果：范围用笔记本名（或“全部笔记本”），事实只记文档总数
      reportOperation(logSpec, {
        outcome: partialFailed ? "partial" : "success",
        facts: [{ label: t("logFactDocs"), value: String(docStats.totalDocs) }],
        durationMs: Date.now() - startedAt,
      })
    } catch (e) {
      if (token === analyzeToken) {
        reportOperation(logSpec, {
          outcome: "failed",
          error: t("analyzeFailed"),
          durationMs: Date.now() - startedAt,
        })
      }
      console.error("[文档分析] 分析文档统计失败:", e)
      showMessage(t("analyzeFailed"), 3000, "error")
    }
    finally { if (token === analyzeToken) statsLoading.value = false }
  }

  /** 统计下钻统一查询入口：开启 0B 排除书签，保证列表与统计口径一致（主动 queryDocs 走 runDocQuery 不排除） */
  const runStatsQuery = (cfg: DocQueryConfig) => deps.runDocQuery({ ...cfg, excludeBookmarked: true })

  async function queryByBookmark(bookmarkValue: string) {
    statsFilter.value = ""
    await runStatsQuery({ bookmarkInner: true, extraWhere: `AND bm.bookmark = ${quoteSql(bookmarkValue)}`, orderBy: "b.updated DESC" })
  }

  // ============================================================
  // 分类查询 — 配置表驱动
  // ============================================================

  /** ID 集来自上次分析；笔记本过滤已变化时阻断查询并提示重新分析 */
  function requireReAnalyze(): boolean {
    if (analyzedNotebookId.value === deps.filterOptions.notebookId) return false
    deps.queryState.results = []
    deps.queryState.hasQueried = true
    // 提示文案："筛选条件已变化，请重新分析"
    deps.queryState.errorMessage = t("reAnalyzeRequired")
    deps.queryState.status = "error"
    return true
  }

  async function queryByStatsCategory(category: string, options?: { force?: boolean }) {
    if (statsFilter.value === category && !options?.force) {
      statsFilter.value = ""
      deps.resetQueryState()
      return
    }
    statsFilter.value = category

    // 分类 → 查询计划（纯函数解析，顺序即优先级）
    const plan = resolveCategoryPlan(category, {
      duplicateTitles: effectiveDuplicateGroups.value.map((group) => group.title),
      idSets: {
        fullPublish: fullPublishDocIds,
        noPublish: noPublishDocIds,
        tagged: taggedDocIds,
        incomingRef: incomingRefDocIds,
        orphan: orphanDocIds,
      },
    })

    if (!plan.config) {
      deps.setEmptyState()
      return
    }
    // ID 集类下钻依赖上次分析产物，笔记本过滤变化时需先重新分析
    if (plan.requiresFreshAnalysis && requireReAnalyze()) return
    await runStatsQuery(plan.config)
  }

  // ============================================================
  // 重名过滤（统一入口 + 排除名称持久化）
  // ============================================================

  /** 重名过滤统一入口（视图展示与下钻查询共用，过滤逻辑唯一出处） */
  const effectiveDuplicateGroups = computed(() =>
    filterDuplicateGroups(duplicateGroups.value, duplicateNameFilter.value),
  )

  return {
    docStats, depthStats, statsLoading, hasAnalyzed, statsStale, statsPartial, statsFilter,
    effectiveDuplicateGroups, duplicateNameFilter, platformUnpublishedCounts,
    analyzeDocStats, queryByBookmark, queryByStatsCategory,
    loadDuplicateNameFilter, saveDuplicateNameFilter,
  }
}
