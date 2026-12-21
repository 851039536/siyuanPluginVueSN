// gitPush git 命令输出文本解析（纯函数）：工作区状态 / 提交日志 / 提交文件 / stash / 分支
// 直连 types/storage 而非 "../types" 桶（桶含 GitPushManager 运行时模块），保证本模块
// 及其测试可在 Node 环境加载。
import type {
  BranchInfo,
  CommitLogEntry,
  CommitStat,
  ConflictFile,
  FileChange,
  FileChangeStatus,
  StashEntry,
} from "../types/storage"
import type { LocalBranchRef, RefSyncSnapshot, RemoteTrackingRef } from "../types/gitRefs"

/** porcelain v1 的 unmerged 状态组合（两位状态码均为冲突标记，须整体判定而非逐位解读） */
const UNMERGED_CODES = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"])

/** 单字符状态码 → 变更类型（状态归属按「先暂存位 X、后工作区位 Y」回退取值的查表源） */
const STATUS_BY_CHAR: Record<string, FileChangeStatus> = {
  M: "modified",
  A: "added",
  D: "deleted",
  R: "renamed",
  C: "copied",
  U: "unmerged",
}

/** 工作区变更解析结果（文件列表 + 三类计数，与 WorkingTreeInfo 对应字段同形） */
export interface WorktreeStatusParse {
  files: FileChange[]
  stagedCount: number
  unstagedCount: number
  untrackedCount: number
}

/**
 * 解析 `git status --porcelain=v1 -z` 中的**未合并（冲突）**条目。
 *
 * 为什么单独解析 -z：冲突路径可能含空格、中文甚至控制字符，非 -z 输出会被加引号并转义，
 * 直接切分得到的是转义串（把路径丢给 `git checkout` 会失败）。-z 模式下路径是原文，
 * 条目以 NUL 分隔、`XY ` 前缀后直接跟路径。
 *
 * 只保留 7 种 unmerged 组合（DD/AU/UD/UA/DU/AA/UU）：`git status` 对冲突条目固定输出两位
 * 均为 U（或 D/A 组合），逐位解读会误纳普通变更。
 */
export function parseUnmergedFiles(raw: string): ConflictFile[] {
  const files: ConflictFile[] = []
  for (const entry of raw.split("\0")) {
    if (entry.length < 4) continue
    const code = entry.slice(0, 2)
    if (!UNMERGED_CODES.has(code)) continue
    const path = entry.slice(3)
    if (!path) continue
    files.push({ path, code, status: conflictStatusFromCode(code) })
  }
  return files
}

/** porcelain 两位冲突码 → 冲突文件类型（仅用于徽章文案；命令层仍按完整码判断） */
function conflictStatusFromCode(code: string): ConflictFile["status"] {
  switch (code) {
    case "DU": return "deleted-by-us"
    case "UD": return "deleted-by-them"
    case "AU": return "added-by-us"
    case "UA": return "added-by-them"
    default: return "both-modified"
  }
}


/**
 * 解析 `git status --porcelain`（v1）输出。
 *
 * ⚠️ **仅作兼容回退**：生产路径统一走 `parseWorktreeStatusV2`（`--porcelain=v2 --branch -z`，
 * 一次调用拿分支 + 工作区，且路径不受控制字符影响）。本函数只在「git 太旧、不认 v2」时被调用，
 * 新功能不要再用它 —— 两条路径并存过的代价就是状态码语义各写一遍（见 P2-3 审查项）。
 *
 * 基于 core.quotepath=false + 文本解析；路径含换行等极端字符仍有局限，未用 -z 是历史权衡。
 * git porcelain 仅对含特殊字符的路径加引号（core.quotepath=false 下非 ASCII 不加），去引号按 -> 拆分后分别处理。
 */
export function parseWorktreeStatus(raw: string): WorktreeStatusParse {
  let stagedCount = 0
  let unstagedCount = 0
  let untrackedCount = 0
  const files: FileChange[] = []

  const unquote = (s: string): string => {
    const t = s.trim()
    return t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1) : t
  }

  for (const line of raw.split("\n").filter(Boolean)) {
    const statusCode = line.substring(0, 2)
    const rawPath = line.substring(2).trim()
    if (!rawPath) continue

    // porcelain v1 两位状态码：X = 暂存区相对 HEAD，Y = 工作区相对暂存区（?? 表示未跟踪）
    const x = statusCode.charAt(0)
    const y = statusCode.charAt(1) || " "
    const staged = x !== " " && x !== "?"
    const unstaged = y !== " " && y !== "?"

    let status: FileChange["status"] = "modified"

    // 状态归属按 X 位优先、Y 位回退判定：AM（新增已暂存 + 工作区又改动）应为「新增」而非「已修改」，
    // RM 应为「重命名」（旧逻辑 xy.includes("M") 会把这两类都吞成「已修改」并连带跳过重命名路径拆分）
    if (x === "?" && y === "?") { status = "untracked"; untrackedCount++ }
    else if (UNMERGED_CODES.has(`${x}${y}`)) { status = "unmerged" }
    else { status = STATUS_BY_CHAR[x] || STATUS_BY_CHAR[y] || "modified" }

    // unmerged（如 UU）状态码两位都非空格，避免同一冲突文件重复计入两个计数（冲突由 ConflictSection 单独呈现）
    if (staged && status !== "untracked" && status !== "unmerged") stagedCount++
    if (unstaged && status !== "untracked" && status !== "unmerged") unstagedCount++

    let actualPath: string
    let oldPath: string | undefined
    if (status === "renamed" && rawPath.includes(" -> ")) {
      const arrowIdx = rawPath.indexOf(" -> ")
      oldPath = unquote(rawPath.substring(0, arrowIdx))
      actualPath = unquote(rawPath.substring(arrowIdx + 4))
    } else {
      actualPath = unquote(rawPath)
    }

    files.push({
      path: actualPath,
      status,
      staged,
      oldPath,
      unstaged,
    })
  }

  return {
    files,
    stagedCount,
    unstagedCount,
    untrackedCount,
  }
}

/**
 * 找出会被 `git reset --hard` 覆盖的未跟踪文件。
 *
 * reset --hard 只删除「挡在写入路径上」的未跟踪文件/目录（其余未跟踪文件保持原样），
 * 因此不能一概拒绝所有未跟踪文件（构建产物、.env 常驻），只拦截真正冲突的两类：
 *   ① 与远端树中的文件同路径；
 *   ② 本身是远端某个路径的父级文件（本地是文件 `config`，远端要写 `config/app.yaml`）。
 */
export function findBlockingUntracked(untrackedPaths: string[], remotePaths: string[]): string[] {
  if (untrackedPaths.length === 0 || remotePaths.length === 0) return []
  const remoteFiles = new Set(remotePaths)
  const remoteDirs = new Set<string>()
  for (const path of remotePaths) {
    let idx = path.indexOf("/")
    while (idx > 0) {
      remoteDirs.add(path.slice(0, idx))
      idx = path.indexOf("/", idx + 1)
    }
  }
  return untrackedPaths.filter((path) => remoteFiles.has(path) || remoteDirs.has(path))
}

/** v2 工作区解析结果（在 v1 同形字段之外，附带一次 git 调用才能拿到的分支信息） */
export interface WorktreeStatusV2Parse extends WorktreeStatusParse {
  /**
   * 当前分支名。detached HEAD / 空仓库时为**空串**。
   *
   * ⚠️ v2 的 `# branch.head` 在 detached 时输出字面量 `(detached)`，而旧路径
   * `rev-parse --abbrev-ref HEAD` 返回 `HEAD` —— 两者都**不是**合法分支名。
   * 下游 `checkPushStatus` 依赖「分支名为空串 ⇒ 提前返回」来避免构造
   * `remote/HEAD...HEAD` 触发 ambiguous argument 而被误判成 noUpstream（虚假 needsPush），
   * 故此处统一归一化为空串，切勿原样透传 `(detached)`。
   */
  branch: string
}

/** v2 相对 v1 的差异：未跟踪项直接以 `?` 开头（v1 是 `?? `） */
const V2_UNTRACKED_PREFIX = "? "

/**
 * 解析 `git status --porcelain=v2 --branch [-z]` 输出（一次调用同时拿工作区状态与分支名）。
 *
 * 为什么要有 v2 版本：旧实现每个项目要发两次进程 —— `rev-parse --abbrev-ref HEAD`
 * 取分支名 + `status --porcelain` 取工作区。而 v2 的 `# branch.head` 已含分支名，
 * 合并后每项目省掉一次进程（实测本机单次 git 进程启动约 0.6~1.3s，故接近减半）。
 *
 * 为什么还要 `-z`：v1/v2 的**文本**格式按 `\n` 切行、按 `\t` / `" -> "` 拆路径，
 * 文件名含换行时必然错位（`core.quotepath=false` 只解决非 ASCII 引号，不解决控制字符）。
 * `-z` 让每个记录以 NUL 终止、重命名的两个路径成为两个独立记录，路径不再需要任何转义猜测。
 * 本函数**自动识别**：路径不可能含 NUL，故「输出里有 NUL」等价于「这次调用带了 `-z`」，
 * 于是两种分隔方式共用下面同一套状态码映射与计数逻辑（只有记录边界与 rename 旧路径位置不同）。
 *
 * 格式差异（均为实测确认，勿凭直觉推断）：
 *   头部行 `# branch.oid <oid|(initial)>` / `# branch.head <name|(detached)>`
 *           / `# branch.upstream <ref>` / `# branch.ab +N -M`
 *   普通项 `1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>`
 *   重命名 `2 <XY> <sub> ... <X><score> <path><TAB><origPath>`   ← **新路径在前**，与 v1 的 `old -> new` 相反
 *          `-z` 下则是 `<path>\0<origPath>\0`（两个 NUL 记录，没有 TAB）
 *   冲突   `u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>`
 *   未跟踪 `? <path>`
 *   忽略   `! <path>`
 *
 * 计数与状态归属规则与 v1 版本（parseWorktreeStatus）**逐条对齐**：AM/RM 按 X 位优先，
 * 冲突项两位都非空格但只记入 files 不计入 staged/unstaged 计数，未跟踪单独计数。
 */
export function parseWorktreeStatusV2(raw: string): WorktreeStatusV2Parse {
  let stagedCount = 0
  let unstagedCount = 0
  let untrackedCount = 0
  const files: FileChange[] = []
  let branch = ""

  // `-z` 输出以 NUL 分隔（含头部行），文本输出以换行分隔
  const zMode = raw.includes("\0")
  const records = zMode ? raw.split("\0") : raw.split("\n")

  for (let i = 0; i < records.length; i++) {
    const line = records[i]
    if (!line) continue

    // ── 头部行：只取分支名，其余（oid/upstream/ab）本函数不用 ──
    if (line.startsWith("# branch.head ")) {
      const name = line.slice("# branch.head ".length).trim()
      // detached 与空仓库统一归一化为空串（见 WorktreeStatusV2Parse.branch 注释）
      branch = name && name !== "(detached)" ? name : ""
      continue
    }
    // 其余头部行（# branch.oid / # branch.upstream / # branch.ab）跳过
    if (line.startsWith("# ")) continue

    // ── 未跟踪项 ──
    if (line.startsWith(V2_UNTRACKED_PREFIX)) {
      const path = line.slice(V2_UNTRACKED_PREFIX.length)
      if (!path) continue
      untrackedCount++
      files.push({
        path,
        status: "untracked",
        staged: false,
        oldPath: undefined,
        unstaged: false,
      })
      continue
    }
    // 被忽略项不在工作区变更中呈现
    if (line.startsWith("! ")) continue

    const kind = line.charAt(0)
    let statusCode: string
    let rawPath: string
    /** `-z` 下重命名的旧路径来自**下一条记录**，在此暂存 */
    let zOrigPath: string | undefined

    if (kind === "1") {
      // 1 XY sub mH mI mW hH hI path —— 前 7 个字段之后才是 path（path 可含空格，故按字段切）
      const parts = line.split(" ")
      if (parts.length < 9) continue
      statusCode = parts[1]
      rawPath = parts.slice(8).join(" ")
    } else if (kind === "2") {
      // 2 XY sub mH mI mW hH hI Xscore path<TAB>origPath
      // 注意：字段比 kind=1 多一个 Xscore，故 path 从第 9 个字段开始
      const parts = line.split(" ")
      if (parts.length < 10) continue
      statusCode = parts[1]
      const rest = parts.slice(9).join(" ")
      if (zMode) {
        rawPath = rest
        // `path\0origPath\0`：下一条记录就是旧路径，消费掉以免被当成新记录解析
        if (i + 1 < records.length) {
          zOrigPath = records[i + 1]
          i++
        }
      } else {
        const tabIdx = rest.indexOf("\t")
        rawPath = tabIdx === -1 ? rest : rest.substring(0, tabIdx)
      }
    } else if (kind === "u") {
      // u XY sub m1 m2 m3 mW h1 h2 h3 path —— 比 kind=1 多三个 hash
      const parts = line.split(" ")
      if (parts.length < 11) continue
      statusCode = parts[1]
      rawPath = parts.slice(10).join(" ")
    } else {
      // 未知行类型：跳过而非抛错，避免未来 git 新增行类型时整块解析失败
      continue
    }

    if (!rawPath) continue

    const x = statusCode.charAt(0)
    const y = statusCode.charAt(1) || " "
    // v2 里冲突项首字符固定为 u（kind 已判定），XY 仍可能是 UU/AA 等
    const isUnmerged = kind === "u"
    const staged = !isUnmerged && x !== "." && x !== " "
    const unstaged = !isUnmerged && y !== "." && y !== " "

    let status: FileChange["status"]
    if (isUnmerged) {
      status = "unmerged"
    } else {
      // v2 用 "." 表示「该侧无变更」，转成 v1 的空格语义后再查表
      const xChar = x === "." ? " " : x
      const yChar = y === "." ? " " : y
      status = STATUS_BY_CHAR[xChar] || STATUS_BY_CHAR[yChar] || "modified"
    }

    // 与 v1 一致：冲突项只进 files，不计 staged/unstaged（由 ConflictSection 单独呈现）
    if (staged) stagedCount++
    if (unstaged) unstagedCount++

    // 重命名/复制：v2 的 origPath 就是旧路径，直接取，无需解析 "->"
    let oldPath: string | undefined
    if (kind === "2") {
      if (zMode) {
        oldPath = zOrigPath
      } else {
        const tabIdx = line.indexOf("\t")
        if (tabIdx !== -1) oldPath = line.substring(tabIdx + 1)
      }
    }

    files.push({
      path: rawPath,
      status,
      staged,
      oldPath,
      unstaged,
    })
  }

  return {
    files,
    stagedCount,
    unstagedCount,
    untrackedCount,
    branch,
  }
}

/**
 * 解析 `git for-each-ref --format=%(refname:short)%00%(ahead-behind:HEAD) refs/remotes` 输出，
 * 得到「远程跟踪 ref 短名 → { ahead, behind }」映射（一次调用覆盖全部远程，取代逐远程 rev-list）。
 *
 * 字段顺序经真实分叉仓库实测确认为 **`<behind> <ahead>`**（与 `rev-list --left-right --count A...B`
 * 的左=behind、右=ahead 一致），切勿按直觉当成 ahead/behind 颠倒。
 *
 * 用 NUL（%00）分隔 refname 与计数而非空格：分支名可含空格，按空格切分会错位。
 *
 * ref 不存在（noUpstream：远程分支尚未建立）时 for-each-ref **不报错**、仅不产出该行
 * （退出码 0，空输出）——调用方按「映射中无该 ref」判定 noUpstream，
 * 比原先匹配 rev-list 的多套英文报错措辞更稳妥。
 */
export function parseAheadBehind(raw: string): Map<string, { ahead: number, behind: number }> {
  const result = new Map<string, { ahead: number, behind: number }>()
  if (!raw) return result
  for (const line of raw.split("\n")) {
    if (!line) continue
    const sep = line.indexOf("\x00")
    if (sep < 0) continue
    const refName = line.substring(0, sep).trim()
    if (!refName) continue
    // ahead-behind 输出形如 "3 2"（behind ahead）或 "0 0"
    const parts = line.substring(sep + 1).trim().split(/\s+/)
    const behind = Number.parseInt(parts[0] || "0", 10)
    const ahead = Number.parseInt(parts[1] || "0", 10)
    result.set(refName, {
      ahead: Number.isFinite(ahead) ? ahead : 0,
      behind: Number.isFinite(behind) ? behind : 0,
    })
  }
  return result
}

/** 解析 `git stash list` 输出（`stash@{n}: message`），无法识别的行忽略 */
export function parseStashList(raw: string): StashEntry[] {
  const entries: StashEntry[] = []
  for (const line of raw.split("\n").filter(Boolean)) {
    const match = line.match(/^stash@\{(\d+)\}:\s*(.+)$/)
    if (match) {
      entries.push({
        index: Number.parseInt(match[1], 10),
        message: match[2],
      })
    }
  }
  return entries
}

/**
 * 提交日志格式：固定 6 行一条，须与 {@link parseCommitLog} 严格配套。
 * 所有调用 `git log --format=...` 并交给 parseCommitLog 的地方共用这份串，
 * 避免某个调用点单独加字段后把六行结构切错位。
 */
export const COMMIT_LOG_FORMAT = "%H%n%s%n%an%n%ar%n%aI%n%P%x1f%D"

/**
 * 解析 `git log --format=%H%n%s%n%an%n%ar%n%aI%n%P%x1f%D`（固定 6 行一条）输出。
 * 依赖 %s(subject) 单行，勿加入 %b(body) 等多行字段，否则固定切分错位。
 *
 * 最后一行是 `%P（父 hash，空格分隔）%x1f%D（引用装饰）`：
 *   - 用 0x1f 分隔两个字段，保证「根提交且无引用」时该行仍非空，
 *     不会被 execGit 的末尾剥行吞掉；
 *   - 旧格式（最后一行只有 %p）仍可解析：没有 0x1f 时整行按父 hash 处理，refs 为空。
 * hash 为 %H 完整 40 位：UI 短展示自行截取，后续 git 定位（修正/删除/打 Tag）直接用完整值。
 */
export function parseCommitLog(raw: string): CommitLogEntry[] {
  const FIELD_SEP = "\u001f"
  const lines = raw.split("\n")
  const entries: CommitLogEntry[] = []
  let i = 0
  while (i + 4 < lines.length) {
    // 空 hash 说明落到了截断残块或分隔空行上，不应再产出记录
    if (!lines[i]) break
    const tail = lines[i + 5] ?? ""
    const sep = tail.indexOf(FIELD_SEP)
    const parentsRaw = sep >= 0 ? tail.slice(0, sep) : tail
    // `%D` 的分隔符是 ", "，而 git ref 名不允许空格，按 ", " 拆不会误伤含逗号的引用名
    const refsRaw = sep >= 0 ? tail.slice(sep + 1) : ""
    const parents = parentsRaw.trim() ? parentsRaw.trim().split(/\s+/).filter(Boolean) : []
    const refs = refsRaw.split(", ").map((ref) => ref.trim()).filter(Boolean)
    entries.push({
      hash: lines[i],
      message: lines[i + 1] ?? "",
      author: lines[i + 2] ?? "",
      relativeDate: lines[i + 3] ?? "",
      date: lines[i + 4] ?? "",
      isMerge: parents.length > 1,
      parents,
      refs,
    })
    i += 6
  }
  return entries
}

/**
 * 解析单行 shortstat 文本（`" 3 files changed, 10 insertions(+), 5 deletions(-)"`）。
 *
 * 单复数与缺项都用独立的 /\d+/ 提取，不依赖 "insertions" 的复数拼写（git 在 1 时输出 "insertion"）。
 * 行内不含 "changed"（merge 提交、空改动提交、或空文本）返回 null —— 调用方据此区分
 * 「已取但确实没有单提交改动量」与「解析失败」。
 * 批量（`git log --shortstat`）与单条（`git show --shortstat`）共用本函数，避免两套解析漂移。
 */
export function parseShortStatLine(line: string): CommitStat | null {
  const statLine = (line ?? "").trim()
  if (!statLine || !statLine.includes("changed")) return null
  const files = /(\d+)\s+files?\s+changed/.exec(statLine)
  const insertions = /(\d+)\s+insertions?\(\+\)/.exec(statLine)
  const deletions = /(\d+)\s+deletions?\(-\)/.exec(statLine)
  return {
    files: files ? Number.parseInt(files[1], 10) : 0,
    insertions: insertions ? Number.parseInt(insertions[1], 10) : 0,
    deletions: deletions ? Number.parseInt(deletions[1], 10) : 0,
  }
}

/**
 * 解析单条 `git show --shortstat --format=` 输出（只含 shortstat 行，可能为空）。
 *
 * 返回 null = 该提交没有单提交改动量：merge 提交按 git 约定无 diff、空改动提交亦然。
 * 这是 LOG Tab 行悬停提示的按需取数入口（见 WorktreeOps.getCommitShortStat）。
 */
export function parseCommitShortStat(raw: string): CommitStat | null {
  return parseShortStatLine(raw)
}

/**
 * 解析 `git log --shortstat --format=%x01%H` 输出为「完整 hash → 变更规模」映射。
 *
 * 用 0x01（%x01）作记录分隔而非换行：shortstat 是**可选行**（merge 提交与空改动提交没有该行），
 * 固定行数切分必然错位；0x01 是 git format 明确支持的不可打印分隔符，且不会出现在 hash 中。
 *
 * 三种记录形态：
 *   - 仅一行 hash（merge 提交 / 无文件变更）→ 不产出条目，UI 不展示悬停提示
 *   - " N files changed, X insertions(+), Y deletions(-)"  → 完整统计
 *   - " N files changed, X insertions(+)" / " N files changed, Y deletions(-)" → 缺项按 0
 */
export function parseCommitShortStats(raw: string): Map<string, CommitStat> {
  const stats = new Map<string, CommitStat>()
  if (!raw) return stats
  for (const record of raw.split("\x01")) {
    const trimmed = record.trim()
    if (!trimmed) continue
    // 首行是 hash，其余行是（至多一行的）shortstat
    const [firstLine, ...rest] = trimmed.split("\n")
    const hash = firstLine.trim()
    if (!hash) continue
    const stat = parseShortStatLine(rest.join("\n"))
    // merge / 空改动提交：无 shortstat 行 ⇒ 不登记（UI 据此跳过提示）
    if (stat) stats.set(hash, stat)
  }
  return stats
}

/** 解析 `git show --name-status --format=` 输出为文件变更列表（merge/无文件提交的空输入返回空数组） */
export function parseCommitFiles(raw: string): FileChange[] {
  const files: FileChange[] = []
  for (const line of raw.split("\n")) {
    const parts = line.split("\t")
    if (parts.length < 2) continue
    // 状态首字母映射；R/C 行带相似度数字（如 "R100"），路径按 tab 切分（rename 为 旧名\t新名）
    let status: FileChangeStatus
    switch ((parts[0] || "").charAt(0).toUpperCase()) {
      case "A": status = "added"; break
      case "D": status = "deleted"; break
      case "R": status = "renamed"; break
      case "C": status = "copied"; break
      case "U": status = "unmerged"; break
      default: status = "modified"; break
    }
    const oldPath = (status === "renamed" || status === "copied") && parts.length > 2 ? parts[1] : undefined
    files.push({
      path: parts[parts.length - 1],
      status,
      staged: false,
      oldPath,
    })
  }
  return files
}

/**
 * 解析 `git branch --format=%(refname:short)%00%(HEAD)%00%(upstream:short)` 输出为本地分支列表。
 * 第三段（上游）可选：旧格式只有两段时按「未设置上游」处理，兼容既有调用方。
 */
export function parseBranches(raw: string): BranchInfo[] {
  return raw.split("\n").filter(Boolean).map((line) => {
    const [name, head, upstream] = line.split("\0")
    return {
      name,
      current: head === "*",
      // 未设置上游时不写字段（而不是空串）：既保持旧调用方的浅比较/快照稳定，
      // 也让「有没有上游」在对象层面一目了然
      ...(upstream ? { upstream } : {}),
    }
  })
}

/**
 * 解析 `for-each-ref --format=%(refname)%00%(objectname)%00%(HEAD) refs/heads refs/remotes`
 * 为「本地分支 + 远程跟踪 ref」快照（一次进程取齐两边的名字与 sha）。
 *
 * 为什么需要 sha：一致性分析里「本地分支 sha === 远程跟踪 ref sha」是**同步**的充分判据，
 * 命中即可跳过 `rev-list --left-right --count`。健康仓库里绝大多数分支都命中，
 * 于是 `B × R` 次进程在常见情形下退化为 0 —— 这比任何批量技巧都直接。
 *
 * @param remoteNames 已知远程名，用于把 `refs/remotes/<remote>/<branch>` 正确切分
 *                    （远程名与分支名都可能含斜杠，必须按最长前缀匹配；未知时回落首段）
 */
export function parseRefSnapshot(raw: string, remoteNames: string[]): RefSyncSnapshot {
  const branches: LocalBranchRef[] = []
  const remoteRefs: RemoteTrackingRef[] = []
  const sortedRemotes = [...remoteNames].sort((a, b) => b.length - a.length)
  const HEADS = "refs/heads/"
  const REMOTES = "refs/remotes/"

  for (const line of raw.split("\n")) {
    if (!line) continue
    const [fullRef, sha, head] = line.split("\0")
    if (!fullRef || !sha) continue
    if (fullRef.startsWith(HEADS)) {
      const name = fullRef.slice(HEADS.length)
      if (!name) continue
      branches.push({
        name,
        sha,
        current: head === "*",
      })
      continue
    }
    if (!fullRef.startsWith(REMOTES)) continue
    const rest = fullRef.slice(REMOTES.length)
    // `origin/HEAD` 这类符号 ref 指向某个分支，不是真实远程分支（会让「远程独有」误报一个 HEAD）
    if (!rest || rest.endsWith("/HEAD")) continue
    const matched = sortedRemotes.find((name) => rest.startsWith(`${name}/`))
    const slash = rest.indexOf("/")
    const remote = matched ?? (slash === -1 ? rest : rest.slice(0, slash))
    const branch = rest.slice(remote.length + 1)
    if (!branch) continue
    remoteRefs.push({
      remote,
      branch,
      sha,
    })
  }
  return {
    branches,
    remoteRefs,
  }
}

/**
 * 解析整份 `git diff` 输出，按文件路径切成「路径 → 该文件补丁」。
 *
 * 路径只取文件头区域（首个 hunk 之前），避免正文里恰好渲染成 `+++ b/x` 的行被误判为文件头；
 * 取值为新文件路径（重命名/复制取目标路径），删除文件没有 `+++` 时回退 `---`。
 * 路径含空格时 git 会在 `---`/`+++` 行尾补一个制表符，需剥掉。
 * 二进制文件与「100% 重命名」没有 `---`/`+++` 行，分别回退 `rename to` / `diff --git` 行。
 */
export function parseChangesetDiff(raw: string): Map<string, string> {
  const result = new Map<string, string>()
  if (!raw) return result
  for (const chunk of raw.split(/\n(?=diff --git )/)) {
    if (!chunk.startsWith("diff --git ")) continue
    const path = changesetChunkPath(chunk)
    // 同一路径出现多次（如合并补丁）只保留首段，与单文件 diff 的展示口径一致
    if (path && !result.has(path)) result.set(path, chunk)
  }
  return result
}

/** numstat 单文件规模（binary 为 git 输出的 `-\t-`） */
export interface NumstatEntry {
  add: number
  del: number
  binary: boolean
}

/**
 * 解析 `git diff --numstat -z` 输出。
 * `-z` 下条目以 NUL 分隔；重命名的路径段为空，紧随其后依次是旧路径与新路径。
 * 用于变更集过大时按文件规模决定「自动加载 / 点击加载」。
 */
export function parseNumstatZ(raw: string): Record<string, NumstatEntry> {
  const result: Record<string, NumstatEntry> = {}
  if (!raw) return result
  const parts = raw.split("\0")
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    if (!part) continue
    const firstTab = part.indexOf("\t")
    if (firstTab < 0) continue
    const secondTab = part.indexOf("\t", firstTab + 1)
    if (secondTab < 0) continue
    const addRaw = part.slice(0, firstTab)
    const delRaw = part.slice(firstTab + 1, secondTab)
    let path = part.slice(secondTab + 1)
    if (!path) {
      // 重命名：当前条目只带两列计数，路径在后续两个 NUL 段（旧、新）
      const oldPath = parts[++i] ?? ""
      path = parts[++i] ?? oldPath
    }
    if (!path) continue
    const binary = addRaw === "-" || delRaw === "-"
    result[path] = {
      add: binary ? 0 : Number(addRaw) || 0,
      del: binary ? 0 : Number(delRaw) || 0,
      binary,
    }
  }
  return result
}

/** 单条提交的改动规模与文件清单（parseCommitNumstatZ 的产出，供「远程差异」提交行展示） */
export interface CommitNumstat {
  /** 该提交改动的文件路径（受 --no-renames 影响：重命名按删旧 + 增新各算一个） */
  filePaths: string[]
  /** 新增行数（二进制记 0） */
  add: number
  /** 删除行数（二进制记 0） */
  del: number
}

/**
 * 解析 `git log -n N -z --no-renames --numstat --format=%x01%H <range>` 输出。
 *
 * 为什么要专用解析而不是复用 parseCommitLog：这里要把「每条提交 → 它改了哪些文件 + 增删行数」
 * 一次性拿回，用于给提交行打「改动规模 / 是否命中双方重叠文件」标记；逐提交 `git show`
 * 在 100 条明细下会变成 100 个进程。
 *
 * `-z` 下记录以 NUL 分隔，格式串的换行会落在下一个记录开头，故每条记录先剥掉首部换行；
 * `\x01` 是格式串里的记录标记（路径里不可能出现），hash 取标记后的首个词。
 * `add\tdel\tpath` 只按前两个 tab 切分：路径本身可以含空格与制表符。
 * merge 提交默认不输出 numstat，因此 Map 里可能没有该 hash —— 调用方据此保持规模字段为空。
 */
export function parseCommitNumstatZ(raw: string): Map<string, CommitNumstat> {
  const result = new Map<string, CommitNumstat>()
  if (!raw) return result
  let current: string | null = null
  for (const token of raw.split("\0")) {
    // 格式串的换行紧跟在 NUL 之后，属于下一条记录的噪声；路径本身可以有前导空格，
    // 因此只剥换行、不 trim 空格。
    const record = token.replace(/^[\r\n]+/, "")
    if (!record) continue
    if (record.startsWith("\u0001")) {
      const hash = record.slice(1).split(/\s+/)[0] ?? ""
      current = hash || null
      if (current) result.set(current, { filePaths: [], add: 0, del: 0 })
      continue
    }
    if (!current) continue
    const firstTab = record.indexOf("\t")
    if (firstTab < 0) continue
    const secondTab = record.indexOf("\t", firstTab + 1)
    if (secondTab < 0) continue
    const addRaw = record.slice(0, firstTab)
    const delRaw = record.slice(firstTab + 1, secondTab)
    const path = record.slice(secondTab + 1)
    if (!path) continue
    const entry = result.get(current)!
    entry.filePaths.push(path)
    // 二进制（`-\t-`）不参与行数累计，避免把「无法按行统计」显示成 0 增 0 删的假精确
    if (addRaw !== "-") entry.add += Number(addRaw) || 0
    if (delRaw !== "-") entry.del += Number(delRaw) || 0
  }
  return result
}

/** `git cat-file --batch` 单条响应：missing 时 object 为请求里的对象名、content 为 null */
export interface CatFileBatchObject {
  object: string
  type: string
  size: number
  content: Buffer | null
}

/**
 * 解析 `git cat-file --batch` 的二进制响应。
 *
 * 每个存在对象为 `<oid> <type> <size>\n<恰好 size 字节>\n`，缺失对象为 `<object> missing\n`。
 * 内容不能按文本 split，否则大对象/二进制内容里的换行会错位；这里按字节数精确切。
 * 截断或无法识别的头部停止解析，调用方把未配对的请求当作读取失败（HEAD 复核是建议性事实）。
 */
export function parseCatFileBatch(raw: Buffer): CatFileBatchObject[] {
  const result: CatFileBatchObject[] = []
  let offset = 0
  while (offset < raw.length) {
    const newline = raw.indexOf(0x0a, offset)
    if (newline < 0) break
    const header = raw.subarray(offset, newline).toString("utf8")
    if (header.endsWith(" missing")) {
      result.push({
        object: header.slice(0, -" missing".length),
        type: "missing",
        size: 0,
        content: null,
      })
      offset = newline + 1
      continue
    }
    const match = /^(\S+) (\S+) (\d+)$/.exec(header)
    if (!match) break
    const size = Number(match[3])
    const start = newline + 1
    const end = start + size
    if (!Number.isFinite(size) || size < 0 || end > raw.length) break
    result.push({
      object: match[1],
      type: match[2],
      size,
      content: raw.subarray(start, end),
    })
    offset = end
    if (raw[offset] === 0x0a) offset++
  }
  return result
}

/** `git log --left-right --cherry-mark --format=%m%H` 的解析结果 */
export interface CherryMarkParse {
  /** 与对方存在 patch-id 等价提交的 hash（标记 `=`） */
  equivalent: Set<string>
  /** 本次实际比对到的全部 hash（含 `<` / `>` 单侧提交；未出现的 hash = 未覆盖，不能断言内容不同） */
  checked: Set<string>
}

/**
 * 解析 `git log --left-right --cherry-mark --format=%m%H` 输出。
 *
 * 标记含义（`%m`）：
 *   - `=` 与对方存在改动等价（patch-id 相同）的提交；
 *   - `<` / `>` 只在左/右一侧可达（真正的单侧提交）。
 * `--cherry-mark` 由 git 内部按 patch-id 计算，等价判断忽略 hash 与提交信息 ——
 * 正好覆盖 rebase / cherry-pick 后「hash 变了但改动没变」的情况。
 *
 * 只接受十六进制 hash，避免把空行/异常输出当成提交；未出现在输出里的 hash 不进 checked，
 * 调用方据此保留「未知」三态，不会把「没轮到比对」误报成「内容不同」。
 */
export function parseCherryMark(raw: string): CherryMarkParse {
  const equivalent = new Set<string>()
  const checked = new Set<string>()
  if (!raw) return { equivalent, checked }
  for (const line of raw.split("\n")) {
    const record = line.trim()
    if (!record) continue
    const mark = record[0]
    if (mark !== "=" && mark !== "<" && mark !== ">") continue
    const hash = record.slice(1).trim()
    if (!/^[0-9a-f]{7,40}$/i.test(hash)) continue
    checked.add(hash)
    if (mark === "=") equivalent.add(hash)
  }
  return { equivalent, checked }
}

/** 从单个文件补丁块中解析新文件路径（按可靠性依次尝试四种文件头写法） */function changesetChunkPath(chunk: string): string | null {
  // 正文行可能恰好渲染成 `+++ b/xxx`，故只看首个 hunk 之前的头部区域
  const hunkStart = chunk.indexOf("\n@@ ")
  const header = hunkStart < 0 ? chunk : chunk.slice(0, hunkStart)
  const plus = /^\+\+\+ b\/(.+?)\t?$/m.exec(header)
  if (plus) return plus[1]
  const renamed = /^(?:rename|copy) to (.+)$/m.exec(header)
  if (renamed) return renamed[1]
  const minus = /^--- a\/(.+?)\t?$/m.exec(header)
  if (minus) return minus[1]
  // 最后兜底：`diff --git a/x b/x`（两侧同路径时长度关系确定，可正中间切开）
  const gitLine = /^diff --git (.+)$/m.exec(header)
  if (!gitLine) return null
  const rest = gitLine[1]
  const pathLen = (rest.length - 5) / 2
  if (!Number.isInteger(pathLen) || pathLen <= 0) return null
  const left = rest.slice(2, 2 + pathLen)
  const right = rest.slice(2 + pathLen + 3)
  return left === right ? right : null
}
