// gitPush 补丁类 git 命令参数构造（纯函数）
//
// 统一注入防污染开关：用户 .gitconfig 里的 color.ui=always 会插入 ANSI 转义，
// diff.noprefix / diff.mnemonicPrefix 会改掉 a/、b/ 前缀（parseChangesetDiff 靠它取路径），
// diff.external / textconv 则会让输出不再是标准补丁。任何一项生效都会让解析静默错位。

/** 所有带补丁输出的命令（diff / show / log -p）共用的安全参数 */
export const DIFF_SAFE_ARGS: readonly string[] = [
  "--no-color",
  "--no-ext-diff",
  "--no-textconv",
  "--src-prefix=a/",
  "--dst-prefix=b/",
  "--no-relative",
]

/**
 * 只读 diff/show 的解析类输出（--numstat）共用防污染开关。
 * 不含补丁专用的前缀/相对路径参数：numstat 调用方没有这些历史参数，不能借机改输出语义。
 */
export const NUMSTAT_SAFE_ARGS: readonly string[] = [
  "--no-color",
  "--no-ext-diff",
  "--no-textconv",
]

export interface NumstatDiffArgsOptions {
  /** 对比暂存区（git diff --cached） */
  staged?: boolean
  /** 将重命名拆成删旧 + 增新（git diff --no-renames） */
  noRenames?: boolean
  /** 两个 ref/树的范围端点（均省略 = 工作区） */
  from?: string
  to?: string
  /** 限定路径（放在 -- 之后） */
  paths?: readonly string[]
}

/** `git diff --numstat -z` 参数（变更集/对比范围/文件规模共用） */
export function buildNumstatDiffArgs(opts: NumstatDiffArgsOptions = {}): string[] {
  const args = ["diff", "--numstat", "-z"]
  if (opts.noRenames) args.push("--no-renames")
  args.push(...NUMSTAT_SAFE_ARGS)
  if (opts.staged) args.push("--cached")
  if (opts.from) args.push(opts.from)
  if (opts.to) args.push(opts.to)
  if (opts.paths?.length) args.push("--", ...opts.paths)
  return args
}

/** `git show --numstat -z` 参数：只看某次提交的文件规模，不输出提交信息头 */
export function buildShowNumstatArgs(hash: string): string[] {
  return ["show", "--numstat", "-z", ...NUMSTAT_SAFE_ARGS, "--format=", hash]
}

export interface NumstatLogArgsOptions {
  /** `--pretty=format:` 的格式串；必须与 parseNumstatBlocks 的 header 段数匹配 */
  format: string
  /** 仅取最近 N 条 */
  maxCount?: number
  /** 时间过滤（git 的 --since 语法） */
  since?: string
}

/** `git log --numstat --no-renames` 参数（报告/行数统计/增量扫描共用） */
export function buildNumstatLogArgs(opts: NumstatLogArgsOptions): string[] {
  const args = ["log", "--numstat", "--no-renames", `--pretty=format:${opts.format}`]
  if (opts.maxCount && opts.maxCount > 0) args.push(`-${opts.maxCount}`)
  if (opts.since) args.push(`--since=${opts.since}`)
  return args
}

export interface WorktreeDiffArgsOptions {
  /** 暂存区范围（git diff --cached） */
  staged?: boolean
  /** 上下文行数；0/缺省保持 git 默认 3 行 */
  context?: number
  /** 只算变更文件清单（--stat=<width>），与补丁输出互斥 */
  statWidth?: number
  /** 路径（放在 -- 之后） */
  paths?: string[]
}

/** 工作区/暂存区 diff 参数 */
export function buildWorktreeDiffArgs(opts: WorktreeDiffArgsOptions = {}): string[] {
  const args = ["diff", ...DIFF_SAFE_ARGS]
  if ((opts.context ?? 0) > 0) args.push(`-U${opts.context}`)
  if (opts.staged) args.push("--cached")
  if (opts.statWidth && opts.statWidth > 0) args.push(`--stat=${opts.statWidth}`)
  if (opts.paths?.length) args.push("--", ...opts.paths)
  return args
}

/** 未跟踪/新增文件：与 /dev/null 比较展示完整新增内容（有差异时退出码为 1） */
export function buildNoIndexDiffArgs(file: string): string[] {
  return ["diff", ...DIFF_SAFE_ARGS, "--no-index", "--", "/dev/null", file]
}

export interface ShowPatchArgsOptions {
  hash: string
  /** 限定单个文件；缺省输出整次提交 */
  filePath?: string
  /** 限定多个路径（重命名需同时给旧、新路径，git 才会输出 rename 而不是新文件） */
  paths?: readonly string[]
  /** 提交信息头格式；默认 `--format=`（不输出信息头） */
  format?: string
  /** 上下文行数；0/缺省保持 git 默认 3 行（审阅流展开折叠条时按档位重取） */
  context?: number
}

/** 提交补丁参数（git show） */
export function buildShowPatchArgs(opts: ShowPatchArgsOptions): string[] {
  const args = ["show", ...DIFF_SAFE_ARGS]
  if ((opts.context ?? 0) > 0) args.push(`-U${opts.context}`)
  args.push(opts.format ?? "--format=", opts.hash)
  if (opts.paths?.length) args.push("--", ...opts.paths)
  else if (opts.filePath) args.push("--", opts.filePath)
  return args
}

export interface LogPatchArgsOptions {
  maxCount?: number
  since?: string
  paths?: string[]
}

/** 历史补丁参数（git log -p） */
export function buildLogPatchArgs(opts: LogPatchArgsOptions = {}): string[] {
  const args = ["log", "-p", ...DIFF_SAFE_ARGS]
  if (opts.maxCount && opts.maxCount > 0) args.push(`--max-count=${opts.maxCount}`)
  if (opts.since) args.push(`--since=${opts.since}`)
  if (opts.paths?.length) args.push("--", ...opts.paths)
  return args
}

export interface CompareRangeOptions {
  /** 基线 ref（分支 / Tag / sha） */
  base: string
  /** 目标 ref */
  target: string
  /**
   * 三点（`A...B`）从共同祖先起算，与 GitHub/Gitee 的 compare 口径一致；
   * 传 false 退化为两点（`A..B`，含基线独有改动的反向差异），仅供特殊场景。
   */
  threeDot?: boolean
}

/** 对比范围表达式：缺省三点 */
export function buildCompareRange(opts: CompareRangeOptions): string {
  const base = opts.base.trim()
  const target = opts.target.trim()
  return `${base}${opts.threeDot === false ? ".." : "..."}${target}`
}

export interface CompareDiffArgsOptions extends CompareRangeOptions {
  /** 只取变更清单（`--name-status`），与补丁输出二选一 */
  nameStatus?: boolean
  /** 限定单个文件的补丁 */
  filePath?: string
  /** 上下文行数；0/缺省保持 git 默认 3 行 */
  context?: number
  /**
   * 与工作区比较：用 `git diff <base>`（含暂存与未暂存改动，未跟踪文件不计）；
   * 此时 target 只用于调用方校验「目标必须是当前分支」，不进入 diff 范围。
   */
  worktree?: boolean
}

/** 分支 / 提交对比的 diff 参数（`git diff A...B [-- <file>]`） */
export function buildCompareDiffArgs(opts: CompareDiffArgsOptions): string[] {
  const args = ["diff", ...DIFF_SAFE_ARGS]
  // 显式开启重命名检测：用户 .gitconfig 里 diff.renames=false 时也能把改名识别为 R，
  // 否则两边路径各自成 A/D，文件数虚高且 diff 无法成对展示
  args.push("-M")
  if (opts.nameStatus) args.push("--name-status")
  if ((opts.context ?? 0) > 0) args.push(`-U${opts.context}`)
  args.push(opts.worktree ? opts.base.trim() : buildCompareRange(opts))
  if (opts.filePath) args.push("--", opts.filePath)
  return args
}

export interface CompareLogArgsOptions extends CompareRangeOptions {
  maxCount?: number
}

/**
 * 对比范围内的提交列表（`git log A..B`）。
 *
 * 这里刻意用**两点**：`A..B` 才是「B 有而 A 没有」的提交集合；
 * 三点在 log 里等价于 `merge-base(A,B)..B`，会把共同祖先之后基线的提交也排除，
 * 与 diff 的三点语义不同，混用会让「提交数」和「文件差异」对不上。
 */
export function buildCompareLogArgs(opts: CompareLogArgsOptions): string[] {
  const args = ["log", "--no-color", "--format=%H%x00%s%x00%an%x00%aI"]
  if (opts.maxCount && opts.maxCount > 0) args.push(`--max-count=${opts.maxCount}`)
  args.push(`${opts.base.trim()}..${opts.target.trim()}`)
  return args
}
