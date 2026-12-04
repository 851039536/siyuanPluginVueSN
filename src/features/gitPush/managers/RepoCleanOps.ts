// 仓库清理编排：体检扫描（纯 git 可达大文件统计）+ BFG mirror 五步清理工作流
import type { RepoBlobItem, RepoScanResult, BfgCleanPlan, BfgCleanResult, BfgPreflight, BfgRefCoverage, BfgHeadResidue, BfgFetchError } from "../types/meta"
import type { BlobTimeSummary } from "../types/meta"
import type { GitExecutor } from "./GitExecutor"
import type { BfgOps } from "./BfgOps"
import type { BackupOps } from "./BackupOps"
import type { WorktreeOps } from "./WorktreeOps"
import { getNodeFsPathOs } from "@/utils/nodeModules"
import { createBlobTimeParser } from "../utils/blobTimes"
import { BlobCandidates, parseBatchCheckLine, parseCountObjects, parseLsTreeLine, parseRevListObjectLine } from "../utils/repoScanParse"
import type { RepoCleanStep } from "../utils/repoClean"

/** 体检扫描超时（大仓库对象遍历耗时较长） */
const SCAN_TIMEOUT_MS = 120000
/** 清理各阶段超时（mirror clone/bundle/gc 视仓库大小，统一放宽） */
const CLEAN_TIMEOUT_MS = 600000

/** 清理工作流阶段标识（定义在 utils/repoClean，与 UI 的五步清单同源） */
export type { RepoCleanStep }

/** 体检扫描的真实命令阶段（供操作流水线展示；无大文件时 anchor 不会触发） */
export type RepoScanStage = "repoPackScan" | "repoObjectScan" | "repoPathScan" | "repoAnchorScan" | "repoTimeScan"

/**
 * 把清理计划里的 glob 转成正则（只做文件名/目录名匹配，与 BFG 的 `--delete-files` /
 * `--delete-folders` 语义对齐：BFG 匹配的是**名字**而不是完整路径）。
 *
 * 有意只支持 `*` 与 `?`：`parseGlobs` 已按逗号拆过值，`{a,b}` 这类花括号语法进不来；
 * 大小写不敏感（Windows 用户预期），与 BFG 在 Windows 上的行为一致。
 */
function globToRegExp(glob: string): RegExp {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")
  return new RegExp(`^${escaped}$`, "i")
}

/** 取消（而非超时/失败）造成的拒绝：体检的附加事实可以降级，但取消必须一路上抛 */
function isCanceled(error: unknown): boolean {
  return error instanceof Error && error.message === "操作已取消"
}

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
   * 仓库体检：.git 体积汇总 + 可达 blob 大文件 Top N。
   *
   * 五条命令全部流式消费（`execGitLines`），内存只与「超阈值 blob 数 + Top 8N 候选」有关，
   * 与对象总数无关——原实现把 `cat-file`/`rev-list`/`log --raw` 的全量输出读成字符串，
   * 在 >10MB 输出（约 18 万对象）时会被 maxBuffer 直接杀掉，恰好是大仓库场景。
   *
   * 口径与旧实现一致：只统计**可达** blob；`oversized*` 只算 `size > threshold` 的可达 blob；
   * `topBlobs` 降序取前 N；anchor 只用候选集判定。
   *
   * @param signal 中止信号（面板切换项目/卸载时取消）；取消会 reject("操作已取消")
   */
  async scan(
    projectPath: string,
    thresholdMb: number,
    onStage?: (stage: RepoScanStage) => void,
    topN = 50,
    signal?: AbortSignal,
  ): Promise<RepoScanResult> {
    const thresholdBytes = thresholdMb * 1024 * 1024

    // 1. 体积汇总（size-pack / count 为人类可读串；输出很小，无需流式）
    onStage?.("repoPackScan")
    const countRaw = await this.executor.execGit(projectPath, ["count-objects", "-vH"], signal, SCAN_TIMEOUT_MS)
    const { packSize, objectCount } = parseCountObjects(countRaw)

    // 2. 全部对象 hash→type/size（--batch-all-objects 无需 stdin；--unordered 提速，顺序无关）
    //    只保留候选：超阈值 blob（精确计数用）+ 体积 Top 8N（列表用），不再建全量表。
    onStage?.("repoObjectScan")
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

    // 3. 可达对象 hash→路径（树对象行无路径；同一 blob 多路径时保留最后出现）
    onStage?.("repoPathScan")
    const pathByHash = new Map<string, string>()
    await this.executor.execGitLines(projectPath, ["rev-list", "--objects", "--all"], {
      signal,
      timeoutMs: SCAN_TIMEOUT_MS,
      onLine: (line) => {
        const parsed = parseRevListObjectLine(line)
        if (!parsed || !parsed.path || candidates.sizeOf(parsed.hash) === undefined) return
        pathByHash.set(parsed.hash, parsed.path)
      },
    })

    // 4. join：仅统计「可达」blob（不可达对象会在 gc 后消失，纳入统计误导）
    const all: RepoBlobItem[] = []
    let oversizedCount = 0
    let oversizedBytes = 0
    for (const [hash, size] of candidates.entries()) {
      const path = pathByHash.get(hash)
      if (!path) continue
      all.push({ hash, path, size, anchor: "local" })
      if (size > thresholdBytes) {
        oversizedCount++
        oversizedBytes += size
      }
    }
    all.sort((a, b) => b.size - a.size)

    // 5. 锚定来源分类（BFG 清理后残留诊断）：
    //    本地分支/标签可达集与远程跟踪引用可达集各跑一遍；只判定候选 hash，不建全量集合。
    //    仅被远程跟踪引用锚定 → "remote"（远端仍是旧历史）；两者皆非 → "other"（stash 等其他引用）
    if (all.length > 0) {
      onStage?.("repoAnchorScan")
      const wanted = new Set(all.map((item) => item.hash))
      const localSet = new Set<string>()
      const remoteSet = new Set<string>()
      await Promise.all([
        this.collectReachableHashes(projectPath, ["rev-list", "--objects", "--branches", "--tags"], wanted, localSet, signal),
        this.collectReachableHashes(projectPath, ["rev-list", "--objects", "--glob=refs/remotes/*"], wanted, remoteSet, signal),
      ])
      for (const item of all) {
        if (localSet.has(item.hash)) continue
        item.anchor = remoteSet.has(item.hash) ? "remote" : "other"
      }
    }

    // 6. 附加事实：Top N 的变更时间线与「是否仍在 HEAD」标记。
    //    附加信息允许缺失（超大仓库 git log --raw 可能超时），失败只降级不阻断体检；取消除外。
    onStage?.("repoTimeScan")
    const topBlobs = all.slice(0, topN)
    await this.attachBlobFacts(projectPath, topBlobs, signal)

    return {
      packSize,
      objectCount,
      topBlobs,
      oversizedCount,
      oversizedBytes,
      scannedAt: new Date().toISOString(),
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
      if (isCanceled(error)) throw error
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

  /** 读取 Top N blob 的变更时间线（`git log --raw` 单次扫描，见 utils/blobTimes） */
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
   * 只读：工作区状态 / rebase 残留 / Java / jar 就绪情况一次取齐。
   */
  async preflight(projectPath: string): Promise<BfgPreflight> {
    const [wt, rebaseStuck, java, jar] = await Promise.all([
      this.worktreeOps.getWorkingTreeStatus(projectPath),
      this.worktreeOps.isInRebaseState(projectPath),
      this.bfgOps.detectJava(),
      this.bfgOps.getJarState(),
    ])
    return {
      rebaseStuck,
      dirty: wt.hasChanges,
      javaOk: java.ok,
      javaVersion: java.version,
      javaPath: java.path,
      jarOk: jar.jarOk,
      jarPath: jar.jarPath,
    }
  }

  /**
   * 统计「本地已重写、但强推覆盖不到」的引用：其它本地分支 + 全部本地标签。
   *
   * 背景：强推只推当前分支（`RemoteOps.forcePushToAll` → `push --force-with-lease <remote> <branch>`），
   * 这两类引用不会随强推更新，结果页需要把它们显式列出来，否则用户会以为「强推完就都干净了」。
   */
  async countUnpushedRefs(projectPath: string): Promise<BfgRefCoverage> {
    const [branch, headsRaw, tagsRaw] = await Promise.all([
      this.executor.getCurrentBranch(projectPath).catch(() => ""),
      this.executor.execGit(projectPath, ["for-each-ref", "--format=%(refname:short)", "refs/heads"]),
      this.executor.execGit(projectPath, ["for-each-ref", "--format=%(refname:short)", "refs/tags"]),
    ])
    const heads = headsRaw.split("\n").map((s) => s.trim()).filter(Boolean)
    const tags = tagsRaw.split("\n").map((s) => s.trim()).filter(Boolean)
    return {
      currentBranch: branch,
      otherBranches: heads.filter((name) => name !== branch).length,
      tags: tags.length,
    }
  }

  /**
   * 清理后复查「目标文件是否仍被 HEAD 的最新提交引用」。
   *
   * BFG 默认保护最新提交（未传 `--no-blob-protection`），目标文件若在 HEAD 里就根本不会被清；
   * 这里直接拿 HEAD 的树按清理计划复判一次，给结果页一个可观测结论。
   *
   * @returns null = 无法复查（空仓库 / 输出超过缓冲区 / 计划里没有可判定的策略）
   */
  async findPlanResidueInHead(projectPath: string, plan: BfgCleanPlan, limit = 20): Promise<BfgHeadResidue | null> {
    const minBytes = plan.stripBiggerThanMb * 1024 * 1024
    const fileMatchers = plan.deleteFileGlobs.map(globToRegExp)
    const folderMatchers = plan.deleteFolderGlobs.map(globToRegExp)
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
      return null
    }
    return count > 0 ? { count, sample } : null
  }

  /** 依据清理计划组装 bfg 命令行参数（多 glob 合并为单值 {g1,g2} — BFG fileMatcher 单值语义） */
  private buildBfgArgs(plan: BfgCleanPlan, replaceRulesFile?: string): string[] {
    const args: string[] = []
    if (plan.stripBiggerThanMb > 0) args.push("--strip-blobs-bigger-than", `${plan.stripBiggerThanMb}M`)
    if (plan.deleteFileGlobs.length > 0) args.push("--delete-files", `{${plan.deleteFileGlobs.join(",")}}`)
    if (plan.deleteFolderGlobs.length > 0) args.push("--delete-folders", `{${plan.deleteFolderGlobs.join(",")}}`)
    if (plan.replaceRules.length > 0 && replaceRulesFile) args.push("--replace-text", replaceRulesFile)
    return args
  }

  /**
   * BFG 清理五步工作流（全程只读原仓库工作区，回写阶段才动引用）：
   * backup(bundle 全量备份) → mirror(clone --mirror) → bfg(重写) → gc(镜像压缩) → sync(CAS 回写引用 + 本地 gc)
   *
   * 回写用**单个 `update-ref --stdin` 事务**：任一引用的旧值对不上就整批回滚，
   * 不会出现「部分分支已重写、标签没重写」的混合状态（原实现逐引用更新，失败即半途）。
   */
  async cleanRepo(
    projectPath: string,
    plan: BfgCleanPlan,
    callbacks: {
      /** 只回传步骤标识：步骤序号由 UI 的 STEPS 顺序推导，避免两边各维护一份编号 */
      onStep?: (step: RepoCleanStep) => void
      onOutput?: (chunk: string) => void
    } = {},
  ): Promise<BfgCleanResult> {
    const node = getNodeFsPathOs()
    if (!node) throw new Error("Node 环境不可用")
    const { fs, path, os } = node

    // ── 前置检查（与向导检查页同一函数：rebase 残留 / 脏工作区 / Java / jar）──
    const pre = await this.preflight(projectPath)
    if (pre.rebaseStuck) {
      throw new Error("仓库处于 rebase 中断状态，请先完成或中止 rebase 再执行清理")
    }
    if (pre.dirty) {
      throw new Error("工作区存在未提交变更，请先提交或暂存（stash）后再执行清理")
    }

    const durations: Record<string, number> = {}
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gpclean-"))
    const mirrorPath = path.join(tmpDir, "mirror.git")

    try {
      // 清理前体积（必须在任何重写/gc 之前测量，否则前后对比失真）。
      // 放在 try 内：这里抛错时临时目录同样要被 finally 回收（否则每次失败泄漏一个 mirror 目录）。
      const sizeBefore = await this.measureRepoSize(projectPath)

      // ── 步骤 1：bundle 全量备份（单文件可用 git clone 恢复）──
      const stepStart = (name: string) => { durations[name] = Date.now() }
      const stepEnd = (name: string) => { durations[name] = Date.now() - durations[name] }

      callbacks.onStep?.("backup")
      stepStart("backup")
      const backupPath = await this.backupOps.createBackup(projectPath, "bfg")
      stepEnd("backup")

      // ── 步骤 2：mirror 裸仓库克隆（本地克隆，对象 hardlink 共享）──
      callbacks.onStep?.("mirror")
      stepStart("mirror")
      await this.executor.execGit(projectPath, ["clone", "--mirror", projectPath, mirrorPath], undefined, CLEAN_TIMEOUT_MS, callbacks.onOutput)
      stepEnd("mirror")

      // ── 步骤 3：bfg 重写（replace 规则写临时文件，随 tmpDir 销毁）──
      callbacks.onStep?.("bfg")
      stepStart("bfg")
      if (!pre.javaOk) throw new Error("未检测到可用的 Java 运行时，请安装 Java 后重试")
      if (!pre.jarOk) throw new Error("bfg.jar 不存在，请先下载或手动指定路径")

      let replaceFile: string | undefined
      if (plan.replaceRules.length > 0) {
        replaceFile = path.join(tmpDir, "replace-rules.txt")
        fs.writeFileSync(replaceFile, plan.replaceRules.join("\n"), "utf8")
      }
      const bfgArgs = this.buildBfgArgs(plan, replaceFile)
      if (bfgArgs.length === 0) throw new Error("清理计划为空：至少配置一项清理策略")
      const bfg = await this.bfgOps.runBfg(pre.jarPath, pre.javaPath, [...bfgArgs, mirrorPath], path.dirname(mirrorPath), callbacks.onOutput)
      // BFG 内部错误（典型：杀软占住临时对象导致 jgit 写盘 AccessDenied）不改变退出码，
      // 这里显式提取后带回结果页，避免「日志里有 ERROR 但结果页显示成功」掩盖未完整重写。
      const bfgWarnings = bfg.warnings
      stepEnd("bfg")

      // ── 步骤 4：镜像内 gc 压缩（reflog 过期 + 立即 prune，物理清除被替换 blob）──
      callbacks.onStep?.("gc")
      stepStart("gc")
      await this.expireAndGc(mirrorPath, callbacks.onOutput, true)
      stepEnd("gc")

      // ── 步骤 5：回写原仓库（CAS 事务逐引用校验，任一失败整批不生效）──
      callbacks.onStep?.("sync")
      stepStart("sync")
      await this.executor.execGit(
        projectPath,
        ["fetch", mirrorPath, "+refs/heads/*:refs/bfg-clean/heads/*", "+refs/tags/*:refs/bfg-clean/tags/*"],
        undefined, CLEAN_TIMEOUT_MS,
      )
      await this.writeBackRefs(projectPath)

      // 当前分支 reset 同步 index/worktree（HEAD 受 BFG 保护，内容理论不变；防操作期间有残留差异）
      await this.executor.execGit(projectPath, ["reset", "--hard"], undefined, CLEAN_TIMEOUT_MS)

      // 删除临时命名空间引用（失败路径由 finally 兜底）
      await this.removeTempRefs(projectPath)

      // 原仓库本地瘦身（不带 --aggressive 提速；远端强推后仍需 fetch --prune 才完全瘦身）
      await this.expireAndGc(projectPath, callbacks.onOutput, false)
      stepEnd("sync")

      // ── 前后体积对比 ──
      const sizeAfter = await this.readPackSize(projectPath)

      return {
        sizeBefore,
        sizeAfter,
        backupPath,
        durations,
        warnings: bfgWarnings,
      }
    } finally {
      // 回写失败/取消时也要清掉临时命名空间引用与 mirror 临时目录
      await this.removeTempRefs(projectPath).catch(() => undefined)
      try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch { /* 忽略清理失败 */ }
    }
  }

  /**
   * CAS 回写分支/标签（`update-ref --stdin` 事务）。
   *
   * fetch 已把 mirror 分支写入 `refs/bfg-clean/heads/<short>`、标签写入 `refs/bfg-clean/tags/<short>`；
   * 这里逐引用带上旧值，配合事务语义做到「要么全改、要么全不改」。
   */
  private async writeBackRefs(projectPath: string): Promise<void> {
    const lines: string[] = ["start"]
    for (const kind of ["heads", "tags"] as const) {
      const refPrefix = `refs/${kind}`
      const localRefs = await this.executor.execGit(projectPath, ["for-each-ref", "--format=%(refname)", refPrefix])
      for (const ref of localRefs.split("\n").filter(Boolean)) {
        const short = ref.slice(refPrefix.length + 1)
        const newHash = await this.executor.execGit(projectPath, ["rev-parse", `refs/bfg-clean/${kind}/${short}`])
        const oldHash = await this.executor.execGit(projectPath, ["rev-parse", ref])
        // update-ref --stdin 的 update 三参语义：<ref> <newvalue> <oldvalue>（旧值不匹配即失败）
        lines.push(`update ${ref} ${newHash} ${oldHash}`)
      }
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
  private async removeTempRefs(projectPath: string): Promise<void> {
    const raw = await this.executor.execGit(projectPath, ["for-each-ref", "--format=%(refname)", "refs/bfg-clean"])
    const refs = raw.split("\n").filter(Boolean)
    if (refs.length === 0) return
    await this.executor.execGitStreaming(
      projectPath,
      ["update-ref", "--stdin"],
      `${refs.map((ref) => `delete ${ref}`).join("\n")}\n`,
      { timeoutMs: CLEAN_TIMEOUT_MS },
    )
  }

  /** 测量仓库 .git 打包体积（size-pack，字节）：清理前后对比、强推收尾后刷新结果卡都走这里 */
  async measureRepoSize(projectPath: string): Promise<number> {
    return this.readPackSize(projectPath)
  }

  /** 读取 .git 打包体积（count-objects size-pack，字节） */
  private async readPackSize(projectPath: string): Promise<number> {
    const raw = await this.executor.execGit(projectPath, ["count-objects", "-vH"], undefined, SCAN_TIMEOUT_MS)
    return parseCountObjects(raw).packSize
  }

  /**
   * reflog 过期 + 立即 prune（清理与收尾共用）。
   * @param aggressive 真 = 压缩镜像（多一次全量重压）；假 = 原仓库提速
   */
  private async expireAndGc(
    repoPath: string,
    onOutput: ((chunk: string) => void) | undefined,
    aggressive: boolean,
  ): Promise<void> {
    await this.executor.execGit(repoPath, ["reflog", "expire", "--expire=now", "--all"], undefined, CLEAN_TIMEOUT_MS)
    await this.executor.execGit(
      repoPath,
      ["gc", "--prune=now", ...(aggressive ? ["--aggressive"] : [])],
      undefined, CLEAN_TIMEOUT_MS, onOutput,
    )
  }

  /**
   * BFG 强推后收尾：fetch --prune 同步全部远程跟踪引用（推送已更新的引用随 push 即时刷新，
   * 远端已删除的分支被 prune）+ reflog 过期 + gc 物理清除本地残留。
   * 注意：远端仍存在的未重写分支（如旧发布分支）不会被 prune —— 体检将以「远程引用」标注其锚定的大文件。
   */
  async finalizeBfgClean(
    projectPath: string,
    onOutput?: (chunk: string) => void,
  ): Promise<{ fetchErrors: BfgFetchError[] }> {
    const remotesRaw = await this.executor.execGit(projectPath, ["remote"])
    const remotes = remotesRaw.split("\n").map((s) => s.trim()).filter(Boolean)

    const fetchErrors: BfgFetchError[] = []
    for (const remote of remotes) {
      try {
        await this.executor.execGit(projectPath, ["fetch", "--prune", remote], undefined, CLEAN_TIMEOUT_MS, onOutput)
      } catch (e) {
        // 单个远程 fetch 失败不阻断收尾（其余远程 + gc 照常执行）
        fetchErrors.push({ remote, error: e instanceof Error ? e.message : String(e) })
      }
    }

    await this.expireAndGc(projectPath, onOutput, false)
    return { fetchErrors }
  }
}
