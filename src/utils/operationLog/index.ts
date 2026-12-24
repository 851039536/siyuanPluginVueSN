/**
 * 操作日志 - 共享公开入口
 *
 * 业务模块只从这里记录动作，不依赖日志功能或页面。服务由插件入口创建；
 * 未初始化或功能关闭时所有写作入口都是空操作，绝不影响业务调用。
 */
import type { Plugin } from "siyuan"
import type {
  OperationLogClearResult,
  OperationLogOutcome,
  OperationLogQuery,
  OperationLogQueryResult,
  OperationLogRunHooks,
  OperationLogSpec,
} from "./types"
import { createNodeOperationLogStore } from "./nodeStore"
import {
  OperationLogService,
} from "./service"
import { describeOperationError } from "./sanitize"

let activeService: OperationLogService | null = null

export interface OperationLogHandle {
  service: OperationLogService
  destroy(): void
}

/** 在功能注册之前初始化（只在插件 onload 调用一次）。 */
export function initOperationLog(plugin: Plugin, enabled: boolean): OperationLogHandle {
  activeService?.destroy()
  const service = new OperationLogService({
    enabled,
    loadStore: () => createNodeOperationLogStore(plugin),
  })
  activeService = service
  return {
    service,
    destroy(): void {
      service.destroy()
      if (activeService === service) activeService = null
    },
  }
}

export function getOperationLogService(): OperationLogService | null {
  return activeService
}

function safeHint<T>(fn: (() => T) | undefined): T | undefined {
  if (!fn) return undefined
  try {
    return fn()
  } catch (error) {
    console.error("[operationLog] 结果分类失败（已忽略）:", error)
    return undefined
  }
}

/**
 * 包装一次业务操作：等待其完成或失败，记录最终结果，并原样返回／抛出。
 * 记录器自身没有异步等待，因此日志写盘不会拖慢或阻断业务操作。
 */
export async function runLoggedOperation<R>(
  spec: OperationLogSpec,
  work: () => R | Promise<R>,
  hooks?: OperationLogRunHooks<R>,
): Promise<R> {
  const service = activeService
  const startedAt = Date.now()
  try {
    const result = await work()
    if (service) {
      const hint = safeHint(() => hooks?.classifyResult?.(result)) || {}
      try {
        service.record({
          ...spec,
          target: hint.target ?? spec.target,
          facts: [...(spec.facts || []), ...(hint.facts || [])],
          outcome: hint.outcome || "success",
          durationMs: Math.max(0, Date.now() - startedAt),
        })
      } catch (error) {
        console.error("[operationLog] 记录成功结果失败（已忽略）:", error)
      }
    }
    return result
  } catch (error) {
    if (service) {
      const hint = safeHint(() => hooks?.classifyError?.(error)) || {}
      try {
        service.record({
          ...spec,
          target: spec.target,
          outcome: hint.outcome || "failed",
          // 取消不是失败：除非调用方提供了已翻译的原因，否则不把底层取消异常写入日志。
          error: hint.error ?? (hint.outcome === "cancelled" ? undefined : error),
          durationMs: Math.max(0, Date.now() - startedAt),
        })
      } catch (logError) {
        console.error("[operationLog] 记录失败结果失败（已忽略）:", logError)
      }
    }
    throw error
  }
}

/** 手动上报已经结束的动作（事件驱动、批量或后台任务）。 */
export function reportOperation(
  spec: OperationLogSpec,
  result: {
    outcome: OperationLogOutcome
    facts?: import("./types").OperationLogFact[]
    target?: string
    durationMs?: number
    error?: unknown
  },
): void {
  activeService?.record({
    ...spec,
    target: result.target ?? spec.target,
    facts: [...(spec.facts || []), ...(result.facts || [])],
    outcome: result.outcome,
    durationMs: result.durationMs,
    error: result.error,
  })
}

export function queryOperationLog(query: OperationLogQuery = {}): Promise<OperationLogQueryResult> {
  if (!activeService) return Promise.resolve({ entries: [], total: 0, moduleCounts: {} })
  return activeService.query(query)
}

export function subscribeOperationLog(listener: () => void): () => void {
  return activeService?.subscribe(listener) || (() => undefined)
}

export function clearOperationLog(spec: OperationLogSpec): Promise<OperationLogClearResult> {
  if (!activeService) return Promise.resolve({ ok: false, removed: 0, error: "操作日志服务未初始化" })
  return activeService.clear(spec)
}

export function describeOperationLogError(error: unknown): string {
  return describeOperationError(error)
}

export type {
  OperationLogClearResult,
  OperationLogEntry,
  OperationLogErrorHint,
  OperationLogFact,
  OperationLogHealth,
  OperationLogModule,
  OperationLogOutcome,
  OperationLogQuery,
  OperationLogQueryResult,
  OperationLogResultHint,
  OperationLogRunHooks,
  OperationLogSpec,
  OperationLogTrigger,
} from "./types"
