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
import { summarizeLineEntries } from "../utils/lineStats"
import { resolveRepoIdentity, scanProjectFileLines } from "./lineScan"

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
  const nowIso = new Date().toISOString()

  // 先读缓存行决定探测强度（零 git）：根时间已成功探测过且非强制重扫时，
  // 只需 HEAD 一次查询校验身份，根时间直接复用缓存值——省掉每次快路径固定要付的
  // `rev-list --max-parents=0`（本机约 300–500ms/项目，几十个项目全量分析时是分钟级浪费）。
  // 关键约束：**只信「已探测成功」的标记（rootProbedAt 非空）**，绝不凭 firstCommit 非空就跳过探测：
  // 旧版错误写法的 firstCommit 恒等于 HEAD 时间，非空仍是错值，必须靠一次完整探测纠正，
  // 纠正落盘时才回填标记，此后才允许走轻量路径。
  const cachedPreProbe: ProjectStatsRecord | null = store ? store.getProjectStats(project.id) : null
  const rootAlreadyProbed = !!cachedPreProbe?.rootProbedAt
  const lifecycle = await deps.reportOps.getRepoLifecycle(
    projectPath,
    rootAlreadyProbed && !forceRescan ? { headOnly: true } : undefined,
  )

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

  const cached: ProjectStatsRecord | null = cachedPreProbe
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
    const { totalLines, fileCount, fileLines } = summarizeLineEntries(
      (function* (): Generator<{ path: string, lines: number | null }> {
        for (const [path, rec] of files) yield { path, lines: rec.lines }
      })(),
      shouldInclude,
    )
    // 历史根时间：**本次探测值优先，缓存值仅作探测失败时的兜底**（完整探测模式）；
    // 轻量模式（headOnly）下 lifecycle.rootDate 恒空、rootProbed 恒 false，
    // 直接复用已探测成功的缓存值——此时 firstCommit 已在上次完整探测时纠正落盘，
    // 不存在「错值被固化」问题（标记未回填的旧行走完整探测，不会进轻量路径）。
    //
    // 为什么完整模式不能反过来（先用缓存）：旧实现用 `git log --reverse -1` 取「首个提交」，
    // 而 `--reverse` 作用于**已按条数截断的输出**（`-n 1` 先截成 1 条 = HEAD，
    // `--reverse` 再反转这一条），故该命令恒返回 **HEAD 的时间**。
    // 那个错误值一旦写进缓存，就会被「有值就复用」的逻辑永久固化，
    // 表现为「新建日期」与「最后修改」永远相同——故完整探测必须以新鲜值覆盖，
    // 并回填 rootProbedAt，之后才允许跳过探测。
    const firstCommit = lifecycle.rootProbed ? lifecycle.rootDate : (lifecycle.rootDate || cached.firstCommit)
    const lastCommit = lifecycle.lastDate
    // 纠正后落库（rootDate 为空时保留旧值，不把正确数据冲掉）；
    // 探测成功时同时回填标记，下次可走轻量路径。轻量模式下 rootProbed=false，
    // 只在首/末时间真有变化时补写（正常情况两者都未变，零写入）
    if (firstCommit !== cached.firstCommit || lastCommit !== cached.lastCommit || lifecycle.rootProbed) {
      try {
        await store!.updateCommitTimes(
          project.id,
          firstCommit,
          lastCommit,
          cached.analyzedAt,
          lifecycle.rootProbed ? nowIso : "",
        )
      } catch {
        // 补写失败不影响返回（下次仍会尝试）
      }
    }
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
  const { totalLines, fileCount, fileLines } = summarizeLineEntries(scan.files, shouldInclude)

  // 历史根时间：与快路径同口径 —— **本次探测值优先**，缓存仅在探测失败时兜底。
  // （旧实现是「缓存有值就复用」，会把旧版 `git log --reverse -1` 写错的
  //   HEAD 时间永久固化，使「新建日期」恒等于「最后修改」。）
  // 本路径（增量/全量/强制）恒走完整探测：成功时回填 rootProbedAt；
  // 失败（rootProbed=false）时**不回填标记**，下次缓存命中仍触发完整探测，
  // 避免 shallow 转完整克隆后根时间被永久误标——shallow 下探测到的是截断根，
  // 一旦标记便再无机会纠正（取舍见函数顶注释）。
  const firstCommit = lifecycle.rootDate || cached?.firstCommit || ""
  const lastCommit = lifecycle.lastDate
  const nextRootProbedAt = lifecycle.rootProbed ? nowIso : (cached?.rootProbedAt ?? "")

  if (store) {
    try {
      await store.saveProjectStats({
        projectId: project.id,
        name: project.name,
        totalLines,
        fileCount,
        firstCommit,
        lastCommit,
        headOid: lifecycle.head,
        // 仓库身份（.git 规范化路径）：使「改指向另一份 clone」正确失效
        repoId,
        rootProbedAt: nextRootProbedAt,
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
