// 全部项目体检编排：先快筛占用排行（每仓一条 count-objects），再按需对单个项目做详细大文件分析
//
// 与单项目体检（RepoCleanPanel 的 runScan）共用 manager.scanRepoObjects，区别只在于
// 范围、并发与结果承载：深度模式按项目并发 2 逐个跑、单项目失败只落 error 行不中断整轮，
// 摘要写缓存（跨会话恢复排行），明细 result 只留内存供下钻直接展示。
// 快筛模式只读 count-objects（并发 4），回答「谁最占空间」；大文件明细交给行下钻。
import type { Ref } from "vue"
import type { GitProject, GitPushManager, RepoBatchScanMode, RepoBatchScanRow, RepoBatchScanStatus, RepoBatchScanSummary, RepoFootprint, RepoScanResult } from "../types"
import { computed, onUnmounted, ref } from "vue"
import { getErrorMessage } from "@/utils/stringUtils"
import { poolProcess } from "../utils/runtime"
import { resolveValidPath } from "../utils/project"
import { batchRowSpace, summarizeBatchRows } from "../utils/repoClean"

/**
 * 项目级并发（深度模式）。
 *
 * 体检单仓库要连跑 4~6 条 git（含对象全表扫描），且候选集与 Top N 明细都驻留内存；
 * 取 2（与一致性分析同口径）既能让长尾仓库不空转，又不至于把本地池瞬间占满、
 * 让用户点卡片/暂存时明显变慢。
 */
const BATCH_SCAN_CONCURRENCY = 2

/**
 * 快筛并发：每仓只有一条 count-objects，命令短且只读，
 * 取 4 既能把 N 个项目的总耗时压到接近单仓，又给本地 git 池留出余量（默认上限 10）。
 */
const QUICK_SCAN_CONCURRENCY = 4

/** 排行权重：有结果的在前（按体积排），异常/取消的在最后，避免一眼全是失败行 */
const STATUS_WEIGHT: Record<RepoBatchScanStatus, number> = {
  ok: 0,
  empty: 1,
  scanning: 2,
  pending: 3,
  canceled: 4,
  error: 5,
}

/** 把一次体检结果压成可持久化的摘要（Top N 明细不落盘） */
function toSummary(result: RepoScanResult, thresholdMb: number): RepoBatchScanSummary {
  const top = result.topBlobs[0]
  return {
    packSize: result.packSize,
    objectCount: result.objectCount,
    oversizedCount: result.oversizedCount,
    oversizedBytes: result.oversizedBytes,
    topBlobPath: top?.path ?? "",
    topBlobSize: top?.size ?? 0,
    scannedAt: result.scannedAt,
    thresholdMb,
  }
}

/**
 * 状态行（项目身份统一从这里取，避免每处手拼）。
 *
 * `path` 存**本机实际扫描的路径**（`resolveValidPath`），不是项目主路径：多设备项目在主路径
 * 不可用时会走 `localPaths`，若这里记主路径，后续下钻比较（row.path === 当前解析路径）永远不等，
 * 明细复用失效且会拿旧路径的数据当新路径展示。
 */
function rowOf(project: Pick<GitProject, "id" | "name">, repoPath: string, status: RepoBatchScanStatus): RepoBatchScanRow {
  return { projectId: project.id, name: project.name, path: repoPath, status }
}

export function useRepoCleanBatch(
  manager: GitPushManager,
  projects: Ref<GitProject[]>,
  thresholdMb: Ref<number>,
  revisionSource?: { revisionOf: (id: string, domain: "config" | "history" | "remoteRefs" | "objects") => number },
) {
  /** 运行时行（含 result 明细；displayRows 负责过滤已删项目与排序） */
  const rows = ref<RepoBatchScanRow[]>([])
  const running = ref(false)
  /** 最近一次（或正在跑的）扫描模式：工具栏据此只让实际运行的按钮转圈 */
  const mode = ref<RepoBatchScanMode>("quick")
  const progress = ref({ done: 0, total: 0 })
  /** 缓存里那一轮的完成时间 */
  const cachedAt = ref("")
  /** 本轮会话内每个成功摘要对应的输入版本（跨会话缓存没有基线，交给过期策略单独提示） */
  const rowSignatures = ref<Record<string, string>>({})
  /** 从磁盘恢复的旧排行没有会话基线：先明确标待复核，直到本会话完成一轮全量扫描 */
  const cacheRestored = ref(false)

  function scanInputSignature(id: string): string {
    return [
      revisionSource?.revisionOf(id, "config") ?? 0,
      revisionSource?.revisionOf(id, "history") ?? 0,
      revisionSource?.revisionOf(id, "remoteRefs") ?? 0,
      revisionSource?.revisionOf(id, "objects") ?? 0,
    ].join(":")
  }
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

  /**
   * 已展示结果是否过期：逐行比较阈值。
   *
   * 不能只看 cache 顶层的 thresholdMb：批量体检跑到一半改阈值、或之后只重扫单个项目，
   * 会出现「这一行是 50MB 口径、其余行是 10MB 口径」的混合结果，必须提示重扫。
   * 只算仍在项目列表里的行（已删除项目的旧结果不应让整轮一直显示过期）。
   * 快筛行没有阈值口径（只算 .git 总占用），不参与过期判定。
   */
  const stale = computed(() => {
    if (running.value) return false
    if (cacheRestored.value) return true
    const existing = new Set(projects.value.map((project) => project.id))
    return rows.value.some((row) => {
      if (!existing.has(row.projectId)) return false
      const baseline = rowSignatures.value[row.projectId]
      if (baseline !== undefined && baseline !== scanInputSignature(row.projectId)) return true
      return !!row.summary && row.summary.thresholdMb !== thresholdMb.value
    })
  })

  /** 展示行：过滤已删除项目 + 排序（按仓库占用降序，异常/取消排在最后） */
  const displayRows = computed<RepoBatchScanRow[]>(() => {
    const existing = new Set(projects.value.map((p) => p.id))
    return rows.value
      .filter((row) => existing.has(row.projectId))
      .sort((a, b) => {
        const weight = STATUS_WEIGHT[a.status] - STATUS_WEIGHT[b.status]
        if (weight !== 0) return weight
        const space = batchRowSpace(b) - batchRowSpace(a)
        if (space !== 0) return space
        const oversized = (b.summary?.oversizedBytes ?? 0) - (a.summary?.oversizedBytes ?? 0)
        if (oversized !== 0) return oversized
        return a.name.localeCompare(b.name)
      })
  })

  /**
   * 汇总（只统计有结果的项目）：
   * total = 有 footprint 或 summary 的行；analyzed = 做过详细体检的行；
   * affected = 其中存在超阈值大文件的行；gitBytes 按公共对象库去重（见 summarizeBatchRows）。
   */
  const summary = computed(() => summarizeBatchRows(displayRows.value))

  /** 是否有可展示的结果（含缓存恢复） */
  const hasResult = computed(() => displayRows.value.length > 0)

  /** 加载跨会话缓存（只读一次；项目过滤交给 displayRows，避免项目列表尚未加载时把缓存清空） */
  async function loadCache(): Promise<void> {
    if (cacheLoaded) return
    cacheLoaded = true
    try {
      const cache = await manager.storage.repoCleanBatchCache.loadOrDefault()
      if (!cache.scannedAt || cache.rows.length === 0) return
      // 已有更新的一轮结果（例如用户先点了单项目体检）时不要覆盖
      if (running.value || rows.value.length > 0) return
      // 旧缓存只有 summary；新缓存可能有 footprint 或两者都有。缺数据的脏行直接跳过。
      const restored = cache.rows
        .filter((row) => !!row.summary || !!row.footprint)
        .map((row) => {
          const objectCount = row.footprint?.objectCount ?? row.summary?.objectCount ?? 0
          return {
            projectId: row.projectId,
            name: row.name,
            path: row.path,
            status: (objectCount === 0 ? "empty" : "ok") as RepoBatchScanStatus,
            // 旧缓存没有逐行阈值字段：回退到 cache 顶层（那一轮只有一个口径）
            summary: row.summary
              ? { ...row.summary, thresholdMb: row.summary.thresholdMb ?? cache.thresholdMb }
              : undefined,
            footprint: row.footprint,
            commonDir: row.commonDir,
          }
        })
      rows.value = restored
      cachedAt.value = cache.scannedAt
      cacheRestored.value = true
    } catch (e: unknown) {
      // 缓存只是「上次结果」，读失败不该影响本次使用
      console.warn("[gitPush] 全部项目体检：加载缓存失败", getErrorMessage(e))
    }
  }
  void loadCache()

  /** 写缓存：只存有数据的行（失败/取消是一次性状态，不固化）；至少一行成功才覆盖旧缓存 */
  async function saveCache(): Promise<void> {
    const persisted = displayRows.value
      .filter((row) => !!row.summary || !!row.footprint)
      .map((row) => ({
        projectId: row.projectId,
        name: row.name,
        path: row.path,
        ...(row.summary ? { summary: row.summary } : {}),
        ...(row.footprint ? { footprint: row.footprint } : {}),
        ...(row.commonDir ? { commonDir: row.commonDir } : {}),
      }))
    if (persisted.length === 0) return
    try {
      await manager.storage.repoCleanBatchCache.save({
        scannedAt: cachedAt.value || new Date().toISOString(),
        // 顶层阈值只服务旧缓存兼容；真实口径已逐行存在 summary.thresholdMb
        thresholdMb: thresholdMb.value,
        rows: persisted,
      })
    } catch (e: unknown) {
      console.warn("[gitPush] 全部项目体检：保存缓存失败", getErrorMessage(e))
    }
  }

  /**
   * 跑一轮全部项目体检。
   *
   * - quick：每仓只读一条 count-objects，按 .git 占用排行；同一路径上一轮的详情摘要与明细保留，
   *   避免「快筛一下」把之前深度体检的结果清掉（阈值口径由 stale 提示）。
   * - deep：原有完整扫描，产出超阈值统计与 Top 明细；同一路径上一轮的快筛占用保留，供排序与展示。
   *
   * 单项目失败不中断整轮；取消时在飞项目标 canceled，半轮不写缓存。
   */
  async function runAll(scanMode: RepoBatchScanMode): Promise<void> {
    if (running.value) return
    mode.value = scanMode
    running.value = true
    controller = new AbortController()
    const signal = controller.signal
    const threshold = thresholdMb.value
    // 开始即快照：体检期间增删项目不影响本轮行数与下标
    const snapshot = projects.value.slice()
    // 上一轮数据（按项目 id）：完成每一项时决定是否沿用，路径变了就不沿用
    const previous = new Map(rows.value.map((row) => [row.projectId, row]))
    rows.value = snapshot.map((project) => rowOf(project, resolveValidPath(project), "pending"))
    progress.value = { done: 0, total: snapshot.length }

    const concurrency = scanMode === "quick" ? QUICK_SCAN_CONCURRENCY : BATCH_SCAN_CONCURRENCY
    const results: RepoBatchScanRow[] = new Array(snapshot.length)
    /** 本轮每行在扫描开始前捕获的版本，完成后才登记，避免扫描期间的变化被吞掉 */
    const signatures: Record<string, string> = {}
    // 同一公共对象库只测一次：worktree/共享克隆的 count-objects 返回同一份 pack，
    // 逐项目重复测量既浪费命令，也会让排行与合计重复计数。
    const footprintByStore = new Map<string, Promise<RepoFootprint>>()
    try {
      await poolProcess(snapshot, concurrency, async (project, index) => {
        // 多设备兼容：按本机实际存在的路径扫描（主路径 → localPaths），避免公司电脑路径在本机 ENOENT
        const repoPath = resolveValidPath(project)
        if (signal.aborted) {
          results[index] = rowOf(project, repoPath, "canceled")
          progress.value.done++
          rows.value[index] = results[index]
          return
        }
        rows.value[index] = rowOf(project, repoPath, "scanning")
        const inputSignature = scanInputSignature(project.id)
        const prior = previous.get(project.id)
        // 路径变了就不能沿用上一轮数据（同一项目可能被改过路径/换了备选路径）
        const keepPrior = prior && prior.path === repoPath ? prior : undefined
        try {
          if (scanMode === "quick") {
            // 解析对象库失败（路径异常等）只降级为「按项目去重」，不因此让整行失败
            const commonDir = await manager.getGitCommonDir(repoPath, signal).catch((e: unknown) => {
              if (signal.aborted) throw e
              return ""
            })
            const storeKey = commonDir || `project:${project.id}`
            let pending = footprintByStore.get(storeKey)
            if (!pending) {
              pending = manager.measureRepoFootprint(repoPath, signal)
              footprintByStore.set(storeKey, pending)
            }
            const footprint = await pending
            results[index] = {
              ...rowOf(project, repoPath, footprint.objectCount === 0 ? "empty" : "ok"),
              footprint,
              commonDir: commonDir || undefined,
              summary: keepPrior?.summary,
              result: keepPrior?.result,
            }
            signatures[project.id] = inputSignature
          } else {
            const result = await manager.scanRepoObjects(repoPath, threshold, undefined, signal)
            results[index] = {
              ...rowOf(project, repoPath, result.objectCount === 0 ? "empty" : "ok"),
              summary: toSummary(result, threshold),
              result,
              footprint: keepPrior?.footprint,
              commonDir: keepPrior?.commonDir,
            }
            signatures[project.id] = inputSignature
          }
        } catch (e: unknown) {
          const canceled = signal.aborted || (e instanceof Error && e.message === "操作已取消")
          results[index] = {
            ...rowOf(project, repoPath, canceled ? "canceled" : "error"),
            error: canceled ? undefined : getErrorMessage(e) || String(e),
          }
          delete signatures[project.id]
        } finally {
          progress.value.done++
          rows.value[index] = results[index]
        }
      })
      rows.value = results.filter((row): row is RepoBatchScanRow => !!row)
      const nextSignatures = {
        ...rowSignatures.value,
        ...signatures,
      }
      for (const project of snapshot) {
        if (!(project.id in signatures)) delete nextSignatures[project.id]
      }
      rowSignatures.value = nextSignatures
      // 取消过的轮次是「半轮」：已完成行的明细可以留下供下钻，但绝不刷新缓存，
      // 否则下一会话会把「3/20 个项目」当成上次完整体检。
      if (!signal.aborted) {
        cachedAt.value = new Date().toISOString()
        cacheRestored.value = false
        await saveCache()
      }
    } catch (e: unknown) {
      // 兜底：poolProcess 本身抛错时不能让未完成的行永远停在 scanning
      const message = getErrorMessage(e) || String(e)
      for (let i = 0; i < snapshot.length; i++) {
        if (!results[i]) results[i] = { ...rowOf(snapshot[i], resolveValidPath(snapshot[i]), "error"), error: message }
      }
      rows.value = results.filter((row): row is RepoBatchScanRow => !!row)
    } finally {
      running.value = false
      controller = null
      flushIdleWaiters()
    }
  }

  /** 取消进行中的批量体检（在飞子进程被 kill，排队项直接标 canceled） */
  function cancel(): void {
    controller?.abort()
  }

  /**
   * 记录单项目体检结果（下钻后重扫 / 单项目体检完成时调用）。
   * 让「全部项目」排行与本轮单项目结果保持一致，而不是等下一次全量；
   * 同一路径时保留快筛占用，排序口径不会因为做完详情而突变。
   */
  function recordResult(
    project: Pick<GitProject, "id" | "name" | "path">,
    result: RepoScanResult,
    inputSignature = scanInputSignature(project.id),
  ): void {
    // 与 runAll 同口径：行里存本机实际扫描路径，路径不同就不沿用上一轮占用
    const repoPath = resolveValidPath(project)
    const index = rows.value.findIndex((row) => row.projectId === project.id)
    const prior = index >= 0 ? rows.value[index] : undefined
    const samePath = !!prior && prior.path === repoPath
    const next: RepoBatchScanRow = {
      ...rowOf(project, repoPath, result.objectCount === 0 ? "empty" : "ok"),
      summary: toSummary(result, thresholdMb.value),
      result,
      footprint: samePath ? prior.footprint : undefined,
      commonDir: samePath ? prior.commonDir : undefined,
    }
    if (index >= 0) rows.value[index] = next
    else rows.value = [...rows.value, next]
    rowSignatures.value = {
      ...rowSignatures.value,
      [project.id]: inputSignature,
    }
    cachedAt.value = new Date().toISOString()
    void saveCache()
  }

  // 组件卸载（切走视图）时取消：批量扫描可能连跑数分钟，不能让它在后台空转
  onUnmounted(cancel)

  return {
    /** 已过滤 + 排序的展示行（含 result 明细） */
    rows: displayRows,
    running,
    /** 最近一次/正在跑的扫描模式（quick | deep） */
    mode,
    progress,
    stale,
    summary,
    hasResult,
    /** 本轮/缓存的完成时间（ISO；界面上显示「上次扫描」时效） */
    cachedAt,
    runAll,
    cancel,
    /** 等待当前轮次收敛（取消后用于「先停批量，再启动单项目扫描」） */
    whenIdle,
    recordResult,
  }
}
