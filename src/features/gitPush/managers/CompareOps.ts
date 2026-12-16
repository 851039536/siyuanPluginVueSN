// gitPush 分支 / 提交对比（F8）：对比范围内的提交列表、变更清单与逐文件补丁。
//
// 语义口径：
//   · 文件差异用**三点** `A...B`（从共同祖先起算），与 GitHub/Gitee 的 compare 页一致；
//   · 提交列表用**两点** `A..B`（B 独有提交），两者刻意不同，见 buildCompareLogArgs 的说明；
//   · 只读操作，不加写锁。
import type { DiffStatus } from "../types/diff"
import { parseCompareLog, parseNameStatus } from "../utils/compareParse"
import type { CompareCommit, CompareFileEntry } from "../utils/compareParse"
import {
  COMPARE_MERGE_BASE_FORMAT,
  COMPARE_REFS_FORMAT,
  parseCompareCounts,
  parseCompareMergeBase,
  parseCompareRefs,
} from "../utils/compareRefs"
import type { CompareDirectionCounts, CompareMergeBase, CompareRef } from "../utils/compareRefs"
import { detectBinaryDiff } from "../utils/diffText"
import { GitBufferOverflowError } from "../utils/errors"
import { buildCompareDiffArgs, buildCompareLogArgs, buildCompareRange } from "../utils/gitDiffArgs"
import type { GitExecutor } from "./GitExecutor"

/** 对比日志条数上限：compare 页只用于浏览，不承担完整历史导出 */
const COMPARE_LOG_LIMIT = 200

export interface CompareSummary extends CompareDirectionCounts {
  /** 目标侧独有提交（新 → 旧） */
  commits: CompareCommit[]
  /** 两端的文件差异清单 */
  files: CompareFileEntry[]
  /** 共同祖先；无共同祖先时为 null */
  mergeBase: CompareMergeBase | null
  /** 无共同祖先：三点差异不可用，files 为空（提交列表与方向计数仍可展示） */
  noCommonBase: boolean
}

export interface CompareFileDiff {
  status: DiffStatus
  text: string
}

export interface CompareOptions {
  /** 与当前分支工作区比较（仅目标为当前分支 / HEAD 时允许；未跟踪文件不计入） */
  includeWorktree?: boolean
}

export class CompareOps {
  private executor: GitExecutor

  constructor(executor: GitExecutor) {
    this.executor = executor
  }

  /** 列出可选的本地分支与远程跟踪分支（本地在前，当前分支置顶，排除 origin/HEAD 等符号引用） */
  async listCompareRefs(projectPath: string): Promise<CompareRef[]> {
    const raw = await this.executor.execGit(projectPath, [
      "for-each-ref",
      `--format=${COMPARE_REFS_FORMAT}`,
      "refs/heads",
      "refs/remotes",
    ])
    return parseCompareRefs(raw)
  }

  /**
   * 一次性取回对比摘要：提交列表与文件清单。
   * 两个 ref 先各自校验成 commit，避免 git 对非法 ref 给含糊报错。
   */
  async compareRefs(
    projectPath: string,
    base: string,
    target: string,
    opts: CompareOptions = {},
  ): Promise<CompareSummary> {
    await this.assertCommitRef(projectPath, base)
    await this.assertCommitRef(projectPath, target)
    const includeWorktree = opts.includeWorktree === true
    if (includeWorktree) await this.assertWorktreeTarget(projectPath, target)

    // 共同祖先、提交列表与方向计数互不依赖；即使无共同祖先，A..B 与左右计数仍有意义
    const [mergeBaseHash, logRaw, countsRaw] = await Promise.all([
      this.findMergeBase(projectPath, base, target),
      this.executor.execGit(
        projectPath,
        buildCompareLogArgs({ base, target, maxCount: COMPARE_LOG_LIMIT }),
      ),
      this.executor.execGit(
        projectPath,
        ["rev-list", "--left-right", "--count", buildCompareRange({ base, target })],
      ),
    ])
    const commits = parseCompareLog(logRaw)
    const counts = parseCompareCounts(countsRaw)
    if (!mergeBaseHash) {
      // 无共同祖先时 git diff A...B 必然报 "no merge base"；明确回退为无文件，不把原始报错甩给界面
      return {
        commits,
        files: [],
        mergeBase: null,
        noCommonBase: true,
        ...counts,
      }
    }

    const [statusRaw, mergeBaseRaw] = await Promise.all([
      this.executor.execGit(
        projectPath,
        buildCompareDiffArgs({
          base,
          target,
          nameStatus: true,
          worktree: includeWorktree,
        }),
      ),
      this.executor.execGit(
        projectPath,
        ["log", "-1", "--no-color", `--format=${COMPARE_MERGE_BASE_FORMAT}`, mergeBaseHash],
      ),
    ])
    const mergeBase = parseCompareMergeBase(mergeBaseRaw) ?? {
      hash: mergeBaseHash,
      shortHash: mergeBaseHash.slice(0, 7),
      subject: "",
    }
    return {
      commits,
      files: parseNameStatus(statusRaw),
      mergeBase,
      noCommonBase: false,
      ...counts,
    }
  }

  /** 单个文件的对比补丁（二进制 / 超限单独标记，不混成「空差异」） */
  async compareFile(
    projectPath: string,
    base: string,
    target: string,
    file: string,
    opts: CompareOptions = {},
  ): Promise<CompareFileDiff> {
    await this.assertCommitRef(projectPath, base)
    await this.assertCommitRef(projectPath, target)
    const includeWorktree = opts.includeWorktree === true
    if (includeWorktree) await this.assertWorktreeTarget(projectPath, target)
    try {
      const text = await this.executor.execGit(
        projectPath,
        buildCompareDiffArgs({
          base,
          target,
          filePath: file,
          worktree: includeWorktree,
        }),
      )
      if (!text.trim()) return { status: "empty", text: "" }
      if (detectBinaryDiff(text)) return { status: "binary", text }
      return { status: "ok", text }
    } catch (e) {
      if (e instanceof GitBufferOverflowError) return { status: "tooLarge", text: "" }
      throw e
    }
  }

  /** merge-base 无共同祖先时 git 退出码为 1 且无输出；作为正常的空结果返回 */
  private async findMergeBase(projectPath: string, base: string, target: string): Promise<string> {
    return (await this.executor.execGit(
      projectPath,
      ["merge-base", base.trim(), target.trim()],
      undefined,
      undefined,
      undefined,
      { allowExitCodes: [1] },
    )).trim()
  }

  /** 工作区对比只对当前分支 / HEAD 有意义；其他 target 会得到与界面语义不符的差异 */
  private async assertWorktreeTarget(projectPath: string, target: string): Promise<void> {
    const targetRef = target.trim()
    if (!targetRef) throw new Error("对比目标不能为空")
    if (targetRef === "HEAD") return
    const current = (await this.executor.getCurrentBranch(projectPath)).trim()
    // 选择器在短名冲突时会传完整 refs/heads/<branch>，两种写法都代表当前分支
    const isCurrent = !!current && (targetRef === current || targetRef === `refs/heads/${current}`)
    if (!isCurrent) {
      throw new Error("仅当对比目标是当前分支时才支持包含工作区改动")
    }
  }

  private async assertCommitRef(projectPath: string, ref: string): Promise<void> {
    const target = ref.trim()
    if (!target) throw new Error("对比目标不能为空")
    try {
      await this.executor.execGit(projectPath, ["rev-parse", "--verify", `${target}^{commit}`])
    } catch {
      throw new Error(`对比目标不存在：${target}`)
    }
  }
}
