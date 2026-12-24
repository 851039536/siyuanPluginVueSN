// 高层写操作的日志结果分类（纯函数）。
// 只输出计数/结果，不接触远程 URL、stderr、提交说明、文件内容或冲突文本。
import type { AllPlatformResult, RemoteOpResult } from "../managers/RemoteOps"
import type { BfgCleanResult } from "../types/meta"
import { PLATFORM_META } from "../types/meta"

export interface RemoteWriteLogSummary {
  outcome: "success" | "partial" | "failed" | "cancelled"
  /** 真实执行过的远程数（不含跳过/未配置） */
  executed: number
  succeeded: number
  failed: number
  canceled: number
}

export interface CleanWriteLogSummary {
  outcome: "success" | "partial"
  /** BFG 没有命中任何需要改写的提交（历史与体积实际未变） */
  noop: boolean
  /** BFG 运行期错误行数 + 回写后收尾告警数 */
  warningCount: number
}

/**
 * 远程操作在真正执行 git 之前的前置拒绝（不是已经开始的写操作，不应记录）。
 * 与 managers/RemoteOps、SmartPullOps 中的返回文案保持一致。
 */
const PRECHECK_MESSAGES = new Set(["项目未找到", "该平台远程未配置"])

function isPrecheckFailure(result: RemoteOpResult): boolean {
  return !result.ok
    && !result.canceled
    && !result.skipped
    && PRECHECK_MESSAGES.has(String(result.stderr ?? "").trim())
}

/** 汇总真实执行过的远程结果；一个都没有执行（全跳过/全前置拒绝）时返回 null。 */
function summarizeRemoteResults(results: RemoteOpResult[]): RemoteWriteLogSummary | null {
  const executed = results.filter((r) => !r.skipped && !isPrecheckFailure(r))
  if (executed.length === 0) return null

  const succeeded = executed.filter((r) => r.ok).length
  const canceled = executed.filter((r) => !r.ok && r.canceled).length
  const failed = executed.length - succeeded - canceled
  // 取消独立于失败：全部取消 = cancelled；已有成功又出现失败/取消 = partial；
  // 有失败且无任何成功 = failed（即使同时有人在等锁时被取消）。
  const outcome: RemoteWriteLogSummary["outcome"] = failed === 0 && canceled === 0
    ? "success"
    : succeeded === 0 && failed === 0
      ? "cancelled"
      : succeeded > 0
        ? "partial"
        : "failed"

  return { outcome, executed: executed.length, succeeded, failed, canceled }
}

/** 单平台 push/pull 结果 → 日志分类；跳过/前置校验拒绝返回 null（不记录）。 */
export function summarizeSingleRemoteResult(result: RemoteOpResult): RemoteWriteLogSummary | null {
  if (result.skipped) return null
  return summarizeRemoteResults([result])
}

/** 全平台 push/pull 结果 → 日志分类；没有任何真实执行过的远程返回 null（不记录）。 */
export function summarizeAllRemoteResult(result: AllPlatformResult): RemoteWriteLogSummary | null {
  if (result.allSkipped) return null
  const perPlatform = PLATFORM_META
    .map((pm) => result[pm.key] as RemoteOpResult | undefined)
    .filter((r): r is RemoteOpResult => !!r)
  return summarizeRemoteResults(perPlatform)
}

/**
 * BFG 清理结果 → 日志分类。
 * 运行期出现错误行或回写后收尾失败只降级为 partial（历史可能已改写，不能报成完全失败）；
 * 是否 noop 作为结果事实单独展示，不吞掉用户这次实际启动并结束的清理。
 */
export function summarizeBfgCleanResult(
  result: Pick<BfgCleanResult, "noop" | "warnings" | "postCleanWarnings">,
): CleanWriteLogSummary {
  const warningCount = (result.warnings?.count ?? 0) + (result.postCleanWarnings?.length ?? 0)
  return {
    outcome: warningCount > 0 ? "partial" : "success",
    noop: !!result.noop,
    warningCount,
  }
}
