// 「需同步」视图的检查编排：阶段进度 + 本地→远程串行 + 可取消 + 按远程状态补查单分支 fetch
//
// 背景（两次事故后固化，勿回退）：
//   ① 进入视图的 await 链里绝不做全量 fetch —— fetch 是网络往返，N 个项目串下来
//      会把「切视图」变成分钟级等待；
//   ② 不得复用 useBatchProgress.runBatch —— 它的全局串行锁会把后续视图切换全部堵住；
//   ③ 本地状态补载与远程检查必须**串行**：本地池真正结束（不是渲染预算到期）后才开网络。
//   ④ 远程检查按 (项目, 远程) 记录新鲜度与失败冷却，只排队过期远程；网络并发由 RemoteOps
//      的全局信号量（6）封顶；被同项目手动刷新抢占的后台任务记 skipped 而非失败。
//
// 本 composable 只负责编排，不直接发 git 命令：
//   本地补载由调用方注入（ensureSmartViewData），远程取消时通过 stopLocal 通知调用方作废本地池；
//   网络检查走 scheduler.refreshRemote（单飞 / 新鲜度 / 迟到结果丢弃仍由调度器唯一权威）。
import type { Ref } from "vue"
import type { ProjectQueryScheduler } from "../types/queryScheduler"
import type { PlatformKey } from "../types/meta"
import type { GitProject } from "../types/storage"
import type { NeedsSyncProgressView } from "../types/syncProgress"
import { reactive } from "vue"
import { TimerRegistry } from "@/utils/timerRegistry"
import { REMOTE_CHECK_FAILURE_BACKOFF_MS, REMOTE_CHECK_FRESH_MS } from "../types/queryScheduler"
import { createNeedsSyncProgress, isNeedsSyncActivePhase } from "../types/syncProgress"
import { poolProcess } from "../utils/runtime"
import { getProjectRemoteNames } from "../utils/platform"
import { ALL_REMOTE_CHECK_PLATFORMS } from "../types/remoteCheckPlatforms"

/**
 * 同时在飞的项目任务上限。
 *
 * 实际网络并发由 RemoteOps 的全局共享信号量（6 个槽位）封顶；这里放大项目层并发，
 * 是为了避免一个慢远程占住整个项目任务期间，其他项目连排队都进不来。
 */
const NEEDS_SYNC_FETCH_CONCURRENCY = 12

/**
 * 单项目 fetch 超时（ms）。
 *
 * 用户手动 Fetch 可以等（网络慢是预期）；但后台检测遇到不可达远程（失效地址/防火墙）
 * 用默认 240s 会对每个项目挂满 4 分钟。20s 足够正常网络完成一次 fetch。
 */
const NEEDS_SYNC_FETCH_TIMEOUT_MS = 20000

/**
 * 本轮时间预算（ms）。
 *
 * 到点中止在飞 fetch，未开始的项目计入 skipped：不可达远程不会让整轮无限拖长，
 * 空态会提示「达到本轮时间上限」。
 */
const NEEDS_SYNC_ROUND_BUDGET_MS = 60000

/** 完成/中止后汇总的展示时长（ms），到时自动收起，避免常驻占位 */
const NEEDS_SYNC_DONE_VISIBLE_MS = 3000

/** 本地补载回调（由调用方在真实池结束时触发，而非渲染预算到期） */
export interface NeedsSyncLocalHooks {
  /** 每个项目结束（含失败）时调用 */
  onProgress?: (done: number, total: number) => void
  /** 本地补载池**真正结束**时调用（缓存全命中时立即调用） */
  onSettled?: () => void
}

/** 依赖注入（测试可替换 loadLocal / 时钟 / 预算） */
export interface NeedsSyncCheckDeps {
  projects: Ref<GitProject[]>
  scheduler: ProjectQueryScheduler
  /** git 全局暂停中（暂停期间不发起任何检查） */
  isPaused: () => boolean
  /** 是否包含归档项目（false 时跳过 archived） */
  showArchived: () => boolean
  /** 只检查这些平台的后台远程（缺省 = 全部平台；空数组同样按全部处理） */
  enabledPlatforms?: () => readonly PlatformKey[]
  /** 本地状态补载（调用方注入 ensureSmartViewData 等；只在 budget 内 await） */
  loadLocal: (list: GitProject[], hooks: NeedsSyncLocalHooks) => Promise<void>
  /**
   * 停掉本地补载（取消 / 切视图 / 重排 / 卸载时调用）。
   *
   * 必须由调用方提供：本 composable 只持有远程的 AbortController，无法直接中断
   * 调用方自己的本地查询池。缺了它，点「停止检查」或切走时本地 git 会继续跑到整池结束。
   */
  stopLocal?: () => void
  /** 远程检查并发（默认 4；测试可调小） */
  concurrency?: number
  /** 新鲜度窗口（默认 REMOTE_CHECK_FRESH_MS） */
  ttlMs?: number
  /** 失败冷却窗口（默认 REMOTE_CHECK_FAILURE_BACKOFF_MS；窗口内后台不再重试失败项目） */
  failureBackoffMs?: number
  /** 本轮时间预算（默认 60s） */
  budgetMs?: number
  /** 汇总展示时长（默认 3s） */
  doneVisibleMs?: number
  /** 单项目 fetch 超时（默认 20s） */
  fetchTimeoutMs?: number
  /** 时钟（默认 Date.now；测试可注入） */
  now?: () => number
}

export function useNeedsSyncCheck(deps: NeedsSyncCheckDeps) {
  const concurrency = deps.concurrency ?? NEEDS_SYNC_FETCH_CONCURRENCY
  const ttlMs = deps.ttlMs ?? REMOTE_CHECK_FRESH_MS
  const failureBackoffMs = deps.failureBackoffMs ?? REMOTE_CHECK_FAILURE_BACKOFF_MS
  const budgetMs = deps.budgetMs ?? NEEDS_SYNC_ROUND_BUDGET_MS
  const doneVisibleMs = deps.doneVisibleMs ?? NEEDS_SYNC_DONE_VISIBLE_MS
  const fetchTimeoutMs = deps.fetchTimeoutMs ?? NEEDS_SYNC_FETCH_TIMEOUT_MS
  const now = deps.now ?? (() => Date.now())

  const progress = reactive<NeedsSyncProgressView>(createNeedsSyncProgress())
  const timers = new TimerRegistry()

  /** 运行代数：取消/重新开始即递增，旧链路的回调一律按代数丢弃 */
  let token = 0
  /** 当前轮的开始时间（用于已用时；0 = 未开始） */
  let startedAt = 0
  /** 当前轮的取消控制器（fetch 子进程随 abort 被杀） */
  let controller: AbortController | null = null
  /** 本轮的项目集合签名（id 列表 + 归档开关）：重复 start 时判断是否仍是同一轮 */
  let activeSignature = ""
  /** 本轮本地阶段的 completion promise：幂等 start 直接复用它，不重排 */
  let activePromise: Promise<void> | null = null

  /**
   * 当前项目集合签名。
   *
   * 只比 id + 归档开关：远程地址/路径变化不改变签名，那类改动必须走 restart()
   * （调用方已 clearProject，新鲜度与失败冷却都清空了）。
   */
  function roundSignature(): string {
    return `${deps.projects.value.map((p) => p.id).join("|")}#${deps.showArchived() ? 1 : 0}`
  }

  function isActivePhase(): boolean {
    return isNeedsSyncActivePhase(progress.phase)
  }

  /** 恢复初始视图（保留 lastCheckedAt：空态需要区分「查过」与「从未查过」） */
  function resetToIdle(): void {
    progress.phase = "idle"
    progress.local = {
      done: 0,
      total: 0,
    }
    progress.remote = {
      done: 0,
      total: 0,
      failed: 0,
      skipped: 0,
    }
    progress.elapsedMs = 0
    progress.budgetExceeded = false
  }

  function clearRoundTimers(): void {
    timers.clearAll()
  }

  /**
   * 完成/中止后的汇总：保留计数供 UI 展示，短暂停留后自动收起。
   *
   * `lastCheckedAt` 只在一轮**完整且可信**时推进：预算中止、有跳过、有失败都意味着
   * 结果不完整，空态不能据此宣称「所有项目均已最新」。否则 3 秒后 resetToIdle
   * 清掉 budgetExceeded/skipped，用户只会看到一句错误的「全部最新」。
   */
  function finish(phase: "done" | "canceled"): void {
    clearRoundTimers()
    progress.phase = phase
    progress.elapsedMs = startedAt > 0 ? now() - startedAt : 0
    if (
      phase === "done"
      && !progress.budgetExceeded
      && progress.remote.skipped === 0
      && progress.remote.failed === 0
    ) {
      progress.lastCheckedAt = now()
    }
    timers.setTimeout(() => {
      if (progress.phase === phase) resetToIdle()
    }, doneVisibleMs)
  }

  /** 计算本轮需要检查的项目（快照 + 跳过新鲜/归档） */
  function buildRemoteQueue(force: boolean): GitProject[] {
    const includeArchived = deps.showArchived()
    const enabledRequested = deps.enabledPlatforms?.()
    const enabled = new Set<PlatformKey>(
      enabledRequested && enabledRequested.length > 0 ? enabledRequested : ALL_REMOTE_CHECK_PLATFORMS,
    )
    return deps.projects.value.filter((p) => {
      if (!includeArchived && p.archived) return false
      const configured = getProjectRemoteNames(p)
      if (configured.length === 0) {
        // 无远程项目沿用项目级新鲜度（不发网络；仅首次标记已检查）
        return force || !deps.scheduler.isFresh(p.id, "remoteRefresh", ttlMs)
      }
      const enabledRemotes = configured.filter((r) => enabled.has(r.key))
      if (enabledRemotes.length === 0) return false
      if (force) return true
      return enabledRemotes.some((r) => !deps.scheduler.isRemoteFresh(p.id, r.name, ttlMs))
    })
  }

  /** 远程阶段：项目任务并发排队，项目内远程经全局信号量并行 fetch（单分支、短超时、可中止） */
  async function runRemote(runToken: number, force: boolean): Promise<void> {
    if (token !== runToken) return
    // 捕获本轮 signal：controller 变量会被下一轮替换，闭包里必须用本轮的那个
    const signal = controller?.signal
    const queue = buildRemoteQueue(force)
    progress.remote = {
      done: 0,
      total: queue.length,
      failed: 0,
      skipped: 0,
    }
    if (queue.length === 0) {
      // 全部新鲜：不发任何网络请求，也不显示进度条（空态直接给出「均已最新」）
      progress.lastCheckedAt = now()
      progress.elapsedMs = startedAt > 0 ? now() - startedAt : 0
      clearRoundTimers()
      resetToIdle()
      return
    }

    progress.phase = "remote"
    timers.setTimeout(() => {
      if (token !== runToken || !isActivePhase()) return
      progress.budgetExceeded = true
      controller?.abort()
    }, budgetMs)

    await poolProcess(queue, concurrency, async (project) => {
      if (token !== runToken) return
      // 预算到点 / 取消：不再派发新的 fetch，计入 skipped
      if (signal?.aborted) {
        progress.remote.skipped++
        progress.remote.done++
        return
      }
      // 只排队仍需检查的远程：成功且未过期的（按项目级新鲜度已过滤）跳过；失败冷却中的远程
      // 单独剔出，不 spawn、也不阻塞同项目其他健康远程，但项目仍按「没查全」计 failed。
      const enabledRequested = deps.enabledPlatforms?.()
      const enabled = new Set<PlatformKey>(
        enabledRequested && enabledRequested.length > 0 ? enabledRequested : ALL_REMOTE_CHECK_PLATFORMS,
      )
      const allConfigured = getProjectRemoteNames(project)
      const configuredNames = allConfigured.filter((r) => enabled.has(r.key)).map((r) => r.name)
      let requested: string[] | undefined
      let coolingCount = 0
      if (allConfigured.length > 0 && configuredNames.length === 0) {
        // 项目只配置了未勾选的平台：本轮不检查（force 也不越过平台白名单）
        progress.remote.done++
        return
      }
      if (configuredNames.length > 0) {
        const stale = force
          ? configuredNames
          : configuredNames.filter((name) => !deps.scheduler.isRemoteFresh(project.id, name, ttlMs))
        if (stale.length === 0) {
          progress.remote.done++
          return
        }
        const cooling = force
          ? []
          : stale.filter((name) => deps.scheduler.isRemoteCheckCoolingDown(project.id, failureBackoffMs, name))
        coolingCount = cooling.length
        requested = stale.filter((name) => !cooling.includes(name))
        if (requested.length === 0) {
          // 该项目的待查远程全在失败冷却窗口内：不 spawn git，但仍如实计为没查成
          progress.remote.failed++
          progress.remote.done++
          return
        }
      } else if (!force && deps.scheduler.isRemoteCheckCoolingDown(project.id, failureBackoffMs)) {
        // 无远程项目仍需尊重项目级冷却（兼容旧状态与首次探测失败）
        progress.remote.failed++
        progress.remote.done++
        return
      }
      try {
        const outcome = await deps.scheduler.refreshRemote(project.id, {
          timeoutMs: fetchTimeoutMs,
          // 后台扫描不逐项目重探远程配置：已有远程名时 `git remote -v` 纯属多余进程
          skipRemoteDetection: true,
          // 后台检查模式：逐个远程只 fetch 当前分支，不做拉取短路。
          // 单分支 + 短路会让低优先级平台（如 github）在 gitee 已最新时被完全跳过，
          // 多远程项目因此漏掉 behind；这里把完整性交给一次统一的 loadPushStatus。
          branchOnly: true,
          signal,
          ...(requested ? { remotes: requested } : {}),
        })
        if (token !== runToken) return
        if (outcome?.superseded) {
          // 被同项目的手动刷新抢占：跳过不是失败，状态交给手动刷新写
          progress.remote.skipped++
          return
        }
        const attemptFailures = outcome?.failures ?? 0
        const outcomes = outcome?.remoteOutcomes
        // 逐远程结果存在时，新鲜度/冷却已由调度器刷新管线按远程落库（唯一权威）；
        // 仅旧式无明细结果在这里回退到项目级清理/标记，避免双份写入。
        if (!outcomes?.length) {
          if (attemptFailures > 0) deps.scheduler.markRemoteCheckFailed(project.id)
          else deps.scheduler.clearRemoteCheckFailure(project.id)
        }
        // 失败计数只取真实 failures：unknown 是 detached / 首次推送尚无远端分支，
        // 不是检查失败，不能计入「N 个检查失败」。
        // 同一项目还有冷却中的远程时，本轮同样不算查全（failed 按项目计一次）。
        if (attemptFailures > 0 || coolingCount > 0) {
          progress.remote.failed++
        }
      } catch {
        if (token !== runToken) return
        if (signal?.aborted) progress.remote.skipped++
        else {
          if (requested?.length) {
            for (const name of requested) deps.scheduler.markRemoteCheckFailed(project.id, name)
          } else {
            deps.scheduler.markRemoteCheckFailed(project.id)
          }
          progress.remote.failed++
        }
      } finally {
        if (token === runToken) progress.remote.done++
      }
    })

    if (token !== runToken) return
    finish("done")
  }

  /**
   * 开始一轮检查。
   *
   * **幂等**：同一项目集的一轮还在跑（preparing/local/remote）时，重复调用直接复用当前轮，
   * 不 cancel、不重置进度、不重新派发 —— 切视图回来、多个入口叠加触发都属于这种情况，
   * 旧实现在这里先 cancel 再重排，正是「每次切回都重新加载一遍」的直接原因。
   * 项目集合或归档开关变化时签名不同，仍会取消旧轮并按新集合重排。
   *
   * @returns 本地阶段结束（渲染预算到期或缓存全命中）即 resolve；远程检查继续在后台跑。
   */
  function start(opts?: { force?: boolean, restart?: boolean }): Promise<void> {
    if (!opts?.restart && !opts?.force && isActivePhase() && activePromise && roundSignature() === activeSignature) {
      return activePromise
    }
    cancel({ silent: true })
    // 暂停中不发起任何检查（恢复暂停时由调用方重新 start）
    if (deps.isPaused()) return Promise.resolve()
    const runToken = ++token
    const force = opts?.force ?? false
    startedAt = now()
    controller = new AbortController()
    activeSignature = roundSignature()

    resetToIdle()
    progress.phase = "preparing"
    // 本地池与远程队列同口径：隐藏归档项目不需要 ahead/behind，也不放在进度分母里
    const includeArchived = deps.showArchived()
    const list = deps.projects.value.filter((p) => includeArchived || !p.archived)
    progress.local = {
      done: 0,
      total: list.length,
    }

    timers.setInterval(() => {
      if (token !== runToken || !isActivePhase()) return
      progress.elapsedMs = now() - startedAt
    }, 1000)

    let resolveLocal: () => void = () => {}
    const localSettled = new Promise<void>((resolve) => {
      resolveLocal = resolve
    })
    let remoteStarted = false
    const startRemote = (): void => {
      if (remoteStarted || token !== runToken) return
      remoteStarted = true
      void runRemote(runToken, force)
    }

    // 同步发起本地补载：让调用方拿到 hooks 后即可观察进度，也避免多压一个微任务。
    // 同步抛错（路径失效等）按「本地补载失败」处理，不阻断后续兜底启动远程。
    let localTask: Promise<void>
    try {
      localTask = Promise.resolve(deps.loadLocal(list, {
        onProgress: (done, total) => {
          if (token !== runToken) return
          progress.phase = "local"
          progress.local.done = done
          progress.local.total = total
        },
        onSettled: startRemote,
      }))
    } catch {
      localTask = Promise.resolve()
      // 同步抛错（路径失效等）：没有本地池可等，直接按失败兜底启动远程
      startRemote()
    }

    // ⚠️ 不在这里按「localTask resolve」启动远程：loadLocal 的约定是预算到期即可 resolve
    //    （不能把切视图阻塞到整池跑完），此时本地池往往仍在跑。真正的起点只有 onSettled；
    //    只有 loadLocal 失败（永远等不到 onSettled）才兜底启动，否则本地/远程会并发。
    void localTask
      .catch(() => {
        if (token === runToken) startRemote()
      })
      .finally(resolveLocal)

    activePromise = localSettled
    return localSettled
  }

  /**
   * 强制重排当前轮：取消旧的、按当前项目集重新开始。
   *
   * 用于「id 集合没变但项目状态已变」的场景（编辑远程 / 导入配置后已 clearProject），
   * 这类变化不会体现在签名里，走幂等 start 会被误吞。
   */
  function restart(): Promise<void> {
    return start({ restart: true })
  }

  /**
   * 取消当前轮。
   *
   * @param opts.silent true 用于「不需要展示中止汇总」的中止：暂停、面板不可见、项目集合变化、
   *   restart 重排；false 用于用户点「停止检查」（保留计数，展示剩余未检查数）。
   *
   * 视图切换（列表子视图 / 顶层视图）不再调用本方法：一轮检查有 60s 预算，
   * 让它在面板可见期间跑完，比「切走中止、切回重排」更省（见 start 的幂等说明）。
   */
  function cancel(opts?: { silent?: boolean }): void {
    if (!isActivePhase()) {
      // 已完成/已取消但汇总还在展示：切视图时也应立即收起
      if (opts?.silent && (progress.phase === "done" || progress.phase === "canceled")) {
        clearRoundTimers()
        resetToIdle()
      }
      return
    }
    token++
    controller?.abort()
    controller = null
    // 通知调用方作废本地查询池：本 composable 只握有远程 AbortController，
    // 不通知的话「停止检查 / 切视图」期间本地 git 仍会跑到整池结束。
    deps.stopLocal?.()
    if (opts?.silent) {
      clearRoundTimers()
      resetToIdle()
      return
    }
    finish("canceled")
  }

  /** 面板卸载：中止在飞 fetch 并清理计时器 */
  function dispose(): void {
    cancel({ silent: true })
    timers.clearAll()
  }

  return {
    progress,
    start,
    restart,
    cancel,
    dispose,
  }
}
