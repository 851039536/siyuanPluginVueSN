/**
 * 操作日志 - 会话服务
 *
 * 内存是页面的查询源，磁盘写入串行在后台执行。任何记录都不会等待 IO 或抛出；
 * 页面通过订阅刷新，通过健康状态看到未保存与损坏情况。
 */
import type {
  OperationLogClearResult,
  OperationLogEntry,
  OperationLogHealth,
  OperationLogOutcome,
  OperationLogQuery,
  OperationLogQueryResult,
  OperationLogSpec,
} from "./types"
import type {
  LoadedSegment,
  NdjsonOperationLogStore,
  SegmentLoadResult,
} from "./segmentStore"
import { buildOperationLogEntry, describeOperationError } from "./sanitize"
import { queryOperationLog } from "./query"

export const MAX_UNSAVED_RECORDS = 500

export interface OperationLogServiceOptions {
  enabled: boolean
  loadStore: () => Promise<NdjsonOperationLogStore>
  now?: () => number
  makeId?: () => string
  /** 失败重试的基础间隔；上限 30 秒。 */
  retryBaseMs?: number
}

export interface OperationLogStoredEntry {
  entry: OperationLogEntry
  segment: string | null
  persisted: boolean
  generation: number
}

export interface OperationLogReport extends OperationLogSpec {
  outcome: OperationLogOutcome
  durationMs?: number
  error?: unknown
}

let idCounter = 0

function defaultMakeId(): string {
  idCounter += 1
  return `${Date.now().toString(36)}-${idCounter.toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export class OperationLogService {
  private readonly now: () => number
  private readonly makeId: () => string
  private readonly retryBaseMs: number
  private store: NdjsonOperationLogStore | null = null
  private storeTried = false
  private state: "loading" | "ready" | "unavailable" | "disabled"
  private entries: OperationLogStoredEntry[] = []
  private outbox: OperationLogStoredEntry[] = []
  private listeners = new Set<() => void>()
  private chain: Promise<void> = Promise.resolve()
  private readyPromise: Promise<void>
  private flushQueued = false
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private retryAttempt = 0
  private dropped = 0
  private corruptLines = 0
  private storageError: string | null = null
  private generation = 0
  private clearInFlight = 0
  private destroyed = false

  constructor(private readonly options: OperationLogServiceOptions) {
    this.now = options.now || (() => Date.now())
    this.makeId = options.makeId || defaultMakeId
    this.retryBaseMs = options.retryBaseMs ?? 1000
    this.state = options.enabled ? "loading" : "disabled"
    this.readyPromise = options.enabled ? this.initialize() : Promise.resolve()
  }

  private notify(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener()
      } catch (error) {
        console.error("[operationLog] 订阅回调失败:", error)
      }
    }
  }

  private safeDescribe(error: unknown): string {
    try {
      return describeOperationError(error)
    } catch {
      return "操作未完成"
    }
  }

  private async initialize(): Promise<void> {
    if (!this.options.enabled) return
    try {
      const store = await this.options.loadStore()
      const loaded = await store.load()
      this.store = store
      this.storeTried = true
      this.absorbLoaded(loaded)
      this.state = "ready"
      this.storageError = null
      this.notify()
    } catch (error) {
      this.storeTried = true
      this.state = "unavailable"
      this.storageError = this.safeDescribe(error) || "日志存储不可用"
      this.notify()
    }
  }

  private absorbLoaded(loaded: SegmentLoadResult): void {
    const existingIds = new Set(this.entries.map(item => item.entry.id))
    const restored: OperationLogStoredEntry[] = []
    for (const segment of loaded.segments as LoadedSegment[]) {
      for (const entry of segment.entries) {
        if (existingIds.has(entry.id)) continue
        restored.push({
          entry,
          segment: segment.name,
          persisted: true,
          generation: this.generation,
        })
      }
    }
    this.entries = [...restored, ...this.entries]
    this.corruptLines = loaded.corruptLines
  }

  private async attemptStoreLoad(): Promise<NdjsonOperationLogStore | null> {
    if (this.store) return this.store
    if (this.storeTried && this.state === "ready") return this.store
    this.storeTried = true
    try {
      const store = await this.options.loadStore()
      if (!this.store) this.store = store
      if (this.state === "unavailable") {
        this.state = "ready"
        this.storageError = null
      }
      return this.store
    } catch (error) {
      this.state = "unavailable"
      this.storageError = this.safeDescribe(error)
      return null
    }
  }

  private enqueue(task: () => Promise<void>): void {
    this.chain = this.chain.then(task, task).catch((error) => {
      console.error("[operationLog] 后台任务失败:", error)
    })
  }

  private scheduleFlush(): void {
    if (!this.options.enabled || this.flushQueued) return
    if (this.destroyed && !this.outbox.length) return
    this.flushQueued = true
    const maxGeneration = this.generation
    this.enqueue(async () => {
      this.flushQueued = false
      await this.flushOutbox(maxGeneration)
      if (!this.destroyed && !this.storageError && this.outbox.length) this.scheduleFlush()
    })
  }

  private scheduleRetry(): void {
    if (this.destroyed || this.retryTimer || !this.outbox.length) return
    const delay = Math.min(30000, Math.max(0, this.retryBaseMs) * (2 ** this.retryAttempt))
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      this.retryAttempt = Math.min(this.retryAttempt + 1, 5)
      this.scheduleFlush()
    }, delay)
    if (this.retryTimer && typeof (this.retryTimer as any).unref === "function") {
      (this.retryTimer as any).unref()
    }
  }

  private clearRetryTimer(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer)
      this.retryTimer = null
    }
  }

  private async flushOutbox(maxGeneration = this.generation): Promise<void> {
    if (this.state === "loading") await this.readyPromise
    if (!this.outbox.length || this.outbox[0].generation > maxGeneration) return
    const store = await this.attemptStoreLoad()
    if (!store) {
      this.storageError = this.storageError || "日志存储不可用"
      this.scheduleRetry()
      this.notify()
      return
    }
    this.clearRetryTimer()
    while (this.outbox.length && this.outbox[0].generation <= maxGeneration) {
      // 先摘出待写项再等待 IO：写入期间的新记录不能把正在写的这一项挤出队列。
      const item = this.outbox.shift()!
      try {
        const result = await store.append(item.entry)
        item.persisted = true
        item.segment = result.segment || null
        if (result.removed.length) this.dropEntriesInSegments(result.removed)
        this.state = "ready"
        this.storageError = null
        this.retryAttempt = 0
        if (result.removed.length) this.notify()
      } catch (error) {
        this.outbox.unshift(item)
        this.storageError = this.safeDescribe(error)
        this.scheduleRetry()
        this.notify()
        return
      }
    }
    this.notify()
  }

  private dropEntriesInSegments(names: readonly string[]): void {
    if (!names.length) return
    const removed = new Set(names)
    this.entries = this.entries.filter(item => !(item.segment && removed.has(item.segment)))
  }

  /** 接受一条已完成操作的记录。调用方不等待写入，且这里不抛出异常。 */
  record(report: OperationLogReport): OperationLogEntry | null {
    if (!this.options.enabled || this.destroyed) return null
    try {
      const entry = buildOperationLogEntry(report, {
        id: this.makeId(),
        at: this.now(),
        outcome: report.outcome,
        durationMs: report.durationMs,
        error: report.error === undefined ? undefined : this.safeDescribe(report.error),
      })
      const item: OperationLogStoredEntry = {
        entry,
        segment: null,
        persisted: false,
        generation: this.generation,
      }
      this.entries.push(item)
      this.outbox.push(item)
      while (this.outbox.length > MAX_UNSAVED_RECORDS) {
        const dropped = this.outbox.shift()
        if (dropped) {
          dropped.persisted = false
          this.dropped += 1
          this.entries = this.entries.filter(existing => existing !== dropped)
        }
      }
      this.notify()
      this.scheduleFlush()
      return entry
    } catch (error) {
      console.error("[operationLog] 记录失败（已忽略）:", error)
      return null
    }
  }

  async query(query: OperationLogQuery = {}): Promise<OperationLogQueryResult> {
    if (this.state === "loading") await this.readyPromise
    return queryOperationLog(this.entries.map(item => item.entry), query)
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getHealth(): OperationLogHealth {
    return {
      enabled: this.options.enabled,
      state: this.state,
      retained: this.entries.length,
      unsaved: this.outbox.length,
      dropped: this.dropped,
      corruptLines: this.corruptLines,
      storageError: this.storageError,
    }
  }

  /** 等待当前初始化完成；存储不可用时也会正常结束。 */
  whenReady(): Promise<void> {
    return this.readyPromise
  }

  /**
   * 清空日志。generation 在调用时即递增，使清理过程中新产生的记录与旧记录分离；
   * 若旧记录尚未成功落盘，则拒绝清理，避免丢失未保存的操作。
   */
  clear(spec: OperationLogSpec): Promise<OperationLogClearResult> {
    if (!this.options.enabled) {
      return Promise.resolve({ ok: false, removed: 0, error: "操作日志未启用" })
    }
    this.generation += 1
    const clearGeneration = this.generation
    this.clearInFlight += 1
    let resolveResult: (value: OperationLogClearResult) => void = () => {}
    const result = new Promise<OperationLogClearResult>((resolve) => {
      resolveResult = resolve
    })
    this.enqueue(async () => {
      try {
        if (this.state === "loading") await this.readyPromise
        const store = await this.attemptStoreLoad()
        if (!store) {
          resolveResult({ ok: false, removed: 0, error: this.storageError || "日志存储不可用" })
          return
        }
        // 先把本代及更早的待写项刷完；磁盘确实不可写时不删除旧记录。
        await this.flushOutbox(clearGeneration - 1)
        const oldUnsaved = this.outbox.filter(item => item.generation < clearGeneration)
        if (oldUnsaved.length) {
          resolveResult({ ok: false, removed: 0, error: this.storageError || "仍有记录尚未保存" })
          return
        }
        const removedNames = await store.clear()
        const removed = this.entries.filter(item => item.generation < clearGeneration).length
        this.entries = this.entries.filter(item => item.generation >= clearGeneration)
        // 旧段整目录已删，内存中旧段关联不再有效。
        for (const item of this.entries) {
          if (item.segment && removedNames.includes(item.segment)) item.segment = null
        }
        const entry = this.record({
          ...spec,
          module: spec.module,
          outcome: "success",
          trigger: spec.trigger || "user",
        })
        resolveResult({ ok: true, removed: entry ? Math.max(0, removed - 0) : removed })
        this.notify()
      } catch (error) {
        this.storageError = this.safeDescribe(error)
        this.notify()
        resolveResult({ ok: false, removed: 0, error: this.storageError })
      } finally {
        this.clearInFlight = Math.max(0, this.clearInFlight - 1)
      }
    })
    return result
  }

  /** 卸载时停止接收新记录并触发一次待写冲刷；已排队任务仍会完成。 */
  destroy(): void {
    if (this.destroyed) return
    this.clearRetryTimer()
    this.listeners.clear()
    if (this.outbox.length) this.scheduleFlush()
    this.destroyed = true
  }
}
