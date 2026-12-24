/**
 * 操作日志 - 公共数据模型
 *
 * 记录面向活动审查：一条记录对应一次已经结束的实际操作，而不是一条链路或
 * 控制台诊断日志。该模块只含类型，可被任何功能与 Node 单测加载。
 */
import type { FeatureId } from "@/features/config"

export const OPERATION_LOG_VERSION = 1 as const

/** `core` 仅用于插件级基础设施；业务动作归属到其拥有的功能。 */
export type OperationLogModule = FeatureId | "core"

export type OperationLogOutcome = "success" | "partial" | "failed" | "cancelled"

export type OperationLogTrigger = "user" | "background" | "system"

/** 展示用的安全事实（数量、模式、结果等），不承载正文、参数或密钥。 */
export interface OperationLogFact {
  label: string
  value: string
}

export interface OperationLogEntry {
  v: typeof OPERATION_LOG_VERSION
  id: string
  /** epoch 毫秒；展示时按本地时间格式化。 */
  at: number
  module: OperationLogModule
  /** 功能内部的子工具／子能力标识，例如 toolCollection 的工具 id。 */
  scope?: string
  /** 稳定的点分动作代码，例如 resource.delete。 */
  action: string
  /** 记录当时语言的动作用语快照。 */
  title: string
  /** 可识别的对象名称、路径或主机（已清洗，不含查询串）。 */
  target?: string
  facts?: OperationLogFact[]
  outcome: OperationLogOutcome
  /** 已清洗的单行失败原因；不带堆栈。 */
  error?: string
  durationMs?: number
  trigger: OperationLogTrigger
}

/** 写入时提供的动作描述；不含结果字段。 */
export interface OperationLogSpec {
  module: OperationLogModule
  scope?: string
  action: string
  title: string
  target?: string
  facts?: OperationLogFact[]
  trigger?: OperationLogTrigger
}

export interface OperationLogQuery {
  modules?: OperationLogModule[]
  outcomes?: OperationLogOutcome[]
  triggers?: OperationLogTrigger[]
  /** 含边界。 */
  from?: number
  /** 不含边界。 */
  to?: number
  keyword?: string
}

export interface OperationLogQueryResult {
  entries: OperationLogEntry[]
  total: number
  /** 应用除 module 外的全部条件后，各模块的命中数。 */
  moduleCounts: Partial<Record<OperationLogModule, number>>
}

export interface OperationLogHealth {
  enabled: boolean
  state: "loading" | "ready" | "unavailable" | "disabled"
  retained: number
  /** 已进入内存但尚未成功落盘的记录数。 */
  unsaved: number
  /** 因待写队列上限而放弃的记录数（仅本次会话）。 */
  dropped: number
  /** 读取时跳过的损坏行数。 */
  corruptLines: number
  storageError: string | null
}

export interface OperationLogResultHint {
  outcome?: "success" | "partial"
  facts?: OperationLogFact[]
  target?: string
}

export interface OperationLogErrorHint {
  outcome?: "failed" | "cancelled"
  error?: string
}

export interface OperationLogRunHooks<R> {
  classifyResult?: (result: R) => OperationLogResultHint | void
  classifyError?: (error: unknown) => OperationLogErrorHint | void
}

export interface OperationLogClearResult {
  ok: boolean
  removed: number
  error?: string
}
