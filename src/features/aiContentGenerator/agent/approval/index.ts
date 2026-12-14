// 确认服务：宿主（面板）弹窗 → 用户决定 → 工具是否执行。
// 对齐思源：拒绝/超时不终止整轮对话（由调用方把结果标成 skipped 继续），
// 「本会话总是允许」只存在内存里，插件卸载/清空会话即失效。

import type {
  AgentApprovalDecision,
  AgentApprovalRequest,
} from "@/types/ai"
import type { Context } from "../cordis"
import { Service } from "../cordis"

declare module "../cordis/context" {
  interface Context {
    approval: ApprovalService
  }
}

/** 与思源 Agent.ConfirmTimeout 默认值一致：10 分钟 */
export const AGENT_APPROVAL_TIMEOUT_MS = 600_000

export interface ApprovalConfig {
  /** 宿主弹窗实现；缺省时所有副作用操作按拒绝处理 */
  request?: (request: AgentApprovalRequest) => Promise<AgentApprovalDecision>
  /** 单次确认等待上限（毫秒） */
  timeoutMs?: number
}

interface PendingApproval {
  tool: string
  resolve: (decision: AgentApprovalDecision) => void
  timer: ReturnType<typeof setTimeout> | null
  cleanup: () => void
}

export class ApprovalService extends Service {
  private requestHandler: ApprovalConfig["request"] | null
  private timeoutMs: number
  private readonly pending = new Map<string, PendingApproval>()
  /** 本会话「总是允许」的工具名（仅内存） */
  private readonly sessionAllowed = new Set<string>()

  constructor(ctx: Context, config: ApprovalConfig = {}) {
    super(ctx, "approval")
    this.requestHandler = config.request ?? null
    this.timeoutMs = config.timeoutMs ?? AGENT_APPROVAL_TIMEOUT_MS
    ctx.effect(() => () => this.disposePending("approval service disposed"))
  }

  /** 每轮运行前注入宿主回调（同一面板复用同一个服务） */
  configure(config: ApprovalConfig): void {
    if (config.request !== undefined) this.requestHandler = config.request
    if (typeof config.timeoutMs === "number" && config.timeoutMs > 0) {
      this.timeoutMs = config.timeoutMs
    }
  }

  /** 该工具是否已被本会话放行 */
  isSessionAllowed(tool: string): boolean {
    return this.sessionAllowed.has(tool)
  }

  /** 本会话总是允许（由用户显式勾选触发） */
  allowSession(tool: string): void {
    this.sessionAllowed.add(tool)
  }

  /** 清空会话级放行（清空对话 / 插件卸载） */
  resetSessionPermissions(): void {
    this.sessionAllowed.clear()
  }

  /**
   * 请求确认。缺省处理器 / 信号已取消 → 直接按拒绝返回；
   * 超时按拒绝返回，并广播 approved=false（调用方应记 skipped，而不是抛错）。
   */
  request(request: AgentApprovalRequest, signal?: AbortSignal): Promise<AgentApprovalDecision> {
    this.ctx.emit("approval/request", request)

    // 没有宿主处理器：拒绝一切副作用操作（只读工具不会走到这里）
    if (!this.requestHandler) {
      return Promise.resolve(this.finish(request.id, request.tool, { approved: false, remember: false }))
    }
    if (signal?.aborted) {
      return Promise.resolve(this.finish(request.id, request.tool, { approved: false, remember: false }))
    }

    const handler = this.requestHandler
    return new Promise<AgentApprovalDecision>((resolve) => {
      const onAbort = (): void => {
        this.resolve(request.id, { approved: false, remember: false })
      }
      const cleanup = (): void => {
        signal?.removeEventListener("abort", onAbort)
      }
      const timer = setTimeout(() => {
        this.resolve(request.id, { approved: false, remember: false })
      }, this.timeoutMs)

      this.pending.set(request.id, {
        tool: request.tool,
        resolve,
        timer,
        cleanup,
      })
      signal?.addEventListener("abort", onAbort, { once: true })

      // 宿主回调失败也按拒绝处理，不让异常穿透工具层
      handler(request).then(
        (decision) => this.resolve(request.id, this.normalize(decision)),
        () => this.resolve(request.id, { approved: false, remember: false }),
      )
    })
  }

  /** 宿主回填用户决定（也可由测试直接调用） */
  resolve(id: string, decision: AgentApprovalDecision): void {
    const pending = this.pending.get(id)
    if (!pending) return
    this.pending.delete(id)
    if (pending.timer) clearTimeout(pending.timer)
    pending.cleanup()
    pending.resolve(this.finish(id, pending.tool, decision))
  }

  /** 停止生成/卸载：所有挂起确认按拒绝收尾，避免 Promise 永久挂起 */
  disposePending(_reason: string): void {
    for (const id of [...this.pending.keys()]) {
      this.resolve(id, { approved: false, remember: false })
    }
  }

  get pendingCount(): number {
    return this.pending.size
  }

  private normalize(decision: AgentApprovalDecision | null | undefined): AgentApprovalDecision {
    if (!decision || decision.approved !== true) {
      return {
        approved: false,
        remember: false,
      }
    }
    return {
      approved: true,
      remember: decision.remember === "session" ? "session" : false,
    }
  }

  private finish(
    id: string,
    tool: string,
    decision: AgentApprovalDecision,
  ): AgentApprovalDecision {
    if (decision.approved && decision.remember === "session") {
      this.sessionAllowed.add(tool)
    }
    this.ctx.emit("approval/decided", id, decision)
    return decision
  }
}

export default ApprovalService
