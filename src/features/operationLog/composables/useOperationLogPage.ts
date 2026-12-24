/**
 * 操作日志 Dock 页面 - 视图状态、实时订阅与动作编排
 *
 * 数据流：共享服务内存记录 → `service.query({})` 全量读取 → `queryOperationLog`
 * 纯函数本地筛选/计数/排序 → 分页切片。页面的打开、筛选、分页与搜索只影响
 * 本地视图状态，不写入操作日志；仅“清空日志”通过共享入口留下一条结果记录。
 */
import type { ComputedRef } from "vue"
import type { SelectOption } from "@/components/Select.vue"
import type {
  OperationLogEntry,
  OperationLogHealth,
  OperationLogModule,
  OperationLogOutcome,
  OperationLogQuery,
  OperationLogTrigger,
} from "@/utils/operationLog"
import type { OperationLogService } from "@/utils/operationLog/service"
import type {
  ModuleFeatureMeta,
  OperationLogI18n,
  OperationLogNotice,
  OutcomeFilter,
  TimeRangeKey,
  TriggerFilter,
} from "../types"
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue"
import { FEATURE_CONFIG } from "@/features/config"
import {
  clearOperationLog,
  describeOperationLogError,
  getOperationLogService,
} from "@/utils/operationLog"
import { clampOperationLogPage, queryOperationLog } from "@/utils/operationLog/query"
import {
  ALL_FILTER,
  CLEAR_LOG_ACTION,
  DEFAULT_PAGE_SIZE,
  OUTCOME_KEYS,
  PAGE_SIZE_OPTIONS,
  SEARCH_DEBOUNCE_MS,
  TIME_RANGE_KEYS,
  TRIGGER_KEYS,
} from "../types"
import {
  buildModuleOptions,
  fillTemplate,
  resolveModuleLabel,
  resolveTimeRange,
} from "../utils"

export interface UseOperationLogPageOptions {
  /** operationLog i18n 分片（响应式）。 */
  t: ComputedRef<OperationLogI18n>
  /** 插件全根 i18n，仅用于 titleI18nKey 兜底；传分片时可为空对象。 */
  rootI18n: ComputedRef<Record<string, unknown>>
}

export function useOperationLogPage(options: UseOperationLogPageOptions) {
  const { t, rootI18n } = options
  const featureById = new Map<string, ModuleFeatureMeta>(
    FEATURE_CONFIG.map(feature => [feature.id, feature]),
  )

  // ---------- 服务与实时数据 ----------
  const serviceRef = shallowRef<OperationLogService | null>(getOperationLogService())
  const entries = ref<OperationLogEntry[]>([])
  const health = ref<OperationLogHealth | null>(serviceRef.value?.getHealth() ?? null)
  const loading = ref(serviceRef.value !== null)
  const loadError = ref("")
  const notice = ref<OperationLogNotice | null>(null)
  const serviceMissing = computed(() => serviceRef.value === null)
  /** 用于按本地自然日计算边界的“现在”；每次刷新/筛选变化时更新。 */
  const nowMs = ref(Date.now())

  let disposed = false
  let loadSeq = 0
  let unsubscribe: (() => void) | null = null

  async function reload(): Promise<void> {
    const service = serviceRef.value
    if (!service || disposed) {
      if (!service) loading.value = false
      return
    }
    const seq = ++loadSeq
    loading.value = true
    try {
      const result = await service.query({})
      if (disposed || seq !== loadSeq) return
      entries.value = result.entries
      health.value = service.getHealth()
      loadError.value = ""
      // 跨过本地零点后，即使没有新记录也让时间范围随刷新滚动到新的一天。
      nowMs.value = Date.now()
    } catch (error) {
      if (disposed || seq !== loadSeq) return
      health.value = service.getHealth()
      loadError.value = fillTemplate(t.value.refreshFailed, {
        error: describeOperationLogError(error) || "unknown",
      })
    } finally {
      if (!disposed && seq === loadSeq) loading.value = false
    }
  }

  function subscribeService(service: OperationLogService): void {
    unsubscribe?.()
    unsubscribe = service.subscribe(() => {
      if (disposed) return
      void reload()
    })
  }

  function bindService(): boolean {
    const service = getOperationLogService()
    if (!service || disposed) return false
    serviceRef.value = service
    health.value = service.getHealth()
    subscribeService(service)
    void reload()
    return true
  }

  /** 初次取不到服务时的手动重试：重新解析单例并订阅。 */
  function retryConnect(): void {
    if (disposed) return
    if (serviceRef.value) {
      void reload()
      return
    }
    bindService()
  }

  function dismissNotice(): void {
    notice.value = null
  }

  function dismissLoadError(): void {
    loadError.value = ""
  }

  // ---------- 筛选状态 ----------
  const timeRange = ref<TimeRangeKey>("all")
  const moduleFilter = ref<string>(ALL_FILTER)
  const outcomeFilter = ref<OutcomeFilter>(ALL_FILTER)
  const triggerFilter = ref<TriggerFilter>(ALL_FILTER)
  const keywordInput = ref("")
  const keyword = ref("")

  const page = ref(1)
  const rows = ref<number>(DEFAULT_PAGE_SIZE)

  let searchTimer: number | null = null
  function clearSearchTimer(): void {
    if (searchTimer !== null) {
      window.clearTimeout(searchTimer)
      searchTimer = null
    }
  }

  const timeBounds = computed(() => resolveTimeRange(timeRange.value, nowMs.value))

  const query = computed<OperationLogQuery>(() => {
    const bounds = timeBounds.value
    const next: OperationLogQuery = {}
    if (moduleFilter.value !== ALL_FILTER) next.modules = [moduleFilter.value as OperationLogModule]
    if (outcomeFilter.value !== ALL_FILTER) next.outcomes = [outcomeFilter.value]
    if (triggerFilter.value !== ALL_FILTER) next.triggers = [triggerFilter.value]
    if (bounds.from !== undefined) next.from = bounds.from
    if (bounds.to !== undefined) next.to = bounds.to
    const kw = keyword.value.trim()
    if (kw) next.keyword = kw
    return next
  })

  /** 全部筛选、计数与稳定排序均在共享纯函数中完成。 */
  const result = computed(() => queryOperationLog(entries.value, query.value))
  const total = computed(() => result.value.total)

  /** 渲染所用的收敛页码：即使数据骤减，也不会停留在空白页。 */
  const currentPage = computed(() => clampOperationLogPage(page.value, rows.value, total.value))
  const pagedEntries = computed(() => {
    const start = (currentPage.value - 1) * rows.value
    return result.value.entries.slice(start, start + rows.value)
  })

  // 筛选变化回到第一页；并刷新“现在”以保证自然日边界不是旧值。
  watch([timeRange, moduleFilter, outcomeFilter, triggerFilter], () => {
    page.value = 1
    nowMs.value = Date.now()
  })
  watch(rows, () => {
    page.value = 1
  })
  // 实时刷新/搜索使命中数减少时，把页码同步收敛到合法范围。
  watch([total, rows], () => {
    const next = clampOperationLogPage(page.value, rows.value, total.value)
    if (next !== page.value) page.value = next
  })

  // ---------- 筛选选项 ----------
  const timeRangeOptions = computed<SelectOption[]>(() => TIME_RANGE_KEYS.map(key => ({
    value: key,
    label: t.value.timeRanges?.[key] ?? key,
  })))
  const outcomeOptions = computed<SelectOption[]>(() => [
    { value: ALL_FILTER, label: t.value.allOutcomes },
    ...OUTCOME_KEYS.map(key => ({ value: key, label: t.value.outcomes?.[key] ?? key })),
  ])
  const triggerOptions = computed<SelectOption[]>(() => [
    { value: ALL_FILTER, label: t.value.allTriggers },
    ...TRIGGER_KEYS.map(key => ({ value: key, label: t.value.triggers?.[key] ?? key })),
  ])
  const moduleOptions = computed<SelectOption[]>(() => buildModuleOptions({
    features: FEATURE_CONFIG,
    moduleCounts: result.value.moduleCounts as Readonly<Partial<Record<string, number>>>,
    moduleNames: t.value.moduleNames,
    i18n: rootI18n.value,
    selected: moduleFilter.value,
    allLabel: t.value.allModules,
  }))

  function moduleLabel(id: string): string {
    return resolveModuleLabel(id, {
      feature: featureById.get(id),
      moduleNames: t.value.moduleNames,
      i18n: rootI18n.value,
    })
  }

  // ---------- 筛选动作 ----------
  function setTimeRange(value: unknown): void {
    if (value === "today" || value === "7d" || value === "30d" || value === "all") {
      timeRange.value = value
    }
  }

  function setModuleFilter(value: unknown): void {
    if (typeof value === "string" && value) moduleFilter.value = value
  }

  function setOutcomeFilter(value: unknown): void {
    if (value === ALL_FILTER) {
      outcomeFilter.value = ALL_FILTER
      return
    }
    if (typeof value === "string" && (OUTCOME_KEYS as readonly string[]).includes(value)) {
      outcomeFilter.value = value as OperationLogOutcome
    }
  }

  function setTriggerFilter(value: unknown): void {
    if (value === ALL_FILTER) {
      triggerFilter.value = ALL_FILTER
      return
    }
    if (typeof value === "string" && (TRIGGER_KEYS as readonly string[]).includes(value)) {
      triggerFilter.value = value as OperationLogTrigger
    }
  }

  /** 关键词输入：去抖后再应用；卸载或再次输入时清理旧定时器。 */
  function onKeywordInput(value: string | number | null): void {
    keywordInput.value = value === null || value === undefined ? "" : String(value)
    clearSearchTimer()
    searchTimer = window.setTimeout(() => {
      searchTimer = null
      if (disposed) return
      keyword.value = keywordInput.value.trim()
      page.value = 1
    }, SEARCH_DEBOUNCE_MS)
  }

  function resetFilters(): void {
    clearSearchTimer()
    timeRange.value = "all"
    moduleFilter.value = ALL_FILTER
    outcomeFilter.value = ALL_FILTER
    triggerFilter.value = ALL_FILTER
    keywordInput.value = ""
    keyword.value = ""
    page.value = 1
    nowMs.value = Date.now()
  }

  // ---------- 展开详情 ----------
  const expandedIds = ref<Set<string>>(new Set())

  function isExpanded(id: string): boolean {
    return expandedIds.value.has(id)
  }

  function toggleEntry(id: string): void {
    const next = new Set(expandedIds.value)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    expandedIds.value = next
  }

  // ---------- 健康状态与提示文案 ----------
  const summaryText = computed(() => fillTemplate(t.value.summary, {
    retained: entries.value.length,
    matched: total.value,
  }))

  const storageMessage = computed(() => {
    const current = health.value
    if (!current) return ""
    if (current.state !== "unavailable" && !current.storageError) return ""
    return current.storageError
      ? fillTemplate(t.value.storageUnavailable, { error: current.storageError })
      : t.value.storageUnavailableNoDetail
  })
  const disabledMessage = computed(() => (
    health.value?.state === "disabled" ? t.value.disabled : ""
  ))
  const unsavedMessage = computed(() => {
    const count = health.value?.unsaved ?? 0
    return count > 0 ? fillTemplate(t.value.unsaved, { count }) : ""
  })
  const corruptMessage = computed(() => {
    const count = health.value?.corruptLines ?? 0
    return count > 0 ? fillTemplate(t.value.corruptLines, { count }) : ""
  })
  const droppedMessage = computed(() => {
    const count = health.value?.dropped ?? 0
    return count > 0 ? fillTemplate(t.value.dropped, { count }) : ""
  })

  // ---------- 分页文案 ----------
  const paginationLabels = computed(() => ({
    first: t.value.pagination.first,
    prev: t.value.pagination.prev,
    next: t.value.pagination.next,
    last: t.value.pagination.last,
    jump: t.value.pagination.jump,
    rowsPerPage: t.value.pagination.rowsPerPage,
    pageLink: t.value.pagination.pageLink,
  }))
  const reportTemplate = computed(() => t.value.pagination.report)
  const rowsPerPageOptions: number[] = [...PAGE_SIZE_OPTIONS]

  // ---------- 清空日志 ----------
  const clearVisible = ref(false)
  const clearing = ref(false)
  const clearableCount = computed(() => entries.value.length)
  const canClear = computed(() => (
    serviceRef.value !== null && clearableCount.value > 0 && !clearing.value
  ))
  const clearMessage = computed(() => fillTemplate(t.value.clear.message, {
    count: clearableCount.value,
  }))

  function openClear(): void {
    if (!canClear.value) return
    clearVisible.value = true
  }

  function cancelClear(): void {
    if (clearing.value) return
    clearVisible.value = false
  }

  async function confirmClear(): Promise<void> {
    if (!serviceRef.value || clearing.value) return
    const expected = entries.value.length
    if (expected <= 0) {
      clearVisible.value = false
      return
    }
    clearing.value = true
    try {
      const result = await clearOperationLog({
        module: "operationLog",
        action: CLEAR_LOG_ACTION,
        title: t.value.clear.title,
        trigger: "user",
        facts: [{
          label: t.value.clear.clearedLabel,
          value: fillTemplate(t.value.clear.clearedValue, { count: expected }),
        }],
      })
      if (disposed) return
      if (result.ok) {
        notice.value = {
          severity: "success",
          text: fillTemplate(t.value.clear.success, { count: result.removed }),
        }
      } else {
        const reason = result.error ? describeOperationLogError(result.error) : ""
        notice.value = {
          severity: "error",
          text: reason
            ? fillTemplate(t.value.clear.failed, { error: reason })
            : t.value.clear.failedNoDetail,
        }
      }
      await reload()
    } catch (error) {
      if (!disposed) {
        const reason = describeOperationLogError(error)
        notice.value = {
          severity: "error",
          text: reason
            ? fillTemplate(t.value.clear.failed, { error: reason })
            : t.value.clear.failedNoDetail,
        }
      }
    } finally {
      if (!disposed) {
        clearing.value = false
        clearVisible.value = false
      }
    }
  }

  // ---------- 生命周期 ----------
  onMounted(() => {
    if (!serviceRef.value) {
      loading.value = false
      return
    }
    subscribeService(serviceRef.value)
    void reload()
  })

  onBeforeUnmount(() => {
    disposed = true
    loadSeq += 1
    clearSearchTimer()
    unsubscribe?.()
    unsubscribe = null
  })

  return {
    // 服务/加载/提示
    serviceMissing,
    health,
    entries,
    loading,
    loadError,
    notice,
    retryConnect,
    refresh: reload,
    dismissNotice,
    dismissLoadError,
    // 筛选
    timeRange,
    moduleFilter,
    outcomeFilter,
    triggerFilter,
    keywordInput,
    timeRangeOptions,
    moduleOptions,
    outcomeOptions,
    triggerOptions,
    setTimeRange,
    setModuleFilter,
    setOutcomeFilter,
    setTriggerFilter,
    onKeywordInput,
    resetFilters,
    // 分页/列表
    page,
    rows,
    total,
    pagedEntries,
    rowsPerPageOptions,
    paginationLabels,
    reportTemplate,
    summaryText,
    moduleLabel,
    isExpanded,
    toggleEntry,
    // 状态提示
    storageMessage,
    disabledMessage,
    unsavedMessage,
    corruptMessage,
    droppedMessage,
    // 清空
    clearVisible,
    clearing,
    canClear,
    clearMessage,
    openClear,
    cancelClear,
    confirmClear,
  }
}
