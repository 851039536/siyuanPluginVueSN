// Agent 运行时：把 Cordis 内核与 NamiDSH 的四个 Agent 服务组装起来，
// 每轮挂载「工具 + 确认门 + 提示词段落」子插件，结束后自动卸载（对应 agent-spine + webserver 的进程内替代）

import type { Plugin } from "siyuan"
import type {
  AgentApprovalDecision,
  AgentApprovalRequest,
  AgentWriteEvent,
  AiApiConfig,
  AiRetryInfo,
  AiToolCall,
} from "@/types/ai"
import { resolveAiConfig } from "@/utils/aiConfigSource"
import { Context } from "../cordis"
import LlmRuntime from "../llm"
import SessionStore, { type Session } from "../session"
import ToolRuntime, { type ToolResult } from "../tools"
import SystemPrompt from "../systemPrompt"
import AgentLoop from "../loop"
import ApprovalService, { type ApprovalConfig } from "../approval"
import * as unifiedAi from "../adapters/unifiedAi"
import * as siyuanTools from "./tools"
import * as siyuanContextTools from "./tools-context"
import * as siyuanWriteTools from "./tools-write"
import * as promptSections from "./prompt"
import { apply as applyGuard } from "./guard"
import { SnapshotGate, type SnapshotStatusInfo } from "./snapshot"
import { AgentWriteJournal } from "./writeJournal"
import type { AgentRunContext } from "./runContext"
import {
  AGENT_MAX_STEPS,
  AGENT_SESSION_MAX_EVENTS,
} from "../../types"

export interface AgentRunHooks {
  /** 流式正文增量（含工具调用前的中间说明，由面板决定如何展示） */
  onTextDelta?: (text: string) => void
  /** 第 n 步开始 */
  onStep?: (step: number) => void
  /** 工具开始执行 */
  onToolStart?: (call: AiToolCall) => void
  /** 工具执行结束 */
  onToolResult?: (call: AiToolCall, result: ToolResult) => void
  /** 工具流有界重试 */
  onRetry?: (info: AiRetryInfo) => void
}

/** 宿主提供的能力：确认弹窗、写入回调、快照状态 */
export interface AgentHostHooks {
  approval?: {
    request?: (request: AgentApprovalRequest) => Promise<AgentApprovalDecision>
    timeoutMs?: number
  }
  onWrite?: (event: AgentWriteEvent) => void
  onSnapshot?: (info: SnapshotStatusInfo) => void
}

export interface AgentRunOptions extends AgentHostHooks {
  model?: string
  maxTokens?: number
  signal?: AbortSignal
  /** 首步强制调用的工具名，由面板传入 */
  requireFirstTool?: string
  /** 单轮最大步数覆盖（面板设置 4/8/16） */
  maxSteps?: number
}

/**
 * 一个插件实例共享一个 AgentRuntime：
 * - 内核只组装一次，跨轮复用（服务注册、会话日志、确认白名单、写日志、快照状态）；
 * - 会话由面板显式 reset（清空对话）或随插件卸载销毁；
 * - 同一时刻只允许一轮运行（面板已有 isGenerating 防重入，这里再兜一层）。
 */
export class AgentRuntime {
  private readonly plugin: Plugin
  private app: Context | null = null
  private session: Session | null = null
  private running = false
  private retryHandler: ((info: AiRetryInfo) => void) | null = null
  private readonly fibers: Array<{ dispose: () => any }> = []
  /** 写前快照（会话级：每会话只创建一次） */
  private readonly snapshotGate = new SnapshotGate()
  /** 写入日志（会话级：用于「撤回 Agent 写入」） */
  private readonly writeJournal = new AgentWriteJournal()

  constructor(plugin: Plugin) {
    this.plugin = plugin
  }

  /** 每次请求实时解析配置：运行中切换供应商/模型也能生效 */
  private resolveConfig = (): AiApiConfig => resolveAiConfig(this.plugin)

  private async ensureApp(): Promise<Context> {
    if (this.app) return this.app

    const app = new Context()
    this.fibers.push(await app.plugin(LlmRuntime))
    this.fibers.push(await app.plugin(SessionStore))
    this.fibers.push(await app.plugin(ToolRuntime))
    this.fibers.push(await app.plugin(SystemPrompt))
    this.fibers.push(await app.plugin(ApprovalService))
    this.fibers.push(await app.plugin(AgentLoop, {
      maxSteps: AGENT_MAX_STEPS,
      provider: "unified",
    }))
    this.fibers.push(await app.plugin(unifiedAi, {
      resolveConfig: this.resolveConfig,
      onRetry: (info: AiRetryInfo) => this.retryHandler?.(info),
      maxTokens: 8000,
    }))

    this.app = app
    return app
  }

  /** 当前会话（不存在则创建）。面板「清空对话」应调用 resetSession */
  private ensureSession(app: Context): Session {
    if (!this.session) {
      this.session = app.sessions.create()
    }
    return this.session
  }

  async run(
    input: string,
    context: AgentRunContext,
    hooks: AgentRunHooks,
    options: AgentRunOptions = {},
  ): Promise<string> {
    if (this.running) throw new Error("Agent 正在运行中，请先停止当前任务")

    this.running = true
    this.retryHandler = hooks.onRetry ?? null

    try {
      const app = await this.ensureApp()
      this.configureApproval(app, options)
      const session = this.ensureSession(app)
      session.compact(AGENT_SESSION_MAX_EVENTS)
      /** 失败/取消时回滚本轮写入，避免留下「有 user 无 assistant」的半截会话 */
      const logLength = session.log.length

      // 每轮一个 run 插件：提供本轮工具/确认门/提示词段落，结束即卸载（工具不会串轮）
      const runFiber = app.plugin({
        name: "agent-run",
        inject: ["tools", "systemPrompt", "approval"],
        apply: async (ctx: Context) => {
          ctx.on("agent/text-delta", (target: Session, text: string) => {
            if (target === session) hooks.onTextDelta?.(text)
          })
          ctx.on("agent/step", (target: Session, step: number) => {
            if (target === session) hooks.onStep?.(step)
          })
          ctx.on("agent/tool-call", (target: Session, call: AiToolCall) => {
            if (target === session) hooks.onToolStart?.(call)
          })
          ctx.on("agent/tool-result", (target: Session, call: AiToolCall, result: ToolResult) => {
            if (target === session) hooks.onToolResult?.(call, result)
          })

          await ctx.plugin(siyuanTools, context)
          await ctx.plugin(siyuanContextTools, context)
          await ctx.plugin(siyuanWriteTools, {
            run: context,
            journal: this.writeJournal,
            ...(options.onWrite ? { onWrite: options.onWrite } : {}),
          })
          // 确认门必须在工具注册之后挂载：它读 tools.get(name).meta
          await ctx.plugin({
            name: "tool-guard",
            inject: ["tools", "approval"],
            apply: (guardCtx: Context) => applyGuard(guardCtx, {
              run: context,
              snapshot: this.snapshotGate,
              ...(options.onSnapshot ? { onSnapshot: options.onSnapshot } : {}),
            }),
          })
          await ctx.plugin(promptSections, context)
        },
      })

      try {
        await runFiber
        return await app.agentLoop.run(session, input, {
          signal: options.signal,
          model: options.model,
          maxTokens: options.maxTokens,
          requireFirstTool: options.requireFirstTool,
          maxSteps: context.maxSteps,
        })
      } catch (error) {
        session.log.length = logLength
        throw error
      } finally {
        await runFiber.dispose()
        this.retryHandler = null
      }
    } finally {
      this.running = false
    }
  }

  /** 撤回本次会话内的全部 Agent 写入（逆序：先删追加块，再恢复原文） */
  async undoWrites(): Promise<{ ok: boolean, failed: number, total: number }> {
    return await this.writeJournal.undoAll()
  }

  /** 当前会话内的写入条数（面板刷新按钮可见性用） */
  get writeCount(): number {
    return this.writeJournal.count
  }

  /** 清空对话：丢弃当前会话、确认白名单、写日志与快照状态 */
  resetSession(): void {
    this.session = null
    this.app?.sessions.clear()
    this.writeJournal.clear()
    this.snapshotGate.reset()
    this.app?.approval.resetSessionPermissions()
  }

  /** 插件卸载：倒序卸载内核插件并清空会话 */
  async dispose(): Promise<void> {
    this.session = null
    this.writeJournal.clear()
    this.snapshotGate.reset()
    this.app?.approval.disposePending("plugin disposed")
    this.app?.approval.resetSessionPermissions()
    const fibers = this.fibers.splice(0).reverse()
    for (const fiber of fibers) {
      try {
        await fiber.dispose()
      } catch (error) {
        console.error("[AI Agent] 卸载内核插件失败:", error)
      }
    }
    this.app = null
  }

  private configureApproval(app: Context, options: AgentRunOptions): void {
    const config: ApprovalConfig = {}
    if (options.approval?.request) config.request = options.approval.request
    if (options.approval?.timeoutMs) config.timeoutMs = options.approval.timeoutMs
    app.approval.configure(config)
    // 新的一轮必须清掉上一轮挂起（停止/异常可能留下未决 Promise）
    app.approval.disposePending("new run")
  }
}
