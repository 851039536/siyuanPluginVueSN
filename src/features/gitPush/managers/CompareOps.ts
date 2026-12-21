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
  /**
   * 打开时刻解析出的两端完整 OID（钉住快照）：
   * 对话框打开期间 ref 若被移动，后续逐文件补丁须用这组 OID 而非 ref 名重解析，
   * 否则文件列表（旧）与补丁（新）会不同源。工作区模式下 baseOid 仍钉住、
   * 工作区侧 diff 本身是实时的，仅提交侧为快照（见 gitDiffArgs 的 worktree 说明）。
   */
  baseOid: string
  targetOid: string
}

export interface CompareFileDiff {
  status: DiffStatus
  text: string
}

export interface CompareOptions {
  /** 与当前分支工作区比较（仅目标为当前分支 / HEAD 时允许；未跟踪文件不计入） */
  includeWorktree?: boolean
  /**
   * 已解析的端点 OID（CompareSummary 返回的快照）：传入时全程用 OID 拼范围，
   * 不再按 ref 名重解析，保证对话框内列表与补丁同源；任一端缺省则该端按名解析。
   * 工作区模式下 baseOid 决定 diff 基线、工作区侧仍为实时。
   */
  baseOid?: string
  targetOid?: string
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
   * 两个 ref 先各自解析成完整 OID 并全程用 OID 拼范围（钉住快照）：
   * ref 在取数期间被移动时，本次摘要仍是单一时刻的一致快照，
   * 且返回的 OID 供后续 compareFile 复用，不随 ref 再漂移。
   * 入参 opts 已带 OID 时直接复用，不重复解析（兼容对话框的快照透传）。
   *
   * 工作区模式例外：提交侧（列表/计数/merge-base）仍为打开时刻快照，
   * 工作区侧 diff 是实时的——`git diff <baseOid>` 的新侧没有稳定 ref，
   * 这是工作区对比的固有语义，在对话框中应表现为「提交侧为打开时刻、工作区为实时」。
   */
  async compareRefs(
    projectPath: string,
    base: string,
    target: string,
    opts: CompareOptions = {},
  ): Promise<CompareSummary> {
    const baseOid = await this.resolveCommitRef(projectPath, base, opts.baseOid)
    const targetOid = await this.resolveCommitRef(projectPath, target, opts.targetOid)
    const includeWorktree = opts.includeWorktree === true
    if (includeWorktree) await this.assertWorktreeTarget(projectPath, target)
    const rangeBase = baseOid
    const rangeTarget = targetOid

    // 共同祖先、提交列表与方向计数互不依赖；即使无共同祖先，A..B 与左右计数仍有意义
    const [mergeBaseHash, logRaw, countsRaw] = await Promise.all([
      this.findMergeBase(projectPath, rangeBase, rangeTarget),
      this.executor.execGit(
        projectPath,
        buildCompareLogArgs({ base: rangeBase, target: rangeTarget, maxCount: COMPARE_LOG_LIMIT }),
      ),
      this.executor.execGit(
        projectPath,
        ["rev-list", "--left-right", "--count", buildCompareRange({ base: rangeBase, target: rangeTarget })],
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
        baseOid,
        targetOid,
        ...counts,
      }
    }

    const [statusRaw, mergeBaseRaw] = await Promise.all([
      this.executor.execGit(
        projectPath,
        buildCompareDiffArgs({
          base: rangeBase,
          target: rangeTarget,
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
      baseOid,
      targetOid,
      ...counts,
    }
  }

  /**
   * 单个文件的对比补丁（二进制 / 超限单独标记，不混成「空差异」）。
   * opts 带快照 OID 时用 OID 取补丁（与摘要同源）；缺省时按 ref 名解析（兼容旧调用方）。
   */
  async compareFile(
    projectPath: string,
    base: string,
    target: string,
    file: string,
    opts: CompareOptions = {},
  ): Promise<CompareFileDiff> {
    const baseOid = await this.resolveCommitRef(projectPath, base, opts.baseOid)
    const targetOid = await this.resolveCommitRef(projectPath, target, opts.targetOid)
    const includeWorktree = opts.includeWorktree === true
    if (includeWorktree) await this.assertWorktreeTarget(projectPath, target)
    try {
      const text = await this.executor.execGit(
        projectPath,
        buildCompareDiffArgs({
          base: baseOid,
          target: targetOid,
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

  /**
   * 把 ref 解析为完整 commit OID 并返回（钉住快照的入口）。
   * presetOid 非空时直接复用：对话框已持有摘要快照，后续补丁绝不能按已漂移的 ref 名重解析。
   * 解析失败（含空 ref）沿用原错误文案，避免 git 对非法 ref 给含糊报错。
   */
  private async resolveCommitRef(projectPath: string, ref: string, presetOid?: string): Promise<string> {
    const preset = presetOid?.trim()
    if (preset) return preset
    const target = ref.trim()
    if (!target) throw new Error("对比目标不能为空")
    try {
      return (await this.executor.execGit(projectPath, ["rev-parse", "--verify", `${target}^{commit}`])).trim()
    } catch {
      throw new Error(`对比目标不存在：${target}`)
    }
  }
}
