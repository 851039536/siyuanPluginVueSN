// gitPush 提交搜索（F15）：按提交信息 / 作者 / 时间 / 代码内容（pickaxe）检索历史。
//
// 与 LOG 面板共用同一份日志格式（%P 父提交 + %D 引用装饰），
// 因此结果可以直接复用提交列表/提交图的渲染，不需要另一套读模型。
//
// 性能口径：`-S`（pickaxe）会让 git 对每条历史提交算一遍 diff，大仓库上明显更慢，
// 所以统一给更长的超时；条数默认 200、上限 500，避免一次把全量历史读进渲染层。
import type { CommitLogEntry } from "../types/storage"
import { parseCommitLog } from "../utils/gitOutput"
import type { GitExecutor } from "./GitExecutor"

/** 默认返回条数 */
export const COMMIT_SEARCH_LIMIT = 200
/** 条数上限（即使调用方传更大也收敛到这个值） */
export const COMMIT_SEARCH_MAX_LIMIT = 500

export interface CommitSearchQuery {
  /** 提交信息关键字（`--grep`，忽略大小写） */
  message?: string
  /** 作者（`--author`，支持子串/正则） */
  author?: string
  /** 起始时间（`--since`，如 `2026-01-01` 或 `2 weeks ago`） */
  since?: string
  /** 结束时间（`--until`） */
  until?: string
  /** 代码内容（`-S`，按增删次数匹配） */
  pickaxe?: string
  /** 返回条数（默认 200，上限 500） */
  maxCount?: number
}

export interface CommitSearchResult {
  commits: CommitLogEntry[]
  /** 是否达到条数上限（可能还有更多命中） */
  truncated: boolean
}

/** 与 WorktreeOps.getCommitLog 相同的 6 行格式（改一处必须同步另一处） */
const LOG_FORMAT = "%H%n%s%n%an%n%ar%n%aI%n%P%x1f%D"
/** pickaxe 遍历历史较慢，给 120s（本地默认 60s 不够） */
const SEARCH_TIMEOUT_MS = 120_000

export class CommitSearchOps {
  private executor: GitExecutor

  constructor(executor: GitExecutor) {
    this.executor = executor
  }

  /**
   * 检索提交历史。
   *
   * 至少需要一个条件：空查询直接拒绝，避免把「搜索」退化成「列出全部历史」。
   * 结果按 git log 默认顺序（新 → 旧）返回，与 LOG 面板一致。
   */
  async searchCommits(projectPath: string, query: CommitSearchQuery): Promise<CommitSearchResult> {
    const message = query.message?.trim() ?? ""
    const author = query.author?.trim() ?? ""
    const since = query.since?.trim() ?? ""
    const until = query.until?.trim() ?? ""
    const pickaxe = query.pickaxe?.trim() ?? ""
    if (!message && !author && !since && !until && !pickaxe) {
      throw new Error("请至少填写一个搜索条件")
    }

    const limit = Math.min(
      Math.max(1, Math.trunc(query.maxCount ?? COMMIT_SEARCH_LIMIT)),
      COMMIT_SEARCH_MAX_LIMIT,
    )
    const args = [
      "log",
      "--no-color",
      `--max-count=${limit}`,
      `--format=${LOG_FORMAT}`,
    ]
    if (message) args.push("--regexp-ignore-case", `--grep=${message}`)
    if (author) args.push(`--author=${author}`)
    if (since) args.push(`--since=${since}`)
    if (until) args.push(`--until=${until}`)
    if (pickaxe) args.push("-S", pickaxe)

    const raw = await this.executor.execGit(projectPath, args, undefined, SEARCH_TIMEOUT_MS)
    const commits = raw ? parseCommitLog(raw) : []
    return { commits, truncated: commits.length >= limit }
  }
}
