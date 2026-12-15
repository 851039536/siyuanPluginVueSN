/**
 * AI内容生成类
 * 仅负责 Dock 注册和 UI 编排，API 调用使用 @/utils/aiApi 统一模块
 */
import type {
  AgentCapability,
  GenerateOptions,
} from "@/types/ai"
import type { AiApiConfig } from "@/utils/aiApi"
import type { AiConfigPurpose } from "@/utils/aiConfigSource"
import type { DockAppHandle } from "@/utils/vueAppHelper"
import {
  Plugin,
  showMessage,
} from "siyuan"
import {
  AiToolUnsupportedError,
  callAISmart,
  supportsToolCalling,
} from "@/utils/aiApi"
import { resolveAiConfig } from "@/utils/aiConfigSource"
import { createVueDockApp } from "@/utils/vueAppHelper"
import AIContentGeneratorPanel from "../index.vue"
import { localize } from "../utils"
import type { AgentRunHooks } from "../agent/siyuan/runtime"
import { AgentRuntime } from "../agent/siyuan/runtime"
import { AgentSessionStorage } from "../agent/session/persistence"
import type { StoredAgentSession } from "../agent/session/persistence"
import { loadAgentInstructions } from "../agent/siyuan/instructions"
import { AgentLoopStuckError, AgentMaxStepsError, AgentToolBudgetError } from "../agent/loop"
import { AgentSnapshotError } from "../agent/siyuan/snapshot"
import { AGENT_MAX_STEPS } from "../types"

/** 思考截断重试时的输出预算上限 */
const RETRY_MAX_TOKENS_CAP = 65536

/**
 * Dock 类型标识（与 addDock 注册值一致）。
 * SiYuan 把 Dock 渲染成 `.dock__item[data-type="${plugin.name}${type}"]`，
 * 插件名与类型之间没有分隔符（见内核 addDock：`this.name + options.type`）。
 */
const DOCK_TYPE = "ai-content-generator-dock"

export class AIContentGenerator {
  private plugin: Plugin
  private dockHandle: DockAppHandle | null = null
  /** Agent 运行时：懒建，跨轮复用内核与会话（插件卸载时释放） */
  private agentRuntime: AgentRuntime | null = null
  /** 会话持久化（与运行时共用同一实例） */
  private agentSessionStorage: AgentSessionStorage | null = null
  /** 已确认不支持 tools 的 provider::model：同一组合后续直接走旧链路，避免反复撞 400 */
  private unsupportedKey: string | null = null
  /** 与 unsupportedKey 对应的可展示回退原因（面板状态条使用） */
  private agentFallbackReason: string | null = null

  constructor(plugin: Plugin) {
    this.plugin = plugin
  }

  private ensureAgentRuntime(): AgentRuntime {
    this.agentRuntime ??= new AgentRuntime(this.plugin, {
      sessionStorage: this.ensureSessionStorage(),
    })
    return this.agentRuntime
  }

  private ensureSessionStorage(): AgentSessionStorage {
    this.agentSessionStorage ??= new AgentSessionStorage(this.plugin)
    return this.agentSessionStorage
  }

  /** 清空 Agent 会话（面板「清空对话」调用） */
  public resetAgentSession(): void {
    this.agentRuntime?.resetSession()
  }

  /** 撤回本次会话内的全部 Agent 写入（面板「撤回 Agent 写入」调用） */
  public async undoAgentWrites(): Promise<{ ok: boolean, failed: number }> {
    if (!this.agentRuntime) return { ok: false, failed: 0 }
    const result = await this.agentRuntime.undoWrites()
    return {
      ok: result.ok,
      failed: result.failed,
    }
  }

  /** 列出已保存的智能体会话 */
  public async listAgentSessions(): Promise<StoredAgentSession[]> {
    return await this.ensureSessionStorage().list()
  }

  /** 恢复指定会话（返回是否成功） */
  public async restoreAgentSession(id: string): Promise<boolean> {
    const runtime = this.ensureAgentRuntime()
    return !!(await runtime.restoreSession(id))
  }

  /** 删除指定会话 */
  public async deleteAgentSession(id: string): Promise<boolean> {
    return await this.ensureSessionStorage().remove(id).then(() => true, () => false)
  }

  /** 当前 provider::model 的 Agent 能力快照（Dock 重开时恢复状态条）；modelOverride 为面板本地选择的模型 */
  public getAgentCapability(modelOverride?: string): AgentCapability {
    const apiConfig = this.getApiConfig()
    if (modelOverride) apiConfig.model = modelOverride
    const key = this.getAgentKey(apiConfig)
    return {
      provider: apiConfig.provider,
      model: apiConfig.model,
      supportsTools: supportsToolCalling(apiConfig.provider),
      fallbackReason: this.unsupportedKey === key ? this.agentFallbackReason : null,
    }
  }

  /** 清除「该组合不支持 tools」的判定：面板「重试 Agent」/ 切换供应商或模型时调用 */
  public resetAgentCapability(): void {
    this.unsupportedKey = null
    this.agentFallbackReason = null
  }

  private getAgentKey(apiConfig: AiApiConfig): string {
    return `${apiConfig.provider}::${apiConfig.model}`
  }

  private getApiConfig(purpose: AiConfigPurpose = "generate"): AiApiConfig {
    return resolveAiConfig(this.plugin, { purpose })
  }

  /** 运行时文案取值（缺失 key 回退为 key 本身，不写中文兜底） */
  private t(key: string, params?: Record<string, string | number>): string {
    return localize(
      (this.plugin.i18n ?? {}) as unknown as Record<string, string>,
      key,
      params,
    )
  }

  public init() {
    this.addDock()
  }

  private addDock() {
    this.dockHandle = createVueDockApp(this.plugin, AIContentGeneratorPanel, {
      position: "RightTop",
      width: 400,
      icon: "iconSparkles",
      title: this.plugin.i18n.aiContentGenerator,
      type: DOCK_TYPE,
      i18n: this.plugin.i18n,
      extraProps: {
        onGenerate: async (options: GenerateOptions) => {
          return await this.generateContent(options)
        },
        onResetAgentSession: () => {
          this.resetAgentSession()
        },
        getAgentCapability: (model?: string) => this.getAgentCapability(model),
        onResetAgentCapability: () => {
          this.resetAgentCapability()
        },
        onUndoAgentWrites: () => this.undoAgentWrites(),
        onListAgentSessions: () => this.listAgentSessions(),
        onRestoreAgentSession: (id: string) => this.restoreAgentSession(id),
        onDeleteAgentSession: (id: string) => this.deleteAgentSession(id),
      },
    })
  }

  /** 按 `${plugin.name}${type}` 查找本功能的 Dock 图标元素 */
  private findDockItem(): HTMLElement | null {
    const dockType = `${this.plugin.name}${DOCK_TYPE}`
    const items = document.querySelectorAll<HTMLElement>(".dock .dock__item[data-type]")
    for (const item of items) {
      if (item.getAttribute("data-type") === dockType) return item
    }
    return null
  }

  /**
   * 打开 AI 信息生成 Dock（超级面板卡片 action / 状态栏入口调用）。
   *
   * SiYuan 没有公开的「显示 Dock」API：Dock 图标是内核渲染的 `.dock__item`，
   * 由全局 click 监听调用 `toggleModel` 打开/关闭。这里复用与该图标完全相同的点击路径，
   * 已打开时直接返回，避免把面板关掉。
   */
  public open(): void {
    const item = this.findDockItem()
    if (!item) {
      // Dock 仅在插件 onload 时注册：开关刚打开、尚未重启时确实不存在
      showMessage(this.t("msgDockNotFound"), 3000, "info")
      return
    }
    if (item.classList.contains("dock__item--active")) return
    item.click()
  }

  /** 插件卸载时释放 Dock Vue 实例与 Agent 内核（Dock 注册本身由思源随插件卸载回收） */
  public destroy(): void {
    this.dockHandle?.unmount()
    this.dockHandle = null

    const runtime = this.agentRuntime
    this.agentRuntime = null
    this.agentSessionStorage = null
    this.unsupportedKey = null
    this.agentFallbackReason = null
    // 内核卸载是异步的（依次 dispose fiber）；destroy 是同步钩子，这里 best-effort 并兜住异常
    void runtime?.dispose().catch((error) => {
      console.error("AI Agent 内核卸载失败:", error)
    })
  }

  /** 单次生成执行：跟踪思考是否产生输出，返回正文与思考标记 */
  private async runOnce(
    fullPrompt: string,
    apiConfig: AiApiConfig,
    options: GenerateOptions,
    maxTokens: number,
  ): Promise<{ result: string, hasReasoning: boolean }> {
    // 区分"完全无输出"与"仅思考无正文"
    // （思考模式流正常结束但无 content，是思考耗尽 max_tokens 预算的典型表现）
    let hasReasoning = false

    const result = await callAISmart(fullPrompt, apiConfig, {
      systemPrompt: options.systemPrompt,
      history: options.history,
      temperature: options.temperature,
      maxTokens,
      signal: options.signal,
      onChunk: options.onChunk,
      onReasoningChunk: (chunk) => {
        hasReasoning = true
        options.onReasoningChunk?.(chunk)
      },
      webSearch: options.webSearch,
      searchQuery: options.searchQuery,
      onSearchStart: options.onSearchStart,
      onSearchResults: options.onSearchResults,
      onSearchError: options.onSearchError,
      onRetry: options.onRetry,
      enableThinking: options.enableThinking,
      reasoningEffort: options.reasoningEffort,
    })

    return { result, hasReasoning }
  }

  public async generateContent(options: GenerateOptions): Promise<string> {
    if (!options.userInput && !options.agent?.instruction) {
      showMessage(this.t("msgInputContent"), 3000, "error")
      return ""
    }

    const apiConfig = this.getApiConfig()

    if (options.model) {
      apiConfig.model = options.model
    }

    // Agent 分支：供应商支持且该 provider::model 未被标记为不支持时才尝试；
    // 任何「不支持 tools」的信号都回退旧链路一次，并把原因交给面板常驻展示。
    const agentKey = this.getAgentKey(apiConfig)
    if (options.agent?.enabled && this.unsupportedKey !== agentKey) {
      if (!supportsToolCalling(apiConfig.provider)) {
        this.unsupportedKey = agentKey
        this.agentFallbackReason = this.t("agentUnsupportedProvider")
        showMessage(this.agentFallbackReason, 3000, "info")
        options.onAgentUnsupported?.(this.agentFallbackReason)
      } else {
        try {
          return await this.runAgent(options, apiConfig)
        } catch (error) {
          if (error instanceof AiToolUnsupportedError) {
            this.unsupportedKey = agentKey
            this.agentFallbackReason = this.t("agentFallbackUnsupported")
            showMessage(this.agentFallbackReason, 3000, "info")
            options.onAgentUnsupported?.(this.agentFallbackReason)
            return await this.generateLegacy(options, apiConfig)
          }
          throw error
        }
      }
    }

    return await this.generateLegacy(options, apiConfig)
  }

  /** 运行一轮 Agent：工具流式输出 + 工具事件 + 会话日志 */
  private async runAgent(options: GenerateOptions, apiConfig: AiApiConfig): Promise<string> {
    const agent = options.agent!
    const input = agent.instruction.trim() || options.userInput
    // 工作区指令（可缺省）：只作为偏好注入，不会覆盖系统规则/审批
    const instructions = await loadAgentInstructions()

    const hooks: AgentRunHooks = {
      onTextDelta: (text) => options.onChunk?.(text),
      onStep: (step) => options.onAgentEvent?.({
        kind: "step",
        step,
      }),
      onToolStart: (call) => options.onAgentEvent?.({
        kind: "tool-start",
        id: call.id,
        name: call.name,
        args: call.arguments,
      }),
      onToolResult: (call, result) => options.onAgentEvent?.({
        kind: "tool-result",
        id: call.id,
        name: call.name,
        content: result.content,
        isError: !!result.isError,
        ...(result.state ? { state: result.state } : {}),
        ...(result.meta?.blockIds?.length ? { meta: { blockIds: result.meta.blockIds } } : {}),
      }),
      onRetry: (info) => {
        options.onRetry?.(info)
        options.onAgentEvent?.({
          kind: "retry",
          attempt: info.attempt,
          maxAttempts: info.maxAttempts,
        })
      },
    }

    let result: string
    try {
      result = await this.ensureAgentRuntime().run(input, {
        target: agent.target,
        baseSystemPrompt: agent.baseSystemPrompt,
        webSearch: !!agent.webSearch,
        searchConfig: agent.webSearch ? apiConfig.searchConfig ?? null : null,
        ...(agent.write
          ? {
              write: {
                enabled: !!agent.write.enabled,
                snapshot: agent.write.snapshot,
                confirmMode: "risk" as const,
              },
            }
          : {}),
        ...(agent.maxSteps ? { maxSteps: agent.maxSteps } : {}),
        ...(instructions ? { instructions } : {}),
      }, hooks, {
        model: apiConfig.model,
        maxTokens: options.maxTokens,
        signal: options.signal,
        // 有目标文档时首步强制读取，保证 Agent 与普通生成有实质差异
        requireFirstTool: agent.target ? "get_current_document" : undefined,
        ...(options.onAgentApproval
          ? { approval: { request: options.onAgentApproval } }
          : {}),
        ...(options.onAgentWrite ? { onWrite: options.onAgentWrite } : {}),
        ...(options.onAgentSnapshot ? { onSnapshot: options.onAgentSnapshot } : {}),
      })
    } catch (error) {
      // 步数上限是用户可理解的失败：转成 i18n 文案，避免把内部错误名暴露给界面
      if (error instanceof AgentMaxStepsError) {
        throw new Error(this.t("agentMaxSteps", { n: agent.maxSteps ?? AGENT_MAX_STEPS }))
      }
      if (error instanceof AgentSnapshotError) {
        throw new Error(this.t("agentSnapshotFailed", { error: error.message }))
      }
      if (error instanceof AgentToolBudgetError) {
        throw new Error(this.t("agentToolBudget"))
      }
      if (error instanceof AgentLoopStuckError) {
        throw new Error(this.t("agentLoopStuck"))
      }
      throw error
    }

    if (!result.trim()) {
      throw new Error(this.t("msgGenerationFailedRetry"))
    }
    return result
  }

  /** 旧链路：单次生成（保留原有思考截断重试逻辑） */
  private async generateLegacy(options: GenerateOptions, apiConfig: AiApiConfig): Promise<string> {
    const fullPrompt = options.userInput
    const first = await this.runOnce(fullPrompt, apiConfig, options, options.maxTokens)
    if (first.result) {
      return first.result
    }

    // 有思考但无正文：思考耗尽输出预算，自动加倍预算重试一次
    if (first.hasReasoning) {
      // 用户已停止：按取消返回，不再发起重试；signal 保持原样，重试仍可被停止
      if (options.signal?.aborted) return ""
      options.onTruncationRetry?.()
      showMessage(this.t("msgTruncationRetry"), 3000, "info")
      const retryTokens = Math.min(options.maxTokens * 2, RETRY_MAX_TOKENS_CAP)
      const retry = await this.runOnce(fullPrompt, apiConfig, options, retryTokens)
      if (retry.result) {
        return retry.result
      }
      if (retry.hasReasoning) {
        // 抛错交由调用方转为行内错误提示，避免 toast + 行内双通道重复
        throw new Error(this.t("msgTruncationRetryFailed"))
      }
    }

    // 用户已停止：安静返回，交由调用方按取消处理，不产出"生成失败"错误
    if (options.signal?.aborted) return ""
    throw new Error(this.t("msgGenerationFailedRetry"))
  }
}
