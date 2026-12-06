// gitPush 文件历史与逐行归属（F9）：按文件看提交历史（跟随重命名）与 blame。
//
// 语义口径：
//   · 历史用 `git log --follow`：单文件追踪改名，改名前的提交也会列出来；
//   · blame 用 `git blame --line-porcelain`：逐行给出提交、作者、时间与内容；
//   · 两者都是只读操作，不加写锁。
import type { DiffStatus } from "../types/diff"
import type { BlameLine } from "../utils/blameParse"
import { parseBlamePorcelain } from "../utils/blameParse"
import type { FileHistoryCommit } from "../utils/fileHistoryParse"
import { parseFileHistory } from "../utils/fileHistoryParse"
import { detectBinaryDiff } from "../utils/diffText"
import { GitBufferOverflowError } from "../utils/errors"
import { buildShowPatchArgs } from "../utils/gitDiffArgs"
import type { GitExecutor } from "./GitExecutor"

/** 历史条数上限：面板只用于浏览，不做完整导出 */
export const FILE_HISTORY_LIMIT = 200

/** blame 行数上限：超大文件只取前 N 行，避免一次性渲染上万行 DOM */
export const BLAME_MAX_LINES = 2000

export interface FileHistoryResult {
  /** 该文件的提交列表（新 → 旧），每条带「该提交中的路径」 */
  commits: FileHistoryCommit[]
  /** 是否达到上限（可能还有更早的提交） */
  truncated: boolean
}

export interface FileBlameResult {
  lines: BlameLine[]
  /** 是否达到行数上限 */
  truncated: boolean
}

export interface FilePatchResult {
  status: DiffStatus
  text: string
}

export class FileHistoryOps {
  private executor: GitExecutor

  constructor(executor: GitExecutor) {
    this.executor = executor
  }

  /**
   * 文件的提交历史（跟随重命名）。
   *
   * `--follow` 只对单个路径生效，因此路径固定放在 `--` 之后；
   * 路径不存在时 git 返回空列表而不是报错，调用方按「无历史」呈现。
   */
  async listFileHistory(
    projectPath: string,
    filePath: string,
    maxCount: number = FILE_HISTORY_LIMIT,
  ): Promise<FileHistoryResult> {
    const path = this.assertPath(filePath)
    const raw = await this.executor.execGit(projectPath, [
      "log",
      "--follow",
      "--no-color",
      `--max-count=${maxCount}`,
      "--format=%x01%H%x00%s%x00%an%x00%aI",
      "--name-status",
      "--",
      path,
    ])
    const commits = parseFileHistory(raw, path)
    return { commits, truncated: commits.length >= maxCount }
  }

  /**
   * 逐行归属。
   *
   * `-L 1,N` 在文件不足 N 行时由 git 自动收敛（实测不报错），
   * 因此不需要先数行；未纳入版本控制的文件会让 git 直接失败，由调用方呈现错误。
   */
  async blameFile(
    projectPath: string,
    filePath: string,
    maxLines: number = BLAME_MAX_LINES,
  ): Promise<FileBlameResult> {
    const path = this.assertPath(filePath)
    const raw = await this.executor.execGit(projectPath, [
      "blame",
      "--line-porcelain",
      "-L",
      `1,${maxLines}`,
      "--",
      path,
    ])
    const lines = parseBlamePorcelain(raw)
    return { lines, truncated: lines.length >= maxLines }
  }

  /**
   * 某个历史提交对**该文件**的改动补丁。
   *
   * `filePath` 必须是该提交中的路径（历史记录已带 `path`）：重命名前的提交用旧路径，
   * 用当前路径去 show 会拿到空补丁。merge 提交默认不展示文件差异，表现为空补丁。
   */
  async filePatch(projectPath: string, hash: string, filePath: string): Promise<FilePatchResult> {
    const commit = hash.trim()
    if (!commit) throw new Error("提交 hash 不能为空")
    const path = this.assertPath(filePath)
    try {
      const text = await this.executor.execGit(
        projectPath,
        buildShowPatchArgs({ hash: commit, filePath: path }),
      )
      if (!text.trim()) return { status: "empty", text: "" }
      if (detectBinaryDiff(text)) return { status: "binary", text }
      return { status: "ok", text }
    } catch (e) {
      if (e instanceof GitBufferOverflowError) return { status: "tooLarge", text: "" }
      throw e
    }
  }

  private assertPath(filePath: string): string {
    const path = filePath.trim()
    if (!path) throw new Error("文件路径不能为空")
    return path
  }
}
