/**
 * 视频管理操作日志帮助函数：把一次已结束的视频动作（成功/部分失败/失败/取消）
 * 归并为一条 `module: "video"` 的记录。
 *
 * 只接收计数与展示文本，不接收密码、URL、文件内容或结果对象；批量动作只记一条。
 */
import type {
  OperationLogFact,
  OperationLogOutcome,
} from "@/utils/operationLog"
import { reportOperation } from "@/utils/operationLog"

/** 一次视频动作的结果计数（total = success + failed） */
export interface VideoActionCounts {
  success: number
  failed: number
}

export interface VideoActionLogOptions {
  /** 稳定点分动作码，如 video.encrypt */
  action: string
  /** 动词短语标题（功能 i18n 快照） */
  title: string
  /** 可识别的对象名称/文件名/路径 */
  target?: string
  /** 动作特有的短事实（如输入数、输出文件名、格式、模式） */
  facts?: OperationLogFact[]
  /** 明确的结果（取消场景传 cancelled）；缺省由成功/失败计数推导 */
  outcome?: OperationLogOutcome
  /** 失败时的安全说明（模块已翻译文案）；不给则用调用方传入的 failureMessage */
  error?: string
  /** 失败时默认的安全说明（不直接暴露底层异常） */
  failureMessage?: string
}

/**
 * 上报一条视频动作。`translate` 由调用方注入（index.vue / 下载对话框各自的 videoT 绑定），
 * 用来读取本模块新增的日志事实标签。
 */
export function reportVideoAction(
  translate: (key: string) => string,
  startedAt: number,
  counts: VideoActionCounts,
  options: VideoActionLogOptions,
): void {
  const total = counts.success + counts.failed
  // 无事可做（0 成功 0 失败）且未显式给出结果时不记，避免为空批次制造记录
  if (!options.outcome && total === 0) return

  const outcome: OperationLogOutcome = options.outcome
    ?? (counts.failed === 0 && counts.success > 0
      ? "success"
      : counts.success > 0
        ? "partial"
        : "failed")

  const facts: OperationLogFact[] = [
    { label: translate("logFactTotal"), value: String(total) },
    ...(options.facts ?? []),
    { label: translate("logFactSuccess"), value: String(counts.success) },
    { label: translate("logFactFailed"), value: String(counts.failed) },
  ]

  reportOperation(
    {
      module: "video",
      action: options.action,
      title: options.title,
      target: options.target,
      facts,
    },
    {
      outcome,
      durationMs: Math.max(0, Date.now() - startedAt),
      ...(outcome === "failed"
        ? { error: options.error ?? options.failureMessage }
        : {}),
    },
  )
}
