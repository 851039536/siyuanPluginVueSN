// 全部项目敏感信息扫描编排：逐个仓库只读扫描，汇总「哪些项目有敏感信息」
//
// 与单项目扫描共用 manager.scanRepoSecrets，区别只在范围/串行与结果承载：
// 单项目扫描可能跑几十秒，这里刻意串行（并发 1），避免多个长 git 进程同时抢本地池、
// 让界面更卡；单项目失败只落 error 行，不中断整轮。
//
// 持久化只存「计数摘要」，不存任何 finding / 密钥原文；缓存用于跨会话恢复排行。
// 取消的轮次是「半轮」：已完成行的摘要留在本次会话里看，但绝不写缓存（与大文件全部项目体检同口径）。
import type { Ref } from "vue"
import type {
  GitProject,
  GitPushManager,
  SecretScanBatchCache,
  SecretScanBatchStatus,
  SecretScanProjectSummary,
  SecretScanResult,
  SecretScanScope,
} from "../types"
import { computed, onUnmounted, ref } from "vue"
import { getErrorMessage } from "@/utils/stringUtils"
import { resolveValidPath } from "../utils/project"

/** 排行权重：有结果的在前（按命中数排），异常/取消在最后 */
const STATUS_WEIGHT: Record<SecretScanBatchStatus, number> = {
  ok: 0,
  scanning: 1,
  pending: 2,
  canceled: 3,
  error: 4,
}

/** 空行（项目身份统一从这里取，避免每处手拼） */
function rowOf(project: Pick<GitProject, "id" | "name" | "path">, scope: SecretScanScope): SecretScanProjectSummary {
  return {
    projectId: project.id,
    name: project.name,
    path: project.path,
    status: "pending",
    scannedAt: "",
    scope,
    total: 0,
    critical: 0,
    high: 0,
    medium: 0,
    inHead: 0,
    truncated: false,
    limitReached: false,
    skippedLongLines: 0,
  }
}

/** 扫描结果 → 可持久化摘要（只保留计数；不含 findings / 密钥原文） */
function summaryOf(project: GitProject, scope: SecretScanScope, result: SecretScanResult): SecretScanProjectSummary {
  const row = rowOf(project, scope)
  row.status = "ok"
  row.scannedAt = result.scannedAt
  row.total = result.findings.length
  row.critical = result.findings.filter((finding) => finding.severity === "critical").length
  row.high = result.findings.filter((finding) => finding.severity === "high").length
  row.medium = result.findings.filter((finding) => finding.severity === "medium").length
  row.inHead = result.findings.filter((finding) => finding.inHead).length
  row.truncated = result.truncated
  row.limitReached = result.limitReached
  row.skippedLongLines = result.skippedLongLines ?? 0
  return row
}

export function useRepoSecretScanBatch(
  manager: GitPushManager,
  projects: Ref<GitProject[]>,
) {
  const rows = ref<SecretScanProjectSummary[]>([])
  const running = ref(false)
  const progress = ref({ done: 0, total: 0 })
  /** 本轮/缓存使用的范围 */
  const scope = ref<SecretScanScope>("all")
  /** 本轮/缓存完成时间 */
  const scannedAt = ref("")
  /** 缓存里那一轮的范围（与当前选择不一致时提示过期） */
  const cachedScope = ref<SecretScanScope>("all")
  let controller: AbortController | null = null
  let cacheLoaded = false
  /** 等待「当前轮次真正停下」的调用方（下钻时要先取消批量，再启动单项目扫描） */
  const idleWaiters = new Set<() => void>()

  /** 当前轮次收敛后 resolve；未运行时立即 resolve */
  function whenIdle(): Promise<void> {
    if (!running.value) return Promise.resolve()
    return new Promise((resolve) => idleWaiters.add(resolve))
  }

  /** 跑完 finally 后唤醒全部等待者（只唤醒一次，清空集合） */
  function flushIdleWaiters(): void {
    for (const resolve of idleWaiters) resolve()
    idleWaiters.clear()
  }

  /** 展示行：过滤已删除项目 + 排序（命中多的在前） */
  const displayRows = computed<SecretScanProjectSummary[]>(() => {
    const existing = new Set(projects.value.map((project) => project.id))
    return rows.value
      .filter((row) => existing.has(row.projectId))
      .sort((a, b) => {
        const weight = STATUS_WEIGHT[a.status] - STATUS_WEIGHT[b.status]
        if (weight !== 0) return weight
        if (a.total !== b.total) return b.total - a.total
        return (b.scannedAt || "").localeCompare(a.scannedAt || "")
      })
  })

  /** 汇总：已扫描项目数 / 存在敏感信息的项目数 / 命中总数 */
  const summary = computed(() => {
    let total = 0
    let affected = 0
    let findings = 0
    for (const row of displayRows.value) {
      if (row.status !== "ok") continue
      total++
      findings += row.total
      if (row.total > 0) affected++
    }
    return { total, affected, findings }
  })

  /** 是否有可展示结果（含缓存恢复） */
  const hasResult = computed(() => displayRows.value.length > 0)

  /** 当前选择范围与缓存结果不一致 */
  const stale = computed(() =>
    !running.value
    && hasResult.value
    && cachedScope.value !== scope.value,
  )

  /** 加载跨会话缓存（只恢复摘要；项目过滤交给 displayRows） */
  async function loadCache(): Promise<void> {
    if (cacheLoaded) return
    cacheLoaded = true
    try {
      const cache: SecretScanBatchCache = await manager.storage.secretScanBatchCache.loadOrDefault()
      if (!cache.scannedAt || cache.rows.length === 0) return
      if (running.value || rows.value.length > 0) return
      rows.value = cache.rows.map((row) => ({ ...row, status: row.status === "error" ? "error" : "ok" }))
      scannedAt.value = cache.scannedAt
      cachedScope.value = cache.scope
      scope.value = cache.scope
    } catch (e: unknown) {
      // 缓存只是「上次结果」，读失败不影响本次使用
      console.warn("[gitPush] 全部项目敏感信息扫描：加载缓存失败", getErrorMessage(e))
    }
  }
  void loadCache()

  /** 写缓存：只存成功的摘要（失败/取消是一次性状态，不固化） */
  async function saveCache(): Promise<void> {
    const persisted = displayRows.value
      .filter((row) => row.status === "ok")
      .map((row) => ({ ...row }))
    if (persisted.length === 0) return
    try {
      await manager.storage.secretScanBatchCache.save({
        scannedAt: scannedAt.value || new Date().toISOString(),
        scope: cachedScope.value,
        rows: persisted,
      })
    } catch (e: unknown) {
      console.warn("[gitPush] 全部项目敏感信息扫描：保存缓存失败", getErrorMessage(e))
    }
  }

  /** 跑一轮全部项目扫描（串行；单项目失败不中断） */
  async function runAll(nextScope: SecretScanScope = scope.value): Promise<void> {
    if (running.value) return
    running.value = true
    controller = new AbortController()
    const signal = controller.signal
    const snapshot = projects.value.slice()
    rows.value = snapshot.map((project) => rowOf(project, nextScope))
    progress.value = { done: 0, total: snapshot.length }
    scope.value = nextScope

    try {
      for (let i = 0; i < snapshot.length; i++) {
        if (signal.aborted) {
          rows.value[i] = { ...rows.value[i], status: "canceled" }
          progress.value.done++
          continue
        }
        const project = snapshot[i]
        rows.value[i] = { ...rows.value[i], status: "scanning" }
        try {
          // 多设备兼容：按本机实际存在的路径扫描（主路径 → localPaths），避免公司电脑路径在本机 ENOENT
          const result = await manager.scanRepoSecrets(resolveValidPath(project), { scope: nextScope }, undefined, signal)
          rows.value[i] = summaryOf(project, nextScope, result)
        } catch (e: unknown) {
          const canceled = signal.aborted || (e instanceof Error && e.message === "操作已取消")
          rows.value[i] = {
            ...rows.value[i],
            status: canceled ? "canceled" : "error",
            error: canceled ? undefined : getErrorMessage(e) || String(e),
          }
        } finally {
          progress.value.done++
        }
      }
      // 取消过的轮次是「半轮」：已完成行的摘要可以留在本次会话里看，但绝不刷新缓存，
      // 否则下一会话会把「3/20 个项目」当成上次完整体检（与大文件全部项目体检同一口径）。
      if (!signal.aborted) {
        scannedAt.value = new Date().toISOString()
        cachedScope.value = nextScope
        await saveCache()
      }
    } finally {
      running.value = false
      controller = null
      flushIdleWaiters()
    }
  }

  /** 取消进行中的批量扫描（当前项目被 kill，剩余项标 canceled） */
  function cancel(): void {
    controller?.abort()
  }

  // 组件卸载（切走视图）时取消：批量扫描可能连跑数分钟，不能让它在后台空转
  onUnmounted(cancel)

  return {
    rows: displayRows,
    running,
    progress,
    scope,
    scannedAt,
    stale,
    summary,
    hasResult,
    runAll,
    cancel,
    /** 等待当前轮次收敛（取消后用于「先停批量，再启动单项目扫描」） */
    whenIdle,
  }
}
