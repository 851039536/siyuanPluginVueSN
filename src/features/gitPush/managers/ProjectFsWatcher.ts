// 项目级文件系统信号：.git 与工作区根目录共用一份防抖/生命周期状态。
//
// 两类信号职责不同，但最终都只做一件事：告诉 useGitProbe「有变化，何时值得查一次」。
// 分开建两套 watcher 会让 checkout 同时产生的 HEAD/index 事件和工作树事件各发一次
// loadWorkingTree；且隐藏、暂停、删除项目时还要分别释放，容易漏掉其中一套。
//
// 覆盖边界：
//   - .git 能捕获 commit/fetch/切分支等，不捕获编辑器保存（文件内容不改 .git）
//   - 工作区根目录能捕获编辑器保存/新建/删除/改名，但操作系统可能合并或丢弃事件，
//     所以它只是加速信号，轮询仍负责兜底
import type { FSWatcher } from "node:fs"
import { getNodeModules } from "@/utils/nodeModules"

/** 单个文件源的运行错误；调用方据此把对应源降级回轮询。 */
export type ProjectFsSource = "git" | "workspace"

/** 工作区路径的事件分类。高频区只降级调度，不丢弃事件。 */
export type WorkspacePathKind = "ignored" | "high-churn" | "changed"

/** 高频构建目录名。它们可能含已跟踪文件，故这里只作为延迟调度的线索。 */
const HIGH_CHURN_DIRS = new Set([
  "node_modules",
  "dist",
  "out",
  "build",
  ".next",
  ".cache",
  "coverage",
  ".turbo",
])

/** 工作区事件调度参数（生产用默认；集成测试可缩短后注入）。 */
export interface WorkspaceWatchTimings {
  /** 普通文件事件的稳定期（最后一个事件之后再等多久） */
  quietMs: number
  /** 只有高频区事件时的稳定期 */
  highChurnQuietMs: number
  /** 持续写入时最多等多久先合并查一次，避免永无止境地重置稳定期 */
  maxWaitMs: number
  /** 同一项目两次通知的最小间隔，防止持续构建把 Git 查询打成事件数 */
  minIntervalMs: number
}

const DEFAULT_WORKSPACE_TIMINGS: WorkspaceWatchTimings = {
  quietMs: 500,
  highChurnQuietMs: 1200,
  maxWaitMs: 3000,
  minIntervalMs: 1000,
}

/** 平台白名单：现代 Node 在 Linux 会逐目录注册 inotify，不能用「调用抛错」判断不支持。 */
export function supportsRecursiveWorkspaceWatch(platform: string): boolean {
  return platform === "win32"
}

/** 归一 fs.watch 的 filename：可能是 Buffer、反斜杠，也可能为 null（类型不明）。 */
export function normalizeFsPath(filename: string | Buffer | null): string {
  if (filename === null) return ""
  const raw = typeof filename === "string" ? filename : filename.toString()
  return raw.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "")
}

/**
 * 工作区事件分类。
 *
 * 只无条件忽略当前仓库根下的 `.git`：它由 GitDir 源负责，且内部对象库/日志的变化
 * 本身不是工作树状态。不能忽略任意层级的 `.git`，嵌套仓库的工作树仍可能改变父仓库状态。
 * node_modules / dist 等也不能按名字丢弃：Git 忽略规则不管已跟踪文件。
 */
export function classifyWorkspacePath(filename: string | Buffer | null): WorkspacePathKind {
  const rel = normalizeFsPath(filename)
  if (rel === "" || rel === ".") return "changed"
  const parts = rel.split("/").filter(Boolean)
  if (parts[0]?.toLowerCase() === ".git") return "ignored"
  if (parts.some((part) => HIGH_CHURN_DIRS.has(part.toLowerCase()))) return "high-churn"
  return "changed"
}

interface WatchEntry {
  projectId: string
  /** .git 的递归 watcher，或平台不支持递归时的多个显式目标 watcher */
  gitWatchers: FSWatcher[]
  workspaceWatcher: FSWatcher | null
  timer: ReturnType<typeof setTimeout> | null
  timerDue: number
  /** 本批 .git 变化路径（相对 gitdir、posix 分隔符） */
  pendingGit: Set<string>
  gitFirstAt: number
  workspacePending: boolean
  workspaceUrgent: boolean
  workspaceFirstAt: number
  workspaceLastAt: number
  lastNotifyAt: number
}

export interface ProjectFsWatcherOptions {
  timings?: Partial<WorkspaceWatchTimings>
  /** 单个源在运行期失效时调用；此时该源已经从条目中移除。 */
  onSourceError?: (projectId: string, source: ProjectFsSource) => void
}

/** 监听层诊断计数（只累计，不含路径；用于基准与设置页解释，不参与决策）。 */
export interface ProjectFsWatcherDiagnostics {
  gitRawEvents: number
  workspaceRawEvents: number
  workspaceIgnoredEvents: number
  workspaceHighChurnEvents: number
  gitNotifications: number
  workspaceNotifications: number
  notifications: number
}

/**
 * 每项目一个信号条目：.git 路径累积分类，工作区根只报「工作树可能有变化」。
 *
 * 不自己发 Git 命令。.git 事件保持「首个事件后固定防抖」，工作区事件则采用
 * 「稳定期 + 最大等待 + 最小间隔」；两者同时到时合并成一次回调。
 */
export class ProjectFsWatcher {
  private entries = new Map<string, WatchEntry>()
  private debounceMs: number
  private onChange: (projectId: string, changedPaths: string[], workspaceChanged: boolean) => void
  private onSourceError?: ProjectFsWatcherOptions["onSourceError"]
  private timings: WorkspaceWatchTimings
  private diagnostics: ProjectFsWatcherDiagnostics = {
    gitRawEvents: 0,
    workspaceRawEvents: 0,
    workspaceIgnoredEvents: 0,
    workspaceHighChurnEvents: 0,
    gitNotifications: 0,
    workspaceNotifications: 0,
    notifications: 0,
  }

  constructor(
    debounceMs: number,
    onChange: (projectId: string, changedPaths: string[], workspaceChanged: boolean) => void,
    options: ProjectFsWatcherOptions = {},
  ) {
    this.debounceMs = debounceMs
    this.onChange = onChange
    this.onSourceError = options.onSourceError
    this.timings = { ...DEFAULT_WORKSPACE_TIMINGS, ...options.timings }
  }

  /** 更新 .git 源防抖窗口（设置变更时立即生效） */
  setDebounceMs(ms: number): void {
    this.debounceMs = ms
    for (const entry of this.entries.values()) this.schedule(entry)
  }

  /**
   * 建立/重建某项目的 .git 监听。不会重启同项目已有的工作区根监听。
   * @returns 是否至少建立了一个 .git watcher
   */
  watch(projectId: string, gitDir: string): boolean {
    const entry = this.ensureEntry(projectId)
    this.removeGitSource(entry)
    const node = getNodeModules()
    if (!node) return this.afterWatchFailure(projectId, entry, false)
    const { fs, path } = node

    let recursive = false
    try {
      const watcher = fs.watch(gitDir, { persistent: false, recursive: true }, (_event, filename) => {
        if (this.entries.get(projectId) !== entry) return
        this.diagnostics.gitRawEvents++
        this.noteGitPath(entry, normalizeFsPath(filename))
      })
      entry.gitWatchers.push(watcher)
      recursive = true
      watcher.on("error", () => {
        if (this.entries.get(projectId) !== entry || !entry.gitWatchers.includes(watcher)) return
        this.removeGitSource(entry)
        this.schedule(entry)
        this.onSourceError?.(projectId, "git")
        this.removeEmptyEntry(projectId, entry)
      })
    } catch {
      recursive = false
    }

    if (!recursive) {
      for (const target of GIT_TARGETS) {
        const abs = path.join(gitDir, target)
        try {
          // 可选目标不存在属正常（packed-refs/rebase-merge 等只在特定状态出现）
          if (!fs.existsSync(abs)) continue
          const watcher = fs.watch(abs, { persistent: false }, (_event, filename) => {
            if (this.entries.get(projectId) !== entry) return
            this.diagnostics.gitRawEvents++
            this.noteGitPath(entry, withGitTarget(target, filename))
          })
          watcher.on("error", () => {
            // 非递归时单个显式目标失效不影响其他目标；下轮重建再补
          })
          entry.gitWatchers.push(watcher)
        } catch {
          // 单个目标失败不阻断其他目标
        }
      }
    }

    if (entry.gitWatchers.length === 0) return this.afterWatchFailure(projectId, entry, false)
    this.schedule(entry)
    return true
  }

  /**
   * 建立/重建某项目的工作区根监听。与 .git 源共用同一条目的定时器。
   * @param root 项目根目录绝对路径
   * @returns false = 平台/路径失败；调用方应把该项目留在轮询中
   */
  watchWorkspace(projectId: string, root: string): boolean {
    const entry = this.ensureEntry(projectId)
    this.removeWorkspaceSource(entry, false)
    const node = getNodeModules()
    if (!node) return this.afterWatchFailure(projectId, entry, true)
    try {
      const watcher = node.fs.watch(root, { persistent: false, recursive: true }, (_event, filename) => {
        if (this.entries.get(projectId) !== entry) return
        this.diagnostics.workspaceRawEvents++
        this.noteWorkspace(entry, filename)
      })
      entry.workspaceWatcher = watcher
      watcher.on("error", () => {
        if (this.entries.get(projectId) !== entry || entry.workspaceWatcher !== watcher) return
        this.removeWorkspaceSource(entry, true)
        this.schedule(entry)
        this.onSourceError?.(projectId, "workspace")
        this.removeEmptyEntry(projectId, entry)
      })
      return true
    } catch {
      return this.afterWatchFailure(projectId, entry, true)
    }
  }

  /** 是否已建立 .git 监听（不代表内核不会丢事件） */
  isWatching(projectId: string): boolean {
    return (this.entries.get(projectId)?.gitWatchers.length ?? 0) > 0
  }

  /** 是否已建立工作区根监听 */
  isWatchingWorkspace(projectId: string): boolean {
    return this.entries.get(projectId)?.workspaceWatcher != null
  }

  /** 已建立 .git 监听的项目数 */
  get watchedCount(): number {
    let count = 0
    for (const entry of this.entries.values()) if (entry.gitWatchers.length > 0) count++
    return count
  }

  /** 已建立工作区根监听的项目数 */
  get workspaceWatchedCount(): number {
    let count = 0
    for (const entry of this.entries.values()) if (entry.workspaceWatcher !== null) count++
    return count
  }

  /** 监听层累计诊断（原始回调数 / 被忽略数 / 合并后的通知数）。 */
  getDiagnostics(): ProjectFsWatcherDiagnostics {
    return { ...this.diagnostics }
  }

  resetDiagnostics(): void {
    for (const key of Object.keys(this.diagnostics) as Array<keyof ProjectFsWatcherDiagnostics>) {
      this.diagnostics[key] = 0
    }
  }

  /** 只停止某项目的 .git 监听，保留工作区监听及其待处理信号 */
  unwatchGit(projectId: string): void {
    const entry = this.entries.get(projectId)
    if (!entry) return
    this.removeGitSource(entry)
    this.removeEmptyEntry(projectId, entry)
    this.schedule(entry)
  }

  /** 只停止某项目的工作区根监听，保留 .git 监听 */
  unwatchWorkspace(projectId: string): void {
    const entry = this.entries.get(projectId)
    if (!entry) return
    this.removeWorkspaceSource(entry, true)
    this.removeEmptyEntry(projectId, entry)
    this.schedule(entry)
  }

  /** 停止单个项目的全部文件源 */
  unwatch(projectId: string): void {
    const entry = this.entries.get(projectId)
    if (!entry) return
    this.cancelTimer(entry)
    this.removeGitSource(entry)
    this.removeWorkspaceSource(entry, true)
    this.entries.delete(projectId)
  }

  /** 停止全部监听并取消尚未触发的通知（卸载/隐藏时调用） */
  destroy(): void {
    for (const id of [...this.entries.keys()]) this.unwatch(id)
  }

  private ensureEntry(projectId: string): WatchEntry {
    let entry = this.entries.get(projectId)
    if (!entry) {
      entry = {
        projectId,
        gitWatchers: [],
        workspaceWatcher: null,
        timer: null,
        timerDue: 0,
        pendingGit: new Set(),
        gitFirstAt: 0,
        workspacePending: false,
        workspaceUrgent: false,
        workspaceFirstAt: 0,
        workspaceLastAt: 0,
        lastNotifyAt: 0,
      }
      this.entries.set(projectId, entry)
    }
    return entry
  }

  private afterWatchFailure(projectId: string, entry: WatchEntry, workspace: boolean): false {
    if (workspace) this.removeWorkspaceSource(entry, true)
    else this.removeGitSource(entry)
    this.removeEmptyEntry(projectId, entry)
    return false
  }

  private removeEmptyEntry(projectId: string, entry: WatchEntry): void {
    if (entry.gitWatchers.length > 0 || entry.workspaceWatcher !== null) return
    this.cancelTimer(entry)
    // 只删仍指向当前条目的映射，避免旧监听 error 迟到时删掉已重建的新条目
    if (this.entries.get(projectId) === entry) this.entries.delete(projectId)
  }

  private removeGitSource(entry: WatchEntry): void {
    const watchers = entry.gitWatchers
    entry.gitWatchers = []
    for (const watcher of watchers) {
      try { watcher.close() } catch { /* 已关闭 */ }
    }
    entry.pendingGit.clear()
    entry.gitFirstAt = 0
  }

  private removeWorkspaceSource(entry: WatchEntry, clearPending: boolean): void {
    const watcher = entry.workspaceWatcher
    entry.workspaceWatcher = null
    if (watcher) {
      try { watcher.close() } catch { /* 已关闭 */ }
    }
    if (clearPending) {
      entry.workspacePending = false
      entry.workspaceUrgent = false
      entry.workspaceFirstAt = 0
      entry.workspaceLastAt = 0
    }
  }

  private noteGitPath(entry: WatchEntry, relPath: string): void {
    entry.pendingGit.add(relPath)
    if (entry.pendingGit.size === 1) entry.gitFirstAt = Date.now()
    this.schedule(entry)
  }

  private noteWorkspace(entry: WatchEntry, filename: string | Buffer | null): void {
    const kind = classifyWorkspacePath(filename)
    if (kind === "ignored") {
      this.diagnostics.workspaceIgnoredEvents++
      return
    }
    if (kind === "high-churn") this.diagnostics.workspaceHighChurnEvents++
    const now = Date.now()
    if (!entry.workspacePending) entry.workspaceFirstAt = now
    entry.workspacePending = true
    entry.workspaceLastAt = now
    if (kind === "changed") entry.workspaceUrgent = true
    this.schedule(entry)
  }

  /** 计算下一次通知时刻；同一时刻只保留一个定时器。 */
  private schedule(entry: WatchEntry): void {
    const now = Date.now()
    let due = Number.POSITIVE_INFINITY
    if (entry.workspacePending) {
      // 工作区事件到达后，本批必须等工作树保存稳定；不能因为同批 .git 事件的旧
      // 固定防抖先到就提前跑 git status，否则会读到半写入的文件后又被下一次查询覆盖。
      const quiet = entry.workspaceUrgent ? this.timings.quietMs : this.timings.highChurnQuietMs
      const quietDue = entry.workspaceLastAt + quiet
      const maxDue = entry.workspaceFirstAt + this.timings.maxWaitMs
      const wsDue = Math.max(
        entry.lastNotifyAt + this.timings.minIntervalMs,
        Math.min(quietDue, maxDue),
      )
      due = wsDue
    } else if (entry.pendingGit.size > 0) {
      due = entry.gitFirstAt + this.debounceMs
    }
    if (!Number.isFinite(due)) {
      this.cancelTimer(entry)
      return
    }
    if (entry.timer !== null && entry.timerDue === due) return
    this.cancelTimer(entry)
    entry.timerDue = due
    entry.timer = setTimeout(() => {
      entry.timer = null
      entry.timerDue = 0
      this.flush(entry)
    }, Math.max(0, due - now))
  }

  private cancelTimer(entry: WatchEntry): void {
    if (entry.timer !== null) clearTimeout(entry.timer)
    entry.timer = null
    entry.timerDue = 0
  }

  private flush(entry: WatchEntry): void {
    if (this.entries.get(entry.projectId) !== entry) return
    const id = entry.projectId
    const changedPaths = [...entry.pendingGit]
    const workspaceChanged = entry.workspacePending
    if (changedPaths.length === 0 && !workspaceChanged) return
    entry.pendingGit.clear()
    entry.gitFirstAt = 0
    entry.workspacePending = false
    entry.workspaceUrgent = false
    entry.workspaceFirstAt = 0
    entry.workspaceLastAt = 0
    entry.lastNotifyAt = Date.now()
    this.diagnostics.notifications++
    if (changedPaths.length > 0) this.diagnostics.gitNotifications++
    if (workspaceChanged) this.diagnostics.workspaceNotifications++
    this.onChange(id, changedPaths, workspaceChanged)
  }
}

const GIT_TARGETS: string[] = [
  "HEAD",
  "index",
  "refs",
  "refs/heads",
  "refs/remotes",
  "refs/tags",
  "packed-refs",
  "config",
  "FETCH_HEAD",
  "ORIG_HEAD",
  "MERGE_HEAD",
  "rebase-merge",
  "rebase-apply",
]

function withGitTarget(target: string, filename: string | Buffer | null): string {
  const rel = normalizeFsPath(filename)
  return rel ? `${target}/${rel}` : target
}
