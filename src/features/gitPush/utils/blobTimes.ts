// gitPush 大文件时间轴解析（纯函数，无响应式 / 无 git 依赖）
//
// `git log --all --raw --no-renames --no-abbrev --format=%ct` 的输出形如：
//   1796258557
//
//   :100644 100644 <oldHash> <newHash> M\tdocs/big.pptx
// 每个提交先输出一行 commit time（epoch 秒），随后是它改动的 raw diff 行。
// blob 是内容对象、自身没有时间；这里统计的是「该内容被提交进历史」的时间：
//   · firstEpoch = 第一次引入（新增/修改引入）该内容的提交时间
//   · lastEpoch  = 最后一次引入该内容的提交时间（= 该文件内容的最后变更时间）
//   · count      = 引入过该内容的提交数（同一提交内多路径同内容只算一次）
// 只接受 new-side hash：删除行（全 0 hash）代表内容被移除，不是一次「变更」。
// 删除侧 hash 也说明旧内容曾存在，但它一定在更早的提交里以新增侧出现过，故无遗漏。
// 口径取舍：命令带 --no-renames（关闭逐提交的重命名检测以控扫描耗时），因此「纯重命名」
// 会表现为一次 add + 一次 delete，计入 count 并把 lastEpoch 更新为重命名时间 —— 属可接受的
// 展示口径（内容未变，但路径变了），换来大仓库上扫描不至于因重命名检测而明显变慢。
import type { BlobTimeSummary } from "../types/meta"

/** 提交头：纯数字 epoch 秒（git log --format=%ct 的输出行） */
const COMMIT_EPOCH_RE = /^\d{9,}$/
/** 全 0 hash：raw diff 的删除侧（old side 才有值，new side 为 0） */
const ZERO_HASH = "0000000000000000000000000000000000000000"

/**
 * 增量解析器：逐行喂入，最后 `result()` 取结果。
 *
 * 体检侧改用流式 `git log --raw`（大仓库输出可超 10MB，整段字符串既撞 maxBuffer 又双份驻留），
 * 解析状态必须能跨块保留；`parseBlobTimes` 只是把整段文本按行喂进来的薄包装。
 */
export interface BlobTimeParser {
  feed: (rawLine: string) => void
  result: () => Map<string, BlobTimeSummary>
}

/**
 * 创建 `git log --raw` 增量解析器。
 *
 * @param wanted 关心的 blob hash 集合（大文件 Top N；不建全量表以控内存）
 */
export function createBlobTimeParser(wanted: ReadonlySet<string>): BlobTimeParser {
  const result = new Map<string, BlobTimeSummary>()
  /** 当前提交已计过的 hash：同一提交里同一内容出现在多个路径只算一次 */
  let commitHashes = new Set<string>()
  let commitEpoch = 0

  function feed(rawLine: string): void {
    const line = rawLine.trim()
    if (!line) return

    // 提交头：切换当前提交上下文（epoch 可能为 0 以外的任意秒值）
    if (COMMIT_EPOCH_RE.test(line)) {
      commitEpoch = Number(line)
      commitHashes = new Set<string>()
      return
    }
    if (!line.startsWith(":") || commitEpoch <= 0) return

    // raw diff 行：":<oldMode> <newMode> <oldHash> <newHash> <status>\t<path>"
    const tab = line.indexOf("\t")
    const meta = (tab >= 0 ? line.slice(0, tab) : line).split(/\s+/)
    const newHash = meta[3]
    if (!newHash || newHash === ZERO_HASH || !wanted.has(newHash)) return
    if (commitHashes.has(newHash)) return
    commitHashes.add(newHash)

    const prev = result.get(newHash)
    if (prev) {
      prev.count += 1
      prev.firstEpoch = Math.min(prev.firstEpoch, commitEpoch)
      prev.lastEpoch = Math.max(prev.lastEpoch, commitEpoch)
    } else {
      result.set(newHash, { firstEpoch: commitEpoch, lastEpoch: commitEpoch, count: 1 })
    }
  }

  return { feed, result: () => result }
}

/**
 * 解析 `git log --raw` 输出，只保留 `wanted` 中的 blob。
 *
 * @param raw git log 全文（提交头 + raw diff 行）
 * @param wanted 关心的 blob hash 集合（大文件 Top N；不建全量表以控内存）
 * @returns hash → 首次/最后引入的 epoch 秒与提交数；无有效行的 hash 不在结果里
 */
export function parseBlobTimes(raw: string, wanted: ReadonlySet<string>): Map<string, BlobTimeSummary> {
  const parser = createBlobTimeParser(wanted)
  for (const line of raw.split("\n")) parser.feed(line)
  return parser.result()
}
