// gitPush 分支 / 提交对比（F8）：对比范围内的提交列表、变更清单与逐文件补丁。
//
// 语义口径：
//   · 文件差异用**三点** `A...B`（从共同祖先起算），与 GitHub/Gitee 的 compare 页一致；
//   · 提交列表用**两点** `A..B`（B 独有提交），两者刻意不同，见 buildCompareLogArgs 的说明；
//   · 只读操作，不加写锁。
import type { DiffStatus } from "../types/diff"
import { parseCompareLog, parseNameStatus } from "../utils/compareParse"
import type { CompareCommit, CompareFileEntry } from "../utils/compareParse"
import { detectBinaryDiff } from "../utils/diffText"
import { GitBufferOverflowError } from "../utils/errors"
import { buildCompareDiffArgs, buildCompareLogArgs } from "../utils/gitDiffArgs"
import type { GitExecutor } from "./GitExecutor"

/** 对比日志条数上限：compare 页只用于浏览，不承担完整历史导出 */
const COMPARE_LOG_LIMIT = 200

export interface CompareSummary {
  /** 目标侧独有提交（新 → 旧） */
  commits: CompareCommit[]
  /** 两端的文件差异清单 */
  files: CompareFileEntry[]
}

export interface CompareFileDiff {
  status: DiffStatus
  text: string
}

export class CompareOps {
  private executor: GitExecutor

  constructor(executor: GitExecutor) {
    this.executor = executor
  }

  /**
   * 一次性取回对比摘要：提交列表与文件清单。
   * 两个 ref 先各自校验成 commit，避免 git 对非法 ref 给含糊报错。
   */
  async compareRefs(projectPath: string, base: string, target: string): Promise<CompareSummary> {
    await this.assertCommitRef(projectPath, base)
    await this.assertCommitRef(projectPath, target)
    if (base.trim() === target.trim()) return { commits: [], files: [] }
    const [logRaw, statusRaw] = await Promise.all([
      this.executor.execGit(
        projectPath,
        buildCompareLogArgs({ base, target, maxCount: COMPARE_LOG_LIMIT }),
      ),
      this.executor.execGit(
        projectPath,
        buildCompareDiffArgs({ base, target, nameStatus: true }),
      ),
    ])
    return {
      commits: parseCompareLog(logRaw),
      files: parseNameStatus(statusRaw),
    }
  }

  /** 单个文件的对比补丁（二进制 / 超限单独标记，不混成「空差异」） */
  async compareFile(projectPath: string, base: string, target: string, file: string): Promise<CompareFileDiff> {
    await this.assertCommitRef(projectPath, base)
    await this.assertCommitRef(projectPath, target)
    try {
      const text = await this.executor.execGit(
        projectPath,
        buildCompareDiffArgs({ base, target, filePath: file }),
      )
      if (!text.trim()) return { status: "empty", text: "" }
      if (detectBinaryDiff(text)) return { status: "binary", text }
      return { status: "ok", text }
    } catch (e) {
      if (e instanceof GitBufferOverflowError) return { status: "tooLarge", text: "" }
      throw e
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
