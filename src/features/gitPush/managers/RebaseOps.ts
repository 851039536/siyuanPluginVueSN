// 交互式变基执行器：对一段线性提交区间做 pick / reword / squash / fixup / drop。
//
// 与 HistoryRewriter 的分工：那份实现只处理"单个目标提交 + 后代整体重建"，树完全复用；
// 交互式变基允许重排与真正丢弃改动，需要为每个输出提交求新 tree。做法是：
//   1. 原顺序的提交直接复用其原始 tree（含 squash/fixup 取最后一条的 tree）；
//   2. 一旦顺序发生变化或前方提交被丢弃，用临时 index 把该提交的补丁 3-way 应用到
//      当前 tree 上重算（冲突即中止，此时尚未改动任何引用）；
//   3. 计划完成后交给 FastImportRewriter 单进程导入临时 ref，最后 CAS 更新分支引用。
// 全程不触碰工作区；只有新顶端 tree 与原 HEAD 不同（例如 drop 真正删掉了改动）时，
// 才在"工作区必须干净"的前置守卫下用 reset --hard 把文件同步到新历史。
import type { GitExecutor } from "./GitExecutor"
import type { RebaseSelection, RebaseStep } from "../utils/rebasePlan"
import {
  buildRebasePlan,
  composeStepMessage,
} from "../utils/rebasePlan"
import { getNodeFsPathOs } from "@/utils/nodeModules"
import {
  COMMIT_RECORD_FORMAT,
  parseCommitRecords,
} from "./commitRecordParse"
import type { CommitRecord } from "./commitRecordParse"
import { FastImportRewriter } from "./FastImportRewriter"
import type { RewriteEntry, RewritePlan } from "./historyRewritePlan"
import type { WorktreeOps } from "./WorktreeOps"

/** 单个提交补丁重放的超时（大文件/二进制补丁放宽；本地命令，无网络等待） */
const REPLAY_TIMEOUT_MS = 120_000

export class RebaseOps {
  private executor: GitExecutor
  private worktreeOps: WorktreeOps
  private fastImport: FastImportRewriter

  constructor(executor: GitExecutor, worktreeOps: WorktreeOps) {
    this.executor = executor
    this.worktreeOps = worktreeOps
    this.fastImport = new FastImportRewriter(executor)
  }

  /**
   * 执行交互式变基。
   *
   * 区间由 targetHash 决定：target 的父提交为 base，base..HEAD 的全部提交参与。
   * 执行前用**仓库里的最新数据**重新校验区间与选择集合，避免弹窗打开期间
   * 用户/终端改动了历史后，误把旧计划套到新历史上。
   *
   * @param selection 用户选择（数组顺序即新顺序，oldest → newest）
   * @returns 新的 HEAD hash
   */
  async run(
    projectPath: string,
    targetHash: string,
    selection: RebaseSelection[],
    onProgress?: (current: number, total: number) => void,
  ): Promise<string> {
    await this.assertReady(projectPath)

    const head = (await this.executor.execGit(projectPath, ["rev-parse", "--verify", "HEAD"])).trim()
    if (!head) throw new Error("当前仓库还没有任何提交，无法变基")
    const targetFull = (await this.executor.execGit(
      projectPath,
      ["rev-parse", "--verify", `${targetHash}^{commit}`],
    ).catch(() => "")).trim()
    if (!targetFull) throw new Error("找不到要变基到的提交，请刷新提交日志后重试")
    const baseHash = (await this.executor.execGit(
      projectPath,
      ["rev-parse", "--verify", `${targetFull}^`],
    ).catch(() => "")).trim()
    if (!baseHash) throw new Error("不支持对根提交做交互式变基（它没有父提交）")

    const records = parseCommitRecords(await this.executor.execGit(
      projectPath,
      ["log", "--reverse", `--format=${COMMIT_RECORD_FORMAT}`, `${baseHash}..${head}`],
    ))
    if (records.length === 0) throw new Error("变基区间为空，请刷新提交日志后重试")
    if (records[records.length - 1].hash !== head) {
      throw new Error("提交历史已变化，请刷新提交日志后重试")
    }

    const byHash = new Map(records.map((r) => [r.hash, r]))
    const fullMessages = new Map(records.map((r) => [r.hash, r.message]))
    // 计划校验沿用纯逻辑模块（与 UI 同一口径），此处只负责把实时数据喂进去
    const plan = buildRebasePlan(
      [...records].reverse().map((r) => ({
        hash: r.hash,
        message: firstLine(r.message),
        parents: r.parents,
      })),
      targetFull,
      selection,
    )
    if (plan.baseHash !== baseHash) throw new Error("变基区间已变化，请刷新提交日志后重试")

    const [baseTree, oldTree] = await Promise.all([
      this.executor.execGit(projectPath, ["rev-parse", `${baseHash}^{tree}`]),
      this.executor.execGit(projectPath, ["rev-parse", `${head}^{tree}`]),
    ])
    const entries = await this.buildEntries(
      projectPath,
      plan.steps,
      byHash,
      fullMessages,
      baseHash,
      baseTree.trim(),
    )

    const branch = (await this.executor.execGit(projectPath, ["rev-parse", "--abbrev-ref", "HEAD"])).trim()
    const rewritePlan: RewritePlan = {
      tempRef: `refs/gprw/rebase-${branch === "HEAD" ? "detached" : branch.replace(/[^\w./-]+/g, "-")}`,
      entries,
      markedHashes: new Set(records.map((r) => r.hash)),
      // 历史重写保留原提交者时间：报告按日期聚合，刷新成"现在"会让旧提交跳出统计区间
      preserveDate: true,
    }
    const newTip = await this.fastImport.rewrite(projectPath, rewritePlan, onProgress)

    // CAS 更新引用：期间分支被移动过则失败，原引用保持不动
    if (branch === "HEAD") {
      await this.executor.execGit(projectPath, ["update-ref", "--no-deref", "HEAD", newTip, head])
    } else {
      await this.executor.execGit(projectPath, ["update-ref", `refs/heads/${branch}`, newTip, head])
    }

    const newTree = (await this.executor.execGit(projectPath, ["rev-parse", `${newTip}^{tree}`])).trim()
    if (newTree !== oldTree.trim()) {
      // 内容真的变了（drop 删掉了改动 / 重排后合并结果不同）：
      // 工作区已由 assertReady 保证干净，直接同步到新历史，避免被删掉的改动残留成未提交变更
      await this.executor.execGit(projectPath, ["reset", "--hard", newTip])
    }
    return newTip
  }

  /** 生成 fast-import 重建条目（tree 已按重排/丢弃后的实际内容解析） */
  private async buildEntries(
    projectPath: string,
    steps: RebaseStep[],
    byHash: Map<string, CommitRecord>,
    fullMessages: Map<string, string>,
    baseHash: string,
    baseTree: string,
  ): Promise<RewriteEntry[]> {
    const entries: RewriteEntry[] = []
    const tempIndex = this.createTempIndexPath()
    let prevParent = baseHash
    let prevTree = baseTree
    let prevHash = baseHash
    let mark = 0
    try {
      for (const step of steps) {
        const tree = await this.resolveStepTree(projectPath, step, byHash, prevTree, prevHash, tempIndex)
        const first = byHash.get(step.sources[0])
        const last = byHash.get(step.sources[step.sources.length - 1])
        if (!first || !last) throw new Error("读取提交信息失败，请刷新提交日志后重试")
        mark++
        entries.push({
          mark,
          tree,
          // 作者取合并后的第一条（squash 语义），提交者时间取最后一条，保持"最后一次改动"的时间
          an: first.an,
          ae: first.ae,
          aI: first.aI,
          at: first.at,
          cn: last.cn,
          ce: last.ce,
          cI: last.cI,
          ct: last.ct,
          message: ensureTrailingNewline(composeStepMessage(step, fullMessages)),
          parents: [prevParent],
        })
        prevParent = `:${mark}`
        prevTree = tree
        prevHash = last.hash
      }
    } finally {
      this.removeTempIndex(tempIndex)
    }
    if (entries.length === 0) throw new Error("没有可重建的提交")
    return entries
  }

  /**
   * 解析一步输出提交的 tree：
   * 来源仍在原位置（父指针正好连上前一条输出）时直接复用原 tree；
   * 否则从当前 tree 出发逐个重放补丁，得到与新顺序一致的内容。
   */
  private async resolveStepTree(
    projectPath: string,
    step: RebaseStep,
    byHash: Map<string, CommitRecord>,
    prevTree: string,
    prevHash: string,
    tempIndex: string,
  ): Promise<string> {
    let tree = prevTree
    let chain = prevHash
    let replaying = false
    for (const source of step.sources) {
      const record = byHash.get(source)
      if (!record) throw new Error("读取提交信息失败，请刷新提交日志后重试")
      if (!replaying && record.parents.length === 1 && record.parents[0] === chain) {
        tree = record.tree
      } else {
        replaying = true
        tree = await this.replayCommit(projectPath, tree, source, tempIndex)
      }
      chain = source
    }
    return tree
  }

  /** 把单个提交的补丁 3-way 应用到临时 index，返回重放后的 tree hash */
  private async replayCommit(
    projectPath: string,
    baseTree: string,
    commitHash: string,
    tempIndex: string,
  ): Promise<string> {
    const env = { GIT_INDEX_FILE: tempIndex }
    await this.executor.execGit(projectPath, ["read-tree", baseTree], undefined, REPLAY_TIMEOUT_MS, undefined, { env })
    const patch = await this.executor.execGit(
      projectPath,
      ["diff-tree", "-p", "--binary", "--full-index", "--no-color", commitHash],
      undefined,
      REPLAY_TIMEOUT_MS,
    )
    // 空提交（tree 与父相同）：重放不改变内容，直接沿用当前 tree
    if (!patch.trim()) return baseTree
    // execGit 会剥掉输出末尾换行；补丁末行缺 LF 会被 git apply 判为 corrupt patch
    const patchText = patch.endsWith("\n") ? patch : `${patch}\n`
    try {
      await this.executor.execGitStreaming(
        projectPath,
        ["apply", "--cached", "--3way", "--whitespace=nowarn"],
        patchText,
        { timeoutMs: REPLAY_TIMEOUT_MS, env },
      )
    } catch {
      throw new Error(
        `提交 ${commitHash.slice(0, 7)} 无法按新顺序重放（与前一个提交冲突），未做任何修改`,
      )
    }
    const tree = (await this.executor.execGit(
      projectPath,
      ["write-tree"],
      undefined,
      REPLAY_TIMEOUT_MS,
      undefined,
      { env },
    )).trim()
    if (!tree) throw new Error("重放提交失败：无法写入 tree")
    return tree
  }

  /**
   * 前置守卫：rebase 残留、其它提交类操作、脏工作区。
   *
   * 脏工作区必须拒绝：重排/丢弃可能改变最终 tree，收尾的 reset --hard 会覆盖
   * 未提交内容——这是唯一会触碰工作区的路径，不能靠"先重建再提示"兜底。
   */
  private async assertReady(projectPath: string): Promise<void> {
    if (await this.worktreeOps.isInRebaseState(projectPath)) {
      throw new Error("仓库处于 rebase 中断状态（可能由上次操作失败残留），请先执行 git rebase --abort 恢复")
    }
    const markers: Array<[string, string]> = [
      ["MERGE_HEAD", "合并"],
      ["CHERRY_PICK_HEAD", "拣选"],
      ["REVERT_HEAD", "还原"],
    ]
    for (const [marker, label] of markers) {
      let active = false
      try {
        await this.executor.execGit(projectPath, ["rev-parse", "--verify", marker])
        active = true
      } catch {
        // 标记不存在即未进行该操作
      }
      if (active) throw new Error(`正在进行${label}操作，请先完成或中止后再变基`)
    }
    const status = (await this.executor.execGit(
      projectPath,
      ["status", "--porcelain", "--untracked-files=no"],
    )).trim()
    if (status) throw new Error("工作区有未提交的变更：交互式变基会重建历史并同步工作区，请先提交或暂存")
  }

  /** 临时 index 路径（放系统临时目录，避免污染 .git；结束时删除） */
  private createTempIndexPath(): string {
    const node = getNodeFsPathOs()
    if (!node) throw new Error("当前环境不支持交互式变基（缺少 Node 能力）")
    return node.path.join(
      node.os.tmpdir(),
      `gp-rebase-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.index`,
    )
  }

  /** 清理临时 index（冲突时 index 内有未合并条目，但文件本身用完即弃） */
  private removeTempIndex(tempIndex: string): void {
    const node = getNodeFsPathOs()
    if (!node) return
    try {
      if (node.fs.existsSync(tempIndex)) node.fs.unlinkSync(tempIndex)
    } catch {
      // 临时文件清理失败不影响主流程
    }
  }
}

/** 提交消息首行（构建 UI 侧区间条目时使用） */
function firstLine(message: string): string {
  return message.split("\n")[0] ?? ""
}

/** fast-import 的 data 块按字节写，消息末尾统一补一个换行（与 git 提交对象一致） */
function ensureTrailingNewline(message: string): string {
  return message.endsWith("\n") ? message : `${message}\n`
}
