/**
 * 文档分析功能 - 核心业务聚合入口（查询执行器 + 平台操作 + 统计逻辑组装）
 */
import type { Plugin } from "siyuan"
import { showMessage } from "siyuan"
import { reactive, ref } from "vue"
import { lsNotebooks } from "@/api"
import { openBlock } from "@/utils/domUtils"
import type {
  FilterOptions,
  HealthSettings,
  NotebookInfo,
  PlatformMeta,
  QueryState,
  ViewSettings,
} from "../types/index"
import {
  DEFAULT_FILTER_OPTIONS,
  DEFAULT_HEALTH_SETTINGS,
  DEFAULT_PLATFORM_META,
  DEFAULT_VIEW_SETTINGS,
  DEDUCTION_OPTIONS,
} from "../types/index"
import { fetchDocPlatformSets } from "../utils/platformPublish"
import { escapeSql, quoteSql } from "@/utils/sqlHelpers"
import { buildIdInClause } from "../utils/sqlHelpers"
import { getDocAnalysisStorage } from "../utils/docStorage"
import { resolveI18n } from "../utils/docI18n"
import { sortDocs } from "../utils/sortDocs"
import { useDocQuery } from "./useDocQuery"
import { useDocStats } from "./useDocStats"
import { PLATFORM_META } from "./platformMeta"
import { usePersistedRef } from "./usePersistedRef"

/**
 * 文档分析 composable（须在组件 setup 中调用，watch/onScopeDispose 依赖当前 effect 作用域自动回收）
 */
export function useDocAnalysis(plugin: Plugin) {
  const storage = getDocAnalysisStorage(plugin)
  const notebooks = ref<NotebookInfo[]>([])

  /** 文案解析（缺失时返回空串并告警，不向界面暴露键名） */
  function t(key: string): string {
    return resolveI18n((plugin.i18n as any)?.docAnalysis || {}, key)
  }

  // ============================================================
  // 健康度扣分项设置（加载 + 变更自动持久化）
  // ============================================================

  /** 深拷贝默认健康度设置（避免与 DEFAULT_HEALTH_SETTINGS 共享数组引用） */
  function makeDefaultHealthSettings(): HealthSettings {
    return {
      enabledDeductions: [...DEFAULT_HEALTH_SETTINGS.enabledDeductions],
      zeroByteExcludeBookmarks: [],
    }
  }

  const { state: healthSettings, load: loadHealthSettings } = usePersistedRef(storage.healthSettings, {
    defaultValue: makeDefaultHealthSettings,
    normalize: (saved) => {
      /** 过滤已移除的扣分项 key（如旧的 "unused"），避免残留项进入运行态 */
      const validKeys = saved.enabledDeductions.filter((key) =>
        DEDUCTION_OPTIONS.some((opt) => opt.key === key),
      )
      // 兼容旧存储：zeroByteExcludeBookmarks 缺省时兜底为空数组
      return {
        enabledDeductions: validKeys.length > 0 ? validKeys : [...DEFAULT_HEALTH_SETTINGS.enabledDeductions],
        zeroByteExcludeBookmarks: saved.zeroByteExcludeBookmarks ?? [],
      }
    },
    onError: () => showMessage(t("saveConfigFailed"), 3000, "error"),
  })

  const queryState = reactive<QueryState>({
    status: "idle",
    results: [],
    errorMessage: "",
    hasQueried: false,
    truncated: false,
  })

  const filterOptions = reactive<FilterOptions>({ ...DEFAULT_FILTER_OPTIONS })

  // ============================================================
  // 辅助函数
  // ============================================================

  function buildNotebookCondition(): string {
    return filterOptions.notebookId ? `AND b.box = ${quoteSql(filterOptions.notebookId)}` : ""
  }

  function buildNotebookMap(): Map<string, string> {
    const map = new Map<string, string>()
    for (const nb of notebooks.value) map.set(nb.id, nb.name)
    return map
  }

  // ============================================================
  // 统一查询执行器（世代令牌 / SQL 组装 / 发布平台补全由 useDocQuery 提供）
  // ============================================================

  const { runDocQuery, setResults, setEmptyState, resetQueryState } = useDocQuery({
    queryState,
    filterOptions,
    buildNotebookCondition,
    buildNotebookMap,
    getZeroByteExcludeBookmarks: () => healthSettings.value.zeroByteExcludeBookmarks,
    i18n: (plugin.i18n as any)?.docAnalysis || {},
  })

  // ============================================================
  // 统计逻辑（独立 composable，保持状态与接口由 useDocStats 提供）
  // ============================================================

  const stats = useDocStats(plugin, storage, {
    filterOptions,
    queryState,
    buildNotebookCondition,
    runDocQuery,
    setEmptyState,
    resetQueryState,
    getZeroByteExcludeBookmarks: () => healthSettings.value.zeroByteExcludeBookmarks,
  })
  const { statsFilter } = stats

  // ============================================================
  // 笔记本与查询配置
  // ============================================================

  async function loadNotebooks() {
    try {
      const data = await lsNotebooks()
      if (data?.notebooks) {
        notebooks.value = data.notebooks
          .filter((nb: any) => !nb.closed)
          .map((nb: any) => ({ id: nb.id, name: nb.name }))
      }
    } catch (e) {
      console.error("[文档分析] 加载笔记本列表失败:", e)
      showMessage(t("loadNotebooksFailed"), 3000, "error")
    }
  }

  async function loadSavedOptions() {
    try { Object.assign(filterOptions, await storage.options.loadOrDefault()) }
    catch (e) {
      console.error("[文档分析] 加载配置失败:", e)
      showMessage(t("loadConfigFailed"), 3000, "error")
    }
  }

  async function saveOptions(): Promise<boolean> {
    try {
      const saved = await storage.options.save({ ...filterOptions })
      if (!saved) showMessage(t("saveConfigFailed"), 3000, "error")
      return saved
    }
    catch (e) {
      console.error("[文档分析] 保存配置失败:", e)
      showMessage(t("saveConfigFailed"), 3000, "error")
      return false
    }
  }

  async function loadViewSettings(): Promise<ViewSettings> {
    try { return await storage.viewSettings.loadOrDefault() }
    catch { return { ...DEFAULT_VIEW_SETTINGS } }
  }

  async function saveViewSettings(settings: ViewSettings): Promise<boolean> {
    try { return await storage.viewSettings.save(settings) }
    catch (e) {
      console.error("[文档分析] 保存视图设置失败:", e)
      showMessage(t("saveViewFailed"), 3000, "error")
    }
    return false
  }

  async function queryDocs() {
    const needWcFilter = filterOptions.wordCountMin > 0 || filterOptions.wordCountMax > 0
    let conds = ""
    if (filterOptions.titleKeyword.trim()) conds += `AND b.content LIKE '%${escapeSql(filterOptions.titleKeyword.trim())}%' `
    if (filterOptions.contentKeyword.trim()) conds += `AND b.id IN (SELECT DISTINCT root_id FROM blocks WHERE content LIKE '%${escapeSql(filterOptions.contentKeyword.trim())}%' AND type != 'd') `
    if (filterOptions.bookmarkName.trim()) conds += `AND b.id IN (SELECT block_id FROM attributes WHERE name='bookmark' AND value='${escapeSql(filterOptions.bookmarkName.trim())}') `
    if (needWcFilter) {
      if (filterOptions.wordCountMin > 0) conds += `AND COALESCE(sw.total_word_count, 0) >= ${filterOptions.wordCountMin} `
      if (filterOptions.wordCountMax > 0) conds += `AND COALESCE(sw.total_word_count, 0) <= ${filterOptions.wordCountMax} `
    }
    await runDocQuery({ extraWhere: conds, orderBy: needWcFilter ? "word_count ASC" : "b.content ASC", skipSizeJoin: !needWcFilter })
    await saveOptions()
  }

  // ============================================================
  // 文档操作
  // ============================================================

  function openDoc(docId: string) { openBlock(docId) }

  function updateSort(field: string, order: string) {
    filterOptions.sortField = field as any
    filterOptions.sortOrder = order as any
    if (queryState.results.length > 0) setResults(sortDocs(queryState.results, field, order))
    saveOptions()
  }

  // ============================================================
  // 平台操作
  // ============================================================

  async function loadPlatformMeta(): Promise<PlatformMeta[]> {
    try {
      const saved = await storage.platformMeta.loadOrDefault()
      if (Array.isArray(saved) && saved.length > 0) PLATFORM_META.value = saved
    } catch { PLATFORM_META.value = [...DEFAULT_PLATFORM_META] }
    return PLATFORM_META.value
  }

  async function savePlatformMeta(meta: PlatformMeta[]): Promise<boolean> {
    try {
      const saved = await storage.platformMeta.save(meta)
      if (!saved) {
        showMessage(t("saveConfigFailed"), 3000, "error")
        return false
      }
      PLATFORM_META.value = meta
      return true
    } catch (e) {
      console.error("[文档分析] 保存平台配置失败:", e)
      showMessage(t("saveConfigFailed"), 3000, "error")
      return false
    }
  }

  /**
   * 平台过滤统一下钻入口
   * @param platformIdOrMatcher 平台 ID 或匹配关键词
   * @param mode published=已发布到该平台；missing=已发布其他平台但未发布到该平台
   */
  async function queryByPlatform(platformIdOrMatcher: string, mode: "published" | "missing") {
    statsFilter.value = ""
    const platformEntry = PLATFORM_META.value.find((p) => p.id === platformIdOrMatcher || p.matchers.includes(platformIdOrMatcher))
    const targetIds = new Set(platformEntry ? [platformEntry.id] : [platformIdOrMatcher])
    const nc = buildNotebookCondition()

    // 复用 analyzePlatformPublish 同一套 SQL + 判定逻辑，消除两处实现的语义漂移
    const docPlatforms = await fetchDocPlatformSets(nc, PLATFORM_META.value)

    const matchingIds: string[] = []
    for (const [id, platforms] of docPlatforms) {
      const matched = mode === "published"
        ? platforms.has(platformIdOrMatcher)
        // 已发布到至少一个平台、但未发布到目标平台
        : platforms.size > 0 && ![...targetIds].some((t) => platforms.has(t))
      if (matched) matchingIds.push(id)
    }

    if (matchingIds.length === 0) { setEmptyState(); return }
    await runDocQuery({
      extraWhere: buildIdInClause(new Set(matchingIds)),
      ...(mode === "published" ? { orderBy: "b.updated DESC", excludeBookmarked: true } : {}),
    })
  }

  /** 按平台匹配词查询「已发布其他平台、待发布至该平台」的文档（过滤栏 chips 下钻） */
  const queryByMissingPlatform = (platformMatcher: string) => queryByPlatform(platformMatcher, "missing")

  /** 按平台 ID 查询已发布到该平台的文档（统计面板发布分区平台分布行下钻） */
  const queryByPlatformPublished = (platformId: string) => queryByPlatform(platformId, "published")

  return {
    notebooks, queryState, filterOptions,
    healthSettings, loadHealthSettings,
    ...stats,
    loadNotebooks, loadSavedOptions, saveOptions, queryDocs,
    openDoc, updateSort, resetQueryState,
    loadPlatformMeta, savePlatformMeta, queryByMissingPlatform, queryByPlatformPublished,
    loadViewSettings, saveViewSettings,
  }
}
