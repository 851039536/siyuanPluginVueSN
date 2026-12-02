/**
 * 本地提交索引的读取与增量补齐（领域实现）
 *
 * 从 GitPushManager 门面下沉。索引正确性红线：这里的任何判定都不得改变，
 * 增量结果必须与直接跑 git log 逐字段等价（见 AGENTS.md 硬性约定 7）。
 */
import type { NumstatCommit } from "../reportMetrics"
import type { GitProject } from "../types/storage"
import type { CommitIndex } from "./CommitIndex"
import type { ReportOps } from "./ReportOps"
import { buildRootHash, rootHashGitDir, rootHashOid } from "./CommitIndex"
import { canSkipScan, isIndexComplete, nextCoveredDays } from "./indexCoverage"
import { resolveValidPath } from "../utils"
import { sliceByDays } from "../utils/commitLogTime"

export interface IndexedCommitLogDeps {
  getIndex(): Promise<CommitIndex | null>
  reportOps: ReportOps
  getIndexMaxCommits(): Promise<number>
  persistIndexMeta(): Promise<void>
  logIndexCall(
    project: GitProject,
    source: string,
    startedAt: number,
    returned: number,
    scanned: number,
    indexedTotal: number,
  ): void
}

export interface IndexedCommitLogResult {
  commits: NumstatCommit[]
  source: "index" | "incremental" | "git"
  complete: boolean
}

/**
 * 打印一次索引调用的来源与耗时。
 *
 * `source=index` 且 `新扫描=0` 即表示「完全复用了本地索引、没有跑 git log」——
 * 这是确认索引生效最直接的证据。耗时含 HEAD 快照（rev-parse）与索引读盘，
 * 与改造前「全量 git log --numstat」的耗时对比即收益。
 *
 * 用 console.warn 而非 console.info：仓库 lint 规则只允许 warn/error（no-console）。
 */
export function logIndexCall(
  project: GitProject,
  source: string,
  startedAt: number,
  returned: number,
  scanned: number,
  indexedTotal: number,
): void {
  console.warn(
    `[gitPush][索引] ${project.name} source=${source} 耗时=${Date.now() - startedAt}ms 返回=${returned} 条 新扫描=${scanned} 条 索引总量=${indexedTotal} 条`,
  )
}

/**
 * 读取提交日志：优先复用本地索引，缺失或失效时增量补抓，任何异常降级为直接跑 git。
 * @param project 项目
 * @param opts maxCount / sinceDays / forceRebuild
 * @param deps 门面注入的索引、只读 git 操作与元数据持久化
 */
export async function loadIndexedCommitLog(
  project: GitProject,
  opts: { maxCount?: number, sinceDays?: number, forceRebuild?: boolean } | undefined,
  deps: IndexedCommitLogDeps,
): Promise<IndexedCommitLogResult> {
  const startedAt = Date.now()
  const maxCount = opts?.maxCount ?? 0
  const sinceDays = opts?.sinceDays ?? 0
  const projectPath = resolveValidPath(project)
  const index = await deps.getIndex()
  if (!index) {
    const commits = await deps.reportOps.getCommitStatsLog(projectPath, maxCount || undefined)
    deps.logIndexCall(project, "git", startedAt, commits.length, 0, 0)
    return {
      commits: sliceByDays(commits, sinceDays),
      source: "git",
      complete: true,
    }
  }

  const projectId = project.id
  // 相对天数 → 绝对毫秒下界（与索引侧同口径；0 = 不过滤）
  const sinceMs = sinceDays > 0 ? Date.now() - sinceDays * 24 * 60 * 60 * 1000 : 0
  try {
    const snapshot = await deps.reportOps.getHeadSnapshot(projectPath)
    // 空仓库（无 HEAD）：索引无意义，直接返回空
    if (!snapshot.head) {
      deps.logIndexCall(project, "index", startedAt, 0, 0, 0)
      return {
        commits: [],
        source: "index",
        complete: true,
      }
    }
    const rootHash = buildRootHash(snapshot.head, snapshot.gitDir)

    if (opts?.forceRebuild) await index.invalidate(projectId)
    await index.ensureLoaded(projectId)

    // 覆盖判定：rootHash 一致（HEAD 与仓库身份都没变）且索引深度满足本范围要求
    const meta = index.getProjectMeta(projectId)
    if (!opts?.forceRebuild && canSkipScan({
      rootHash,
      meta,
      sinceDays,
    })) {
      const hits = index.getLog(projectId, {
        maxCount,
        sinceMs,
      })
      deps.logIndexCall(project, "index", startedAt, hits.length, 0, index.getCommitCount(projectId))
      return {
        commits: hits,
        source: "index",
        complete: true,
      }
    }

    // 增量补抓：knownHashes 仅在「仓库身份一致」时可用，否则必须全量重扫
    // （换机器/换仓库指向同一路径时 gitdir 不同，复用他仓库的 hash 集会导致漏抓）
    const sameRepo = !!meta && rootHashGitDir(meta.rootHash) === snapshot.gitDir
    let knownHashes = sameRepo && index.getCommitCount(projectId) > 0 ? index.getKnownHashes(projectId) : null
    let indexedBefore = index.getCommitCount(projectId)

    // 历史被改写后必须整段重建，否则「命中已知 hash 即停」会只追加新提交、
    // 把已不属于当前分支的旧提交永久留在索引里（amend 一次 = 报告里同一改动算两遍）。
    //
    // 应用内改写（amend/drop/reset/BFG）由 GitPushManager 主动 invalidate；
    // 这里兜的是**用户在终端里自己 rebase / reset / amend** 的情况：应用完全不知情，
    // 没有别的失效信号。判据是「索引记录的那个 HEAD 是否仍是当前 HEAD 的祖先」，
    // 一次 `git merge-base`（单进程启动为主，与仓库历史规模无关），只在需要补抓时执行。
    if (knownHashes && sameRepo) {
      const indexedHead = rootHashOid(meta?.rootHash ?? "")
      if (indexedHead && !(await deps.reportOps.isAncestor(projectPath, indexedHead, snapshot.head))) {
        await index.invalidate(projectId)
        await index.ensureLoaded(projectId)
        knownHashes = null
        indexedBefore = 0
      }
    }

    const scan = await deps.reportOps.fetchIncremental(projectPath, knownHashes)
    const maxCommits = await deps.getIndexMaxCommits()
    const coverageInput = {
      scanComplete: scan.complete,
      scannedCommits: scan.commits.length,
      indexedBefore,
      maxCommits,
      notIncremental: knownHashes === null,
    }
    const complete = isIndexComplete(coverageInput)

    await index.append(projectId, scan.commits, {
      rootHash,
      analyzedAt: new Date().toISOString(),
      complete,
      lastCommit: `${snapshot.lastAuthor}|${snapshot.lastDate}`,
      // 截断项目沿用既有覆盖范围，避免每次刷新都从历史根重扫（详见 indexCoverage.ts）
      sinceCoveredDays: nextCoveredDays(coverageInput, sameRepo, meta?.sinceCoveredDays),
    })
    await deps.persistIndexMeta()
    const result = index.getLog(projectId, {
      maxCount,
      sinceMs,
    })
    deps.logIndexCall(project, "incremental", startedAt, result.length, scan.commits.length, index.getCommitCount(projectId))
    return {
      commits: result,
      source: "incremental",
      complete,
    }
  } catch (e) {
    // 索引任何环节失败都不得影响功能：降级直接跑 git
    console.warn("[gitPush] 索引路径失败，本次回退直接扫描 git", e)
    const commits = await deps.reportOps.getCommitStatsLog(projectPath, maxCount || undefined)
    const sliced = sliceByDays(commits, sinceDays)
    deps.logIndexCall(project, "git(fallback)", startedAt, sliced.length, 0, 0)
    return {
      commits: sliced,
      source: "git",
      complete: true,
    }
  }
}
