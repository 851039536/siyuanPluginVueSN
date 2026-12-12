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
  /**
   * 提交 ID（完整 hash 或唯一前缀，4–64 位十六进制）。
   *
   * 填了就**只按 ID 查**：ID 唯一确定一条提交，与「信息 / 作者 / 时间 / 代码内容」
   * 这些遍历历史的条件组合没有意义（用 `-1 <可解析为任意提交的 rev>` 组合过滤
   * 只会得到该提交的某个祖先，语义是错的），因此这条分支直接忽略其余条件。
   */
  id?: string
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

/**
 * 「按 ID 查」的输入约束：4–64 位十六进制。
 *
 * 下限 4 位是 git 自身对缩写 hash 的要求；上限 64 兼容 SHA-256 仓库。
 * 只放行十六进制同时挡掉了 `HEAD~2`、`origin/main` 这类 revision 语法 —— 本入口的语义是
 * 「我不知道它在哪个分支，但我知道它的 ID」，放任 rev 表达式会让「按 ID 查」被当成
 * 任意版本解析（也顺带杜绝以 `-` 开头的参数注入）。
 */
const COMMIT_ID_PATTERN = /^[0-9a-f]{4,64}$/i

/** git 对「解析不到的对象」的报错特征：据此把「ID 不存在」与「仓库读不了」分开 */
const REVISION_MISSING_RE = /unknown revision|ambiguous|bad object|not a valid object name|short object ID|invalid object name/i

/** ID 输入的两种失败文案（由弹窗直接展示，故用中文而不是错误码） */
const ID_INVALID_MESSAGE = "提交 ID 只支持 4–64 位十六进制字符（完整 hash 或唯一前缀）"
const ID_NOT_FOUND_MESSAGE = "找不到该提交 ID（支持完整 hash 或唯一前缀）"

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
   * 填了 `id` 则走「按 ID 查」单条分支（见 searchByCommitId），其余条件忽略。
   */
  async searchCommits(projectPath: string, query: CommitSearchQuery): Promise<CommitSearchResult> {
    const id = query.id?.trim() ?? ""
    if (id) return this.searchByCommitId(projectPath, id)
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

  /**
   * 按提交 ID 查：完整 hash 或唯一前缀，返回且只返回那一条提交。
   *
   * 为什么用 `git log -1 <id>` 而不是 `git show`：输出格式与列表完全一致（同一个 6 行
   * format + parseCommitLog），结果能直接进现有渲染；`-1` 保证只要这一个对象，
   * 不会像 `git log <id>` 那样把它的祖先也带出来。
   *
   * 失败分两类：格式不合法（本地拦下）与 git 解析不到（未知/歧义前缀），
   * 后者按 git 的报错特征识别，其余错误（仓库读不了）原样抛出，不伪装成「ID 不存在」。
   */
  private async searchByCommitId(projectPath: string, id: string): Promise<CommitSearchResult> {
    if (!COMMIT_ID_PATTERN.test(id)) throw new Error(ID_INVALID_MESSAGE)
    let raw = ""
    try {
      raw = await this.executor.execGit(
        projectPath,
        ["log", "-1", "--no-color", `--format=${LOG_FORMAT}`, id],
        undefined,
        SEARCH_TIMEOUT_MS,
      )
    } catch (e: unknown) {
      const text = String((e as { message?: unknown } | null)?.message ?? e)
      if (REVISION_MISSING_RE.test(text)) throw new Error(ID_NOT_FOUND_MESSAGE)
      throw e
    }
    const commits = raw ? parseCommitLog(raw) : []
    if (commits.length === 0) throw new Error(ID_NOT_FOUND_MESSAGE)
    return { commits, truncated: false }
  }
}
