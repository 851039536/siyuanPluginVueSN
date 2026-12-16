// 任务输出链接切分：http(s) URL 与 file:line(:column) 两类可点击片段
//
// 纯字符串解析，路径是否落在项目内由 resolveOutputFileLink 判定（不读磁盘）；
// 文件不存在时仍可点击，由预览组件给出 missing 状态，避免在日志高频刷新时同步 stat。
import { getNodeFsPathOs } from "@/utils/nodeModules"
import { splitLogLinks } from "./logLinks"

/** 输出片段：text / url / file 三类，v-for 按 kind 分支渲染 */
export type OutputLinkSegment =
  | { kind: "text", text: string }
  | { kind: "url", text: string, url: string }
  | { kind: "file", text: string, path: string, line: number, column: number }

/** 仅有路径和行列的匹配候选（合并两类模式前） */
interface RawFileMatch {
  start: number
  end: number
  text: string
  path: string
  line: number
  column: number
}

/**
 * 冒号形式：`path:line` / `path:line:column`。
 *
 * 三个路径分支的优先级：双引号、单引号、Windows 盘符绝对路径、普通无空白 token。
 * Windows 盘符分支放在普通 token 之前，才能保留 `C:\My Project\a.ts:12` 里的空格；
 * 普通 token 排除括号、逗号、分号与冒号，避免把 `(src/a.ts:12)` 的左括号或 prose
 * 一起吞进路径（冒号排除让 `node:fs` / `localhost:3000` 这类文本不进入文件分支）。
 */
const COLON_FILE_RE = /(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([A-Za-z]:[\\/][^\r\n"'<>|]*?)|([^\s"'<>|()\[\]{},;:]+?)):(\d+)(?::(\d+))?/g

/**
 * 括号形式：`path(line,column)`（tsc / MSBuild / dotnet 常见）。
 * 路径分支与冒号形式保持一致；Windows 路径允许空格，普通 token 不允许空白。
 */
const PAREN_FILE_RE = /(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([A-Za-z]:[\\/][^\r\n"'<>|]*?)|([^\s"'<>|()\[\]{},;:]+?))\(\s*(\d+)\s*,\s*(\d+)\s*\)/g

/** 路径至少要像文件：有分隔符，或有带字母的扩展名（排除 `12:34`、`v1.2.3:4`） */
function looksLikeFilePath(candidate: string): boolean {
  const p = candidate.trim()
  if (!p || p.includes("://")) return false
  if (p.endsWith("/") || p.endsWith("\\")) return false
  if (/[\\/]/.test(p)) return true
  return /\.[A-Za-z][A-Za-z0-9]{0,7}$/.test(p)
}

/** 合并两类正则的命中，按起点排序并去掉相互重叠的候选 */
function collectFileMatches(text: string): RawFileMatch[] {
  const found: RawFileMatch[] = []
  const regexes = [COLON_FILE_RE, PAREN_FILE_RE]
  for (const re of regexes) {
    re.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) {
      const rawPath = m[1] ?? m[2] ?? m[3] ?? m[4] ?? ""
      if (!looksLikeFilePath(rawPath)) continue
      const line = Number(m[5])
      const column = m[6] ? Number(m[6]) : 0
      if (!Number.isFinite(line) || line <= 0) continue
      found.push({
        start: m.index,
        end: m.index + m[0].length,
        text: m[0],
        path: rawPath.trim(),
        line,
        column,
      })
    }
  }
  // 同一位置既有冒号形式又有括号形式时，优先保留更长的完整匹配；
  // 之后再过滤被前一个命中覆盖的候选，避免一个路径被拆成两段。
  found.sort((a, b) => a.start - b.start || b.end - a.end)
  const kept: RawFileMatch[] = []
  let cursor = 0
  for (const item of found) {
    if (item.start < cursor) continue
    kept.push(item)
    cursor = item.end
  }
  return kept
}

/** 把一段非 URL 文本切成 text / file 片段 */
function splitFileLinks(text: string): OutputLinkSegment[] {
  if (!text) return []
  const matches = collectFileMatches(text)
  if (matches.length === 0) return [{ kind: "text", text }]

  const segments: OutputLinkSegment[] = []
  let last = 0
  for (const match of matches) {
    if (match.start > last) {
      segments.push({ kind: "text", text: text.slice(last, match.start) })
    }
    segments.push({
      kind: "file",
      text: match.text,
      path: match.path,
      line: match.line,
      column: match.column,
    })
    last = match.end
  }
  if (last < text.length) segments.push({ kind: "text", text: text.slice(last) })
  return segments
}

/**
 * 把任务输出切成普通文本 / URL / 文件位置三类片段。
 *
 * 先复用 splitLogLinks 的 http(s) 切分（带尾随标点剥离），再对剩余文本识别文件位置，
 * 因此 `http://localhost:3000/file.ts:12` 仍是一个 URL，不会同时被识别成文件。
 */
export function splitOutputLinks(text: string): OutputLinkSegment[] {
  if (!text) return []
  const segments: OutputLinkSegment[] = []
  for (const seg of splitLogLinks(text)) {
    if (seg.url) {
      segments.push({ kind: "url", text: seg.text, url: seg.url })
      continue
    }
    segments.push(...splitFileLinks(seg.text))
  }
  return segments
}

/**
 * 把输出里的文件路径解析成项目内相对路径（`/` 分隔）；越界或非法返回 null。
 *
 * 这里不检查文件是否存在：日志刷新频率高，逐条 stat 会带来磁盘 IO；
 * 预览层会对不存在的文件显示 missing 状态。路径解析用 Node 的 path.relative，
 * 让 Windows 大小写 / 盘符与 `..` 越界判断由平台实现兜底。
 */
export function resolveOutputFileLink(projectRoot: string, rawPath: string): string | null {
  const node = getNodeFsPathOs()
  if (!node) return null
  const { path } = node
  const raw = rawPath.trim()
  if (!raw || raw.endsWith("/") || raw.endsWith("\\")) return null
  const root = path.resolve(projectRoot)
  const normalized = raw.replace(/\\/g, path.sep)
  const abs = path.isAbsolute(normalized) ? path.resolve(normalized) : path.resolve(root, normalized)
  const rel = path.relative(root, abs)
  if (!rel || rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return null
  return rel.split(path.sep).join("/")
}
