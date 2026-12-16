// gitPush 对比 ref / 方向计数 / merge-base 解析（纯函数）。
//
// for-each-ref 的输出按 NUL 分隔字段：HEAD 标记、短名、短 SHA、提交时间、symref、完整 refname。
// 只收本地分支与远程跟踪分支；符号引用（如 origin/HEAD）必须过滤，否则选择器会列出不可选中的伪分支。
export interface CompareRef {
  /** 短名（本地分支名，或 origin/main 形式的远程跟踪分支） */
  name: string
  /** 完整 refname（refs/heads/... / refs/remotes/...）；本地与远程短名相同时用它区分选项 */
  refname: string
  /** 提交短 hash */
  shortHash: string
  /** committer date（ISO 8601，直接用于展示相对时间） */
  date: string
  kind: "local" | "remote"
  /** 是否为当前本地分支（HEAD 指向） */
  current: boolean
}

export interface CompareDirectionCounts {
  /** 基线独有提交数（`base...target` 左侧） */
  baseOnly: number
  /** 目标独有提交数（`base...target` 右侧） */
  targetOnly: number
}

export interface CompareMergeBase {
  /** 共同祖先完整 hash（行永久链接等需要精确对象） */
  hash: string
  /** 共同祖先短 hash（界面展示） */
  shortHash: string
  /** 共同祖先提交标题 */
  subject: string
}

/** ref 列表的字段格式；与 parseCompareRefs 的字段顺序严格对应 */
export const COMPARE_REFS_FORMAT = "%(HEAD)%00%(refname:short)%00%(objectname:short)%00%(committerdate:iso-strict)%00%(symref)%00%(refname)"

/** merge-base 提交信息格式；与 parseCompareMergeBase 的字段顺序严格对应 */
export const COMPARE_MERGE_BASE_FORMAT = "%H%x00%h%x00%s"

/** 解析 `git for-each-ref` 输出，过滤符号引用并按「当前本地 → 其他本地 → 远程」排序 */
export function parseCompareRefs(raw: string): CompareRef[] {
  const refs: CompareRef[] = []
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue
    const fields = line.split("\0")
    if (fields.length < 6) continue
    const [head = "", name = "", shortHash = "", date = "", symref = "", refname = ""] = fields
    const isLocal = refname.startsWith("refs/heads/")
    const isRemote = refname.startsWith("refs/remotes/")
    if (!isLocal && !isRemote) continue
    // 符号引用不是真实提交（典型是 origin/HEAD）；用 symref 字段识别，旧输出再按名字兜底
    if (symref.trim() || name.endsWith("/HEAD")) continue
    if (!name.trim() || !shortHash.trim()) continue
    refs.push({
      name: name.trim(),
      refname: refname.trim(),
      shortHash: shortHash.trim(),
      date: date.trim(),
      kind: isLocal ? "local" : "remote",
      current: isLocal && head.trim() === "*",
    })
  }
  const localCurrent = refs.filter((ref) => ref.kind === "local" && ref.current)
  const localOther = refs.filter((ref) => ref.kind === "local" && !ref.current)
  const remote = refs.filter((ref) => ref.kind === "remote")
  return [...localCurrent, ...localOther, ...remote]
}

/**
 * 解析 `git rev-list --left-right --count base...target` 输出。
 * 左侧 count 是基线独有，右侧是目标独有；输出异常时归零，避免把 NaN 渲染到界面。
 */
export function parseCompareCounts(raw: string): CompareDirectionCounts {
  const [left, right] = raw.trim().split(/\s+/)
  const baseOnly = Number.parseInt(left ?? "", 10)
  const targetOnly = Number.parseInt(right ?? "", 10)
  return {
    baseOnly: Number.isInteger(baseOnly) && baseOnly >= 0 ? baseOnly : 0,
    targetOnly: Number.isInteger(targetOnly) && targetOnly >= 0 ? targetOnly : 0,
  }
}

/** 解析 merge-base 提交信息；空输出（无共同祖先）返回 null */
export function parseCompareMergeBase(raw: string): CompareMergeBase | null {
  const line = raw.split(/\r?\n/).find((entry) => entry.trim())
  if (!line) return null
  const [hash = "", shortHash = "", subject = ""] = line.split("\0")
  if (!hash.trim() || !shortHash.trim()) return null
  return {
    hash: hash.trim(),
    shortHash: shortHash.trim(),
    subject: subject.trim(),
  }
}
