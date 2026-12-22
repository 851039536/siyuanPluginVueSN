// gitPush 差异文本处理（纯函数）：缓存键、着色行解析、词级高亮、AI 上下文预算采样
import DiffMatchPatch from "diff-match-patch"

/**
 * 差异缓存键（fileDiffs 缓存 / diffLoading 标记 / 面板预取共用同一键空间）。
 *
 * `context` 为 0 时保持旧键（`s::path` / `u::path`），既有调用方零改动；
 * 展开折叠条时按上下文档位另起一键（`u::path@20`），
 * 让「3 行上下文的概览」与「展开后的长上下文」各自缓存、互不覆盖。
 */
export function diffCacheKey(filePath: string, staged: boolean, context = 0): string {
  const base = `${staged ? "s" : "u"}::${filePath}`
  return context > 0 ? `${base}@${context}` : base
}

/**
 * diff 文本行类型：
 * - add/del/ctx：着色正文行
 * - hunk：`@@ -a,b +c,d @@` 分段头
 * - meta：diff --git / index / --- / +++ 等文件头行
 * - gap：两个 hunk 之间被 git 省略的未变行折叠条（不渲染内容，只提示相隔行数）
 */
export type DiffLineType = "add" | "del" | "hunk" | "ctx" | "meta" | "gap"

/** 词级差异分段（changed=true 为行内真正变化的片段） */
export interface DiffSegment { text: string, changed: boolean }

/** 带类型的 diff 行（用于着色渲染），oldNo/newNo 为旧/新文件行号 */
export interface DiffLine {
  text: string
  type: DiffLineType
  oldNo?: number
  newNo?: number
  /** 词级差异分段（仅 add/del 行与对侧行配对成功时存在） */
  segments?: DiffSegment[]
  /**
   * hunk 头尾部的所属作用域（git 从 `@@ -a,b +c,d @@` 之后带出的函数 / 类名，
   * 取决于仓库的 diff 驱动配置）；仅 hunk 行有值，hunk 行的 text 已剥离该部分
   */
  scope?: string
  /** 折叠条覆盖的未变行数；仅 gap 行有值 */
  gapCount?: number
  /**
   * 该 hunk 在本文件补丁内的序号（0 起）；仅 hunk 行有值。
   * 与 `parsePatch` 的 `PatchHunk.index` 同口径，供「按块暂存 / 丢弃」定位补丁。
   */
  hunkIndex?: number
  /**
   * 该行在 `parsePatch` 产物里的行 id（仅 ctx/add/del 三类正文行有值）。
   *
   * 行级暂存要在渲染模型里勾选、再回到补丁模型里重建 patch，两边必须能对上同一条行；
   * 两个解析器按**同一份文本、同一顺序**遍历正文行（hunk 头不计数、`\ No newline` 计入），
   * 因此这里沿用的计数口径必须与 patchModel 的 `nextLineId` 完全一致。
   */
  patchLineId?: number
}

/**
 * diff 文件头行前缀（渲染时淡化显示，不参与行号计算）。
 *  单个预编译正则替代逐前缀 startsWith：万行级 diff 每行省 13 次字符串扫描
 */
const DIFF_META_RE = /^(?:diff --git|index |--- |\+\+\+ |new file|deleted file|old mode|new mode|rename |copy |similarity |dissimilarity |Binary files|\\ No newline)/

/**
 * 二进制差异标记。
 * git 只在文件头输出这两类行，扫前 8KB 足够；避免对 10MB 级文本做全量正则。
 */
const BINARY_DIFF_RE = /^(?:Binary files .* differ|GIT binary patch)$/m

/** 原始 diff 文本是否表示二进制文件（无补丁内容） */
export function detectBinaryDiff(raw: string): boolean {
  return !!raw && BINARY_DIFF_RE.test(raw.slice(0, 8192))
}

/**
 * hunk 头：`@@ -旧起始,旧行数 +新起始,新行数 @@ 所属作用域`。
 * 行数省略时按 1 计（`@@ -5 +7 @@`）；作用域由 git 按语言规则带出（可能为空）。
 */
const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/

/** `parseDiffLines` 的可选项 */
export interface ParseDiffOptions {
  /**
   * 是否做词级高亮（diff-match-patch 字符级差分）。
   *
   * 默认开启。逐行配对的最坏成本随行长方差很大（字符级 Myers 在「长公共前缀 + 长整段重写」
   * 这类行上是 O(n²)），万行级补丁上这笔开销全压在打开弹窗的那一帧；
   * 超大 diff 可传 false，牺牲行内染色换取首屏不卡。
   */
  inlineDiff?: boolean
  /**
   * 只对起始行号小于该值的改动块做词级对齐（渲染分页用）。
   * 解析本身仍是 O(n) 轻量扫描，只有更贵的 LCS 被限制在可见窗口内；
   * 缺省/Infinity 表示全量，与旧行为一致。
   */
  inlineDiffLimit?: number
}

/**
 * 将 diff 文本解析为带类型与行号的行数组（剥离行首 +/-/空格标记，标记改由渲染层的符号列展示）。
 *
 * 相邻 hunk 之间会插入 `gap` 行（未变行折叠条）：git 默认只带 3 行上下文，
 * 两处改动相距较远时中间的行完全不出现在 diff 里，折叠条让「相隔多远」可见。
 */
export function parseDiffLines(diffText: string, opts?: ParseDiffOptions): DiffLine[] {
  if (!diffText) return []
  let oldNo = 0
  let newNo = 0
  /** 上一个 hunk 覆盖到的旧文件行号（null = 当前文件还没有出现 hunk） */
  let prevOldEnd: number | null = null
  /** hunk 序号（按文件重置，与 parsePatch 的 FilePatch.hunks 下标一致） */
  let hunkIndex = 0
  /** 正文行 id（按文件重置，与 parsePatch 的 PatchLine.id 一致；hunk 头不计数） */
  let patchLineId = 0
  const result: DiffLine[] = []
  for (const line of diffText.split("\n")) {
    // 首字符分流：hunk 正则只在 '@' 开头时执行（万行级 diff 绝大多数行免付正则开销）
    const head = line.charCodeAt(0)
    const hunk = head === 64 /* '@' */ ? HUNK_RE.exec(line) : null
    if (hunk) {
      const oldStart = Number(hunk[1])
      const oldCount = hunk[2] === undefined ? 1 : Number(hunk[2])
      const newStart = Number(hunk[3])
      // 未变行数：首个 hunk 取 oldStart - 1（纯新增文件 oldStart=0 时自然为 0），
      // 其后取与上一 hunk 末行之间的间隔
      const unseen = prevOldEnd === null ? oldStart - 1 : oldStart - prevOldEnd - 1
      if (unseen > 0) {
        result.push({
          text: "",
          type: "gap",
          gapCount: unseen,
        })
      }
      oldNo = oldStart
      newNo = newStart
      // hunk 行的 text 剥掉尾部作用域（由渲染层弱化展示），便于样式与复制分离
      const scope = hunk[5]?.trim() ?? ""
      result.push({
        text: line.slice(0, line.length - (hunk[5]?.length ?? 0)).trimEnd(),
        type: "hunk",
        scope: scope || undefined,
        hunkIndex: hunkIndex++,
      })
      // 旧行数为 0（`-a,0`，纯插入）时该 hunk 不覆盖任何旧行，末行即插入点 a 本身
      prevOldEnd = oldCount === 0 ? oldStart : oldStart + oldCount - 1
    } else if ((oldNo === 0 && newNo === 0) || DIFF_META_RE.test(line)) {
      // 首个 hunk 之前的所有行、以及多文件 diff 中间的文件头行均为 meta
      // 新文件头重置折叠基准，避免把上一个文件的末行算进本文件的首个 hunk
      if (head === 100 /* 'd' */ && line.startsWith("diff --git ")) {
        prevOldEnd = null
        hunkIndex = 0
        patchLineId = 0
      }
      result.push({
        text: line,
        type: "meta",
      })
    } else if (line.startsWith("+")) {
      result.push({
        text: line.slice(1),
        type: "add",
        newNo: newNo++,
        patchLineId: patchLineId++,
      })
    } else if (line.startsWith("-")) {
      result.push({
        text: line.slice(1),
        type: "del",
        oldNo: oldNo++,
        patchLineId: patchLineId++,
      })
    } else {
      result.push({
        text: line.slice(1),
        type: "ctx",
        oldNo: oldNo++,
        newNo: newNo++,
        patchLineId: patchLineId++,
      })
    }
  }
  // 去掉文本末尾换行符经 split 产生的空行
  const last = result[result.length - 1]
  if (last && (last.type === "ctx" || last.type === "meta") && last.text === "") result.pop()
  if (opts?.inlineDiff !== false) markInlineDiff(result, opts?.inlineDiffLimit)
  return result
}

/** diff 行类型 → 行首符号（渲染层符号列使用） */
export const DIFF_SIGN: Record<DiffLineType, string> = {
  add: "+",
  del: "−",
  hunk: "@",
  ctx: " ",
  meta: " ",
  gap: "⋯",
}

/** 统计 diff 增/删行数（标题行 +N / −N 展示） */
export function countDiffStats(lines: DiffLine[]): { add: number, del: number } {
  let add = 0
  let del = 0
  for (const line of lines) {
    if (line.type === "add") add++
    else if (line.type === "del") del++
  }
  return {
    add,
    del,
  }
}

/**
 * 折叠条展开的上下文档位阶梯（行数）。逐级放大：每次点击请求下一档，
 * 到顶后不再显示展开入口（再往上没有信息增量，只是把整个文件搬一遍）。
 */
export const DIFF_CONTEXT_LEVELS = [20, 80, 320] as const

/** 下一档上下文行数（已到顶返回 null） */
export function nextDiffContext(current: number): number | null {
  for (const level of DIFF_CONTEXT_LEVELS) {
    if (level > current) return level
  }
  return null
}

/**
 * 从**原始 diff 文本**快速统计增删行数（不做行解析、不做词级对齐）。
 *
 * 用于「大量文件、只要一个数字」的场景（如审阅流侧栏每个文件的 +N −N）：
 * 跳过首个 hunk 之前的文件头，之后只按行首字符计数。
 * 比 parseDiffLines 快一个数量级——那条路径会建行对象、跑 LCS，给上百个文件算数字不值当。
 */
export function countRawDiffLines(raw: string): { add: number, del: number } {
  let add = 0
  let del = 0
  let inBody = false
  for (const line of raw.split("\n")) {
    if (!inBody) {
      if (line.startsWith("@@")) inBody = true
      continue
    }
    const head = line.charCodeAt(0)
    if (head === 43 /* '+' */) add++
    else if (head === 45 /* - */) del++
  }
  return {
    add,
    del,
  }
}

/** 审阅流一次扫描要拿到的全部摘要信息（避免 stats / 阈值 / 二进制各扫一遍全文） */
export interface DiffMeasure {
  add: number
  del: number
  /** 与 `exceedsLineCount(raw, n)` 同口径：非空时 1 + 换行符个数 */
  lineCount: number
  binary: boolean
}

/**
 * 单次扫描取得增删统计、原始行数、二进制标记。
 *
 * 统计口径与 `countRawDiffLines` 一致：只数首个 hunk 之后以 `+` / `-` 开头的行；
 * 行数口径与审阅流原来逐行数换行符一致（包含末尾换行产生的空行位置）。
 */
export function measureDiffText(raw: string): DiffMeasure {
  let add = 0
  let del = 0
  let lineCount = 0
  let inBody = false
  if (raw) {
    let start = 0
    while (true) {
      const end = raw.indexOf("\n", start)
      lineCount++
      const head = raw.charCodeAt(start)
      if (!inBody) {
        if (head === 64 /* '@' */ && raw.startsWith("@@", start)) inBody = true
      } else if (head === 43 /* '+' */) {
        add++
      } else if (head === 45 /* '-' */) {
        del++
      }
      if (end < 0) break
      start = end + 1
    }
  }
  return {
    add,
    del,
    lineCount,
    binary: detectBinaryDiff(raw),
  }
}

/**
 * 两份「路径 → 补丁」映射是否逐字相同。
 *
 * 用途：审阅流的变更集会在工作区每查一次后重取（覆盖「文件清单没变、内容变了」的情形），
 * 内容未变时据此跳过替换，避免全部文件段重建、侧栏统计重算这类白付的重渲染。
 * 键集合先比长度再逐键比较：补丁文本用 `!==` 即可（同内容不同字符串实例也按值比较）。
 */
export function isSamePatchMap(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  for (const key of keys) {
    if (a[key] !== b[key]) return false
  }
  return true
}

/** 单文件 diff 的最小分析配额（变更文件数超过预算容量时，仅完整覆盖前 capacity 个文件，其余由变更文件清单兜底） */
const MIN_PER_FILE_DIFF_BUDGET = 500
/** 单个 hunk 的最小保留字符数（大文件 diff 按此配额均匀采样 hunk） */
const MIN_HUNK_CHARS = 400
/** 单文件默认采样 hunk 数（头/中/尾均匀分布） */
const MIN_SAMPLE_HUNKS = 3

/**
 * 按文件分块构建 AI 分析的 diff 上下文：每个文件的 diff 均分配额，短文件未用满的预算回补长文件。
 * 单文件 diff 超配额时按 hunk 均匀采样（保留文件头 + 头/中/尾 hunk），保证大文件改动的轮廓对 AI 可见而非只看开头。
 * 文件数超过预算容量（total / MIN_PER_FILE_DIFF_BUDGET）时仅取前 capacity 个文件分块并追加省略提示，
 * 避免均分到极小配额产生无信息量的 diff 头碎片。
 * 替代整体 substring 硬截断（旧逻辑在首个大文件 diff 超限时，其余文件的改动对 AI 完全不可见）。
 * 输入应为纯 diff（不含提交信息头等前导内容），无 diff 内容返回空串。
 */
export function buildDiffContext(fullDiff: string, budget: number): string {
  const total = budget > 0 ? budget : 10000
  const chunks = fullDiff.split(/\n(?=diff --git )/).filter((c) => c.trim())
  if (chunks.length === 0) { return "" }

  const capacity = Math.max(1, Math.floor(total / MIN_PER_FILE_DIFF_BUDGET))
  const selected = chunks.slice(0, capacity)
  const baseQuota = selected.length === 1 ? total : Math.floor(total / selected.length)
  const pieces = selected.map((full) => {
    const truncated = full.length > baseQuota
    return {
      full,
      quota: truncated ? baseQuota : full.length,
      truncated,
    }
  })

  // 短文件未用满的配额按序回补给被截断的长文件，使其能采样更多 hunk
  let remaining = total - pieces.reduce((sum, p) => sum + p.quota, 0)
  for (const p of pieces) {
    if (remaining <= 0 || !p.truncated) { continue }
    const extra = Math.min(remaining, p.full.length - p.quota)
    p.quota += extra
    p.truncated = p.quota < p.full.length
    remaining -= extra
  }

  const body = pieces
    .map((p) => p.truncated ? `${sampleDiffChunk(p.full, p.quota)}\n（此文件 diff 过长已截断）` : p.full)
    .join("\n\n")
  const omitted = chunks.length - selected.length
  return omitted > 0 ? `${body}\n（其余 ${omitted} 个文件的 diff 因上下文预算省略，请结合变更文件清单判断）` : body
}

/**
 * 对单个文件的 diff 块做 hunk 均匀采样：文件头（diff --git 头）完整保留，hunk 超过配额时抽取
 * 头/中/尾若干 hunk（每个 hunk 按配额截断），中间省略位置用标记提示。无 hunk（二进制等）回退头部截断。
 */
function sampleDiffChunk(chunk: string, budget: number): string {
  if (chunk.length <= budget) { return chunk }
  const headerEnd = chunk.indexOf("\n@@ ")
  if (headerEnd < 0) { return chunk.substring(0, budget) }
  const header = chunk.substring(0, headerEnd)
  const hunks = chunk.substring(headerEnd).split(/\n(?=@@ )/).filter(Boolean)

  const bodyBudget = Math.max(MIN_HUNK_CHARS, budget - header.length)
  const maxByBudget = Math.floor(bodyBudget / MIN_HUNK_CHARS)
  const sampleCount = Math.max(1, Math.min(MIN_SAMPLE_HUNKS, hunks.length, maxByBudget))
  const hunkBudget = Math.floor(bodyBudget / sampleCount)

  const parts: string[] = [header]
  let last = -1
  for (const i of sampleIndices(hunks.length, sampleCount)) {
    if (last >= 0 && i > last + 1) { parts.push(`... 省略 ${i - last - 1} 个 hunk ...`) }
    parts.push(hunks[i].substring(0, hunkBudget))
    last = i
  }
  if (last >= 0 && last < hunks.length - 1) { parts.push(`... 省略 ${hunks.length - 1 - last} 个 hunk ...`) }
  return parts.join("\n")
}

/** 从 [0, n) 均匀采样 k 个下标（k>=n 全取；k=1 取中间；否则首尾必含、中间均匀分布） */
function sampleIndices(n: number, k: number): number[] {
  if (k >= n) { return Array.from({ length: n }, (_, i) => i) }
  if (k === 1) { return [Math.floor(n / 2)] }
  const idxs: number[] = []
  for (let i = 0; i < k; i++) {
    idxs.push(Math.round((i * (n - 1)) / (k - 1)))
  }
  return idxs
}

// ── 词级高亮：diff-match-patch 字符级差分 + 超长行前后缀裁剪 ──

/** 行内变化占比阈值：变化总量超过此比例视为整行重写，不做词级高亮（高亮反而添噪） */
const INLINE_DIFF_MAX_CHANGED_RATIO = 0.6
/**
 * 交给 dmp 的单行字符上限，超过只裁公共前后缀。1000 是实测取值：
 * dmp 的 halfMatch + bisect 在「长公共前缀 + 长整段重写」这类行上最坏 O(n²)，
 * 4000 字符约 50ms/对、2000 字符约 13ms，几十对就能把打开 diff 的那一帧拖卡；
 * 1000 以内最坏 < 5ms。超限的几乎都是压缩产物 / 单行 JSON，那里逐字对齐本来也没有意义。
 */
const MAX_DMP_LINE_CHARS = 1000
/** dmp 差分超时（秒）：超时后 dmp 给出粗粒度差异，由占比阈值兜成不高亮；长度上限之外的最后一道闸 */
const DMP_TIMEOUT_SECONDS = 0.1

/** 模块级单例：dmp 实例只携带 Diff_Timeout 这类配置、无跨调用状态，省掉每次差分一次构造 */
const dmp = new DiffMatchPatch()
dmp.Diff_Timeout = DMP_TIMEOUT_SECONDS

/** dmp 差分算子：`0` 两侧相同、`-1` 仅 del 侧有、`1` 仅 add 侧有 */
type DiffOp = [number, string]

/** 并入一个分段（相邻同类分段合并，避免渲染层出现碎片 span） */
function appendSegment(segs: DiffSegment[], text: string, changed: boolean): void {
  const prev = segs[segs.length - 1]
  if (prev && prev.changed === changed) prev.text += text
  else segs.push({
    text,
    changed,
  })
}

/**
 * 超长行的降级路径：只裁公共前后缀，中间整段算一次改动（O(n)，不碰 dmp）。
 * 产出与 dmp 同形的算子序列，后面的投影与阈值逻辑不必分叉。
 */
function trimCommonAffixes(a: string, b: string): DiffOp[] {
  const max = Math.min(a.length, b.length)
  let prefix = 0
  while (prefix < max && a[prefix] === b[prefix]) prefix++
  let suffix = 0
  while (suffix < max - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++
  const ops: DiffOp[] = []
  if (prefix) ops.push([0, a.slice(0, prefix)])
  const delMid = a.slice(prefix, a.length - suffix)
  const addMid = b.slice(prefix, b.length - suffix)
  if (delMid) ops.push([-1, delMid])
  if (addMid) ops.push([1, addMid])
  if (suffix) ops.push([0, a.slice(a.length - suffix)])
  return ops
}

/**
 * 对配对的 del/add 行生成词级差异分段；完全相同时返回 null，变化过大时也返回 null（整行重写不做词级高亮）。
 *
 * dmp 本身就是字符级差分（Myers + 语义清理），比自研 token LCS 少掉「切 token、块内再裁剪」两层：
 * 标识符改后缀、数字改一位都能直接对齐。算子序列投影到两侧——相同算子两侧都不染色，
 * 删除只落在 del 侧、插入只落在 add 侧。
 */
function buildInlineSegments(del: string, add: string): { del: DiffSegment[], add: DiffSegment[] } | null {
  if (del === add) return null
  let ops: DiffOp[]
  if (del.length > MAX_DMP_LINE_CHARS || add.length > MAX_DMP_LINE_CHARS) {
    ops = trimCommonAffixes(del, add)
  } else {
    ops = dmp.diff_main(del, add)
    // 语义清理：把零散的单字符差异并成「整词 / 整句」级差异，否则行内高亮看着像打补丁
    dmp.diff_cleanupSemantic(ops)
  }
  const delSegs: DiffSegment[] = []
  const addSegs: DiffSegment[] = []
  let changedDel = 0
  let changedAdd = 0
  for (const [op, text] of ops) {
    if (!text) continue
    if (op === 0) {
      appendSegment(delSegs, text, false)
      appendSegment(addSegs, text, false)
    } else if (op < 0) {
      appendSegment(delSegs, text, true)
      changedDel += text.length
    } else {
      appendSegment(addSegs, text, true)
      changedAdd += text.length
    }
  }
  if (!changedDel && !changedAdd) return null
  const maxLineLen = Math.max(del.length, add.length)
  if (Math.max(changedDel, changedAdd) / maxLineLen > INLINE_DIFF_MAX_CHANGED_RATIO) return null
  // 纯插入/纯删除：无变化的那一侧不拆段（整行同色才是最准确的表达）
  return {
    del: changedDel ? delSegs : [],
    add: changedAdd ? addSegs : [],
  }
}

/**
 * 块内「行文本完全相同」的 LCS 锚点。
 * 块过大时直接返回空（退化为按位置配对）——DP 是 O(n×m)，几十行的块足够，
 * 上百行的整段重写本来也没有可靠的行对应关系。
 */
function lineAnchors(a: string[], b: string[]): [number, number][] {
  const n = a.length
  const m = b.length
  if (!n || !m || n * m > 40000) return []
  const width = m + 1
  const dp = new Uint16Array((n + 1) * width)
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * width + j] = a[i] === b[j]
        ? dp[(i + 1) * width + j + 1] + 1
        : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1])
    }
  }
  const anchors: [number, number][] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      anchors.push([i, j])
      i++
      j++
    } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
      i++
    } else {
      j++
    }
  }
  return anchors
}

/**
 * 一个改动块（连续 del + 紧随的连续 add）的行配对表。
 *
 * 先用「文本完全相同」的行做锚点（移动过位置的行也能对上），锚点之间的剩余段按位置配对；
 * 未配上的一侧记为 -1。返回值按行序排列，供词级高亮与并排视图共用——
 * 两侧必须用同一套配对，否则「并排看到的对」与「词级染色的对」会不是同一对。
 */
export function pairChangeBlock(delTexts: string[], addTexts: string[]): { del: number, add: number }[] {
  const pairs: { del: number, add: number }[] = []
  let di = 0
  let ai = 0
  const flushTo = (toDel: number, toAdd: number) => {
    while (di < toDel && ai < toAdd) pairs.push({
      del: di++,
      add: ai++,
    })
    while (di < toDel) pairs.push({
      del: di++,
      add: -1,
    })
    while (ai < toAdd) pairs.push({
      del: -1,
      add: ai++,
    })
  }
  for (const [d, a] of lineAnchors(delTexts, addTexts)) {
    flushTo(d, a)
    pairs.push({
      del: d,
      add: a,
    })
    di = d + 1
    ai = a + 1
  }
  flushTo(delTexts.length, addTexts.length)
  return pairs
}

/** 后处理：将连续 del 块与紧随的 add 块按「文本锚点 + 位置补足」配对，为每对行生成词级差异分段 */
function markInlineDiff(lines: DiffLine[], limit = Number.POSITIVE_INFINITY): void {
  let i = 0
  while (i < lines.length) {
    if (lines[i].type !== "del") { i++; continue }
    const delStart = i
    // 改动块按行序排列：起点越过可见窗口后，后续块都不需要词级对齐
    if (delStart >= limit) break
    while (i < lines.length && lines[i].type === "del") i++
    const addStart = i
    while (i < lines.length && lines[i].type === "add") i++
    const dels = lines.slice(delStart, addStart)
    const adds = lines.slice(addStart, i)
    if (!dels.length || !adds.length) continue
    const pairs = pairChangeBlock(dels.map((l) => l.text), adds.map((l) => l.text))
    for (const pair of pairs) {
      if (pair.del < 0 || pair.add < 0) continue
      const delLine = dels[pair.del]
      const addLine = adds[pair.add]
      const segs = buildInlineSegments(delLine.text, addLine.text)
      if (!segs) continue
      // 单侧无变化时保持 segments 缺省，渲染层直接输出整行文本
      if (segs.del.length) delLine.segments = segs.del
      if (segs.add.length) addLine.segments = segs.add
    }
  }
}
