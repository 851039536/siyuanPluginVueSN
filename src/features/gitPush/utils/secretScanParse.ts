// `git log -p` 输出解析（纯函数）：把流式行切成「提交 + 文件 + 新增行」
//
// 为什么不用 execFile 读全文：敏感信息扫描要遍历全部历史，输出可达数百 MB；
// 这里只维护「当前提交 / 当前文件 / 当前 hunk 行号」三个状态，内存与单行长度有关。
//
// 只产出新增行（`+` 行）：删除行里的密钥在更早的提交里必然以新增行出现过，
// 重复扫删除行只会放大噪声。合并提交由调用方用 `--no-merges` 排除。

/** 提交头解析结果 */
export interface SecretCommitMeta {
  /** 完整 hash */
  hash: string
  author: string
  authorEmail: string
  /** 作者时间（epoch 秒） */
  epoch: number
  /** 提交标题（%s） */
  subject: string
  /** 提交时间（ISO） */
  committedAt: string
}

/** 解析回调（由 SecretScanOps 实现并喂给聚合器） */
export interface SecretLogParserHost {
  /** 遇到一个新的提交头 */
  onCommit: (meta: SecretCommitMeta) => void
  /** 遇到一个变更文件（同一文件只回调一次；二进制文件也会回调） */
  onFile: (path: string) => void
  /** 新增行内容（lineNo = 新文件行号，从 1 开始） */
  onAddedLine: (line: string, lineNo: number) => void
  /** 二进制文件（同一文件只回调一次；路径级规则仍由 onFile 负责） */
  onBinaryFile?: (path: string) => void
}

/** 提交头标记：format 用 %x01 开头、%x02 分隔（文件内容里几乎不可能出现） */
const COMMIT_MARK = "\u0001"
const FIELD_SEP = "\u0002"

/** 解析 `@@ -a,b +c,d @@` 的新文件起始行号 */
export function parseHunkNewStart(line: string): number | null {
  const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
  return m ? Number(m[1]) : null
}

/** 解析 `diff --git a/<x> b/<y>` 的右侧路径（含引号包裹的路径） */
export function parseDiffGitPath(line: string): string {
  const quoted = / "b\/(.*)"$/.exec(line)
  if (quoted) return unquoteGitPath(quoted[1])
  const idx = line.lastIndexOf(" b/")
  return idx >= 0 ? line.slice(idx + 3) : ""
}

/** 解析 `+++ b/<path>`；`/dev/null` 返回空串（删除文件没有新增行） */
export function parsePlusPath(line: string): string {
  const raw = line.slice(4).trim()
  if (!raw || raw === "/dev/null") return ""
  const path = raw.startsWith("\"") && raw.endsWith("\"") ? unquoteGitPath(raw.slice(1, -1)) : raw
  return path.startsWith("b/") ? path.slice(2) : path
}

/** 反转义 git 对特殊路径的 C 风格引号（只处理最常见的几种，避免引入完整 unquote 实现） */
function unquoteGitPath(path: string): string {
  return path.replace(/\\(["\\])/g, "$1")
}

/** 解析提交头（`\u0001` 开头的 format 行） */
export function parseCommitHeader(line: string): SecretCommitMeta | null {
  if (!line.startsWith(COMMIT_MARK)) return null
  const fields = line.slice(1).split(FIELD_SEP)
  if (fields.length < 5) return null
  const hash = fields[0]?.trim()
  if (!hash) return null
  const epoch = Number(fields[3])
  const committedAt = Number.isFinite(epoch) ? new Date(epoch * 1000).toISOString() : ""
  return {
    hash,
    author: fields[1] ?? "",
    authorEmail: fields[2] ?? "",
    epoch: Number.isFinite(epoch) ? epoch : 0,
    subject: fields.slice(4).join(FIELD_SEP),
    committedAt,
  }
}

/** 解析器实例 */
export interface SecretLogParser {
  /** 喂一行（已剥 CRLF） */
  feed: (line: string) => void
}

/**
 * 创建 `git log -p --unified=0` 解析器。
 *
 * 状态机刻意简单：只关心提交头、`diff --git`、`+++`、`Binary files`、`@@` 与 `+` 行；
 * 其余（index/---/hunk 内容、删除行、`\ No newline`）全部忽略。
 */
export function createSecretLogParser(host: SecretLogParserHost): SecretLogParser {
  let current: SecretCommitMeta | null = null
  let currentPath = ""
  /** 当前文件是否已回调过 onFile（避免 `diff --git` + `+++` 重复回调） */
  let fileStarted = false
  /** 是否已进入 hunk（进入后 `+++` 开头的行才是内容，而不是文件头） */
  let inHunk = false
  /** 当前文件是否已报过二进制（`Binary files` 与 `GIT binary patch` 不应重复回调） */
  let binaryNotified = false
  /** 下一条新增行的行号 */
  let nextLine = 0

  const startFile = (path: string): void => {
    if (fileStarted) return
    fileStarted = true
    if (path) host.onFile(path)
  }

  const notifyBinary = (path: string): void => {
    if (binaryNotified) return
    binaryNotified = true
    if (path) host.onBinaryFile?.(path)
  }

  return {
    feed(line: string) {
      const commit = parseCommitHeader(line)
      if (commit) {
        current = commit
        currentPath = ""
        fileStarted = false
        binaryNotified = false
        inHunk = false
        nextLine = 0
        host.onCommit(commit)
        return
      }
      if (!current) return

      if (line.startsWith("diff --git ")) {
        currentPath = parseDiffGitPath(line)
        fileStarted = false
        binaryNotified = false
        inHunk = false
        return
      }

      if (!inHunk && line.startsWith("+++ ")) {
        const path = parsePlusPath(line)
        if (path) {
          currentPath = path
          startFile(currentPath)
        } else {
          // 删除文件（+++ /dev/null）：没有新增行，也不该按文件名判敏感
          currentPath = ""
          fileStarted = true
        }
        return
      }

      if (!inHunk && line.startsWith("Binary files ")) {
        // 二进制文件没有 +++ / hunk；仍要按文件名规则判一次（keystore/p12 等）
        startFile(currentPath)
        notifyBinary(currentPath)
        return
      }

      if (!inHunk && line.startsWith("GIT binary patch")) {
        // `--binary` 下 git 会改输出 patch 文本；本解析器默认参数不会产生，防御性处理
        startFile(currentPath)
        notifyBinary(currentPath)
        return
      }

      if (line.startsWith("@@")) {
        const start = parseHunkNewStart(line)
        if (start === null) return
        inHunk = true
        nextLine = start
        startFile(currentPath)
        return
      }

      if (!inHunk) return

      if (line.startsWith("+")) {
        // hunk 内 `+++` 也会被前面的分支挡掉：这里只可能是新增内容
        host.onAddedLine(line.slice(1), nextLine)
        nextLine++
        return
      }
      if (line.startsWith(" ")) {
        // --unified=0 理论上没有上下文行；防御性处理，保持行号正确
        nextLine++
      }
      // `-` 删除行不影响新文件行号；`\ No newline` 同理
    },
  }
}
