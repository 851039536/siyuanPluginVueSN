/**
 * data/ 目录变更监听 —— 增量检查的事实来源
 *
 * 用 `fs.watch(recursive)` 收集「自上次检查以来被碰过的相对路径」，把每次检查的
 * 代价从 O(文件总数) 降到 O(变更数)。只在插件运行期有效，因此配套三件事：
 * 1. 启动后首次检查跑一次基线全扫（监听器先启动，扫完前的事件不会丢）；
 * 2. 定期对账（见 useNativeSyncCheck 的 RECONCILE_INTERVAL_MS），兜住漏事件；
 * 3. 监听不可用（网络盘 / 平台不支持 / 句柄耗尽）时由调用方回退全量扫描。
 */
import type { FSWatcher } from "node:fs"
import type { ScannerDeps } from "./backupScanner"
import { getErrorMessage } from "@/utils/stringUtils"
import { hasSkippedSegment, normalizeWatchPath } from "./watchPaths"

/**
 * 待核对路径上限：长会话下事件量可能远超实际文件数（同一文件反复写），
 * 超出后转为「已溢出」标记，让下一次检查回退全量扫描，避免集合无界增长。
 */
export const MAX_PENDING_PATHS = 512

export interface DataChangeWatcherDeps extends ScannerDeps {
  /** 被监听的目录（data/ 绝对路径） */
  root: string
  /** 参与忽略判定的目录名集合（与备份扫描共用 SKIP_DIRS） */
  skipDirs: Set<string>
  /**
   * 路径是否属于「思源同步范围」。
   * 视图状态、本地配置等内核高频写入但不参与同步的文件在这里被挡掉，
   * 否则它们会让增量批次永远非空、结论永远「本地有未同步修改」。
   */
  isRelevantPath?: (relativePath: string) => boolean
}

/** 一次检查开始时取走的变更批次 */
export interface WatchEventBatch {
  /** 变更文件的相对路径（`/` 分隔） */
  paths: string[]
  /** 路径集合已溢出：本次必须回退全量扫描 */
  overflow: boolean
  /** 最近一次事件的本地时刻（用作「文件已删除」时的兜底时间） */
  lastEventAt: number
}

export class DataChangeWatcher {
  private watcher: FSWatcher | null = null
  private readonly pending = new Map<string, number>()
  private overflowed = false
  private lastEventAt = 0

  constructor(private readonly deps: DataChangeWatcherDeps) {}

  /** 被监听的目录（工作区切换时调用方可据此判断是否重建） */
  get root(): string {
    return this.deps.root
  }

  /** 监听是否生效（false 时调用方必须走全量扫描） */
  get active(): boolean {
    return this.watcher !== null
  }

  /**
   * 启动递归监听。返回是否成功；失败不抛错（调用方自动降级为全量扫描），
   * 只打一条 warn，避免面板每次打开都刷屏或阻断检查。
   */
  start(): boolean {
    if (this.watcher) {
      return true
    }
    try {
      const watcher = this.deps.fs.watch(
        this.deps.root,
        { recursive: true },
        (_eventType: string, filename: unknown) => this.record(filename),
      )
      // 目录被删除 / 句柄失效：关闭自身，active 转 false，下一次检查自然回退全量
      watcher.on("error", () => this.stop())
      this.watcher = watcher
      return true
    } catch (err: unknown) {
      console.warn("[S3备份] 文件监听不可用，同步检查将回退全量扫描:", getErrorMessage(err))
      this.watcher = null
      return false
    }
  }

  /** 停止监听并清空待核对状态（面板卸载 / 工作区切换时调用） */
  stop(): void {
    try {
      this.watcher?.close()
    } catch {
      // 已经关闭，忽略
    }
    this.watcher = null
    this.pending.clear()
    this.overflowed = false
  }

  /** 取走待核对路径并清空（每次检查开始时调用一次） */
  takePending(): WatchEventBatch {
    const batch: WatchEventBatch = {
      paths: [...this.pending.keys()],
      overflow: this.overflowed,
      lastEventAt: this.lastEventAt || Date.now(),
    }
    this.pending.clear()
    this.overflowed = false
    return batch
  }

  /** 记录一次文件变更（跳过内核周期性写入的目录与不参与同步的路径） */
  private record(filename: unknown): void {
    const relativePath = normalizeWatchPath(filename)
    if (!relativePath || hasSkippedSegment(relativePath, this.deps.skipDirs)) {
      return
    }
    if (this.deps.isRelevantPath && !this.deps.isRelevantPath(relativePath)) {
      return
    }
    this.lastEventAt = Date.now()
    if (this.pending.size >= MAX_PENDING_PATHS) {
      this.overflowed = true
      this.pending.clear()
      return
    }
    this.pending.set(relativePath, this.lastEventAt)
  }
}
