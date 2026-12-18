// 远程网络操作：push/pull/fetch 全平台与单平台执行、推送状态检查、智能跳过
import type {
  CommitLogEntry,
  DivergedCommitsInfo,
  GitProject,
  PushStatusInfo,
  PushVerifyState,
  RemotePushStatus,
} from "../types/storage"
import type { GitPushStorage } from "../types/storage"
import type { PlatformKey } from "../types/meta"
import { PLATFORM_META } from "../types/meta"
import type { GitExecutor } from "./GitExecutor"
import type { ProjectStore } from "./ProjectStore"
import type { ProjectWriteLock } from "./ProjectWriteLock"
import type { RemoteOpOptions, RemoteProgressEvent } from "../types/pipeline"
import type { RemoteCheckOutcome } from "../types/queryScheduler"
import { createGitProgressParser } from "../utils/gitProgress"
import { redactUrlCredentials } from "../utils/redact"
// 直连纯模块而非 "../utils" 桶：桶会转出依赖运行时 "siyuan" 的模块，
// 使 RemoteOps 无法在 Node 单测环境加载（fetchBehind.git.spec.ts 需要真实实例）
import { getProjectRemoteName, getProjectRemoteNames, hasUnpushedCommits, mayAttemptPush, orderRemotesForBackgroundCheck } from "../utils/platform"
import { parseAheadBehind, parseCherryMark, parseCommitLog, parseCommitNumstatZ, parseNumstatZ } from "../utils/gitOutput"
import type { CommitNumstat, NumstatEntry } from "../utils/gitOutput"
import { buildBranchFetchArgs, buildFullFetchArgs, isMissingRemoteRefError, isUnknownOptionError } from "../utils/fetchArgs"
import { attachCommitStats, markContentEquivalence, splitDivergedFiles } from "../utils/remoteCompare"
import { enhanceRemoteError } from "../utils/pushError"
import { createRefUpdateTracker } from "../utils/refUpdateDetector"
import { createAsyncSemaphore } from "../utils/asyncSemaphore"
import { resolveValidPathWithSource } from "../utils/project"
import { getErrorMessage } from "@/utils/stringUtils"

/** 远程操作结果 */
export interface RemoteOpResult {
  ok: boolean
  stdout: string
  stderr: string
  skipped?: boolean
  /** 用户主动取消：与失败区分，取消不计入失败统计，也不该触发「AI 分析失败原因」 */
  canceled?: boolean
  /** 该远程本次实际耗时；并行执行时不能共用总时长，否则每个平台都显示总耗时 */
  durationMs?: number
}

/** 全平台操作结果类型（按平台 key 索引 + 总体成功标记，新增平台无需改类型） */
export type AllPlatformResult = {
  /** 本次真实执行过的远程**全部**成功（智能跳过/未配置不计入；全部跳过时为 false） */
  success: boolean
  /** 全部远程都被智能跳过，本次没有真正执行任何推送 */
  allSkipped: boolean
} & Record<PlatformKey, RemoteOpResult>

/** 远端 head 相对本地 HEAD 的关系（预检分类；对象不在本地时为 unknown） */
export type PushPreflightRelation = "upToDate" | "localAhead" | "behind" | "diverged" | "unknown"

/** 单个远程的推送前预检结论 */
export interface PushPreflightRemote {
  key: PlatformKey
  remoteName: string
  /** 远程 head 与本地跟踪引用不一致：其他客户端可能已推过新提交 */
  moved: boolean
  /** 无法判定（网络失败 / 本地无跟踪引用），调用方应降级直推而非阻塞 */
  unknown: boolean
  /**
   * 远程 head 与本地跟踪 ref 一致、但本地跟踪 ref 相对 HEAD 有领先提交：
   * 即「远程没推进，本地自己落后/分叉」。此时直接推送会被 git 拒绝，
   * 必须在推送前走拉取/合并处置（`moved` 语义仍是「远程是否推进」，故单独标记）。
   */
  localBehind?: boolean
  /**
   * 远程 head 与本地 HEAD 的关系（仅用本地对象判定，预检不拉包）：
   * - `upToDate`：无需决策（含首次推送、跟踪引用已同步）
   * - `localAhead`：本地领先，推送即快进，无需决策
   * - `behind`：远端领先，拉取即可
   * - `diverged`：双方各有提交，需合并或判断拉取
   * - `unknown`：远端对象不在本地，无法判定（降级为「先拉取」）
   */
  relation: PushPreflightRelation
  /** `diverged` 且两侧树 SHA 相同：内容零差异，仅提交历史分叉 */
  equivalent?: boolean
  message?: string
}

/** 推送前预检结果 */
export interface PushPreflightResult {
  /** 至少一个远程需要用户先决策（远程推进，或本地落后/分叉）；false 时调用方可直接推送 */
  needsDecision: boolean
  remotes: PushPreflightRemote[]
}

/** 推送后逐端校验的单个远程结论 */
export interface PushVerifyRemote {
  key: PlatformKey
  remoteName: string
  state: PushVerifyState
  /** 远端该分支的 head sha（读取失败或分支不存在时为空串） */
  remoteSha: string
  message?: string
}

/** 推送后逐端校验结果 */
export interface PushVerifyResult {
  branch: string
  /** 本地 HEAD sha（校验基准） */
  headSha: string
  remotes: PushVerifyRemote[]
}

/** ls-remote 单行输出（`<sha>\t<ref>`）→ sha；空输出表示远程没有该分支 */
function parseLsRemoteSha(raw: string): string {
  const line = raw.split("\n").map((l) => l.trim()).find(Boolean)
  if (!line) return ""
  return line.split(/\s+/)[0] || ""
}

/**
 * 解析 `for-each-ref --format=%(refname)%00%(objectname) refs/remotes` 的输出。
 * 用 NUL 分隔而非空格：ref 名不含空白，但 sha 与 ref 之间用空格切也不稳（保留字段扩展余地）。
 */
function parseRemoteRefShas(raw: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue
    const [refName, objectName] = line.split("\0")
    if (refName && objectName) map.set(refName.trim(), objectName.trim())
  }
  return map
}

/**
 * 为单个远程创建进度发送器（每次命令尝试新建，重试时百分比从头计算）。
 * 未订阅进度时返回 null，调用方退化为普通 execGit，不产生解析开销。
 */
function createRemoteProgressSink(
  onProgress: ((event: RemoteProgressEvent) => void) | undefined,
  target: PlatformKey | undefined,
) {
  if (!onProgress || !target) return null
  // stdout / stderr 各持一份 carry：两路分块交错时不会把半行拼成畸形阶段
  const parsers = {
    stdout: createGitProgressParser(),
    stderr: createGitProgressParser(),
  }
  const emit = (event: Omit<RemoteProgressEvent, "target">) => onProgress({ target, ...event })
  const consume = (events: ReturnType<typeof parsers.stderr.push>) => {
    for (const line of events) {
      // 远端 URL 可能带凭据（https://user:token@host），进入任何 UI 文本前先脱敏
      const detail = redactUrlCredentials(line.detail)
      if (line.stage) {
        emit({ kind: "stage", stage: line.stage, percent: line.percent, detail })
      } else {
        emit({ kind: "detail", detail })
      }
    }
  }
  return {
    prepare: () => emit({ kind: "prepare" }),
    push: (chunk: string, stream: "stdout" | "stderr") => consume(parsers[stream].push(chunk)),
    flush: () => {
      consume(parsers.stdout.flush())
      consume(parsers.stderr.flush())
    },
  }
}

/** 路径回退告警文案：全部已知路径都不存在、只能退回项目主路径时使用（多处 remote 操作共用一份，避免文案漂移） */
const PATH_FALLBACK_WARNING = "⚠ 所有已知路径均不存在，已回退主路径，请检查项目路径配置"

/**
 * 提交日志格式：与 `parseCommitLog` 严格配套（固定 6 行一条，勿加 %b 等多行字段）。
 * 与 WorktreeOps.getCommitLog 的格式串保持一致，改一处必须同步另一处。
 */
const COMMIT_LOG_FORMAT = "%H%n%s%n%an%n%ar%n%aI%n%P%x1f%D"

/**
 * 「远程差异提交」单侧明细上限。
 *
 * 大分叉（例如落后 3000 个提交）把整段 `git log` 灌进 UI 既慢又无法阅读；
 * 总数由 rev-list 单独给出，明细只取最近 N 条，超出部分由弹窗提示。
 */
const DIVERGED_COMMITS_LIMIT = 100

/**
 * 解析项目工作目录，并生成统一的路径回退告警上下文。
 *
 * 为什么统一：多处 remote 操作都要「解析 cwd + 判断是否回退 + 只在失败时前置告警」，
 * 各自手写时文案与判定条件容易漂移（成功说明回退路径实际可用、取消则本就没执行，都不该告警）。
 *
 * @returns cwd（解析后的工作目录）、warning（空串 = 未回退）、wrap（把告警前置到失败结果的 stderr）
 */
function createPathWarningContext(project: GitProject): {
  cwd: string
  warning: string
  wrap: (result: RemoteOpResult) => RemoteOpResult
} {
  const resolved = resolveValidPathWithSource(project)
  const warning = resolved.source === "fallback" ? PATH_FALLBACK_WARNING : ""
  return {
    cwd: resolved.path,
    warning,
    wrap: (result) => (warning && !result.skipped && !result.canceled && !result.ok
      ? { ...result, stderr: warning + (result.stderr ? `\n${result.stderr}` : "") }
      : result),
  }
}

export class RemoteOps {
  private executor: GitExecutor
  private store: ProjectStore
  private storage: GitPushStorage
  /** 项目级写锁：push/pull 主体在锁内执行，与 commit/stash/discard 等写操作互斥（防 index.lock 竞争） */
  private writeLock: ProjectWriteLock
  /** 推送分支模式：all=全部分支, head=仅当前分支 */
  private pushBranchMode: "all" | "head" = "all"
  /**
   * 推送状态缓存（用于智能跳过），带写入时间戳。
   *
   * 只有**本应用内**的写操作（commit / 推送 / 切分支 / 改项目）会失效该缓存；
   * 用户在终端或其他客户端提交后，缓存仍停留在旧的 ahead=0，会导致「推送全部」静默跳过。
   * 因此超过 TTL 一律视为不可信：宁可多跑一次真实推送，也不漏推。
   */
  private pushStatusCache: Record<string, { status: PushStatusInfo, at: number }> = {}

  /** 智能跳过的缓存有效期（ms） */
  private static readonly PUSH_STATUS_CACHE_TTL_MS = 30_000

  /**
   * 全量刷新是否不支持 fetch 的可选开关（`--no-write-fetch-head`，2.29+）。
   * 与后台单分支检查分开记录：后者还用 `--no-auto-gc`，一次全量的失败不该牵连它。
   */
  private fullFetchOptionalUnsupported = false

  /** 后台单分支检查是否不支持可选开关（`--no-write-fetch-head` + `--no-auto-gc`） */
  private branchFetchOptionalUnsupported = false

  /**
   * 所有远程 fetch（后台单分支 / 手动全量 / 批量刷新）共享的全局网络槽位。
   *
   * 项目内多远程可并行排队，但同时在飞的 fetch 不超过上限：
   *   · 同一仓库的并发只有在 `--no-write-fetch-head`/`--no-auto-gc` 可用时才发起；
   *   · 老 git 不支持时该仓库回退串行，避免抢 FETCH_HEAD 锁。
   */
  private remoteFetchSemaphore = createAsyncSemaphore(6)

  constructor(executor: GitExecutor, store: ProjectStore, storage: GitPushStorage, writeLock: ProjectWriteLock) {
    this.executor = executor
    this.store = store
    this.storage = storage
    this.writeLock = writeLock
  }

  /** 从存储加载推送分支模式（init 时调用） */
  async loadPushBranchMode(): Promise<void> {
    this.pushBranchMode = await this.storage.pushBranchMode.loadOrDefault()
  }

  /** 获取推送分支模式 */
  getPushBranchMode(): "all" | "head" {
    return this.pushBranchMode
  }

  /** 设置推送分支模式并持久化 */
  async setPushBranchMode(mode: "all" | "head"): Promise<void> {
    this.pushBranchMode = mode
    await this.storage.pushBranchMode.save(mode)
  }

  /** 推送操作的单个远程结果（已跳过） */
  private static readonly skippedResult: RemoteOpResult = {
    ok: false,
    stdout: "",
    stderr: "",
    skipped: true,
  }

  // 失败提示的可操作化统一在 utils/pushError（push / pull 共用同一真源，可单测）

  /** 通用远程操作辅助函数（push/pull 共用，含失败重试） */
  private async tryRemoteOp(
    projectPath: string,
    remoteName: string | undefined,
    action: "push" | "pull",
    signal?: AbortSignal,
    pullBranch?: string,
    opts?: {
      forceWithLease?: boolean
      forceBranch?: string
      /** 显式强推的分支列表（BFG 清理后强推全部已重写分支；与 forceBranch 二选一） */
      forceBranches?: string[]
      /** 进度事件归属的远程平台（未传则不解析进度） */
      target?: PlatformKey
      onProgress?: (event: RemoteProgressEvent) => void
    },
  ): Promise<RemoteOpResult> {
    if (!remoteName) return RemoteOps.skippedResult

    let args: string[]
    if (action === "push") {
      if (opts?.forceWithLease) {
        // 强制推送默认固定推当前分支（不受「全部分支/仅当前分支」设置影响）；
        // 传了 forceBranches 时逐个显式指定，用于 BFG 清理后同步全部被重写的本地分支。
        args = opts.forceBranches?.length
          ? ["push", "--progress", "--force-with-lease", remoteName, ...opts.forceBranches]
          : ["push", "--progress", "--force-with-lease", remoteName, opts.forceBranch || "HEAD"]
      } else {
        args = this.pushBranchMode === "head"
          ? ["push", "--progress", remoteName, "HEAD"]
          : ["push", "--progress", remoteName, "--all"]
      }
    } else {
      // 显式指定分支，避免非默认上游远程时 Git 报 "did not specify a branch" 错误
      args = pullBranch
        ? ["pull", "--progress", remoteName, pullBranch, "--ff-only"]
        : ["pull", "--progress", remoteName, "--ff-only"]
    }

    /** 单次执行（重试时重新创建解析器，百分比从头计算） */
    const runExec = async (): Promise<string> => {
      const sink = createRemoteProgressSink(opts?.onProgress, opts?.target)
      sink?.prepare()
      try {
        const stdout = await this.executor.execGit(
          projectPath,
          args,
          signal,
          undefined,
          sink ? (chunk, stream) => sink.push(chunk, stream) : undefined,
        )
        sink?.flush()
        return stdout
      } catch (e) {
        sink?.flush()
        throw e
      }
    }

    const tryExec = async (): Promise<RemoteOpResult> => {
      try {
        const stdout = await runExec()
        return { ok: true, stdout: stdout || "", stderr: "" }
      } catch (e: unknown) {
        // 取消优先于错误归因：abort 会以子进程被杀的形式抛出，不能记成「推送失败」
        if (signal?.aborted) {
          return { ok: false, stdout: "", stderr: "操作已取消", canceled: true }
        }
        const msg = enhanceRemoteError(action, getErrorMessage(e) || String(e))
        // 超时不重试：一次超时已等满整个超时窗口（重试会翻倍耗时才反馈），且可调大超时解决；仅 DNS/连接类瞬态抖动保留 1 次重试
        const isTimeoutErr = /(git 命令超时|timed out)/i.test(msg)
        const isNetworkErr = !isTimeoutErr && /(could not resolve|connection refused|connection reset|unable to access|early EOF|RPC failed)/i.test(msg)
        if (!isNetworkErr) {
          return { ok: false, stdout: "", stderr: msg }
        }
        // 重试 1 次（1s 延迟）
        if (signal?.aborted) {
          return { ok: false, stdout: "", stderr: "操作已取消", canceled: true }
        }
        // 重试意味着进度从头再来：通知 UI 清掉当前阶段的百分比
        if (opts?.onProgress && opts.target) {
          opts.onProgress({ target: opts.target, kind: "retry" })
        }
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            // timer 自然到期后移除 abort listener，避免残留
            if (signal) { signal.removeEventListener("abort", onAbort) }
            resolve()
          }, 1000)
          const onAbort = () => { clearTimeout(timer); resolve() }
          if (signal) { signal.addEventListener("abort", onAbort, { once: true }) }
        })
        if (signal?.aborted) {
          return { ok: false, stdout: "", stderr: "操作已取消", canceled: true }
        }
        try {
          const stdout = await runExec()
          return { ok: true, stdout: stdout || "", stderr: "" }
        } catch (e2: unknown) {
          if (signal?.aborted) {
            return { ok: false, stdout: "", stderr: "操作已取消", canceled: true }
          }
          return { ok: false, stdout: "", stderr: enhanceRemoteError(action, getErrorMessage(e2) || String(e2)) }
        }
      }
    }

    return tryExec()
  }

  /** "项目未找到" 错误结果模板 */
  private get notFoundResult(): AllPlatformResult {
    const err: RemoteOpResult = { ok: false, stdout: "", stderr: "项目未找到" }
    const byPlatform = {} as Record<PlatformKey, RemoteOpResult>
    for (const pm of PLATFORM_META) byPlatform[pm.key] = err
    return { success: false, allSkipped: false, ...byPlatform }
  }

  /**
   * 排队等锁期间被取消时的结果模板：尚未执行任何 git 命令，
   * 已配置的远程标 canceled、未配置的标 skipped，与真实执行后的结果形状保持一致。
   */
  private canceledAllResult(project: GitProject): AllPlatformResult {
    const byPlatform = {} as Record<PlatformKey, RemoteOpResult>
    for (const { key } of getProjectRemoteNames(project)) {
      byPlatform[key] = { ok: false, stdout: "", stderr: "操作已取消", canceled: true, durationMs: 0 }
    }
    for (const pm of PLATFORM_META) {
      if (!byPlatform[pm.key]) byPlatform[pm.key] = RemoteOps.skippedResult
    }
    return { success: false, allSkipped: false, ...byPlatform }
  }

  /**
   * 推送到全部已配置的远程
   */
  async pushToAll(id: string, opts?: RemoteOpOptions): Promise<AllPlatformResult> {
    return this.remoteOpAll(id, "push", false, opts)
  }

  /**
   * 从全部已配置远程拉取
   */
  async pullToAll(id: string, opts?: RemoteOpOptions): Promise<AllPlatformResult> {
    return this.remoteOpAll(id, "pull", false, opts)
  }

  /**
   * 读取某个远程已有的分支名集合（本地 `refs/remotes/<remote>/*`，不联网）。
   * 只用于「强推其余分支」时按远程过滤：没有同名 tracking ref 说明该远程没有这个分支，
   * 推上去等于新建分支，不是清理的语义。
   */
  private async listRemoteTrackingBranches(cwd: string, remoteName: string): Promise<Set<string>> {
    const branches = new Set<string>()
    let raw = ""
    try {
      raw = await this.executor.execGit(cwd, ["for-each-ref", "--format=%(refname:short)", `refs/remotes/${remoteName}`])
    } catch {
      return branches
    }
    const prefix = `${remoteName}/`
    for (const line of raw.split("\n")) {
      const name = line.trim()
      if (!name.startsWith(prefix)) continue
      const branch = name.slice(prefix.length)
      if (branch && branch !== "HEAD") branches.add(branch)
    }
    return branches
  }

  /**
   * 某个远程本次是否可以直接「智能跳过」。
   *
   * - **all 模式**（`git push --all`）：只按当前分支缓存判定会漏推其它本地分支，
   *   且本地旧分支只落后时不该永远阻塞。改判「该远程是否真的没有待推送提交」：
   *   `rev-list --branches --not --remotes=<remote>`，0 才跳过；命令失败一律不跳过。
   * - **head 模式**：沿用 30s 状态缓存，但要求缓存分支 == 当前分支 —— 在终端里切走分支时
   *   缓存仍可能新鲜，用它判定会静默跳过应推送的远程；状态检查失败（error）同样不跳过。
   *
   * @param currentBranch head 模式的当前分支（all 模式传空串）
   */
  private async shouldSkipPushRemote(
    projectId: string,
    cwd: string,
    key: PlatformKey,
    remoteName: string,
    currentBranch: string,
  ): Promise<boolean> {
    if (this.pushBranchMode === "all") {
      const pending = await this.countUnpushed(cwd, remoteName)
      return pending === 0
    }
    const cached = this.pushStatusCache[projectId]
    if (!cached || Date.now() - cached.at > RemoteOps.PUSH_STATUS_CACHE_TTL_MS) return false
    if (currentBranch && cached.status.branch && cached.status.branch !== currentBranch) return false
    const rs = cached.status.remotes[key]
    return !!rs && !rs.error && !mayAttemptPush(rs)
  }

  /**
   * 统计「本地分支可达、而目标远程跟踪 ref 不可达」的提交数。
   *
   * 这是「还有没有东西要推」的精确判据：只落后的旧分支没有独有提交，不会计入
   * （用 sha 不等判定会把这类分支当成待推送，进而让 `push --all` 被 non-fast-forward 拒绝）。
   *
   * @param remoteName 限定单个远程；缺省表示全部远程（`--remotes` 不带值）
   * @returns 0 = 无待推送；>0 = 有待推送；null = 命令失败（调用方不得据此跳过）
   */
  private async countUnpushed(cwd: string, remoteName?: string): Promise<number | null> {
    const args = ["rev-list", "--count", "--branches", "--not", remoteName ? `--remotes=${remoteName}` : "--remotes"]
    try {
      const raw = await this.executor.execGit(cwd, args)
      const count = Number.parseInt(raw.trim(), 10)
      return Number.isFinite(count) ? count : null
    } catch {
      return null
    }
  }

  /** 全平台 push/pull 通用实现（并行 + 智能跳过；forceWithLease=true 时禁用智能跳过） */
  private async remoteOpAll(
    id: string,
    action: "push" | "pull",
    forceWithLease = false,
    opts?: RemoteOpOptions,
    forceBranches?: string[],
  ): Promise<AllPlatformResult> {
    const project = await this.store.getProjectById(id)
    if (!project) return this.notFoundResult

    // 全部已知路径均不存在时 resolveValidPath 降级返回主路径（可能不存在），
    // 告警呈现到各平台输出而非伪装成底层 git 报错（ENOENT 等）；
    // wrap 只对「实际执行且失败」的结果前置告警（与单平台路径一致）
    const { cwd, wrap } = createPathWarningContext(project)

    // 写锁：push/pull 主体与本地写操作（commit/stash/discard 等）按项目路径互斥。
    // ⚠️ AbortController 必须在**锁外**注册：ProjectWriteLock 是纯 Promise 链、没有中断能力，
    //    若在锁内注册，排队等锁期间 cancelOp 找不到控制器 —— 取消按钮点了没反应，锁一释放推送照跑。
    return this.executor.withAbortController(id, action, (signal) =>
      this.writeLock.runExclusive(cwd, async () => {
        // 排队期间已被取消：不执行任何 git 命令，按取消结果返回
        if (signal.aborted) return this.canceledAllResult(project)
        // 智能跳过必须在锁内判定：等锁期间排队中的本地写（commit 等）会失效推送状态缓存，
        // 用锁外快照判定会把「提交后待推送」误判为已同步而静默跳过。
        // 缓存带 TTL：外部终端提交不会走本应用的失效通道，过期缓存一律不复用（见字段注释）。
        // all 模式另走「所有本地分支」判据（见 shouldSkipPushRemote）：push --all 覆盖全部分支，
        // 只按当前分支判定会漏推其它分支。
        const configuredRemotes = getProjectRemoteNames(project)
        const skipEligible = action === "push" && !forceWithLease
        // head 模式跳过判定要核对「缓存分支 == 当前分支」：分支在终端里切走时缓存仍可能新鲜
        const currentBranch = skipEligible && this.pushBranchMode === "head"
          ? await this.executor.getCurrentBranch(cwd).catch(() => "")
          : ""
        const skipFlags = skipEligible
          ? await Promise.all(configuredRemotes.map(({ key, name }) =>
              this.shouldSkipPushRemote(id, cwd, key, name, currentBranch)))
          : configuredRemotes.map(() => false)
        // 智能跳过 / 未配置远程：不产生动画，直接通知 UI 移除对应 lane
        const notifySkip = (key: PlatformKey) => opts?.onProgress?.({ target: key, kind: "skip" })
        const skippedResults: Record<string, RemoteOpResult> = {}
        const entries: { key: PlatformKey, remoteName: string | undefined }[] = []
        configuredRemotes.forEach(({ key, name }, index) => {
          if (skipFlags[index]) {
            skippedResults[key] = { ok: true, stdout: "已同步（跳过）", stderr: "", skipped: true }
            notifySkip(key)
          } else {
            entries.push({ key, remoteName: name })
          }
        })
        // 处理未配置的远程：标记为 skipped
        for (const pm of PLATFORM_META) {
          if (skippedResults[pm.key] === undefined && !entries.some((e) => e.key === pm.key)) {
            skippedResults[pm.key] = RemoteOps.skippedResult
            notifySkip(pm.key)
          }
        }

        // pull 时预解析当前分支，供 tryRemoteOp 显式指定拉取分支；强制推送时同样需要分支名
        const pullBranch = action === "pull" ? await this.executor.getCurrentBranch(cwd) : undefined
        // 显式分支列表（BFG 清理后强推全部已重写分支）优先于「当前分支」
        const branchesToForce = action === "push" && forceWithLease && forceBranches?.length ? forceBranches : undefined
        const forceBranch = action === "push" && forceWithLease && !branchesToForce
          ? await this.executor.getCurrentBranch(cwd)
          : undefined
        if (forceWithLease && !forceBranch && !branchesToForce) {
          throw new Error("无法确定当前分支，已取消强制推送")
        }

        // 逐远程过滤显式分支：只强推「该远程本来就有同名 tracking ref」的分支，
        // 否则会把本地分支新建到别的远端（BFG 场景下这是不可接受的副作用）。
        const trackedByRemote = new Map<string, Set<string>>()
        if (branchesToForce) {
          await Promise.all(entries.map(async ({ remoteName }) => {
            if (!remoteName) return
            trackedByRemote.set(remoteName, await this.listRemoteTrackingBranches(cwd, remoteName))
          }))
        }

        type SettledEntry = { key: PlatformKey } & RemoteOpResult
        const results = await Promise.allSettled(
          entries.map(async ({ key, remoteName }): Promise<SettledEntry> => {
            // 各远程并行执行，耗时必须各自计；共用总时长会让每个平台都显示同一个数字
            const startedAt = Date.now()
            const branchesForRemote = branchesToForce && remoteName
              ? branchesToForce.filter((branch) => trackedByRemote.get(remoteName)?.has(branch))
              : undefined
            if (branchesToForce && (!branchesForRemote || branchesForRemote.length === 0)) {
              // 该远程没有这些分支：跳过，而不是改推当前分支（语义不同）
              notifySkip(key)
              return { key, ok: true, stdout: "该远程没有这些分支（跳过）", stderr: "", skipped: true, durationMs: 0 }
            }
            const r = await this.tryRemoteOp(cwd, remoteName, action, signal, pullBranch, {
              forceWithLease,
              forceBranch,
              forceBranches: branchesForRemote,
              target: key,
              onProgress: opts?.onProgress,
            })
            return { key, ...r, durationMs: Date.now() - startedAt }
          }),
        )

        // 单次遍历建 Map，避免 4 次 results.find() O(4N) 开销
        const resultMap = new Map<PlatformKey, RemoteOpResult>()
        let rejectedError = ""
        for (const r of results) {
          if (r.status === "fulfilled") {
            const { key, ...rest } = r.value
            resultMap.set(key, rest)
          } else {
            rejectedError = rejectedError || String(r.reason?.message || r.reason || "未知错误")
          }
        }

        const build = (key: PlatformKey): RemoteOpResult => {
          // 优先返回跳过结果
          if (skippedResults[key]) return skippedResults[key]
          const mapped = resultMap.get(key)
          if (mapped) return mapped
          // 已配置但 rejected → 错误
          return entries.some((e) => e.key === key)
            ? { ok: false, stdout: "", stderr: rejectedError || "未知错误" }
            : RemoteOps.skippedResult
        }

        // 按平台元数据统一投影，避免新增平台时此处漏改
        const byPlatform = {} as Record<PlatformKey, RemoteOpResult>
        for (const pm of PLATFORM_META) byPlatform[pm.key] = wrap(build(pm.key))

        // push 成功后失效智能跳过缓存，保证下次 shouldSkip 走真实状态检查（commit 路径已失效，但 push 本身也需收尾）
        if (action === "push") { this.invalidatePushStatusCache(id) }

        // success 只统计「真实执行且全部成功」：
        // - 智能跳过返回的是 ok:true，若一并计入，「全部已同步」会被误报成「推送成功」；
        // - 多远程场景下「一端成功一端失败」也不能叫成功（原实现用 some，语义与名字不符，
        //   批量推送不得不自己再按 every 判一遍）。取消同样计入失败。
        const executed = PLATFORM_META.map((pm) => byPlatform[pm.key]).filter((r) => !r.skipped)
        return {
          success: executed.length > 0 && executed.every((r) => r.ok),
          allSkipped: executed.length === 0,
          ...byPlatform,
        }
      }),
    )
  }

  /**
   * 使用 --force-with-lease 强制推送当前分支到全部已配置远程
   */
  async forcePushToAll(id: string, opts?: RemoteOpOptions): Promise<AllPlatformResult> {
    return this.remoteOpAll(id, "push", true, opts)
  }

  /**
   * 强制推送**指定的本地分支**到全部已配置远程（BFG 清理后同步其它被重写分支）。
   *
   * 与 `forcePushToAll` 的唯一区别是显式给 refspec：BFG 重写了所有本地分支，
   * 只推当前分支会让其余分支的远端历史永远停在旧版本。
   *
   * @param branches 分支短名（调用方只传 `refs/heads/*` 里真实存在的名字；这里再过滤一次）
   */
  async forcePushBranchesToAll(id: string, branches: string[], opts?: RemoteOpOptions): Promise<AllPlatformResult> {
    const safe = [...new Set(branches)].filter((branch) => !!branch && !branch.startsWith("-"))
    // 空列表不能退化成「推当前分支」：调用方要的是「其余分支」，没有就什么都不做
    if (safe.length === 0) {
      const byPlatform = {} as Record<PlatformKey, RemoteOpResult>
      for (const pm of PLATFORM_META) byPlatform[pm.key] = RemoteOps.skippedResult
      return { success: false, allSkipped: true, ...byPlatform }
    }
    return this.remoteOpAll(id, "push", true, opts, safe)
  }

  /**
   * 推送到单个远程仓库
   */
  async pushSingle(
    id: string,
    target: PlatformKey,
    opts?: RemoteOpOptions,
  ): Promise<RemoteOpResult> {
    return this.remoteOpSingle(id, target, "push", opts)
  }

  /**
   * 从单个远程仓库拉取
   */
  async pullSingle(
    id: string,
    target: PlatformKey,
    opts?: RemoteOpOptions,
  ): Promise<RemoteOpResult> {
    return this.remoteOpSingle(id, target, "pull", opts)
  }

  /** 单平台 push/pull 通用实现 */
  private async remoteOpSingle(
    id: string,
    target: PlatformKey,
    action: "push" | "pull",
    opts?: RemoteOpOptions,
  ): Promise<RemoteOpResult> {
    const project = await this.store.getProjectById(id)
    if (!project) {
      return { ok: false, stdout: "", stderr: "项目未找到" }
    }

    // 路径回退告警只在失败时前置（成功说明回退路径实际可用，无需打扰）
    const { cwd, warning } = createPathWarningContext(project)
    const remoteName = getProjectRemoteName(project, target)
    // 纵深防御：未配置该平台远程时直接返回，避免对不存在的远程执行 git 命令
    if (!remoteName) {
      return { ok: false, stdout: "", stderr: "该平台远程未配置" }
    }

    // 写锁：push/pull 主体与本地写操作（commit/stash/discard 等）按项目路径互斥。
    // AbortController 在锁外注册，保证排队等锁期间取消同样生效（同 remoteOpAll）。
    return this.executor.withAbortController(id, action, (signal) =>
      this.writeLock.runExclusive(cwd, async () => {
        // 排队期间已被取消：不执行任何 git 命令
        if (signal.aborted) {
          return { ok: false, stdout: "", stderr: "操作已取消", canceled: true, durationMs: 0 }
        }
        // pull 时预解析当前分支，显式指定拉取分支
        const pullBranch = action === "pull" ? await this.executor.getCurrentBranch(cwd) : undefined
        const startedAt = Date.now()
        const result = await this.tryRemoteOp(cwd, remoteName, action, signal, pullBranch, {
          target,
          onProgress: opts?.onProgress,
        })
        const durationMs = Date.now() - startedAt
        // push 成功后失效智能跳过缓存
        if (action === "push") { this.invalidatePushStatusCache(id) }
        // 取消不是失败：不前置路径告警（路径问题与用户主动中止无关）
        const needsPathWarning = warning && !result.ok && !result.canceled
        return {
          ok: result.ok,
          stdout: result.stdout,
          stderr: needsPathWarning ? `${warning}\n${result.stderr}` : result.stderr,
          canceled: result.canceled,
          durationMs,
        }
      }),
    )
  }

  /**
   * 读取「远程专属 / 本地专属」两侧的提交明细与文件级差异（只读，不联网）。
   *
   * 为什么要它：卡片徽章只给 ↑N / ↓N，用户无从知道远程到底提交了什么、值不值得合并
   * （用户原话：「看不到具体哪里有差异、该怎么改」）。弹窗据本结构做三件事：
   *   ① 数量对比（两侧总数）；② 文件归因（仅远程 / 仅本地 / 双方都改）；③ 每条提交的规模与风险。
   *
   * 计数用一次 `for-each-ref` 的 `%(ahead-behind:HEAD)`：左侧 behind = 远程独有，右侧 ahead = 本地独有；
   * 明细条数另由 limit 截断、总数仍取真实值（UI 据此提示「仅显示最近 N 条」）。
   * 远程跟踪 ref 不存在（从未推送 / 从未 fetch）时退化为「本地独有 = 全部本地提交」，
   * 与 `checkPushStatus` 的 noUpstream 口径一致。
   *
   * 文件级取数一律**尽力而为**：merge-base / numstat 失败只落 `compareError`，不推翻计数与列表——
   * 否则一个大仓库的 diff 超时会连带让「远程多了几个提交」都看不到。
   *
   * @param limit 单侧明细条数上限（默认 100）
   */
  async getDivergedCommits(
    id: string,
    target: PlatformKey,
    limit = DIVERGED_COMMITS_LIMIT,
  ): Promise<DivergedCommitsInfo> {
    const empty: DivergedCommitsInfo = {
      branch: "",
      remoteName: "",
      remoteRef: "",
      remoteOnly: [],
      localOnly: [],
      remoteTotal: 0,
      localTotal: 0,
      remoteChanges: [],
      localChanges: [],
      overlaps: [],
    }
    const project = await this.store.getProjectById(id)
    if (!project) return { ...empty, error: "项目未找到" }
    const { cwd } = createPathWarningContext(project)
    const remoteName = getProjectRemoteName(project, target)
    if (!remoteName) return { ...empty, error: "该平台远程未配置" }

    // detached HEAD 时 getCurrentBranch 返回空串：拼出的 remote/HEAD 会触发 ambiguous argument
    const branch = await this.executor.getCurrentBranch(cwd).catch(() => "")
    if (!branch) return { ...empty, remoteName, error: "当前处于 detached HEAD 或空仓库，无法比较远程分支" }

    const headExists = await this.executor
      .execGit(cwd, ["rev-parse", "--verify", "--quiet", "HEAD"])
      .then((raw) => !!raw.trim())
      .catch(() => false)
    if (!headExists) return { ...empty, branch, remoteName, error: "当前分支还没有提交，无法比较远程差异" }

    const ref = `${remoteName}/${branch}`
    /**
     * 一次 `for-each-ref` 同时拿「ref 是否存在 + 指向 sha + 两侧计数」：
     * - `%(objectname)` → `remoteSha`，供合并前核对 ref 是否被并发 fetch 更新；
     * - `%(ahead-behind:HEAD)` → `<behind> <ahead>`，即远程独有 / 本地独有。
     * 取代原先的 `rev-parse --verify ref` + `rev-list --left-right --count` 两次进程。
     *
     * ref 不存在时 for-each-ref 正常退出、仅缺该行 → noUpstream；命令本身失败
     * （仓库损坏 / IO 错误）必须报错，不能伪装成「没有上游」。
     */
    let refRaw: string
    try {
      refRaw = await this.executor.execGit(cwd, [
        "for-each-ref",
        "--format=%(objectname)%00%(refname:short)%00%(ahead-behind:HEAD)",
        `refs/remotes/${remoteName}/${branch}`,
      ])
    } catch (e: unknown) {
      return {
        ...empty,
        branch,
        remoteName,
        remoteRef: ref,
        error: `读取远程差异失败：${getErrorMessage(e) || String(e)}`,
      }
    }

    let remoteSha = ""
    let remoteTotal = 0
    let localTotal = 0
    for (const line of refRaw.split("\n")) {
      if (!line.trim()) continue
      const [sha = "", shortName = "", countsRaw = ""] = line.split("\0")
      // 分支名可能含 glob 特殊字符：仍按精确短名过滤，避免匹配到非预期 ref
      if (shortName.trim() !== ref) continue
      remoteSha = sha.trim()
      const [behind = 0, ahead = 0] = countsRaw.trim().split(/\s+/).map((n) => Number.parseInt(n, 10) || 0)
      remoteTotal = behind
      localTotal = ahead
      break
    }

    if (!remoteSha) {
      const totalRaw = await this.executor.execGit(cwd, ["rev-list", "--count", "HEAD"]).catch(() => "0")
      const total = Number.parseInt(totalRaw.trim(), 10) || 0
      return {
        ...empty,
        branch,
        remoteName,
        localOnly: await this.listCommitRange(cwd, "HEAD", "", limit),
        localTotal: total,
      }
    }

    // 两侧都没有独有提交：没有任何差异可归因，直接返回（省掉 merge-base / numstat 三次进程）
    if (remoteTotal === 0 && localTotal === 0) {
      return {
        branch,
        remoteName,
        remoteRef: ref,
        remoteSha,
        remoteOnly: [],
        localOnly: [],
        remoteTotal,
        localTotal,
        remoteTruncated: false,
        remoteChanges: [],
        localChanges: [],
        overlaps: [],
      }
    }

    /**
     * 第一波：两侧提交明细 + merge-base 并行。
     * merge-base 的退出码 1 是「没有共同祖先」的**正常**语义（历史被重写 / 仓库重建），
     * 用 allowExitCodes 白名单把它与真实故障分开：前者得到空串 → noCommonBase，后者抛错 → compareError。
     */
    let mergeBase = ""
    let compareError = ""
    const [remoteEntries, localEntries] = await Promise.all([
      remoteTotal > 0 ? this.listCommitRange(cwd, ref, "HEAD", limit) : Promise.resolve([]),
      localTotal > 0 ? this.listCommitRange(cwd, "HEAD", ref, limit) : Promise.resolve([]),
      this.executor
        .execGit(cwd, ["merge-base", "HEAD", ref], undefined, undefined, undefined, { allowExitCodes: [1] })
        .then((raw) => { mergeBase = raw.trim() })
        .catch((e: unknown) => {
          compareError = `读取共同祖先失败：${getErrorMessage(e) || String(e)}`
        }),
    ])

    const info: DivergedCommitsInfo = {
      branch,
      remoteName,
      remoteRef: ref,
      remoteSha,
      remoteOnly: remoteEntries,
      localOnly: localEntries,
      remoteTotal,
      localTotal,
      remoteTruncated: remoteTotal > limit,
      remoteChanges: [],
      localChanges: [],
      overlaps: [],
    }

    if (compareError) return { ...info, compareError }

    // 无共同祖先：无法按「相对基线」把文件归因到某一侧，普通 merge 也会被 git 拒绝
    if (!mergeBase) return { ...info, noCommonBase: true }

    info.mergeBase = mergeBase

    /**
     * 第二波：文件级归因（diff --numstat）+ 每条提交的规模（log --numstat）并行。
     * 提交规模取数失败只让「规模徽章」缺席，不能让整块归因一起降级——这里单独兜住。
     */
    try {
      const [remoteMap, localMap, remoteStats, localStats, cherryRaw] = await Promise.all([
        remoteTotal > 0 ? this.numstatRange(cwd, mergeBase, ref) : Promise.resolve({}),
        localTotal > 0 ? this.numstatRange(cwd, mergeBase, "HEAD") : Promise.resolve({}),
        remoteTotal > 0 ? this.commitNumstatRange(cwd, ref, "HEAD", limit) : Promise.resolve(new Map()),
        localTotal > 0 ? this.commitNumstatRange(cwd, "HEAD", ref, limit) : Promise.resolve(new Map()),
        // 只有两侧都有独有提交时才可能「内容等价、hash 不同」
        remoteTotal > 0 && localTotal > 0 ? this.cherryMarkRange(cwd, ref, limit) : Promise.resolve(null),
      ])
      const groups = splitDivergedFiles(remoteMap, localMap)
      info.remoteChanges = groups.remoteOnly
      info.localChanges = groups.localOnly
      info.overlaps = groups.overlaps
      info.remoteDiffStat = groups.remoteStat
      info.localDiffStat = groups.localStat
      info.remoteOnly = attachCommitStats(remoteEntries, remoteStats, groups.overlapPaths)
      info.localOnly = attachCommitStats(localEntries, localStats, groups.overlapPaths)
      // patch-id 内容比对：标记「有等价改动 / 已比对但没有」；命令失败保持未知，不冒充内容不同
      if (cherryRaw !== null) {
        const { equivalent, checked } = parseCherryMark(cherryRaw)
        info.remoteOnly = markContentEquivalence(info.remoteOnly, equivalent, checked)
        info.localOnly = markContentEquivalence(info.localOnly, equivalent, checked)
        info.contentCompareDone = true
      }
    } catch (e: unknown) {
      info.compareError = `文件级对比失败：${getErrorMessage(e) || String(e)}`
    }
    return info
  }

  /**
   * 两个 ref 之间的文件级改动（`git diff --numstat -z`）。
   *
   * `--no-renames` 是刻意的：重命名表现为「删旧 + 增新」，与提交内文件清单同一口径，
   * 这样「远程把 a→b、本地改了 a」也能被重叠集合识别出来（保守判冲突，不漏报）。
   */
  private async numstatRange(cwd: string, from: string, to: string): Promise<Record<string, NumstatEntry>> {
    const raw = await this.executor.execGit(cwd, [
      "diff",
      "--numstat",
      "-z",
      "--no-renames",
      "--no-color",
      "--no-ext-diff",
      "--no-textconv",
      from,
      to,
    ])
    return parseNumstatZ(raw)
  }

  /**
   * 某段提交区间内「每条提交 → 改动文件 + 增删行数」（`git log --numstat -z`）。
   * 失败/超时返回空 Map：规模徽章缺席不影响列表可用性。
   */
  private async commitNumstatRange(
    cwd: string,
    include: string,
    exclude: string,
    limit: number,
  ): Promise<Map<string, CommitNumstat>> {
    const args = ["log", `-${limit}`, "-z", "--no-renames", "--numstat", "--format=%x01%H", include]
    if (exclude) args.push(`^${exclude}`)
    const raw = await this.executor.execGit(cwd, args).catch(() => "")
    return raw ? parseCommitNumstatZ(raw) : new Map()
  }

  /**
   * 两侧独有提交的 patch-id 等价标记（`git log --left-right --cherry-mark`）。
   *
   * 由 git 内部按 patch-id 判断「改动内容相同」，忽略 hash 与提交信息——这是 rebase /
   * cherry-pick 之后唯一可靠的对应依据。上限取 `limit * 2`：对称差集里两侧合计最多这么多条，
   * 超出部分不在输出里，调用方保持「未知」而不是断言内容不同。
   * 命令失败返回 null（内容标注整体降级），不影响列表与其它归因。
   */
  private async cherryMarkRange(cwd: string, ref: string, limit: number): Promise<string | null> {
    try {
      return await this.executor.execGit(cwd, [
        "log",
        "--left-right",
        "--cherry-mark",
        `-${limit * 2}`,
        "--format=%m%H",
        `HEAD...${ref}`,
      ])
    } catch {
      return null
    }
  }

  /**
   * 读取「include 有、exclude 没有」的提交（新 → 旧，至多 limit 条）。
   * exclude 为空串表示不排除（noUpstream 场景下「本地独有」= 全部本地提交）。
   */
  private async listCommitRange(
    cwd: string,
    include: string,
    exclude: string,
    limit: number,
  ): Promise<CommitLogEntry[]> {
    const args = ["log", `-${limit}`, `--format=${COMMIT_LOG_FORMAT}`, include]
    if (exclude) args.push(`^${exclude}`)
    const raw = await this.executor.execGit(cwd, args).catch(() => "")
    return raw ? parseCommitLog(raw) : []
  }

  /**
   * 分叉处置：把远程跟踪分支合并进当前分支（`git merge --no-ff --no-edit`）。
   *
   * 为什么是 merge 而不是 rebase：
   *   - merge 保留双方提交历史，可随时用 `git merge --abort` 原样回退，
   *     与既有冲突区块（保留本地/远程版本 + 中止合并）完全对齐；
   *   - rebase 会重写本地提交，且冲突后的 `rebase --continue / --abort` 在界面里没有落点，
   *     放进界面等于把用户卡在半途。用户坚持要直线历史仍可用智能拉取/终端。
   *
   * 刻意**不先 fetch**：弹窗展示的就是本地跟踪 ref 的差异，合并的必须是用户看到的那批提交；
   * 半路再拉一次会让「看到的」与「合进来的」不一致。远端在此期间又推进时，推送仍会被
   * 正常拒绝，刷新远程状态后可再来一次。
   *
   * ⚠️ 但后台探测/另一视图的 fetch 仍可能更新跟踪 ref（本应用默认每进入需拉取视图就会 fetch）。
   * 因此调用方应传 `expectedRemoteSha`（弹窗打开时读到的 sha）：锁内发现 ref 已变即中止，
   * 让用户重新打开明细确认，而不是把「没看到的提交」合进来。
   *
   * ⚠️ 冲突不是「命令失败」：git 以非零退出，但 MERGE_HEAD 已建立、冲突文件进入工作区，
   * 由卡片冲突区块接管。故回 `conflicts: true` 让调用方刷新状态并提示，
   * 不能当成错误弹窗，否则用户会以为合并根本没开始。
   */
  async mergeRemoteIntoCurrent(
    id: string,
    target: PlatformKey,
    opts?: { expectedRemoteSha?: string },
  ): Promise<RemoteOpResult & { conflicts?: boolean }> {
    const project = await this.store.getProjectById(id)
    if (!project) return { ok: false, stdout: "", stderr: "项目未找到" }
    const { cwd, warning } = createPathWarningContext(project)
    const remoteName = getProjectRemoteName(project, target)
    if (!remoteName) return { ok: false, stdout: "", stderr: "该平台远程未配置" }

    return this.executor.withAbortController(id, "pull", (signal) =>
      this.writeLock.runExclusive(cwd, async () => {
        /** 失败时前置路径回退告警（与 push/pull 同一口径：成功说明回退路径可用，不打扰） */
        const withWarning = <T extends RemoteOpResult>(result: T): T =>
          warning && !result.ok && !result.canceled
            ? { ...result, stderr: warning + (result.stderr ? `\n${result.stderr}` : "") }
            : result

        if (signal.aborted) return { ok: false, stdout: "", stderr: "操作已取消", canceled: true }

        // 锁内重新解析分支：排队等锁期间用户可能已切分支
        const branch = await this.executor.getCurrentBranch(cwd)
        if (!branch) return withWarning({ ok: false, stdout: "", stderr: "当前处于 detached HEAD 或空仓库，无法合并远程分支" })

        const ref = `${remoteName}/${branch}`
        const refSha = await this.executor
          .execGit(cwd, ["rev-parse", "--verify", "--quiet", `refs/remotes/${remoteName}/${branch}`])
          .then((raw) => raw.trim())
          .catch(() => "")
        if (!refSha) {
          return withWarning({
            ok: false,
            stdout: "",
            stderr: `远程分支 ${ref} 不存在（可能已被删除）。请先点「刷新远程状态」后再试。`,
          })
        }
        if (opts?.expectedRemoteSha && refSha !== opts.expectedRemoteSha) {
          return withWarning({
            ok: false,
            stdout: "",
            stderr: "远程跟踪引用已更新（可能刚完成一次 fetch）。为避免合并进明细中未展示的提交，已中止。"
              + "请关闭弹窗后重新打开「远程差异提交」确认后再合并。",
          })
        }

        try {
          const stdout = await this.executor.execGit(cwd, ["merge", "--no-ff", "--no-edit", ref], signal)
          this.invalidatePushStatusCache(id)
          return { ok: true, stdout: stdout || "", stderr: "" }
        } catch (e: unknown) {
          if (signal.aborted) return { ok: false, stdout: "", stderr: "操作已取消", canceled: true }
          const msg = getErrorMessage(e) || String(e)
          const conflicts = await this.countUnmergedFiles(cwd)
          if (conflicts > 0) {
            this.invalidatePushStatusCache(id)
            return withWarning({ ok: false, stdout: "", stderr: msg, conflicts: true })
          }
          return withWarning({ ok: false, stdout: "", stderr: msg })
        }
      }),
    )
  }

  /** 当前工作区未合并（冲突）文件数（供「合并是否真的产生了冲突」判定） */
  private async countUnmergedFiles(cwd: string): Promise<number> {
    try {
      const raw = await this.executor.execGit(cwd, ["diff", "--name-only", "--diff-filter=U"])
      return raw.trim() ? raw.trim().split("\n").filter(Boolean).length : 0
    } catch {
      return 0
    }
  }

  /**
   * 按路径 fetch 指定远程（--prune 清理已删除远程分支的跟踪引用），供一致性分析与批量刷新使用
   * 支持取消（signal 触发后 kill 子进程）
   */
  async fetchRemoteAt(cwd: string, remoteName: string, opts?: { prune?: boolean, signal?: AbortSignal }): Promise<void> {
    const args = opts?.prune ? ["fetch", "--prune", remoteName] : ["fetch", remoteName]
    await this.executor.execGit(cwd, args, opts?.signal)
  }

  /**
   * 后台「需同步」检查：项目内远程并行（受共享信号量限流）只 fetch 当前分支。
   *
   * 为什么逐个远程都 fetch：检查面对的是「所有已配置平台」的完整状态，任一平台都不能跳过
   * （某平台已最新不代表镜像平台也最新）。单分支 + 不传 `--prune`、不拉 tag/子模块，
   * 把网络体积压到只更新 `refs/remotes/<remote>/<branch>`。
   * 逐远程 behind 不在这里算：调用方随后一次 `loadPushStatus`（for-each-ref）统一算完，
   * 避免每个平台各付一次进程；`remoteOutcomes` 供调度层按远程记录新鲜度/冷却。
   *
   * @returns `failures` fetch 失败（网络/权限/非空 ref 等）的平台数；
   *          `unknown` 无法判定（detached / 首次推送远端尚无该分支）的平台数——**不是失败**。
   * @param opts.branch 已知当前分支（调度器缓存命中时传入，省一次 rev-parse）
   * @param opts.remotes 只检查这些远程（已新鲜/冷却中的远程由调度层过滤）
   */
  async fetchCurrentBranchForProject(
    id: string,
    opts?: { timeoutMs?: number, signal?: AbortSignal, branch?: string, remotes?: string[] },
  ): Promise<{ failures: number, unknown: number, updated: boolean, remoteOutcomes: RemoteCheckOutcome[] }> {
    const project = await this.store.getProjectById(id)
    if (!project) return { failures: 0, unknown: 0, updated: false, remoteOutcomes: [] }

    const { cwd } = createPathWarningContext(project)
    // 国内直连平台优先：60s 预算内先完成 gitee/cnb，github 最慢，放最后（所有平台仍都会 fetch）
    const requested = opts?.remotes?.length ? new Set(opts.remotes) : null
    const remotes = orderRemotesForBackgroundCheck(project).filter(({ name }) => !requested || requested.has(name))
    if (remotes.length === 0) return { failures: 0, unknown: 0, updated: false, remoteOutcomes: [] }

    // 分支名优先用调用方缓存值（调度器已解析过）；否则解析一次
    const branch = opts?.branch ?? await this.executor.getCurrentBranch(cwd)
    // 单分支模式必须先知道分支：detached / unborn 无法构造 refspec，直接按「无法判定」上报
    if (!branch) {
      return {
        failures: 0,
        unknown: remotes.length,
        updated: false,
        remoteOutcomes: remotes.map(({ name }) => ({ name, status: "unknown" })),
      }
    }
    const signal = opts?.signal
    const deadline = opts?.timeoutMs ? Date.now() + opts.timeoutMs : 0
    const refUpdates = createRefUpdateTracker()
    const outcomes = new Map<string, RemoteCheckOutcome["status"]>()

    const classify = (e: unknown): RemoteCheckOutcome["status"] => {
      if (signal?.aborted) return "skipped"
      return isMissingRemoteRefError(getErrorMessage(e)) ? "unknown" : "failed"
    }

    /** 槽位等待也计入本次超时：拿到槽位时只剩剩余时间，不在排队后又重新给满超时 */
    const runFetch = async (name: string, optionalFlags: boolean): Promise<void> => {
      await this.remoteFetchSemaphore.run(async () => {
        if (signal?.aborted) throw new Error("操作已取消")
        const remaining = deadline ? deadline - Date.now() : undefined
        if (remaining !== undefined && remaining <= 0) throw new Error("操作超时")
        await this.executor.execGit(
          cwd,
          buildBranchFetchArgs(name, branch, { optionalFlags }),
          signal,
          remaining,
          (chunk, stream) => {
            if (stream === "stderr") refUpdates.push(name, chunk)
          },
        )
      }, signal)
    }

    const fetchOne = async (name: string, optionalFlags: boolean): Promise<void> => {
      try {
        await runFetch(name, optionalFlags)
        outcomes.set(name, "ok")
      } catch (e: unknown) {
        outcomes.set(name, classify(e))
      }
    }

    if (this.branchFetchOptionalUnsupported) {
      // 老 git 回退：同仓库多远程串行，避免并发 fetch 抢 FETCH_HEAD
      for (const { name } of remotes) {
        if (signal?.aborted) outcomes.set(name, "skipped")
        else await fetchOne(name, false)
      }
    } else {
      const fallback: string[] = []
      await Promise.all(remotes.map(async ({ name }) => {
        if (signal?.aborted) {
          outcomes.set(name, "skipped")
          return
        }
        try {
          await runFetch(name, true)
          outcomes.set(name, "ok")
        } catch (e: unknown) {
          if (!signal?.aborted && isUnknownOptionError(getErrorMessage(e))) {
            // 首次发现老 git：先记下，整批并行任务收尾后再串行重试，避免无开关的并发重试抢锁
            this.branchFetchOptionalUnsupported = true
            fallback.push(name)
          } else {
            outcomes.set(name, classify(e))
          }
        }
      }))
      for (const { name } of remotes) {
        if (!fallback.includes(name)) continue
        if (signal?.aborted) outcomes.set(name, "skipped")
        else await fetchOne(name, false)
      }
    }

    const remoteOutcomes: RemoteCheckOutcome[] = remotes.map(({ name }) => ({
      name,
      status: outcomes.get(name) ?? "skipped",
    }))
    return {
      failures: remoteOutcomes.filter((o) => o.status === "failed").length,
      unknown: remoteOutcomes.filter((o) => o.status === "unknown").length,
      updated: refUpdates.updated,
      remoteOutcomes,
    }
  }

  /**
   * Fetch 项目所有已配置远程，仅更新跟踪分支不合并代码
   *
   * 每个远程 fetch 占 RemoteOps 共享的全局网络槽位（与后台单分支检查同一信号量），
   * 因此外部项目层并发再高也不会放大成 N×M 个同时在飞的 git fetch。
   *
   * @param timeoutMs 单远程 fetch 超时（ms）；缺省走 GitExecutor 的网络超时设置。
   *   后台检测路径应传短超时，避免不可达远程挂满默认 240s。
   * @param signal 取消信号（暂停 / 卸载时中止在飞 fetch）
   * @param remotes 只 fetch 这些远程名（「只刷新这个平台」入口）。
   *   未列出的远程保持上次快照；未知名称直接忽略（配置里没有就不发请求）。
   *   缺省 / 空数组 = 全量（与旧行为一致）。
   * @returns `fetched` 成功的远程名；`errors` 供展示的错误文本（可能含路径回退告警）；
   *   `failures` 失败的**远程数**（不含告警行），供批量刷新汇总「成功 N / 失败 M」；
   *   `updated` 这一轮是否有 ref 真的变动（无变动时调用方可跳过状态重算）。
   */
  async fetchAllForProject(
    id: string,
    opts?: { timeoutMs?: number, signal?: AbortSignal, remotes?: string[] },
  ): Promise<{
    fetched: string[]
    errors: string[]
    failures: number
    updated: boolean
    errorEntries: { remote: string, error: string }[]
  }> {
    const project = await this.store.getProjectById(id)
    if (!project) return { fetched: [], errors: [], failures: 0, updated: false, errorEntries: [] }

    // 路径回退告警前置到错误列表（fetch 失败时用户先看到路径配置问题，而非底层 ENOENT）
    const { cwd, warning } = createPathWarningContext(project)
    const configured = getProjectRemoteNames(project).map((r) => r.name)
    const requested = opts?.remotes?.length ? new Set(opts.remotes) : null
    // 按「已配置」过滤而不是按传入名单：名字失效（远程被删）时自然跳过，不会给 git 传垃圾
    const remotesToFetch = requested ? configured.filter((name) => requested.has(name)) : configured

    if (remotesToFetch.length === 0) {
      return { fetched: [], errors: [], failures: 0, updated: false, errorEntries: [] }
    }

    const fetched: string[] = []
    const errors: string[] = []
    const errorEntries: { remote: string, error: string }[] = []
    /**
     * 本轮是否有 ref 真正变动：git 用 `<old>..<new> ... -> ...` 行报告（含 [new branch]/[deleted]）。
     * 判定按远程分桶（`createRefUpdateTracker`）：多远程并行 fetch 的 chunk 会交错，
     * 共用一个尾部缓冲会把 `->` 切断漏报，导致「刷新远程后徽章不更新」。
     */
    const refUpdates = createRefUpdateTracker()
    /** 单项目刷新共用同一 deadline：排队等全局网络槽位的时间也计入超时 */
    const deadline = opts?.timeoutMs ? Date.now() + opts.timeoutMs : 0
    const results = await Promise.allSettled(
      remotesToFetch.map(async (name) => {
        const capture = (chunk: string, stream: "stdout" | "stderr"): void => {
          if (stream !== "stderr") return
          refUpdates.push(name, chunk)
        }
        // 手动/批量全量刷新也走共享远程 fetch 信号量：全应用同一时刻不超过全局上限，
        // 项目内多远程仍可并行排队，但不会被 gitConcurrency 放大成 N×M 个网络进程。
        await this.remoteFetchSemaphore.run(async () => {
          // 状态刷新只要 refs/remotes：不拉 tag、不递归子模块（与后台单分支检查同一组基础开关）。
          // `--no-write-fetch-head` 让同项目多远程并行刷新不再抢 FETCH_HEAD 锁；
          // 老版本 git 不认该开关时去掉重试一次，并记住结果。
          const withOptional = !this.fullFetchOptionalUnsupported
          const remaining = (): number | undefined => {
            if (!deadline) return undefined
            const left = deadline - Date.now()
            if (left <= 0) throw new Error("操作超时")
            return left
          }
          try {
            await this.executor.execGit(
              cwd,
              buildFullFetchArgs(name, { optionalFlags: withOptional }),
              opts?.signal,
              remaining(),
              capture,
            )
          } catch (e) {
            if (!withOptional || !isUnknownOptionError(getErrorMessage(e))) throw e
            this.fullFetchOptionalUnsupported = true
            await this.executor.execGit(
              cwd,
              buildFullFetchArgs(name, { optionalFlags: false }),
              opts?.signal,
              remaining(),
              capture,
            )
          }
        }, opts?.signal)
        return name
      }),
    )

    for (let i = 0; i < results.length; i++) {
      const r = results[i]
      if (r.status === "fulfilled") { fetched.push(r.value) }
      else {
        const message = r.reason?.message || String(r.reason)
        errors.push(message)
        errorEntries.push({ remote: remotesToFetch[i], error: message })
      }
    }

    // 失败数取 Promise 结果而不是 errors.length：errors 里可能被插入一条路径回退告警
    const failures = results.filter((r) => r.status === "rejected").length
    if (warning && errors.length > 0) { errors.unshift(warning) }
    return { fetched, errors, failures, updated: refUpdates.updated, errorEntries }
  }

  /**
   * 推送前预检：只读探测每个已配置远程的 head，判断是否已被其他客户端推过。
   *
   * 为什么需要：`checkPushStatus` 只比对**本地**跟踪 ref（`for-each-ref refs/remotes`），
   * 它反映的是上次 fetch 时的快照。远程在此期间被推进时本地无从得知，直接推送只能
   * 吃 non-fast-forward 报错。这里用一次 `ls-remote`（不写 refs、不拉对象）把窗口补上。
   *
   * 判定口径：
   * - 远程无该分支（首次推送）→ moved=false，不存在被拒风险；
   * - 本地无跟踪引用（从未 fetch）→ unknown=true，交给 git 自行裁决，不阻塞；
   * - 两侧 sha 不同 → moved=true（可能只是落后，也可能被 force-push 改写），需用户决策；
   * - 命令失败/超时 → unknown=true，同样不阻塞（预检不能变成「网络差就推不出去」）。
   */
  async preflightPush(id: string, opts?: { timeoutMs?: number }): Promise<PushPreflightResult> {
    const project = await this.store.getProjectById(id)
    if (!project) return { needsDecision: false, remotes: [] }

    const cwd = resolveValidPathWithSource(project).path
    const branch = await this.executor.getCurrentBranch(cwd).catch(() => "")
    // detached HEAD / 空仓库：没有可比对的分支，交给推送本身报错
    if (!branch) return { needsDecision: false, remotes: [] }

    // 5s：正常网络一次 ls-remote 约 0.3~1s；超过这个窗口视为无法判定并降级直推，
    // 不能让预检把「网络慢」变成「推不出去」
    const timeoutMs = opts?.timeoutMs ?? 5000
    const remotes = getProjectRemoteNames(project)
    // 没有配置远程：预检无事可做。放在这里早退，省掉一次纯白跑的 `for-each-ref`（~250ms）
    if (remotes.length === 0) return { needsDecision: false, remotes: [] }

    /** 第一步：并行探测各远程 head（网络）。单远程失败只记错误，不拖累其余远程。 */
    const probes = await Promise.all(
      remotes.map(async ({ key, name }) => {
        try {
          const raw = await this.executor.execGit(
            cwd,
            ["ls-remote", "--heads", name, `refs/heads/${branch}`],
            undefined,
            timeoutMs,
          )
          return { key, name, remoteSha: parseLsRemoteSha(raw), error: "" }
        } catch (e: unknown) {
          return { key, name, remoteSha: "", error: getErrorMessage(e) || String(e) }
        }
      }),
    )

    /**
     * 第二步：本地跟踪 ref 的 sha 一次批量读齐。
     *
     * ⚠️ 必须排在网络探测**之后**（这是审查发现的一处顺序缺陷）。本地 refs 会被并发 fetch
     * 写入 —— 后台「需拉取」检测、另一视图的刷新都会跑 fetch。若先读本地再读远程，那句
     * 「本地旧值 vs 远程新值」的不等就等价于 moved，于是弹出假的「远程已被推送，先拉取再推送」
     * 决策框。反序之后本地值只会比远程结果更新，最坏情况退化为漏报（仍由 git 推送本身兜底）。
     *
     * 原实现对每个远程各跑一次 `rev-parse --verify refs/remotes/<remote>/<branch>`，
     * 4 个远程就是 4 次本地进程（每次 ~250ms 进程启动费）。改为一次 `for-each-ref refs/remotes`
     * 后，本地进程从 `1 + R` 降到 2（分支解析 + 批量 refs），总进程 `1 + 2R` → `2 + R`。
     */
    const localShas = await this.readRemoteTrackingShas(cwd)

    // 分类需要 HEAD 的 sha；读不到（空仓库等）时不阻塞，全部按 unknown 处理
    const headSha = await this.executor
      .execGit(cwd, ["rev-parse", "HEAD"])
      .then((raw) => raw.trim())
      .catch(() => "")

    /**
     * 本地 ahead/behind 兜底：`localSha === remoteSha` 只说明**远程没推进**，
     * 不代表一定能推送 —— 本地可能落后/分叉于自己的跟踪 ref（fetch 后又在旧提交上提交、
     * 或 reset 回旧提交）。此时直接推会被 git 拒绝。
     *
     * 取数优先复用本类的 30s 缓存；缓存过期/分支不一致时调用一次 `checkPushStatus`
     * （单次 for-each-ref 覆盖全部远程），绝不为每个远程单独跑 `rev-list`。
     * 失败返回 null，由调用方退化为本地对象分类（仍不联网）。
     */
    let localStatus: PushStatusInfo | null | undefined
    let localStatusPromise: Promise<PushStatusInfo | null> | null = null
    const getLocalStatus = (): Promise<PushStatusInfo | null> => {
      if (localStatus !== undefined) return Promise.resolve(localStatus)
      // 多个远程会并发走到这里：必须单飞，否则每个远程各跑一次 checkPushStatus
      if (!localStatusPromise) {
        localStatusPromise = (async () => {
          const cached = this.pushStatusCache[id]
          if (cached && Date.now() - cached.at <= RemoteOps.PUSH_STATUS_CACHE_TTL_MS && cached.status.branch === branch) {
            return cached.status
          }
          try {
            return await this.checkPushStatus(id, { branch })
          } catch {
            return null
          }
        })()
        void localStatusPromise.then((status) => { localStatus = status })
      }
      return localStatusPromise
    }

    const results = await Promise.all(probes.map(async ({ key, name, remoteSha, error }): Promise<PushPreflightRemote> => {
      if (error) return { key, remoteName: name, moved: false, unknown: true, relation: "unknown", message: error }
      // 远程无该分支（首次推送）：不存在被拒风险
      if (!remoteSha) return { key, remoteName: name, moved: false, unknown: false, relation: "upToDate" }
      const localSha = localShas.get(`refs/remotes/${name}/${branch}`) ?? ""
      if (!localSha) {
        return {
          key,
          remoteName: name,
          moved: false,
          unknown: true,
          relation: "unknown",
          message: "本地无该分支的远程跟踪引用",
        }
      }
      // 跟踪引用与远端一致：远程没推进。但本地相对跟踪引用仍可能落后/分叉，
      // 不能直接判 upToDate（否则推送才吃 non-fast-forward）。
      if (localSha === remoteSha) {
        if (headSha && headSha === remoteSha) {
          return { key, remoteName: name, moved: false, unknown: false, relation: "upToDate" }
        }
        const status = await getLocalStatus()
        const rs = status?.remotes[key]
        // ahead/behind 全 0 且 HEAD 与远程不同，说明缓存/状态不可信：退化为本地对象分类
        if (rs && !rs.error && (rs.ahead > 0 || rs.behind > 0)) {
          if (rs.behind > 0) {
            return {
              key,
              remoteName: name,
              moved: false,
              unknown: false,
              localBehind: true,
              relation: rs.ahead > 0 ? "diverged" : "behind",
            }
          }
          return { key, remoteName: name, moved: false, unknown: false, relation: "localAhead" }
        }
        const classified = await this.classifyRemoteRelation(cwd, headSha, remoteSha)
        return {
          key,
          remoteName: name,
          moved: false,
          unknown: classified.relation === "unknown",
          ...classified,
        }
      }
      const classified = await this.classifyRemoteRelation(cwd, headSha, remoteSha)
      return { key, remoteName: name, moved: true, unknown: false, ...classified }
    }))

    return { needsDecision: results.some((r) => r.moved || r.localBehind), remotes: results }
  }

  /**
   * 判定远端 head 与本地 HEAD 的关系（纯本地对象比较，预检不拉包）。
   *
   * 进程预算：`cat-file -e`（对象存在性）+ `rev-list --left-right --count`（早晚关系）；
   * 只有确认分叉时再多一次 `rev-parse` 取两棵树比较等价性。对象不在本地 → `unknown`，
   * 由调用方降级为「先拉取」，绝不为了分类在预检里下载对象。
   */
  private async classifyRemoteRelation(
    cwd: string,
    headSha: string,
    remoteSha: string,
  ): Promise<Pick<PushPreflightRemote, "relation" | "equivalent">> {
    if (!headSha) return { relation: "unknown" }
    if (headSha === remoteSha) return { relation: "upToDate" }
    const exists = await this.executor
      .execGit(cwd, ["cat-file", "-e", `${remoteSha}^{commit}`])
      .then(() => true)
      .catch(() => false)
    if (!exists) return { relation: "unknown" }

    const countsRaw = await this.executor
      .execGit(cwd, ["rev-list", "--left-right", "--count", `HEAD...${remoteSha}`])
      .catch(() => null)
    if (countsRaw === null) return { relation: "unknown" }
    const [ahead = 0, behind = 0] = countsRaw
      .trim().split(/\s+/).map((n) => Number.parseInt(n, 10) || 0)
    if (behind === 0) return { relation: ahead > 0 ? "localAhead" : "upToDate" }
    if (ahead === 0) return { relation: "behind" }

    const treesRaw = await this.executor
      .execGit(cwd, ["rev-parse", `${headSha}^{tree}`, `${remoteSha}^{tree}`])
      .catch(() => "")
    const [localTree = "", remoteTree = ""] = treesRaw.split("\n").map((line) => line.trim())
    return {
      relation: "diverged",
      equivalent: Boolean(localTree) && localTree === remoteTree,
    }
  }

  /**
   * 推送后逐端校验：各远程分支 head 是否已等于本地 HEAD。
   *
   * 只读网络探测（`ls-remote --heads`，不写 refs、不拉包）。任一远程读取失败/超时只记
   * `unconfirmed`——校验是附加信息，绝不能把已经成功的推送改判成失败。
   * 远端分支不存在（被删/从未推送成功）记 `mismatch` 且 `remoteSha` 为空串。
   *
   * @param opts.keys 只校验这些平台（本次真正推送成功的远程）。单端推送、全部智能跳过时
   *   不再对全部已配置远程各发一次网络请求；传空数组直接返回空结果。
   */
  async verifyRemoteHeads(
    id: string,
    opts?: { timeoutMs?: number, keys?: PlatformKey[] },
  ): Promise<PushVerifyResult> {
    const empty: PushVerifyResult = { branch: "", headSha: "", remotes: [] }
    if (opts?.keys && opts.keys.length === 0) return empty
    const project = await this.store.getProjectById(id)
    if (!project) return empty
    const cwd = resolveValidPathWithSource(project).path
    const branch = await this.executor.getCurrentBranch(cwd).catch(() => "")
    const headSha = await this.executor
      .execGit(cwd, ["rev-parse", "HEAD"])
      .then((raw) => raw.trim())
      .catch(() => "")
    if (!branch || !headSha) return empty

    const timeoutMs = opts?.timeoutMs ?? 5000
    const wanted = opts?.keys ? new Set(opts.keys) : null
    const remotes = getProjectRemoteNames(project).filter((r) => !wanted || wanted.has(r.key))
    if (remotes.length === 0) return { branch, headSha, remotes: [] }

    const results = await Promise.all(remotes.map(async ({ key, name }): Promise<PushVerifyRemote> => {
      try {
        const raw = await this.executor.execGit(
          cwd,
          ["ls-remote", "--heads", name, `refs/heads/${branch}`],
          undefined,
          timeoutMs,
        )
        const remoteSha = parseLsRemoteSha(raw)
        return {
          key,
          remoteName: name,
          state: remoteSha === headSha ? "synced" : "mismatch",
          remoteSha,
        }
      } catch (e: unknown) {
        return {
          key,
          remoteName: name,
          state: "unconfirmed",
          remoteSha: "",
          message: getErrorMessage(e) || String(e),
        }
      }
    }))

    return { branch, headSha, remotes: results }
  }

  /**
   * 一次 `for-each-ref` 读取全部远程跟踪 ref 的 sha（`refs/remotes/<remote>/<branch>` → sha）。
   *
   * 失败返回空映射：与原先逐远程 `rev-parse --verify` 失败同义 —— 预检据此判定
   * 「本地无该分支的远程跟踪引用」→ `unknown=true` 放行直推，不能因为本地 ref 读不到就阻塞推送。
   */
  private async readRemoteTrackingShas(cwd: string): Promise<Map<string, string>> {
    try {
      const raw = await this.executor.execGit(cwd, [
        "for-each-ref",
        "--format=%(refname)%00%(objectname)",
        "refs/remotes",
      ])
      return parseRemoteRefShas(raw)
    } catch {
      return new Map()
    }
  }

  /**
   * 检查项目各远程的推送状态（纯本地比对跟踪 ref，不发起网络请求）
   * @param opts.branch 已知分支名（调用方持有可省一次 rev-parse）
   */
  async checkPushStatus(id: string, opts?: { branch?: string }): Promise<PushStatusInfo> {
    const project = await this.store.getProjectById(id)
    const emptyResult: PushStatusInfo = {
      branch: "",
      remotes: {},
      needsPush: false,
    }

    if (!project) {
      // 项目已删除：不得保留旧分支的智能跳过状态
      delete this.pushStatusCache[id]
      return emptyResult
    }

    const { cwd, warning } = createPathWarningContext(project)

    const status: PushStatusInfo = {
      branch: "",
      remotes: {},
      needsPush: false,
    }

    // detached HEAD 时 getCurrentBranch 返回空串并提前返回，避免构造 remote/HEAD...HEAD 触发 ambiguous argument 被误判为 noUpstream（虚假 needsPush）
    status.branch = opts?.branch ?? await this.executor.getCurrentBranch(cwd)
    if (!status.branch) {
      const configuredRemotes = getProjectRemoteNames(project)
      // 路径回退场景不再静默返回空结果（空态假象）：把告警挂到各已配置远程的 error 字段呈现
      if (warning) {
        for (const { key } of configuredRemotes) {
          status.remotes[key] = { ahead: 0, behind: 0, noUpstream: false, error: warning }
        }
      }
      // detached HEAD 仍可用 `push --all` 推全部分支：all 模式要按「本地分支是否还有独有提交」给结论，
      // 否则卡片推送按钮会一直灰（没有「当前分支」≠ 没有可推送内容）。无远程时不做（推无可推）。
      if (this.pushBranchMode === "all" && !warning && configuredRemotes.length > 0) {
        const pending = await this.countUnpushed(cwd)
        if (pending !== null && pending > 0) {
          status.needsPush = true
          status.needsPushAny = true
        }
      }
      // detached HEAD / 空仓库：缓存里的旧分支 ahead 已失效，必须清掉，
      // 否则 pushToAll 的智能跳过会沿用旧分支判断
      delete this.pushStatusCache[id]
      return status
    }

    // 由 PLATFORM_META 驱动检查
    const remotesToCheck = getProjectRemoteNames(project).map((r) => ({ key: r.key, remoteName: r.name }))

    /**
     * 一次性批量读取全部远程跟踪 ref 的 ahead/behind。
     *
     * 原实现逐远程 `rev-list --left-right --count <remote>/<branch>...HEAD`，即 N 个远程 = N 次 git 进程。
     * 实测（Windows / git 2.53）：每次 git 调用约 250~310ms 的**进程启动费**主导耗时，
     * 故 4 远程项目逐次调用约 1.84s，而单次 `for-each-ref` 仅约 0.29s（**6.4×**）。
     *
     * noUpstream 判定同时变得更稳：ref 不存在时 for-each-ref 不报错、仅缺该行（退出码 0），
     * 可直接按「映射中无该 ref」判定；原先靠正则匹配 rev-list 的 5 套英文报错措辞。
     * ref 不存在时仍复用一次 `rev-list --count HEAD`（ahead 记为本地提交数，保持既有语义）。
     *
     * ⚠️ 必须区分「整体失败」与「该 ref 不存在」：前者是真实故障，若也按 noUpstream 呈现，
     * 会把 git 报错伪装成「远程分支尚未建立」，并因 noUpstream 被视作待推送（platform.ts /
     * usePushStatusView.ts）而误报「领先 N 个提交」。故失败时整体回落为 error 呈现。
     */
    const aheadBehind = await this.readRemoteAheadBehind(cwd, status.branch)

    // HEAD 提交数（懒加载：仅在确有 noUpstream 远程时才发这次进程）
    let headCommitCountPromise: Promise<number> | null = null
    const headCommitCount = async (): Promise<number> => {
      if (headCommitCountPromise === null) {
        headCommitCountPromise = this.executor.execGit(cwd, ["rev-list", "--count", "HEAD"]).then(
          (t) => Number.parseInt(t, 10) || 0,
          () => 0,
        )
      }
      return await headCommitCountPromise
    }

    if (!aheadBehind.ok) {
      // 批量读取整体失败（仓库损坏 / 瞬时 IO 错误等）：与路径回退同样按错误呈现，
      // 不可退化为 noUpstream（否则真实故障会被伪装成「远程分支尚未建立」）
      for (const { key } of remotesToCheck) {
        status.remotes[key] = {
          ahead: 0,
          behind: 0,
          noUpstream: false,
          error: aheadBehind.error,
        }
      }
      this.pushStatusCache[id] = { status, at: Date.now() }
      return status
    }

    const results: { key: PlatformKey, result: RemotePushStatus }[] = []
    for (const { key, remoteName } of remotesToCheck) {
      const refName = `${remoteName}/${status.branch}`
      const counts = aheadBehind.map.get(refName)
      if (counts) {
        results.push({ key, result: { ahead: counts.ahead, behind: counts.behind, noUpstream: false } })
        continue
      }
      // 该远程跟踪 ref 不存在 → noUpstream（与既有语义一致：ahead 取本地提交总数）
      const count = await headCommitCount()
      results.push({ key, result: { ahead: count, behind: 0, noUpstream: true } })
    }

    for (const { key, result } of results) {
      status.remotes[key] = result
      // 聚合判据只看「有没有待推送提交」：空仓库（ahead=0 且 noUpstream）没有内容可推，
      // 不应启用「推送全部 / 强制推送」；单平台按钮仍经 mayAttemptPush 保留尝试能力。
      if (hasUnpushedCommits(result)) status.needsPush = true
    }

    /**
     * all 模式（`git push --all`）补充判据：当前分支没提交可推，不代表其它本地分支也没有。
     *
     * 只在当前分支已无待推送时补一次本地 `rev-list`（绝大多数场景不白付进程）。失败或
     * 计数为 0 都不改结论 —— 宁可少提示，也不误报「有提交待推」。
     * `needsPushAny` 供 UI 区分「当前分支的 ↑N」与「其它分支也有待推送提交」。
     */
    if (this.pushBranchMode === "all" && !status.needsPush && remotesToCheck.length > 0) {
      const pending = await this.countUnpushed(cwd)
      if (pending !== null && pending > 0) {
        status.needsPush = true
        status.needsPushAny = true
      }
    }

    // 缓存用于智能跳过（带时间戳，超时不再复用）
    this.pushStatusCache[id] = { status, at: Date.now() }
    return status
  }

  /**
   * 单次 `for-each-ref` 读取全部 `refs/remotes` 的 ahead/behind（相对 HEAD）。
   *
   * 返回判别联合：`ok: false` 表示**命令整体失败**（仓库损坏 / 瞬时 IO 错误等），
   * 与 `ok: true` 但映射中缺某 ref（该远程确实无上游）语义不同 —— 调用方必须分开处理，
   * 否则真实故障会被伪装成 noUpstream。
   */
  private async readRemoteAheadBehind(
    cwd: string,
    branch: string,
  ): Promise<
    | { ok: true, map: Map<string, { ahead: number, behind: number }> }
    | { ok: false, error: string }
  > {
    try {
      // 只遍历「<远程名>/<当前分支>」形式的 ref，而非全量 refs/remotes。
      //
      // 为什么用 ref 模式过滤而不是取全部再丢弃：
      //   refs/remotes 下除了真实分支 ref 还有符号 ref（origin/HEAD → origin/main 之类，
      //   实测 8 个条目里有 4 个是这类符号 ref），以及同远程的其他分支（feature/x）。
      //   原实现取全部再 `endsWith('/'+branch)` 过滤，遍历量与远程分支总数线性相关；
      //   交给 git 在内部按模式过滤后，输出行数直接降到「远程个数」量级。
      //
      // ⚠️ 模式必须是 `refs/remotes/*/${branch}` 且用单星号：单星号只匹配「远程名」这一段，
      //    分支名本身可含斜杠（feature/login）—— 已实测该模式对含斜杠分支名能精确匹配
      //    到全部对应远程（origin/feature/login、upstream/feature/login）。
      //    切勿写成 `**` 或自行拼接路径，否则会引入匹配面过宽/过窄的问题。
      //
      // ⚠️ 分支名可能含 glob 特殊字符（`*`/`?`/`[`，git 允许但有告警）。此时模式会匹配
      //    到非预期 ref，故下方仍保留一次 endsWith 精确过滤作为兜底 —— 双保险，
      //    代价只是对已收窄的少量结果再判一次后缀。
      const raw = await this.executor.execGit(cwd, [
        "for-each-ref",
        // %00 分隔 refname 与计数：分支名可含空格，按空格切分会错位
        "--format=%(refname:short)%00%(ahead-behind:HEAD)",
        `refs/remotes/*/${branch}`,
      ])
      const all = parseAheadBehind(raw)
      const map = new Map<string, { ahead: number, behind: number }>()
      for (const [refName, counts] of all) {
        // 兜底精确匹配（见上方 glob 特殊字符说明）
        if (refName.endsWith(`/${branch}`)) map.set(refName, counts)
      }
      return { ok: true, map }
    } catch (e: unknown) {
      // 命令失败：不得回落为空映射（那会被下游误判为「所有远程都无上游」）
      return { ok: false, error: getErrorMessage(e) || String(e) }
    }
  }

  /** 失效推送状态缓存（commit 等改变本地提交的操作后调用，防止智能跳过用到陈旧的 ahead=0） */
  invalidatePushStatusCache(id: string): void {
    delete this.pushStatusCache[id]
  }
}
