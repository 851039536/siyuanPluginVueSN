// 仓库清理编排：体检扫描（纯 git 可达大文件统计）+ BFG mirror 清理工作流（首步备份可跳过）
import type { RepoBlobItem, RepoScanResult, BfgCleanOptions, BfgCleanPlan, BfgCleanResult, BfgPreflight, BfgRemoteCoverage, BfgHeadResidue, BfgFetchError, RepoRemoteRef, RepoRemoteRefState } from "../types/meta"
import type { RepoFootprint } from "../types/meta"
import type { BlobTimeSummary } from "../types/meta"
import type { GitExecutor } from "./GitExecutor"
import type { BfgOps } from "./BfgOps"
import type { BackupOps } from "./BackupOps"
import type { WorktreeOps } from "./WorktreeOps"
import { getNodeFsPathOs } from "@/utils/nodeModules"
import { createBlobTimeParser } from "../utils/blobTimes"
import { BlobCandidates, parseBatchCheckLine, parseCountObjects, parseLsTreeLine, parseRevListObjectLine } from "../utils/repoScanParse"
import type { RepoCleanStep } from "../utils/repoClean"
import { BFG_MIN_JAVA_MAJOR, blobNameMatcher } from "../utils/repoClean"
import { buildBfgArgs } from "../utils/bfgPlan"
import { isCanceledError } from "../utils/errors"

/** 体检扫描超时（大仓库对象遍历耗时较长） */
const SCAN_TIMEOUT_MS = 120000
/** 清理各阶段超时（mirror clone/bundle/gc 视仓库大小，统一放宽） */
const CLEAN_TIMEOUT_MS = 600000
/**
 * 远端引用逐条祖先判定的预算：每条一次 `rev-list --left-right --count`
 * （一次给出「本地独有 / 远端独有」两边的数量，取代原先两次 merge-base）。
 * 分叉/落后的引用通常只有个位数；超出预算的按「不一致」保守处理，不能让体检被上百个分支拖死。
 */
const MAX_ANCESTRY_CHECKS = 50

/** 体检扫描的真实命令阶段（供操作流水线展示；无大文件时 anchor 不会触发） */
export type RepoScanStage = "repoPackScan" | "repoObjectScan" | "repoPathScan" | "repoAnchorScan" | "repoTimeScan"

export class RepoCleanOps {
  private executor: GitExecutor
  private bfgOps: BfgOps
  private worktreeOps: WorktreeOps
  /** 清理前的 bundle 备份（与 reset 共用，按用途分目录） */
  private backupOps: BackupOps

  constructor(executor: GitExecutor, bfgOps: BfgOps, worktreeOps: WorktreeOps, backupOps: BackupOps) {
    this.executor = executor
    this.bfgOps = bfgOps
    this.worktreeOps = worktreeOps
    this.backupOps = backupOps
  }

  // ── 体检扫描（纯 git，零外部依赖）──

  /**
   * 仓库体检：.git 体积汇总 + 全部可达超阈值大文件列表。
   *
   * 五条主命令全部流式消费（`execGitLines`），内存只与「超阈值 blob 数 + Top 8N 候选」有关，
   * 与对象总数无关——原实现把 `cat-file`/`rev-list`/`log --raw` 的全量输出读成字符串，
   * 在 >10MB 输出（约 18 万对象）时会被 maxBuffer 直接杀掉，恰好是大仓库场景。
   * 只有存在 remote 锚定时才额外跑一次 refs 覆盖度查询（逐分支 merge-base 有进程成本）。
   *
   * 只统计**可达** blob：`oversized*` 只算 `size > threshold` 的可达 blob；
   * `topBlobs` 列出全部超阈值可达 blob（降序），只有不足 N 条时才用最大的非超阈值 blob
   * 补足 N 行，保留「至少 Top N 浏览」的兜底；anchor 只用候选集判定。
   *
   * 同时统计 `reachableObjectCount`（本次 rev-list 的行数）：列表里只出现 refs 可达 blob，
   * 而 `packSize` 包含仅被 reflog/悬空持有的旧历史。两个数字一起交给 UI 解释口径差，
   * 不然就会出现「打包体积 200MB、超阈值大文件 0」这种看起来像 bug 的组合。
   *
   * @param options.onStage 阶段回调（供操作流水线展示真实命令）
   * @param options.topN 列表兜底条数（默认 50）：超阈值条目全部列出、不受它截断；
   *   仅当超阈值条目不足时用最大的 blob 补齐。候选集实际保留 8N 用于去重排序
   * @param options.signal 中止信号（面板切换项目/卸载时取消）；取消会 reject("操作已取消")
   */
  async scan(
    projectPath: string,
    thresholdMb: number,
    options: {
      onStage?: (stage: RepoScanStage) => void
      topN?: number
      signal?: AbortSignal
    } = {},
  ): Promise<RepoScanResult> {
    const { onStage, signal } = options
    const topN = options.topN ?? 50
    const thresholdBytes = thresholdMb * 1024 * 1024

    onStage?.("repoPackScan")
    const pack = await this.readPackSummary(projectPath, signal)

    onStage?.("repoObjectScan")
    const candidates = await this.collectBlobCandidates(projectPath, thresholdBytes, topN, signal)

    onStage?.("repoPathScan")
    const reachable = await this.collectReachableBlobs(projectPath, candidates, thresholdBytes, signal)

    // 锚定分类只在有可达候选时才有意义；无大文件时锚定阶段整个跳过（流水线据此标「跳过」）
    if (reachable.blobs.length > 0) {
      onStage?.("repoAnchorScan")
      await this.classifyAnchors(projectPath, reachable.blobs, signal)
    }

    // 附加事实：Top N 的变更时间线与「是否仍在 HEAD」标记。
    // 附加信息允许缺失（超大仓库 git log --raw 可能超时），失败只降级不阻断体检；取消除外。
    // 没有任何可达 blob（空仓库）时不起这条命令，阶段保持 pending 由流水线标「跳过」，
    // 不能先上报再空跑——那会把没执行的阶段展示成「已完成」。
    // reachable.blobs 已按体积降序：前 N 条恒为最大的 N 个，所以「index < topN || 超阈值」
    // 等价于「全部超阈值 blob ∪ 体积最大 N 个」——超阈值的不论多少条都全部列出，
    // 不足 N 条时才用最大的非超阈值 blob 补齐展示。旧实现 slice(0, topN) 会把
    // 第 51 条起的超阈值大文件截掉，与本页「超阈值大文件」的统计口径不一致。
    const topBlobs = reachable.blobs.filter((item, index) => index < topN || item.size > thresholdBytes)
    if (topBlobs.length > 0) {
      onStage?.("repoTimeScan")
      await this.attachBlobFacts(projectPath, topBlobs, signal)
    }

    // 远端残留清单：把「远程引用」从一句模糊结论变成可执行的具体分支名单。
    // 只在确实存在 remote 锚定时才跑（要逐条 merge-base），普通干净仓库不付这个成本。
    const hasRemoteAnchor = reachable.blobs.some((item) => item.anchor === "remote")
    const coverage = hasRemoteAnchor
      ? await this.getRemoteRefCoverage(projectPath, signal).catch((error: unknown) => {
        if (isCanceledError(error)) throw error
        return null
      })
      : null

    return {
      packSize: pack.packSize,
      objectCount: pack.objectCount,
      reachableObjectCount: reachable.reachableObjectCount,
      topBlobs,
      oversizedCount: reachable.oversizedCount,
      oversizedBytes: reachable.oversizedBytes,
      scannedAt: new Date().toISOString(),
      // 只展示前 20 条（完整条数另给），避免几百个远程分支把结果对象撑大
      ...(coverage && coverage.stale.length > 0
        ? { remoteStale: coverage.stale.slice(0, 20), remoteStaleCount: coverage.stale.length }
        : {}),
    }
  }

  /** 阶段 1：.git 体积汇总（`count-objects -v` 输出很小，无需流式；size-pack 是 KiB 整数） */
  private async readPackSummary(
    projectPath: string,
    signal?: AbortSignal,
  ): Promise<{ packSize: number, objectCount: number }> {
    const raw = await this.executor.execGit(projectPath, ["count-objects", "-v"], signal, SCAN_TIMEOUT_MS)
    return parseCountObjects(raw)
  }

  /**
   * 阶段 2：全部对象的 hash→type/size 流式扫描，只保留候选。
   * `--batch-all-objects` 无需 stdin，`--unordered` 提速且顺序无关；
   * 候选集 = 超阈值 blob（精确计数用）+ 体积 Top 8N（列表用），不建全量表。
   */
  private async collectBlobCandidates(
    projectPath: string,
    thresholdBytes: number,
    topN: number,
    signal?: AbortSignal,
  ): Promise<BlobCandidates> {
    const candidates = new BlobCandidates(topN, thresholdBytes)
    await this.executor.execGitLines(
      projectPath,
      ["cat-file", "--batch-check", "--batch-all-objects", "--unordered"],
      {
        signal,
        timeoutMs: SCAN_TIMEOUT_MS,
        onLine: (line) => {
          const parsed = parseBatchCheckLine(line)
          // 输出格式：<hash> <type> <size>（missing 行无 size）；只关心 blob
          if (parsed?.type !== "blob") return
          candidates.add(parsed.hash, parsed.size)
        },
      },
    )
    return candidates
  }

  /**
   * 阶段 3+4：把候选与「可达对象 → 路径」join，得到可达 blob 列表与超阈值统计。
   *
   * 只统计「refs 可达」blob：不可达对象会在 gc 后消失，纳入统计会误导用户。
   * 可达对象只计数、不建集合（`reachableObjectCount` 用于解释打包体积的口径差）。
   */
  private async collectReachableBlobs(
    projectPath: string,
    candidates: BlobCandidates,
    thresholdBytes: number,
    signal?: AbortSignal,
  ): Promise<{
    blobs: RepoBlobItem[]
    oversizedCount: number
    oversizedBytes: number
    reachableObjectCount: number
  }> {
    // 树对象行无路径；同一 blob 多路径时保留最后出现
    const pathByHash = new Map<string, string>()
    let reachableObjectCount = 0
    await this.executor.execGitLines(projectPath, ["rev-list", "--objects", "--all"], {
      signal,
      timeoutMs: SCAN_TIMEOUT_MS,
      onLine: (line) => {
        // 每行一个对象（commit 行只有 hash、没有路径），空行不计
        if (line.trim()) reachableObjectCount++
        const parsed = parseRevListObjectLine(line)
        if (!parsed || !parsed.path || candidates.sizeOf(parsed.hash) === undefined) return
        pathByHash.set(parsed.hash, parsed.path)
      },
    })

    const blobs: RepoBlobItem[] = []
    let oversizedCount = 0
    let oversizedBytes = 0
    for (const [hash, size] of candidates.entries()) {
      const path = pathByHash.get(hash)
      if (!path) continue
      blobs.push({ hash, path, size, anchor: "local" })
      if (size > thresholdBytes) {
        oversizedCount++
        oversizedBytes += size
      }
    }
    blobs.sort((a, b) => b.size - a.size)
    return { blobs, oversizedCount, oversizedBytes, reachableObjectCount }
  }

  /**
   * 阶段 5：锚定来源分类（BFG 清理后残留诊断）。
   *
   * 本地分支/标签可达集与远程跟踪引用可达集各跑一遍，只判定候选 hash，不建全量集合：
   * 仅被远程跟踪引用锚定 → `remote`（远端仍是旧历史）；两者皆非 → `other`（stash 等其他引用）。
   */
  private async classifyAnchors(
    projectPath: string,
    blobs: RepoBlobItem[],
    signal?: AbortSignal,
  ): Promise<void> {
    const wanted = new Set(blobs.map((item) => item.hash))
    const localSet = new Set<string>()
    const remoteSet = new Set<string>()
    await Promise.all([
      this.collectReachableHashes(projectPath, ["rev-list", "--objects", "--branches", "--tags"], wanted, localSet, signal),
      this.collectReachableHashes(projectPath, ["rev-list", "--objects", "--glob=refs/remotes/*"], wanted, remoteSet, signal),
    ])
    for (const item of blobs) {
      if (localSet.has(item.hash)) continue
      item.anchor = remoteSet.has(item.hash) ? "remote" : "other"
    }
  }

  /** 把某个 rev-list 结果里属于 wanted 的 hash 收进 target（只关心候选，内存有界） */
  private async collectReachableHashes(
    projectPath: string,
    args: string[],
    wanted: ReadonlySet<string>,
    target: Set<string>,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.executor.execGitLines(projectPath, args, {
      signal,
      timeoutMs: SCAN_TIMEOUT_MS,
      onLine: (line) => {
        const parsed = parseRevListObjectLine(line)
        if (parsed && wanted.has(parsed.hash)) target.add(parsed.hash)
      },
    })
  }

  /**
   * 给 Top N blob 附加展示用事实：变更时间线（首次/最后/提交数）+ 是否仍在 HEAD。
   * 两条 git 命令各自独立降级：任一失败只是对应字段缺失，不影响体检主结果；取消则上抛。
   */
  private async attachBlobFacts(projectPath: string, blobs: RepoBlobItem[], signal?: AbortSignal): Promise<void> {
    if (blobs.length === 0) return
    const wanted = new Set(blobs.map((b) => b.hash))
    const degrade = (error: unknown) => {
      if (isCanceledError(error)) throw error
      return null
    }
    const [times, headHashes] = await Promise.all([
      this.readBlobTimes(projectPath, wanted, signal).catch(degrade),
      this.readHeadBlobHashes(projectPath, wanted, signal).catch(degrade),
    ])
    for (const blob of blobs) {
      const t = times?.get(blob.hash)
      if (t) {
        blob.firstSeenAt = new Date(t.firstEpoch * 1000).toISOString()
        blob.lastChangedAt = new Date(t.lastEpoch * 1000).toISOString()
        blob.touchCount = t.count
      }
      if (headHashes) blob.inHead = headHashes.has(blob.hash)
    }
  }

  /** 读取展示列表 blob 的变更时间线（`git log --raw` 单次扫描，见 utils/blobTimes） */
  private async readBlobTimes(
    projectPath: string,
    wanted: ReadonlySet<string>,
    signal?: AbortSignal,
  ): Promise<Map<string, BlobTimeSummary>> {
    const parser = createBlobTimeParser(wanted)
    await this.executor.execGitLines(
      projectPath,
      ["log", "--all", "--raw", "--no-renames", "--no-abbrev", "--format=%ct"],
      { signal, timeoutMs: SCAN_TIMEOUT_MS, onLine: parser.feed },
    )
    return parser.result()
  }

  /** 读取 HEAD 树内、且属于 wanted 的 blob hash（空仓库 / 无 HEAD 时命令失败，由调用方降级） */
  private async readHeadBlobHashes(
    projectPath: string,
    wanted: ReadonlySet<string>,
    signal?: AbortSignal,
  ): Promise<Set<string>> {
    const hashes = new Set<string>()
    await this.executor.execGitLines(projectPath, ["ls-tree", "-r", "HEAD"], {
      signal,
      timeoutMs: SCAN_TIMEOUT_MS,
      onLine: (line) => {
        // 格式：<mode> <type> <hash>\t<path>（path 可能含空格，故先按 tab 切掉）
        const tab = line.indexOf("\t")
        if (tab < 0) return
        const meta = line.slice(0, tab).trim().split(/\s+/)
        if (meta.length >= 3 && meta[1] === "blob" && wanted.has(meta[2])) hashes.add(meta[2])
      },
    })
    return hashes
  }

  // ── BFG 五步清理工作流 ──

  /**
   * BFG 前置检查（向导检查页与 cleanRepo 共用，避免两处判定口径漂移）。
   * 只读：工作区状态 / rebase 残留 / detached / shallow / Java / jar 一次取齐。
   */
  async preflight(projectPath: string): Promise<BfgPreflight> {
    const [wt, rebaseStuck, detached, shallow, java, jar] = await Promise.all([
      this.worktreeOps.getWorkingTreeStatus(projectPath),
      this.worktreeOps.isInRebaseState(projectPath),
      this.isDetachedHead(projectPath),
      this.isShallowRepo(projectPath),
      this.bfgOps.detectJava(),
      this.bfgOps.getJarState(),
    ])
    return {
      rebaseStuck,
      dirty: wt.hasChanges,
      detached,
      shallow,
      javaOk: java.ok,
      javaVersion: java.version,
      javaMajor: java.major,
      javaPath: java.path,
      jarOk: jar.jarOk,
      jarPath: jar.jarPath,
    }
  }

  /**
   * HEAD 是否有提交但不在任何分支上（detached）。
   *
   * 空仓库（unborn）的 `branch --show-current` 也返回空串，必须再用 HEAD 可解析性区分：
   * 只有「HEAD 存在但无分支」才是 detached，此时 BFG 不改写该提交，清理等于没做。
   */
  private async isDetachedHead(projectPath: string): Promise<boolean> {
    const branch = await this.executor.getCurrentBranch(projectPath).catch(() => "")
    if (branch) return false
    try {
      await this.executor.execGit(projectPath, ["rev-parse", "--verify", "HEAD"])
      return true
    } catch {
      return false
    }
  }

  /** 是否浅克隆（git 2.15+ 支持 --is-shallow-repository；旧版按 false 兜底，不误拦） */
  private async isShallowRepo(projectPath: string): Promise<boolean> {
    try {
      const raw = await this.executor.execGit(projectPath, ["rev-parse", "--is-shallow-repository"])
      return raw.trim() === "true"
    } catch {
      return false
    }
  }

  /**
   * 读取全部远端跟踪引用的覆盖状态（强推/收尾之后实测）。
   *
   * 为什么需要它：`refs/remotes/*` 里可能有**本地根本没有同名分支**的远程分支（如旧发布分支）。
   * BFG 只重写本地分支、强推也只推当前分支，这类分支的旧历史会一直留着；
   * 旧实现只统计「其它本地分支 + 标签」，既看不到它们，也无法判断远端是否真的指向新历史——
   * 这正是「强推完成、重扫仍显示远程引用」的根源。
   *
   * 除「远端仍是旧历史」外还区分两种相对位置：`behind`（本地领先，正常未推送）与
   * `ahead`（本地落后：清理后强推会覆盖远端独有提交，向导检查页必须阻断）。
   *
   * @param signal 中止信号（体检/结果页刷新时随视图取消）
   */
  async getRemoteRefCoverage(projectPath: string, signal?: AbortSignal): Promise<BfgRemoteCoverage> {
    const raw = await this.executor.execGit(
      projectPath,
      ["for-each-ref", "--format=%(refname)%00%(objectname)", "refs/heads", "refs/tags", "refs/remotes"],
      signal,
      SCAN_TIMEOUT_MS,
    )
    const heads = new Map<string, string>()
    const tags: string[] = []
    const remoteRefs: Array<{ remote: string, branch: string, sha: string }> = []
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue
      const [refname = "", sha = ""] = line.split("\0")
      if (!refname || !sha) continue
      if (refname.startsWith("refs/heads/")) {
        heads.set(refname.slice("refs/heads/".length), sha)
      } else if (refname.startsWith("refs/tags/")) {
        tags.push(refname.slice("refs/tags/".length))
      } else if (refname.startsWith("refs/remotes/")) {
        const rest = refname.slice("refs/remotes/".length)
        const slash = rest.indexOf("/")
        if (slash <= 0) continue
        const branch = rest.slice(slash + 1)
        // `<remote>/HEAD` 是符号引用，本身不锚定独立历史
        if (branch === "HEAD") continue
        remoteRefs.push({ remote: rest.slice(0, slash), branch, sha })
      }
    }

    const refs: RepoRemoteRef[] = []
    let ancestryChecks = 0
    for (const item of remoteRefs) {
      const localSha = heads.get(item.branch) ?? ""
      let state: RepoRemoteRefState
      if (!localSha) {
        state = "remote-only"
      } else if (localSha === item.sha) {
        state = "synced"
      } else if (ancestryChecks < MAX_ANCESTRY_CHECKS) {
        ancestryChecks++
        state = await this.classifyRemoteRef(projectPath, localSha, item.sha, signal)
      } else {
        // 超过预算不再逐条判定：按「不一致」保守计入，避免把远端旧历史漏报成已同步
        state = "diverged"
      }
      refs.push({ remote: item.remote, branch: item.branch, state, localSha, remoteSha: item.sha })
    }

    if (signal?.aborted) throw new Error("操作已取消")
    const currentBranch = await this.executor.getCurrentBranch(projectPath).catch(() => "")
    return {
      currentBranch,
      refs,
      stale: refs.filter((ref) => ref.state === "diverged" || ref.state === "remote-only"),
      tags,
    }
  }

  /**
   * 判定某个远端跟踪引用相对本地同名分支的位置（一次 `rev-list --left-right --count`）。
   *
   * 输出 `<left> <right>`：左 = 只在本地分支的提交数，右 = 只在远端的提交数。
   * `behind` = 本地独有（正常的未推送提交）；`ahead` = 远端独有（本地落后，清理后强推会覆盖它们）；
   * 两边都有 → `diverged`。用一条命令替代两次 `merge-base --is-ancestor`：
   * 预算按「每条引用一次」计，也不会把 rev-list 的真实错误当成「不是祖先」静默吞掉。
   */
  private async classifyRemoteRef(
    projectPath: string,
    localSha: string,
    remoteSha: string,
    signal?: AbortSignal,
  ): Promise<RepoRemoteRefState> {
    try {
      // 两端用本地...远端顺序：与 rev-list --left-right 的左右字段一一对应，勿按直觉颠倒
      const raw = await this.executor.execGit(
        projectPath,
        ["rev-list", "--left-right", "--count", `${localSha}...${remoteSha}`],
        signal,
        SCAN_TIMEOUT_MS,
      )
      const [left = "0", right = "0"] = raw.trim().split(/\s+/)
      const localOnly = Number.parseInt(left, 10) || 0
      const remoteOnly = Number.parseInt(right, 10) || 0
      if (localOnly > 0 && remoteOnly === 0) return "behind"
      if (localOnly === 0 && remoteOnly > 0) return "ahead"
      // 两边都有独有提交（无法判定时也走这里）：交给「分叉」告警而不是已同步
      return "diverged"
    } catch {
      // 取消不能被当成「分叉」吞掉：否则扫描会在已取消的状态下继续跑完
      if (signal?.aborted) throw new Error("操作已取消")
      return "diverged"
    }
  }

  /**
   * 清理后复查「目标文件是否仍被 HEAD 的最新提交引用」。
   *
   * BFG 默认保护最新提交（未传 `--no-blob-protection`），目标文件若在 HEAD 里就根本不会被清；
   * 这里直接拿 HEAD 的树按清理计划复判一次，给结果页一个可观测结论。
   *
   * @returns null = 计划里没有可判定的策略；`unavailable` = 复查命令本身失败（不是「干净」）
   */
  async findPlanResidueInHead(projectPath: string, plan: BfgCleanPlan, limit = 20): Promise<BfgHeadResidue | null> {
    const minBytes = plan.stripBiggerThanMb * 1024 * 1024
    const fileMatchers = plan.deleteFileGlobs.map(blobNameMatcher)
    const folderMatchers = plan.deleteFolderGlobs.map(blobNameMatcher)
    if (minBytes <= 0 && fileMatchers.length === 0 && folderMatchers.length === 0) return null

    const sample: string[] = []
    let count = 0
    try {
      // `-l` 带 blob 体积；流式解析，大仓库也不会撞 maxBuffer
      await this.executor.execGitLines(projectPath, ["ls-tree", "-r", "-l", "HEAD"], {
        timeoutMs: SCAN_TIMEOUT_MS,
        onLine: (line) => {
          const parsed = parseLsTreeLine(line)
          if (!parsed || parsed.type !== "blob" || !Number.isFinite(parsed.size)) return
          const name = parsed.path.slice(parsed.path.lastIndexOf("/") + 1)
          const folders = parsed.path.split("/").slice(0, -1)
          const hit = (minBytes > 0 && parsed.size > minBytes)
            || fileMatchers.some((re) => re.test(name))
            || folderMatchers.some((re) => folders.some((seg) => re.test(seg)))
          if (!hit) return
          count++
          if (sample.length < limit) sample.push(parsed.path)
        },
      })
    } catch {
      // 复查命令失败（超时 / 空仓库 / 输出异常）不能当成「HEAD 很干净」：
      // 这是用户判断「本轮到底清没清掉」的唯一依据，必须显式告诉它「没查成」。
      return { count: 0, sample: [], unavailable: true }
    }
    return count > 0 ? { count, sample } : null
  }

  /**
   * BFG 清理工作流（前四步只读原仓库；回写阶段才动引用，并用 reset --hard 对齐工作区）：
   * backup(bundle 全量备份，可用 `skipBackup` 跳过) → mirror(clone --mirror) → bfg(重写)
   * → gc(镜像压缩) → sync(CAS 回写引用 + 本地 gc)
   *
   * 回写用**单个 `update-ref --stdin` 事务**：任一引用的旧值对不上就整批回滚，
   * 不会出现「部分分支已重写、标签没重写」的混合状态（原实现逐引用更新，失败即半途）。
   *
   * 失败语义分两段：回写**之前**任一步失败都 reject（引用完全未动，重跑安全）；
   * 回写**之后**的收尾（重置工作区/清理临时引用/本地 gc/体积复测）失败只记入
   * `postCleanWarnings` 并照常返回——历史已经改写，把整轮报成失败会诱导用户重复清理。
   *
   * @param signal 中止信号：BFG 进程会被 kill、后续 git 命令不再发起；引用要么未改、要么已按事务改完
   * @param options.skipBackup 跳过 bundle 全量备份（向导里取消勾选「清理前自动备份」）。
   *   刻意放在最后一位：既有调用点只用到前四个位置参数，加在末尾不会动到它们。
   *   注意跳过备份后收尾仍会 `reflog expire --now` + `gc --prune=now`，旧历史无法从本地找回。
   */
  async cleanRepo(
    projectPath: string,
    plan: BfgCleanPlan,
    callbacks: {
      /** 只回传步骤标识：步骤序号由 UI 的 STEPS 顺序推导，避免两边各维护一份编号 */
      onStep?: (step: RepoCleanStep) => void
      onOutput?: (chunk: string) => void
    } = {},
    signal?: AbortSignal,
    options: BfgCleanOptions = {},
  ): Promise<BfgCleanResult> {
    const node = getNodeFsPathOs()
    if (!node) throw new Error("Node 环境不可用")
    const { fs, path, os } = node

    // ── 前置检查：全部判定放在花磁盘之前 ──
    // 原实现把 Java/jar 检查放在 bundle 备份与 mirror 克隆之后：缺 Java 时也要先做几分钟备份，
    // 既浪费时间又留下一个无用的 bundle。
    const pre = await this.preflight(projectPath)
    if (pre.rebaseStuck) {
      throw new Error("仓库处于 rebase 中断状态，请先完成或中止 rebase 再执行清理")
    }
    if (pre.dirty) {
      throw new Error("工作区存在未提交变更，请先提交或暂存（stash）后再执行清理")
    }
    if (pre.detached) {
      throw new Error("HEAD 处于 detached 状态，BFG 不会重写它；请先切换到分支再清理")
    }
    if (pre.shallow) {
      throw new Error("浅克隆仓库缺少完整历史，请先执行 git fetch --unshallow 再清理")
    }
    if (!pre.javaOk) {
      throw new Error("未检测到可用的 Java 运行时，请安装 Java 后重试")
    }
    // 只在「确认低于门槛」时拦截：版本串解析不出来（major = 0）宁可放行，交给 BFG 自己报错
    if (pre.javaMajor > 0 && pre.javaMajor < BFG_MIN_JAVA_MAJOR) {
      throw new Error(`BFG 需要 Java ${BFG_MIN_JAVA_MAJOR} 或更高（当前 Java ${pre.javaMajor}）：请升级 Java，或在设置中指定 java 路径`)
    }
    if (!pre.jarOk) {
      throw new Error("bfg.jar 不存在，请先下载或手动指定路径")
    }

    const durations: Record<string, number> = {}
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gpclean-"))
    const mirrorPath = path.join(tmpDir, "mirror.git")

    try {
      // 清理前体积（必须在任何重写/gc 之前测量，否则前后对比失真）。
      // 放在 try 内：这里抛错时临时目录同样要被 finally 回收（否则每次失败泄漏一个 mirror 目录）。
      const sizeBefore = await this.measureRepoSize(projectPath)

      // ── 步骤 1（可选）：bundle 全量备份（单文件可用 git clone 恢复）──
      const stepStart = (name: string) => { durations[name] = Date.now() }
      const stepEnd = (name: string) => { durations[name] = Date.now() - durations[name] }

      // 备份是可选步（向导里可取消勾选）：跳过时既不回传 onStep、也不写 durations，
      // 步骤条的序号由 UI 用同一份 cleanStepsOf() 过滤，两边口径一致。
      let backupPath = ""
      if (!options.skipBackup) {
        callbacks.onStep?.("backup")
        stepStart("backup")
        backupPath = await this.backupOps.createBackup(projectPath, "bfg")
        stepEnd("backup")
      }

      // ── 步骤 2：mirror 裸仓库克隆（本地克隆，对象 hardlink 共享）──
      callbacks.onStep?.("mirror")
      stepStart("mirror")
      await this.executor.execGit(projectPath, ["clone", "--mirror", projectPath, mirrorPath], signal, CLEAN_TIMEOUT_MS, callbacks.onOutput)
      stepEnd("mirror")

      // ── 步骤 3：bfg 重写（replace 规则写临时文件，随 tmpDir 销毁）──
      callbacks.onStep?.("bfg")
      stepStart("bfg")

      let replaceFile: string | undefined
      if (plan.replaceRules.length > 0) {
        replaceFile = path.join(tmpDir, "replace-rules.txt")
        fs.writeFileSync(replaceFile, plan.replaceRules.join("\n"), "utf8")
      }
      const bfgArgs = buildBfgArgs(plan, replaceFile)
      if (bfgArgs.length === 0) throw new Error("清理计划为空：至少配置一项清理策略")
      const bfg = await this.bfgOps.runBfg(pre.jarPath, pre.javaPath, [...bfgArgs, mirrorPath], path.dirname(mirrorPath), callbacks.onOutput, signal)
      // BFG 内部错误（典型：杀软占住临时对象导致 jgit 写盘 AccessDenied）不改变退出码，
      // 这里显式提取后带回结果页，避免「日志里有 ERROR 但结果页显示成功」掩盖未完整重写。
      const bfgWarnings = bfg.warnings
      // 出现内部错误时，mirror 可能缺对象：回写前先验连通性，否则会把缺对象的提交写进真实分支。
      if (bfgWarnings) await this.assertMirrorConnectivity(mirrorPath, backupPath)
      stepEnd("bfg")

      // ── 步骤 4：镜像内 gc 压缩（reflog 过期 + 立即 prune，物理清除被替换 blob）──
      callbacks.onStep?.("gc")
      stepStart("gc")
      await this.expireAndGc(mirrorPath, callbacks.onOutput, true, signal)
      stepEnd("gc")

      // 回写前复核工作区：清理可能跑了数分钟，期间外部编辑器改的文件会被 reset --hard 静默丢弃。
      const wtDuringClean = await this.worktreeOps.getWorkingTreeStatus(projectPath)
      if (wtDuringClean.hasChanges) {
        throw new Error("清理期间工作区出现未提交变更，已中止回写（仓库引用未改动）；请先 stash 后重试")
      }

      // ── 步骤 5：回写原仓库（CAS 事务逐引用校验，任一失败整批不生效）──
      callbacks.onStep?.("sync")
      stepStart("sync")
      await this.executor.execGit(
        projectPath,
        ["fetch", mirrorPath, "+refs/heads/*:refs/bfg-clean/heads/*", "+refs/tags/*:refs/bfg-clean/tags/*"],
        signal, CLEAN_TIMEOUT_MS,
      )
      await this.writeBackRefs(projectPath, signal)

      // 回写之后引用已事务性生效：以下收尾步骤**一律不抛**，失败降级为 postCleanWarnings。
      // 原因：这里任一失败都意味着「历史已重写、只是收尾没做完」，把它报成整轮失败会诱导用户
      // 重复清理，父面板也不会重扫，界面继续显示清理前的旧数字（比不清理更难排查）。
      // 也刻意不再传 signal：回写完成后必须把 index/worktree 与新引用对齐，取消不能停在半路；
      // 本地 gc 本来就不受取消约束（见下方注释）。
      const postCleanWarnings: string[] = []
      const runPostCleanStep = async (label: string, step: () => Promise<void>): Promise<void> => {
        try {
          await step()
        } catch (error: unknown) {
          postCleanWarnings.push(`${label}：${error instanceof Error ? error.message : String(error)}`)
        }
      }

      // 当前分支 reset 同步 index/worktree（HEAD 受 BFG 保护，内容理论不变；防操作期间有残留差异）
      await runPostCleanStep("重置工作区", async () => {
        await this.executor.execGit(projectPath, ["reset", "--hard"], undefined, CLEAN_TIMEOUT_MS)
      })

      // 删除临时命名空间引用（失败路径由 finally 兜底）
      await runPostCleanStep("清理临时引用", () => this.removeTempRefs(projectPath))

      // 原仓库本地瘦身（不带 --aggressive 提速；远端强推后仍需 fetch --prune 才完全瘦身）。
      // 这一步发生在回写成功之后，取消视图不应把已完成的清理判成失败，故不传 signal。
      await runPostCleanStep("本地压缩", () => this.expireAndGc(projectPath, callbacks.onOutput, false))
      stepEnd("sync")

      // ── 前后体积对比（复测失败退化为清理前体积，不能因此让整轮失败）──
      let sizeAfter: number
      try {
        sizeAfter = await this.readPackSize(projectPath)
      } catch (error: unknown) {
        sizeAfter = sizeBefore
        postCleanWarnings.push(`体积复测：${error instanceof Error ? error.message : String(error)}`)
      }

      return {
        sizeBefore,
        sizeAfter,
        backupPath,
        durations,
        warnings: bfgWarnings,
        // BFG 在「没有任何提交需要改写」时仍以 0 退出：显式带回，避免空计划/错 glob 被展示成清理成功
        noop: bfg.noop,
        ...(postCleanWarnings.length > 0 ? { postCleanWarnings } : {}),
      }
    } finally {
      // 回写失败/取消时也要清掉临时命名空间引用与 mirror 临时目录
      await this.removeTempRefs(projectPath).catch(() => undefined)
      try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch { /* 忽略清理失败 */ }
    }
  }

  /**
   * BFG 报告内部错误后校验 mirror 的对象连通性。
   *
   * 只在 warnings 非空时执行：全量 fsck 在大仓库上很贵，正常路径不该付这个成本。
   * 校验失败必须中止回写 —— 引用指向缺失对象比「清理失败」更糟，后续所有 git 操作都会炸。
   */
  private async assertMirrorConnectivity(repoPath: string, backupPath: string): Promise<void> {
    try {
      await this.executor.execGit(repoPath, ["fsck", "--connectivity-only", "--no-dangling"], undefined, CLEAN_TIMEOUT_MS)
    } catch (e: unknown) {
      const detail = e instanceof Error ? e.message : String(e)
      // 备份是可选的：跳过时不能打印一个空路径（用户会以为备份丢了），要明确说「本次没建」。
      const backupLine = backupPath
        ? `备份：${backupPath}\n`
        : "本次未创建备份（已取消勾选「清理前自动备份」），回写已中止，仓库引用保持原样。\n"
      throw new Error(
        "BFG 运行中出现对象写盘错误，镜像仓库连通性校验未通过，已中止回写（仓库引用未改动）。\n"
        + backupLine
        + "常见原因是杀软/索引器占用 %TEMP% 里的临时对象：请把临时目录加入排除后重跑。\n"
        + detail,
      )
    }
  }

  /**
   * CAS 回写分支/标签（`update-ref --stdin` 事务）。
   *
   * fetch 已把 mirror 分支写入 `refs/bfg-clean/heads/<short>`、标签写入 `refs/bfg-clean/tags/<short>`；
   * 这里逐引用带上旧值，配合事务语义做到「要么全改、要么全不改」。
   *
   * 新旧 sha 各用一次 `for-each-ref` 取齐：原实现每条引用两次 `rev-parse`，
   * 标签多的仓库会多出成百上千个 git 进程。
   */
  private async writeBackRefs(projectPath: string, signal?: AbortSignal): Promise<void> {
    const [localRaw, cleanedRaw] = await Promise.all([
      this.executor.execGit(projectPath, ["for-each-ref", "--format=%(refname)%00%(objectname)", "refs/heads", "refs/tags"], signal),
      this.executor.execGit(projectPath, ["for-each-ref", "--format=%(refname)%00%(objectname)", "refs/bfg-clean/heads", "refs/bfg-clean/tags"], signal),
    ])
    const cleaned = new Map<string, string>()
    for (const line of cleanedRaw.split("\n")) {
      if (!line.trim()) continue
      const [refname = "", sha = ""] = line.split("\0")
      if (refname && sha) cleaned.set(refname, sha)
    }

    const lines: string[] = ["start"]
    for (const line of localRaw.split("\n")) {
      if (!line.trim()) continue
      const [refname = "", oldHash = ""] = line.split("\0")
      if (!refname || !oldHash) continue
      const kind = refname.startsWith("refs/heads/") ? "heads" : refname.startsWith("refs/tags/") ? "tags" : ""
      if (!kind) continue
      const short = refname.slice(`refs/${kind}/`.length)
      const newHash = cleaned.get(`refs/bfg-clean/${kind}/${short}`)
      if (!newHash || newHash === oldHash) continue
      // update-ref --stdin 的 update 三参语义：<ref> <newvalue> <oldvalue>（旧值不匹配即失败）
      lines.push(`update ${refname} ${newHash} ${oldHash}`)
    }
    if (lines.length === 1) return
    lines.push("prepare", "commit")
    await this.executor.execGitStreaming(
      projectPath,
      ["update-ref", "--stdin"],
      `${lines.join("\n")}\n`,
      { timeoutMs: CLEAN_TIMEOUT_MS },
    )
  }

  /** 删除 `refs/bfg-clean/*` 临时引用（幂等：没有就什么都不做） */
  private async removeTempRefs(projectPath: string, signal?: AbortSignal): Promise<void> {
    const raw = await this.executor.execGit(projectPath, ["for-each-ref", "--format=%(refname)", "refs/bfg-clean"], signal)
    const refs = raw.split("\n").filter(Boolean)
    if (refs.length === 0) return
    await this.executor.execGitStreaming(
      projectPath,
      ["update-ref", "--stdin"],
      `${refs.map((ref) => `delete ${ref}`).join("\n")}\n`,
      { timeoutMs: CLEAN_TIMEOUT_MS },
    )
  }

  /**
   * 仓库占用快照（全部项目快筛）：只读一条 `count-objects -v`，不枚举对象、不联网。
   *
   * 与 scan 的差别是「回答哪个仓库最占空间」而不是「哪个仓库有大文件」：
   * 不跑 cat-file / rev-list / log，因此 N 个项目也只是 N 条轻量命令。
   * 用 `-v` 而不是 `-vH`：`-v` 是 KiB 整数（解析时 ×1024），1 KiB 粒度比 `-vH`
   * 两位小数 MiB 更细；代价是 <1 KiB 的小仓库会显示 0。
   * 口径是 `.git` 总占用 = 松散对象（size）+ 打包体积（size-pack），不含工作区。
   *
   * @param signal 取消信号；取消时 reject("操作已取消")
   */
  async measureFootprint(projectPath: string, signal?: AbortSignal): Promise<RepoFootprint> {
    const raw = await this.executor.execGit(projectPath, ["count-objects", "-v"], signal)
    const { packSize, looseSize, objectCount } = parseCountObjects(raw)
    return {
      packSize,
      looseSize,
      gitBytes: packSize + looseSize,
      objectCount,
      scannedAt: new Date().toISOString(),
    }
  }

  /**
   * 解析仓库的公共对象库目录，作为「同一份 objects 只测一次」的分组键。
   *
   * worktree 与 `--reference` 克隆共享 .git/objects：逐个项目 count-objects 会把同一份 pack
   * 重复计入排行与合计。普通仓库返回相对 `.git`，linked worktree 返回主仓绝对路径，
   * 统一 resolve；Windows 再转小写，避免盘符大小写不同把同一库拆成两组。
   *
   * @returns 归一化后的目录路径（只作分组键，不用于展示）
   */
  async getGitCommonDir(projectPath: string, signal?: AbortSignal): Promise<string> {
    const raw = (await this.executor.execGit(projectPath, ["rev-parse", "--git-common-dir"], signal)).trim()
    const node = getNodeFsPathOs()
    if (!node) return `${projectPath}\0${raw}`
    const resolved = node.path.resolve(projectPath, raw)
    return node.path.sep === "\\" ? resolved.toLowerCase() : resolved
  }

  /** 测量仓库 .git 打包体积（size-pack，字节）：清理前后对比、强推收尾后刷新结果卡都走这里 */
  async measureRepoSize(projectPath: string): Promise<number> {
    return this.readPackSize(projectPath)
  }

  /** 读取 .git 打包体积（count-objects size-pack，字节；用 -v 保留原始精度） */
  private async readPackSize(projectPath: string): Promise<number> {
    const raw = await this.executor.execGit(projectPath, ["count-objects", "-v"], undefined, SCAN_TIMEOUT_MS)
    return parseCountObjects(raw).packSize
  }

  /**
   * 回收未被引用的历史对象：reflog 过期 + `gc --prune=now`，返回前后打包体积。
   *
   * 为什么单独成一个动作：体检的 `packSize` 包含仅被 reflog（或悬空）持有的旧历史 ——
   * 典型来源是强推/重写历史后，`refs/remotes/*` 的 reflog 旧值还指向旧远端 tip。
   * 大文件列表只统计 refs 可达 blob，所以这类仓库会表现为「200MB 却没有大文件」；
   * 单独跑 `git gc` 也删不掉（reflog 仍引用那些旧提交），必须先把 reflog 过期。
   *
   * 不可逆：reflog 清空后旧提交无法找回；调用方必须先二次确认，且不建 bundle 备份
   * （备份体积会抵消回收本身的意义）。
   */
  async reclaimUnreachable(
    projectPath: string,
    signal?: AbortSignal,
  ): Promise<{ packSizeBefore: number, packSizeAfter: number }> {
    const packSizeBefore = await this.readPackSize(projectPath)
    await this.expireAndGc(projectPath, undefined, false, signal)
    const packSizeAfter = await this.readPackSize(projectPath)
    return { packSizeBefore, packSizeAfter }
  }

  /**
   * reflog 过期 + 立即 prune（清理与收尾共用）。
   * @param aggressive 真 = 压缩镜像（多一次全量重压）；假 = 原仓库提速
   * @param signal 中止信号（镜像压缩阶段可取消；本地瘦身阶段调用方不传）
   */
  private async expireAndGc(
    repoPath: string,
    onOutput: ((chunk: string) => void) | undefined,
    aggressive: boolean,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.executor.execGit(repoPath, ["reflog", "expire", "--expire=now", "--all"], signal, CLEAN_TIMEOUT_MS)
    await this.executor.execGit(
      repoPath,
      ["gc", "--prune=now", ...(aggressive ? ["--aggressive"] : [])],
      signal, CLEAN_TIMEOUT_MS, onOutput,
    )
  }

  /**
   * 对全部远程执行 `fetch --prune`，只同步远程跟踪引用（不 gc）。
   *
   * 体检的「远程引用」判定完全基于本地 `refs/remotes/*`：远端删除分支不会回写本地，
   * 过期缓存会让体检一直报告「远端仍有旧历史」。这个动作是唯一的离线补正手段，
   * 由体检面板的「重新校验」与 BFG 强推收尾共用。
   *
   * @param timeoutMs 单远程超时；缺省走 GitExecutor 的网络超时（用户显式触发的复核不额外放宽）
   * @param signal 中止信号：取消会一路上抛，不会被记成某个远程的 fetch 失败
   * @returns fetchErrors 逐远程失败记录：单个远程失败不阻断其余远程
   */
  async pruneRemoteTrackingRefs(
    projectPath: string,
    opts: { timeoutMs?: number, onOutput?: (chunk: string) => void, signal?: AbortSignal } = {},
  ): Promise<{ fetchErrors: BfgFetchError[] }> {
    const remotesRaw = await this.executor.execGit(projectPath, ["remote"])
    const remotes = remotesRaw.split("\n").map((s) => s.trim()).filter(Boolean)

    const fetchErrors: BfgFetchError[] = []
    for (const remote of remotes) {
      try {
        await this.executor.execGit(projectPath, ["fetch", "--prune", remote], opts.signal, opts.timeoutMs, opts.onOutput)
      } catch (e) {
        if (isCanceledError(e)) throw e
        fetchErrors.push({ remote, error: e instanceof Error ? e.message : String(e) })
      }
    }
    return { fetchErrors }
  }

  /**
   * BFG 强推后收尾：fetch --prune 同步全部远程跟踪引用（推送已更新的引用随 push 即时刷新，
   * 远端已删除的分支被 prune）+ reflog 过期 + gc 物理清除本地残留。
   *
   * 注意：远端仍存在的未重写分支（如旧发布分支、或本地根本没有同名分支的远程分支）不会被 prune，
   * 体检会继续以「远程引用」标注其锚定的大文件；结果页用 getRemoteRefCoverage 把具体分支列出来。
   */
  async finalizeBfgClean(
    projectPath: string,
    onOutput?: (chunk: string) => void,
    signal?: AbortSignal,
  ): Promise<{ fetchErrors: BfgFetchError[] }> {
    const { fetchErrors } = await this.pruneRemoteTrackingRefs(projectPath, {
      timeoutMs: CLEAN_TIMEOUT_MS,
      onOutput,
      signal,
    })
    await this.expireAndGc(projectPath, onOutput, false)
    return { fetchErrors }
  }
}
