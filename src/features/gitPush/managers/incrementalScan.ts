// 提交增量扫描的纯逻辑：命令构造 + 输出解析 + 「命中已索引提交即停」
//
// 从 ReportOps.fetchIncremental 抽出的原因：AGENTS 硬性约定 7（索引结果必须与
// 直接跑 `git log` 逐字段等价）需要被**生产逻辑本身**守住。原先的等价性用例在
// `incrementalScan.git.spec.ts` 里手抄了一份同样的命令与 break 规则，等于测的是副本——
// 生产侧改上限、改停止条件、改解析口径，用例照样绿。抽成注入执行器的纯函数后，
// 用例直接 import 本模块，红线才真正有回归保护。
import type { NumstatCommit } from "../reportMetrics"
import { NUMSTAT_HEADER_WITH_HASH, parseNumstatBlock } from "../reportMetrics"
import { buildNumstatLogArgs } from "../utils/gitDiffArgs"
import { countSeparators, iterateSeparated } from "../utils/separatedText"

/** 单次增量扫描的提交上限（首次导入超大仓库时防止把 10MB maxBuffer 撑爆） */
export const INCREMENTAL_MAX_COMMITS = 20000

/** 增量扫描结果 */
export interface IncrementalScan {
  /** 扫描到的提交（按时间升序；knownHashes 非空时仅含未索引的新提交） */
  commits: NumstatCommit[]
  /** 是否已扫到历史根（false = 达到 INCREMENTAL_MAX_COMMITS 上限，本次未覆盖全历史） */
  complete: boolean
}

/** 已知提交 hash 的查询表（null = 未命中索引，本次输出全部扫描结果） */
export interface KnownHashes {
  has(hash: string): boolean
}

/**
 * 构造增量扫描的 git 参数。
 *
 * 刻意**不带 `--since`**：`--since` 按 commit date 过滤，会把边界内已索引的提交重复输出，
 * 且历史改写后的旧提交保持原始日期、可能落在窗口外而被漏掉；范围过滤统一在内存索引上做
 * （`sliceByDays`），语义与 `git log --since` 等价且切换范围零 git 调用。
 *
 * `-c core.quotepath=false` 由 GitExecutor.applyDefaultConfig 统一注入，此处不重复。
 */
export function buildIncrementalScanArgs(): string[] {
  return buildNumstatLogArgs({
    format: NUMSTAT_HEADER_WITH_HASH,
    maxCount: INCREMENTAL_MAX_COMMITS,
  })
}

/**
 * 解析增量扫描输出，并在命中已索引提交处停止。
 *
 * 停止策略：`git log` 是「新 → 旧」，一旦某条提交已在索引里，其后的都更旧且已索引。
 * 注意必须先收完该块的文件行再停（文件行在 header 之后，见 parseNumstatBlock 结构说明）。
 *
 * @param raw git 原始输出（空串 = 无提交）
 * @returns commits 为**升序**（旧 → 新），与索引追加顺序一致
 */
export function parseIncrementalScanOutput(raw: string, knownHashes: KnownHashes | null): IncrementalScan {
  if (!raw) return { commits: [], complete: true }
  const RECORD_SEP = "\x1e"
  // 先只数个数字，不切块：以下循环通常会在首条已索引提交处提前停下。
  const total = countSeparators(raw, RECORD_SEP)
  const commits: NumstatCommit[] = []
  let first = true
  for (const chunk of iterateSeparated(raw, RECORD_SEP)) {
    if (first) {
      // 首个分隔符之前的段是格式串前缀（旧实现在 split 后从下标 1 开始）
      first = false
      continue
    }
    const parsed = parseNumstatBlock(chunk)
    if (!parsed) continue
    if (knownHashes && parsed.hash && knownHashes.has(parsed.hash)) break
    commits.push(parsed)
  }
  // 未达上限即说明扫到了历史根（受 -N 截断时 total 恒等于上限，视为不完整）
  const complete = total < INCREMENTAL_MAX_COMMITS
  commits.reverse()
  return { commits, complete }
}
