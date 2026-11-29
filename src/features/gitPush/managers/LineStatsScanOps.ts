/**
 * 项目行数统计扫描（领域实现）
 *
 * 从 GitPushManager 门面下沉：门面只组合依赖并转发（见 AGENTS.md「门面不是实现」）。
 * 依赖通过参数注入，避免领域逻辑重新绑回门面的 this。
 */
import type { LineStatsStore, ProjectStatsRecord } from "./LineStatsStore"
import type { ReportOps } from "./ReportOps"
import type { GitProject } from "../types/storage"
import { resolveValidPath } from "../utils"
import { resolveRepoIdentity, scanProjectFileLines, sumScannedLines } from "./lineScan"

export interface LineStatsScanDeps {
  getLineStatsStore(): Promise<LineStatsStore | null>
  reportOps: ReportOps
}

export interface LineStatsScanResult {
  totalLines: number
  fileCount: number
  firstCommit: string
  lastCommit: string
  fileLines: Map<string, number | null>
  source: "cache" | "incremental" | "full"
}

/**
 * 扫描单个项目的行数统计（缓存快路径 / 增量 / 全量三态）
 * @param project 项目
 * @param shouldInclude 路径过滤（扩展名白名单）
 * @param forceRescan 忽略缓存强制重算（详情弹窗「刷新」用）
 * @param deps 门面注入的行数存储与只读 git 操作
 */
export async function scanProjectLineStats(
  project: GitProject,
  shouldInclude: (path: string) => boolean,
  forceRescan: boolean,
  deps: LineStatsScanDeps,
): Promise<LineStatsScanResult> {
  const projectPath = resolveValidPath(project)
  const store = await deps.getLineStatsStore()
  // 2 次 git 调用拿齐生命周期（原 3 次）
  const lifecycle = await deps.reportOps.getRepoLifecycle(projectPath)
  const nowIso = new Date().toISOString()

  // 空仓库（无 HEAD）：无文件、无提交，直接给出空结果（不必读写缓存）
  if (!lifecycle.head) {
    return {
      totalLines: 0,
      fileCount: 0,
      firstCommit: "",
      lastCommit: "",
      fileLines: new Map<string, number | null>(),
      source: "cache",
    }
  }

  const cached: ProjectStatsRecord | null = store ? store.getProjectStats(project.id) : null
  // 仓库身份（零 git 调用，仅 fs 探测 .git 路径）。
  // 必须参与判定：clone / 模板复制出的两个仓库初始 HEAD 完全相同，
  // 只比 headOid 会让「项目路径改指向另一份克隆」命中缓存、返回旧仓库行数。
  const repoId = resolveRepoIdentity(projectPath)
  const identityMatch = !!cached
    && cached.headOid === lifecycle.head
    && !!repoId
    && cached.repoId === repoId

  // ── 快路径 1：HEAD 未变 → 直接复用（零 ls-files、零 statSync、零读盘）──
  if (identityMatch && !forceRescan) {
    const files = store!.getFileLines(project.id)
    let totalLines = 0
    let fileCount = 0
    for (const [p, rec] of files) {
      if (rec.lines === null || !shouldInclude(p)) continue
      totalLines += rec.lines
      fileCount++
    }
    // 历史根时间：**本次探测值优先，缓存值仅作探测失败时的兜底**。
    //
    // 为什么不能反过来（先用缓存）：旧实现用 `git log --reverse -1` 取「首个提交」，
    // 而 `--reverse` 作用于**已按条数截断的输出**（`-n 1` 先截成 1 条 = HEAD，
    // `--reverse` 再反转这一条），故该命令恒返回 **HEAD 的时间**。
    // 那个错误值一旦写进缓存，就会被「有值就复用」的逻辑永久固化，
    // 表现为「新建日期」与「最后修改」永远相同。
    //
    // 现在 `rootDate` 由 `getRepoLifecycle` **每次都并发探测**（与 HEAD 一次调用打包，
    // 零额外进程开销），故直接采信新鲜值 —— 旧缓存里的错值会被自动纠正。
    // 探测失败（git 抖动 / shallow 未就绪）时 rootDate 为空，才回退缓存兜底。
    const firstCommit = lifecycle.rootDate || cached.firstCommit
    const lastCommit = lifecycle.lastDate
    // 纠正后落库（rootDate 为空时保留旧值，不把正确数据冲掉）
    if (firstCommit !== cached.firstCommit || lastCommit !== cached.lastCommit) {
      try {
        store!.updateCommitTimes(project.id, firstCommit, lastCommit, cached.analyzedAt)
      } catch {
        // 补写失败不影响返回（下次仍会尝试）
      }
    }
    const fileLines = new Map<string, number | null>()
    for (const [p, rec] of files) fileLines.set(p, rec.lines)
    return {
      totalLines,
      fileCount,
      firstCommit,
      lastCommit,
      fileLines,
      source: "cache",
    }
  }

  // ── 路径 2/3：增量扫描（store 可用）或全量扫描（store 不可用）──
  // 这 1 次 ls-files 只在 HEAD 变化时发生
  const trackedFiles = await deps.reportOps.getTrackedFiles(projectPath)
  const cachedFiles = store ? store.getFileLines(project.id) : new Map()
  // 判据选择：**这里刻意不用 git status 变更集，一律逐文件 statSync**。
  //
  // 本函数走到这里的前提是「HEAD 已经变了」。而 git status 描述的是
  // 「工作区相对 index 的差异」——它**看不见 index 自身的变化**：
  //   ① 切分支（git checkout/worktree switch）：文件内容变了，index 同步更新，
  //      于是 git status 报「干净」，变更集为空 → 全部文件沿用旧行数 → **行数错误**；
  //   ② 外部执行 git add / git reset --hard / stash：同理。
  // 这类场景在实际使用中非常常见（切分支是日常操作），而它们正好全部落在
  // 「HEAD 变了」这条路径上，因此 git status 变更集在这里不但省不了多少，
  // 还会引入静默的数据错误。
  //
  // statSync 本身就能发现内容变化（按 mtime+size 比对），故这里是正确解；
  // 大仓库的 stat 成本（约 93µs/文件）已由「只对变化文件读内容」抵消，
  // 且 git status 自身也要付出一次 220ms 级进程启动，收益本就有限。
  const scan = scanProjectFileLines(projectPath, trackedFiles, cachedFiles)
  const totalLines = sumScannedLines(scan.files, shouldInclude)
  let fileCount = 0
  const fileLines = new Map<string, number | null>()
  for (const f of scan.files) {
    fileLines.set(f.path, f.lines)
    if (f.lines !== null && shouldInclude(f.path)) fileCount++
  }

  // 历史根时间：与快路径同口径 —— **本次探测值优先**，缓存仅在探测失败时兜底。
  // （旧实现是「缓存有值就复用」，会把旧版 `git log --reverse -1` 写错的
  //   HEAD 时间永久固化，使「新建日期」恒等于「最后修改」。）
  const firstCommit = lifecycle.rootDate || cached?.firstCommit || ""
  const lastCommit = lifecycle.lastDate

  if (store) {
    try {
      store.saveProjectStats({
        projectId: project.id,
        name: project.name,
        totalLines,
        fileCount,
        firstCommit,
        lastCommit,
        headOid: lifecycle.head,
        // 仓库身份（.git 规范化路径）：使「改指向另一份 clone」正确失效
        repoId,
        analyzedAt: nowIso,
      }, scan.files)
    } catch (e) {
      // 落库失败不影响本次结果：下次分析只是又走一遍增量扫描
      console.warn(`[gitPush] 行数统计落库失败（项目 ${project.name}）`, e)
    }
  }

  return {
    totalLines,
    fileCount,
    firstCommit,
    lastCommit,
    fileLines,
    source: store ? "incremental" : "full",
  }
}
