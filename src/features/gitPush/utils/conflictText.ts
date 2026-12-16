// 冲突文本解析与按块合并（纯函数，零 IO）：把工作区文件里的 `<<<<<<< ======= >>>>>>>` 拆成
// 「普通文本 + 冲突块」，再按每块的选择重建文件内容，供「冲突处理」弹窗逐块保留本地/远程。
//
// 为什么需要它：git 只能按**整个文件**给 ours/theirs（`checkout --ours/--theirs`），
// 而真实冲突经常是「这个文件里第 2 处要本地、第 5 处要远程」。在界面上不逐块处理，
// 用户只能整文件二选一或去外部编辑器，都会丢掉另一侧的部分改动。
//
// 安全边界：**任何标记不配对、嵌套或缺失都判定 `ok=false`**，调用方据此禁止按块写回
// （宁可让用户用外部工具，也不能把半截冲突文件写回去导致代码丢失）。

/** 单个冲突块的处理方式 */
export type ConflictChoice = "ours" | "theirs" | "both"

/** 「两边都保留」时的先后顺序（只影响 both 块） */
export type ConflictBothOrder = "ours-first" | "theirs-first"

/** applyConflictChoices 的可选项 */
export interface ApplyConflictOptions {
  /** both 块先放 ours 还是 theirs；默认 ours-first，保持旧行为 */
  bothOrder?: ConflictBothOrder
}

/**
 * 按冲突码给出的整文件操作能力。
 *
 * 设计依据：`git checkout --ours/--theirs` 依赖 index 的 stage 对象。
 * DU（我们删除）/ UD（对方删除）/ AU（仅 stage 2）/ UA（仅 stage 3）有一侧没有 stage，
 * 对缺失侧执行 checkout 会失败；DD 两侧都没有，只能 `git rm` 收尾。
 * 未知冲突码保持旧的宽松行为（允许整文件选边、不出现删除按钮），由 git 兜底报错。
 */
export interface ConflictCapabilities {
  /** 整文件用 ours（本地侧）是否可行 */
  canUseOurs: boolean
  /** 整文件用 theirs（传入侧）是否可行 */
  canUseTheirs: boolean
  /** 是否提供「保留删除」收尾 */
  canRemove: boolean
}

export function conflictCapabilities(code?: string): ConflictCapabilities {
  switch (code) {
    case "UU":
    case "AA":
      return { canUseOurs: true, canUseTheirs: true, canRemove: false }
    case "DU":
      return { canUseOurs: false, canUseTheirs: true, canRemove: true }
    case "UD":
      return { canUseOurs: true, canUseTheirs: false, canRemove: true }
    case "AU":
      return { canUseOurs: true, canUseTheirs: false, canRemove: false }
    case "UA":
      return { canUseOurs: false, canUseTheirs: true, canRemove: false }
    case "DD":
      return { canUseOurs: false, canUseTheirs: false, canRemove: true }
    default:
      return { canUseOurs: true, canUseTheirs: true, canRemove: false }
  }
}

/** 一个冲突块（已剥掉标记行，只保留两侧内容与标签） */
export interface ConflictHunk {
  /** 块序号（0 起，按文件内出现顺序） */
  index: number
  /** 本地侧标签（`<<<<<<< HEAD` 中 HEAD 部分；无标签为空串） */
  oursLabel: string
  /** 远程侧标签（`>>>>>>> origin/main` 中 origin/main 部分） */
  theirsLabel: string
  /** 本地侧内容行 */
  ours: string[]
  /** 远程侧内容行 */
  theirs: string[]
  /** diff3 样式的共同祖先内容（无 `|||||||` 段时为空数组） */
  base: string[]
  /** `<<<<<<<` 所在行号（1 起，便于用户回外部编辑器定位） */
  startLine: number
}

/** 解析结果片段：原样文本 / 冲突块 */
export type ConflictSegment =
  | { kind: "text", lines: string[] }
  | { kind: "hunk", hunk: ConflictHunk }

/** 整份冲突文档的解析结果 */
export interface ConflictDocument {
  segments: ConflictSegment[]
  /** 按顺序展开的冲突块（choices 的下标与它一致） */
  hunks: ConflictHunk[]
  /** 文件行尾风格（写回时还原，避免把 CRLF 仓库整体改成 LF） */
  eol: "\n" | "\r\n"
  /** 是否带 UTF-8 BOM（写回时还原） */
  bom: boolean
  /** 标记是否完整可解析；false 时禁止按块写回 */
  ok: boolean
}

const BOM = "\uFEFF"
const MARKER_LEN = 7

type MarkerKind = "ours" | "base" | "sep" | "theirs"

/**
 * 识别一行是否为冲突标记。
 *
 * git 默认标记宽度是 7 个字符，后接「空格 + 标签」或直接结束；`=======` 后允许带任意文字。
 * 只认「行首 7 字符 + 空格/行尾」，避免把代码里恰好含 `<<<<<<<` 的长行误判成标记。
 */
function markerKind(line: string): MarkerKind | null {
  if (line.length < MARKER_LEN) return null
  const head = line.slice(0, MARKER_LEN)
  const rest = line.slice(MARKER_LEN)
  if (rest !== "" && rest[0] !== " ") return null
  switch (head) {
    case "<<<<<<<": return "ours"
    case "|||||||": return "base"
    case "=======": return "sep"
    case ">>>>>>>": return "theirs"
    default: return null
  }
}

/**
 * 解析冲突文本。
 *
 * @param text 工作区文件原文（可含 CRLF / BOM）
 */
export function parseConflictText(text: string): ConflictDocument {
  const bom = text.startsWith(BOM)
  const body = bom ? text.slice(1) : text
  const eol: "\n" | "\r\n" = body.includes("\r\n") ? "\r\n" : "\n"
  const lines = body.split(/\r?\n/)
  const segments: ConflictSegment[] = []
  const hunks: ConflictHunk[] = []
  let textBuf: string[] = []
  let ok = true

  const flushText = () => {
    if (textBuf.length > 0) {
      // 相邻文本段合并：标记残缺时会先 flush 一次再回填原文，不合并会让调用方
      // 拿到 `[text, text]` 这类无意义切分（渲染与测试都得多判一次）
      const last = segments[segments.length - 1]
      if (last && last.kind === "text") last.lines.push(...textBuf)
      else segments.push({ kind: "text", lines: textBuf })
      textBuf = []
    }
  }

  let i = 0
  while (i < lines.length) {
    if (markerKind(lines[i]) !== "ours") {
      textBuf.push(lines[i])
      i++
      continue
    }

    const startIndex = i
    const oursLabel = lines[i].slice(MARKER_LEN).trim()
    const ours: string[] = []
    const base: string[] = []
    const theirs: string[] = []
    let state: "ours" | "base" | "theirs" = "ours"
    let j = i + 1
    let closed = false
    let malformed = false

    while (j < lines.length) {
      const kind = markerKind(lines[j])
      if (kind === "ours") { malformed = true; break }
      if (kind === "base") {
        if (state !== "ours") { malformed = true; break }
        state = "base"
        j++
        continue
      }
      if (kind === "sep") {
        if (state === "theirs") { malformed = true; break }
        state = "theirs"
        j++
        continue
      }
      if (kind === "theirs") {
        if (state !== "theirs") { malformed = true; break }
        closed = true
        break
      }
      if (state === "ours") ours.push(lines[j])
      else if (state === "base") base.push(lines[j])
      else theirs.push(lines[j])
      j++
    }

    if (malformed || !closed) {
      // 标记残缺：整段按原文回填，绝对不能当成冲突块（否则写回会吞掉内容）
      ok = false
      flushText()
      const stop = malformed ? j : lines.length
      textBuf.push(...lines.slice(startIndex, stop))
      i = stop
      continue
    }

    const theirsLabel = lines[j].slice(MARKER_LEN).trim()
    flushText()
    const hunk: ConflictHunk = {
      index: hunks.length,
      oursLabel,
      theirsLabel,
      ours,
      base,
      theirs,
      startLine: startIndex + 1,
    }
    hunks.push(hunk)
    segments.push({ kind: "hunk", hunk })
    i = j + 1
  }

  flushText()
  return { segments, hunks, eol, bom, ok }
}

/**
 * 按每块选择重建文件内容。
 *
 * @param doc     parseConflictText 的结果（必须 ok=true）
 * @param choices 与 doc.hunks 一一对应的选择
 * @param options both 块顺序；缺省 ours-first（兼容旧调用方）
 * @throws 解析不完整或选择数量不匹配时抛出（调用方不得写回）
 */
export function applyConflictChoices(
  doc: ConflictDocument,
  choices: readonly ConflictChoice[],
  options?: ApplyConflictOptions,
): string {
  if (!doc.ok) throw new Error("冲突标记不完整，无法按块写回")
  if (choices.length !== doc.hunks.length) {
    throw new Error(`冲突块数量不匹配（期望 ${doc.hunks.length}，实际 ${choices.length}）`)
  }
  const out: string[] = []
  const bothOrder = options?.bothOrder ?? "ours-first"
  let hunkIndex = 0
  for (const segment of doc.segments) {
    if (segment.kind === "text") {
      out.push(...segment.lines)
      continue
    }
    const choice = choices[hunkIndex++]
    if (choice === "theirs") out.push(...segment.hunk.theirs)
    else if (choice === "both") {
      out.push(...(bothOrder === "theirs-first"
        ? [...segment.hunk.theirs, ...segment.hunk.ours]
        : [...segment.hunk.ours, ...segment.hunk.theirs]))
    }
    else out.push(...segment.hunk.ours)
  }
  return (doc.bom ? BOM : "") + out.join(doc.eol)
}
