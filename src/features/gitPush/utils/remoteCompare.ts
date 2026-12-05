// 「远程差异」对比派生：文件归因分组、提交规模/重叠标记、处理建议（纯函数，无 Vue / DOM）
//
// 背景（用户反馈）：卡片徽章只给 ↑N / ↓N，点开的弹窗也只有两组提交列表 —— 「看不到具体哪里
// 有差异、该怎么改」。本模块把数据层的裸 numstat / 提交规模变成可直接渲染的三组文件、
// 每提交的风险标记与按状态给出的建议；建议只产出 i18n 键 + 占位值，文案真源仍在 zh_CN.json。
//
// 依赖约束：只 import type（不引运行时桶），保证 Node 单测可直接加载（同 pipelineDiagnosis）。
import type { CommitNumstat, NumstatEntry } from "./gitOutput"
import type {
  CommitLogEntry,
  DivergedCommitEntry,
  DivergedCommitsInfo,
  DivergedDiffStat,
  DivergedFileChange,
} from "../types/storage"

/** 文件归因结果：三组互斥文件 + 两侧汇总规模 + 重叠路径集合（提交风险判定用） */
export interface DivergedFileGroups {
  /** 仅远程改动 */
  remoteOnly: DivergedFileChange[]
  /** 仅本地改动 */
  localOnly: DivergedFileChange[]
  /** 双方都改动过（合并时可能冲突） */
  overlaps: DivergedFileChange[]
  /** 远程侧全部改动（含 overlaps） */
  remoteStat: DivergedDiffStat
  /** 本地侧全部改动（含 overlaps） */
  localStat: DivergedDiffStat
  /** 双方重叠的文件路径（供 attachCommitStats 快速判定） */
  overlapPaths: Set<string>
}

/** 一条处理建议：键 + 占位值，由 UI 解析文案（tone 决定图标与强调色） */
export interface RemoteDiffAdvice {
  id: string
  tone: "ok" | "info" | "warn" | "danger"
  titleKey: string
  hintKey: string
  /** hint 的 {0} {1} … 占位实参 */
  values: (string | number)[]
}

/** 单条建议的排序分值：文件越多越靠前，同分按 path 升序（保证渲染稳定，不随 Map 顺序抖动） */
function fileScore(file: DivergedFileChange): number {
  return (file.remoteAdd ?? 0) + (file.remoteDel ?? 0) + (file.localAdd ?? 0) + (file.localDel ?? 0)
}

function sortFiles(files: DivergedFileChange[]): DivergedFileChange[] {
  return files.sort((a, b) => fileScore(b) - fileScore(a) || a.path.localeCompare(b.path))
}

/** 把一侧的 numstat 映射汇总成规模（二进制文件只计文件数，不加行数） */
function sumNumstat(map: Record<string, NumstatEntry>): DivergedDiffStat {
  const stat: DivergedDiffStat = { files: 0, add: 0, del: 0 }
  for (const entry of Object.values(map)) {
    stat.files++
    stat.add += entry.add
    stat.del += entry.del
  }
  return stat
}

/**
 * 把「远程相对 merge-base」「本地相对 merge-base」两份 numstat 映射拆成三组互斥文件。
 *
 * 为什么必须互斥：同一文件两侧都改时，既不属于「仅远程」也不属于「仅本地」——
 * 它恰恰是合并冲突风险最高的那一组，重复出现在两组里会让用户误以为有两处独立差异。
 * 组内按改动行数降序、同分按路径升序（大改动先看到）。
 */
export function splitDivergedFiles(
  remote: Record<string, NumstatEntry>,
  local: Record<string, NumstatEntry>,
): DivergedFileGroups {
  const remoteOnly: DivergedFileChange[] = []
  const localOnly: DivergedFileChange[] = []
  const overlaps: DivergedFileChange[] = []
  const overlapPaths = new Set<string>()

  for (const [path, entry] of Object.entries(remote)) {
    const other = local[path]
    if (!other) {
      remoteOnly.push({
        path,
        remoteAdd: entry.add,
        remoteDel: entry.del,
        binary: entry.binary || undefined,
      })
      continue
    }
    overlapPaths.add(path)
    overlaps.push({
      path,
      remoteAdd: entry.add,
      remoteDel: entry.del,
      localAdd: other.add,
      localDel: other.del,
      binary: entry.binary || other.binary || undefined,
    })
  }

  for (const [path, entry] of Object.entries(local)) {
    // 已归入 overlaps 的文件不重复进「仅本地」
    if (remote[path]) continue
    localOnly.push({
      path,
      localAdd: entry.add,
      localDel: entry.del,
      binary: entry.binary || undefined,
    })
  }

  return {
    remoteOnly: sortFiles(remoteOnly),
    localOnly: sortFiles(localOnly),
    overlaps: sortFiles(overlaps),
    remoteStat: sumNumstat(remote),
    localStat: sumNumstat(local),
    overlapPaths,
  }
}

/**
 * 给提交行补上改动规模与「可能冲突」标记。
 *
 * 取不到规模的提交（merge 提交 / numstat 取数失败）保持原样，不显示 0 文件 0 行：
 * 那会让用户以为「这个提交什么都没改」。
 */
export function attachCommitStats(
  entries: CommitLogEntry[],
  stats: Map<string, CommitNumstat>,
  overlapPaths: Set<string>,
): DivergedCommitEntry[] {
  return entries.map((entry) => {
    const stat = stats.get(entry.hash)
    if (!stat) return entry
    return {
      ...entry,
      fileCount: stat.filePaths.length,
      add: stat.add,
      del: stat.del,
      risky: overlapPaths.size > 0 && stat.filePaths.some((path) => overlapPaths.has(path)),
    }
  })
}

/**
 * 并排对照的一行：远程/本地各一条提交。
 *
 * `matched` 表示两侧**提交信息（标题）一致**。不能靠 hash 判断：rebase / cherry-pick /
 * amend / squash 之后同一条改动会换 hash，但标题通常保留；这也是「ID 会变」场景下
 * 唯一还能把两侧对应起来的线索（因此只是启发式，不宣称「同一条提交」）。
 */
export interface DivergedCommitPairRow {
  remote?: DivergedCommitEntry
  local?: DivergedCommitEntry
  /** 两侧提交信息一致（hash 可能不同）；false = 该行只有单侧存在，是真正的差异 */
  matched: boolean
}

/** 行时间：取两侧中较新的一条，保证对应行落在「最近发生的时刻」附近（新 → 旧） */
function pairRowTime(row: DivergedCommitPairRow): number {
  const remoteAt = Date.parse(row.remote?.date ?? "") || 0
  const localAt = Date.parse(row.local?.date ?? "") || 0
  return Math.max(remoteAt, localAt)
}

/**
 * 按提交信息把两侧独有提交配成对照行。
 *
 * 规则：
 *   - 以 `message.trim()` 为键，远程按新→旧顺序逐条在本地池里取第一条同信息的提交（一对一消费）；
 *   - 取不到配对 → 该行只有一侧，`matched=false`（UI 高亮，这才是真正的单侧差异）；
 *   - 行按两侧中较新的提交时间降序排列，近似「合并后的时间线」。
 *
 * 为什么用贪心而不是全局最优匹配：重复标题（如连续多个 "fix"）本身就不可区分，
 * 一对一消费保证不重复占用；100 条明细的规模下 O(n) 足够。
 */
export function pairDivergedCommits(
  remote: DivergedCommitEntry[],
  local: DivergedCommitEntry[],
): DivergedCommitPairRow[] {
  const pool = new Map<string, DivergedCommitEntry[]>()
  for (const entry of local) {
    const key = entry.message.trim()
    const queue = pool.get(key)
    if (queue) queue.push(entry)
    else pool.set(key, [entry])
  }

  const rows: DivergedCommitPairRow[] = []
  for (const entry of remote) {
    const partner = pool.get(entry.message.trim())?.shift()
    rows.push(partner
      ? { remote: entry, local: partner, matched: true }
      : { remote: entry, matched: false })
  }
  // 远程遍历后仍留在池里的本地提交：只有本地存在
  for (const queue of pool.values()) {
    for (const entry of queue) rows.push({ local: entry, matched: false })
  }

  return rows.sort((a, b) => pairRowTime(b) - pairRowTime(a))
}

/** 建议里最多点名的重叠文件数（更多只给数量，完整清单在「差异文件」面板里） */
const ADVICE_PATH_PREVIEW = 3

/**
 * 把 patch-id 比对结果写回提交条目（三态：true / false / undefined）。
 *
 * 只给 `checked` 里的 hash 落布尔值：比对窗口外的提交保持 undefined，
 * UI 因此不会把「没轮到比对」当成「内容不同」——错误结论比没有结论更糟。
 */
export function markContentEquivalence(
  entries: DivergedCommitEntry[],
  equivalent: Set<string>,
  checked: Set<string>,
): DivergedCommitEntry[] {
  return entries.map((entry) => checked.has(entry.hash)
    ? { ...entry, contentEquivalent: equivalent.has(entry.hash) }
    : entry)
}

/** 把重叠文件拼成短清单：前 N 个用「、」连接，超出加省略号 */
function previewPaths(paths: string[], max = ADVICE_PATH_PREVIEW): string {
  if (!paths.length) return ""
  const head = paths.slice(0, max).join("、")
  return paths.length > max ? `${head} …` : head
}

/**
 * 按当前差异状态生成处理建议（顺序即展示优先级，第一条是主行动）。
 *
 * 只做「事实 → 建议」的确定性映射：不联网、不调 AI，且不声称「必然冲突」——
 * 双方改同一文件仍可能自动合并，故文案统一为「可能冲突」。
 * 文案键在此以字面量出现，满足 i18nCoverage 的死键判据。
 */
export function buildRemoteDiffAdvice(info: DivergedCommitsInfo): RemoteDiffAdvice[] {
  // 整窗错误由弹窗自己的错误态承接，这里不应再叠加无信息的建议
  if (info.error) return []

  // 从未推送：没有远程 ref 可比较，唯一的下一步就是推送
  if (!info.remoteRef) {
    return [{
      id: "pushFirst",
      tone: "info",
      titleKey: "remoteAdvicePushFirstTitle",
      hintKey: "remoteAdvicePushFirstHint",
      values: [],
    }]
  }

  const { remoteTotal, localTotal } = info
  if (remoteTotal === 0 && localTotal === 0) {
    return [{
      id: "synced",
      tone: "ok",
      titleKey: "remoteAdviceSyncedTitle",
      hintKey: "remoteAdviceSyncedHint",
      values: [],
    }]
  }

  // 仅一侧有独有提交：快进拉取 / 直接推送即可，不需要 merge 提交
  if (localTotal === 0) {
    return [{
      id: "pull",
      tone: "info",
      titleKey: "remoteAdvicePullTitle",
      hintKey: "remoteAdvicePullHint",
      values: [remoteTotal],
    }]
  }
  if (remoteTotal === 0) {
    return [{
      id: "push",
      tone: "info",
      titleKey: "remoteAdvicePushTitle",
      hintKey: "remoteAdvicePushHint",
      values: [localTotal],
    }]
  }

  const advice: RemoteDiffAdvice[] = []
  if (info.noCommonBase) {
    advice.push({
      id: "noCommonBase",
      tone: "danger",
      titleKey: "remoteAdviceNoCommonBaseTitle",
      hintKey: "remoteAdviceNoCommonBaseHint",
      values: [],
    })
  } else if (info.compareError) {
    // 文件级对比失败：不知道有没有重叠，不能谎称「可干净合并」
    advice.push({
      id: "mergeUnknown",
      tone: "info",
      titleKey: "remoteAdviceMergeUnknownTitle",
      hintKey: "remoteAdviceMergeUnknownHint",
      values: [info.compareError],
    })
  } else if (info.overlaps.length > 0) {
    advice.push({
      id: "mergeRisk",
      tone: "warn",
      titleKey: "remoteAdviceMergeRiskTitle",
      hintKey: "remoteAdviceMergeRiskHint",
      values: [
        info.overlaps.length,
        previewPaths(info.overlaps.map((file) => file.path)),
        localTotal,
      ],
    })
  } else {
    advice.push({
      id: "mergeClean",
      tone: "ok",
      titleKey: "remoteAdviceMergeCleanTitle",
      hintKey: "remoteAdviceMergeCleanHint",
      values: [localTotal],
    })
  }

  // 明细被截断时提醒先刷新状态：用户看到的列表可能不是远程最新全部提交
  if (info.remoteTruncated) {
    advice.push({
      id: "truncated",
      tone: "info",
      titleKey: "remoteAdviceTruncatedTitle",
      hintKey: "remoteAdviceTruncatedHint",
      values: [info.remoteOnly.length, info.remoteTotal],
    })
  }
  return advice
}
