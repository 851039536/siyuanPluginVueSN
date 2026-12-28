/**
 * AI 内容生成管道 Composable
 * 封装流式生成、RAF 缓冲、Agent 事件、构建选项、执行封装
 */
import { ref, computed, type Ref, type ComputedRef } from "vue"
import type { Plugin } from "siyuan"
import type {
  AgentApprovalDecision,
  AgentApprovalRequest,
  AgentRequestContext,
  AgentUiEvent,
  DeepSeekReasoningEffort,
  GenerateOptions,
  SearchResult,
} from "@/types/ai"
import { PROVIDER_MODELS, supportsDeepThinking } from "@/config/aiModels"
import { resolveAiConfig } from "@/utils/aiConfigSource"
import {
  reportOperation,
  type OperationLogOutcome,
} from "@/utils/operationLog"
import { AGENT_APPROVAL_TIMEOUT_MS } from "../agent/approval"
import type { AgentPhase, AgentToolStep } from "../types"
import { localize } from "../utils"

// ============ 类型定义 ============

/** 硬编码的默认生成参数 */
const DEFAULT_TEMPERATURE = 0.7
const DEFAULT_MAX_TOKENS = 10000
/**
 * 思考模式专用输出预算：思考 token 与正文 token 共用 max_tokens，
 * 思考强度 high/max 时 10000 预算会被思考耗尽导致无正文。
 * 仅思考模式使用（思考开关限 deepseek-v4-*，该系列支持大预算，不影响其他供应商）
 */
const THINKING_MAX_TOKENS = 32000

interface UseGenerationOptions {
  enableThinking: Ref<boolean>
  reasoningEffort: Ref<DeepSeekReasoningEffort>
  webSearch: Ref<boolean>
  selectedModel: Ref<string>
  resolvedModel: ComputedRef<string>
  /** 运行时文案（状态/提示）的国际化数据源 */
  i18n: Record<string, string>
  plugin: Plugin
  onGenerate: (options: GenerateOptions) => Promise<string>
  /** 供应商切换时通知面板/模块重置 Agent 能力判定 */
  onAgentCapabilityReset?: () => void
  /** 当前编辑目标文档标题（仅用于操作日志的安全目标展示） */
  getTargetTitle?: () => string
}

// ============ Composable ============

export function useGeneration(opts: UseGenerationOptions) {
  // ===== 生成状态 =====
  const generatedContent = ref("")   // 实时完整内容（逐 chunk 即时更新）
  const displayedContent = ref("")   // 打字机效果缓存（RAF 节流更新，用于渲染）
  const isGenerating = ref(false)
  const errorMessage = ref("")
  const generationElapsed = ref("")
  const generationTip = ref("")
  let generationStartTime: number | null = null
  const abortController = ref<AbortController | null>(null)
  /** 生成批次号：停止/新一轮生成会切换，旧批次的回调与 finally 据此失效 */
  let runCounter = 0
  let activeRunId: number | null = null

  // ===== 流式缓冲 =====
  let chunkBuffer = ""
  let rafId: number | null = null
  let streamingInCodeBlock = false
  let headingCount = 0
  /** 组件卸载后禁止再调度 RAF（cleanupRaf 与 handleStop 竞态时防回调重新排队） */
  let disposed = false

  // ===== 推理内容 =====
  const reasoningContent = ref("")
  const showReasoning = ref(false)
  let reasoningBuffer = ""

  // ===== 搜索 =====
  const searchStatus = ref("")
  const searchResults = ref<SearchResult[]>([])

  // ===== Agent =====
  const agentSteps = ref<AgentToolStep[]>([])
  const agentPhase = ref<AgentPhase>("idle")
  /** 当前步号（1 基；0 = 未开始） */
  const agentStep = ref(0)
  /** 工具调用前模型输出的中间说明（不属于最终正文，单独展示） */
  const agentDraft = ref("")
  /** 本 provider::model 已确认的回退原因（空串 = 未回退） */
  const agentFallbackReason = ref("")
  /** 本次运行是否以 Agent 模式完成（用于「完成 / 未调用工具」状态） */
  const agentRunCompleted = ref(false)
  /** 等待用户确认的写操作（null = 无待确认） */
  const pendingApproval = ref<AgentApprovalRequest | null>(null)
  /** 确认请求的 Promise resolver（停止/换轮时用拒绝收尾） */
  let approvalResolver: ((decision: AgentApprovalDecision) => void) | null = null
  /** 确认弹窗自带的超时定时器：与 ApprovalService 同一口径，保证弹窗按时消失 */
  let approvalTimer: ReturnType<typeof setTimeout> | null = null
  /** 写前快照状态（AgentStatusBar 展示） */
  const agentSnapshot = ref<{ status: "idle" | "creating" | "created" | "failed", error?: string }>({
    status: "idle",
  })
  /** 本次会话已落库的 Agent 写入条数（>0 时显示「撤回 Agent 写入」） */
  const agentWriteCount = ref(0)

  // ===== 模型 =====
  // 供应商以 ref 承载：plugin.settings 为非响应式对象，直接 computed 会在首评后永久缓存
  // （settings 异步加载，Dock 挂载时通常未就绪），须由调用方显式调用 refreshProvider() 驱动刷新
  const providerRef = ref<string>("tongyi")

  /**
   * 校验已选模型是否属于当前供应商的合法集合。
   * 供应商切换（含跨会话恢复）后，旧供应商的模型名不得继续用于新供应商，
   * 否则会把 "qwen-plus" 之类的名字发给 DeepSeek 导致请求失败。
   */
  const validateModelForProvider = (provider: string, providerChanged: boolean): void => {
    const model = opts.selectedModel.value
    // 空值 = 使用供应商默认模型
    if (!model) return
    if (model === "custom") {
      // 自填模型名无法做白名单校验：换到已知供应商后回落到默认模型，避免旧供应商的模型名继续被发送
      if (providerChanged && provider !== "custom") opts.selectedModel.value = ""
      return
    }
    const models = PROVIDER_MODELS[provider]
    const allowed = [
      ...(models?.common ?? []),
      ...(models?.all ?? []),
    ]
    if (allowed.some((item) => item.value === model)) return
    // 不在合法集合内：回落到默认模型；custom 供应商没有可选清单，改为自填模式
    opts.selectedModel.value = provider === "custom" ? "custom" : ""
  }

  /** 是否已解析过供应商：首次解析无法判断"是否切换"，不据此重置自填模型 */
  let providerResolved = false
  /** 全局设置（superPanel）解析出的模型：Dock 内未选模型时实际生效的那个 */
  const globalModel = ref("")
  const refreshProvider = () => {
    // 与请求层共用 resolveAiConfig：遗留 openai/zhipu 同样回落 tongyi，模型回落口径一致
    const config = resolveAiConfig(opts.plugin)
    const next = config.provider
    const changed = providerResolved && next !== providerRef.value
    providerRef.value = next
    globalModel.value = config.model
    providerResolved = true
    if (changed) {
      // 换了供应商：上一家的回退判定不再成立，清空并通知模块重置
      agentFallbackReason.value = ""
      opts.onAgentCapabilityReset?.()
    }
    validateModelForProvider(next, changed)
  }
  const availableModels = computed(() => {
    return PROVIDER_MODELS[providerRef.value] || { common: [], all: [] }
  })
  /**
   * 「本次使用」的模型与来源（P0-3）：消除「超级面板改模型、Dock 却仍用本地模型」的歧义。
   * 优先级与生成链路一致：Dock 本地非空 > 全局设置。
   */
  const effectiveModelInfo = computed<{ model: string, source: "dock" | "global" }>(() =>
    opts.resolvedModel.value
      ? { model: opts.resolvedModel.value, source: "dock" }
      : { model: globalModel.value, source: "global" },
  )
  // 有效 provider（已规范化）+ 有效 model（本地 override 优先，否则全局设置）与请求层同一判定
  const supportsThinking = computed(() =>
    supportsDeepThinking(providerRef.value, effectiveModelInfo.value.model),
  )

  // ===== 搜索稳定回调（避免每次 buildGenerateOptions 重新创建闭包） =====
  const stableSearchStart = () => {
    searchStatus.value = localize(opts.i18n, "searchStatusSearching")
  }
  const stableSearchResults = (results: SearchResult[]) => {
    searchResults.value = results
    searchStatus.value = localize(opts.i18n, "searchStatusResults", { n: results.length })
  }
  const stableSearchError = (error: string) => {
    // 行内 searchStatus 已展示失败原因，不再额外弹 toast（避免双通道重复提示）
    searchStatus.value = localize(opts.i18n, "searchStatusError", { error })
  }

  /** 思考截断自动重试前：清空旧思考展示（重试的思考是全新流，替换展示避免重复堆叠） */
  const stableTruncationRetry = () => {
    reasoningBuffer = ""
    reasoningContent.value = ""
    showReasoning.value = true
  }

  // ===== 内部辅助 =====

  /** 开始生成：初始化状态并返回本次生成批次号 */
  const startGeneration = (): number => {
    const runId = ++runCounter
    activeRunId = runId
    generationStartTime = performance.now()
    generationElapsed.value = ""
    abortController.value = new AbortController()
    isGenerating.value = true
    generatedContent.value = ""
    displayedContent.value = ""
    reasoningContent.value = ""
    showReasoning.value = true
    chunkBuffer = ""
    reasoningBuffer = ""
    streamingInCodeBlock = false
    headingCount = 0
    generationTip.value = ""
    if (rafId) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
    errorMessage.value = ""
    searchStatus.value = ""
    searchResults.value = []
    agentSteps.value = []
    agentPhase.value = "idle"
    agentStep.value = 0
    agentDraft.value = ""
    agentRunCompleted.value = false
    agentSnapshot.value = { status: "idle" }
    // 上一轮若留下未决确认（异常/停止），按拒绝收尾，避免弹窗悬挂
    settleApproval({ approved: false, remember: false })
    // 回退原因不在新一轮开始时清空：它属于 provider::model，切换模型/重试时才清除
    return runId
  }

  /** 重置生成相关状态（生成结束后调用） */
  const resetAllGenerationStates = () => {
    isGenerating.value = false
    abortController.value = null
  }

  /** 记录生成耗时并格式化显示 */
  const recordGenerationElapsed = () => {
    if (generationStartTime === null) return
    const elapsed = performance.now() - generationStartTime
    if (elapsed >= 1000) {
      generationElapsed.value = `${(elapsed / 1000).toFixed(1)}s`
    } else {
      generationElapsed.value = `${Math.round(elapsed)}ms`
    }
    generationStartTime = null
  }

  /** 处理生成错误，返回 true 表示用户取消 */
  const handleGenerationError = (
    error: Error,
    context: string,
    skipMessage = false,
  ): boolean => {
    if (error.name === "AbortError") return true
    console.error(`${context}失败:`, error)
    if (!skipMessage) {
      errorMessage.value = error.message || localize(opts.i18n, "generationFailedLabel", { context })
    }
    return false
  }

  /** RAF 刷新缓冲区 */
  const flushChunkBuffer = () => {
    if (chunkBuffer) {
      let codeBlockToggle = 0
      for (let i = 0; i < chunkBuffer.length; i++) {
        if (chunkBuffer.slice(i, i + 3) === "```") codeBlockToggle++
      }
      if (codeBlockToggle % 2 !== 0) {
        streamingInCodeBlock = !streamingInCodeBlock
      }
      const headingMatches = chunkBuffer.match(/^#{1,6}\s/gm)
      if (headingMatches) headingCount += headingMatches.length

      if (headingCount >= 2) {
        generationTip.value = localize(opts.i18n, "generationTipChapters", { n: headingCount })
      } else if (streamingInCodeBlock) {
        generationTip.value = localize(opts.i18n, "generationTipCodeBlock")
      } else {
        generationTip.value = ""
      }

      displayedContent.value += chunkBuffer
      chunkBuffer = ""
    }
    if (reasoningBuffer) {
      reasoningContent.value += reasoningBuffer
      reasoningBuffer = ""
    }
    rafId = null
  }

  /** 默认流式输出回调（即时更新 generatedContent，RAF 节流更新 displayedContent） */
  const defaultOnChunk = (chunk: string) => {
    if (disposed) return
    if (agentPhase.value !== "idle") agentPhase.value = "writing"
    generatedContent.value += chunk
    chunkBuffer += chunk
    if (!rafId) {
      rafId = requestAnimationFrame(flushChunkBuffer)
    }
  }

  /** 思考过程回调 */
  const defaultOnReasoningChunk = (chunk: string) => {
    if (disposed) return
    reasoningBuffer += chunk
    if (!rafId) {
      rafId = requestAnimationFrame(flushChunkBuffer)
    }
  }

  // ===== Agent 事件 → UI 状态 =====

  /**
   * 宿主确认：面板弹窗 → 用户决定。
   * 同一时刻只允许一个确认（并发请求按拒绝处理，避免两个弹窗抢 resolver）。
   */
  const requestApproval = (request: AgentApprovalRequest): Promise<AgentApprovalDecision> => {
    if (approvalResolver) {
      return Promise.resolve({ approved: false, remember: false })
    }
    pendingApproval.value = request
    agentPhase.value = "confirm"
    if (approvalTimer) clearTimeout(approvalTimer)
    approvalTimer = setTimeout(() => {
      approvalTimer = null
      settleApproval({ approved: false, remember: false })
    }, AGENT_APPROVAL_TIMEOUT_MS)
    return new Promise<AgentApprovalDecision>((resolve) => {
      approvalResolver = resolve
    })
  }

  /** 结算确认请求（批准/拒绝/超时/停止共用） */
  const settleApproval = (decision: AgentApprovalDecision): void => {
    const resolve = approvalResolver
    approvalResolver = null
    if (approvalTimer) {
      clearTimeout(approvalTimer)
      approvalTimer = null
    }
    pendingApproval.value = null
    if (agentPhase.value === "confirm") agentPhase.value = "tool"
    resolve?.(decision)
  }

  /** 面板确认弹窗回填决定 */
  const decideApproval = (decision: AgentApprovalDecision): void => {
    settleApproval(decision)
  }

  /**
   * 工具调用会把「已流出的中间说明」移入 agentDraft 并清空正文，
   * 保证最终 generatedContent 只包含最后一步的正文。
   */
  const handleAgentEvent = (event: AgentUiEvent) => {
    if (event.kind === "step") {
      agentStep.value = event.step
      agentPhase.value = "thinking"
      return
    }

    if (event.kind === "tool-start") {
      const draft = generatedContent.value.trim()
      if (draft) {
        const merged = agentDraft.value ? `${agentDraft.value}\n\n${draft}` : draft
        // 中间说明只用于展示，保留最近 4000 字，避免多步长文占内存
        agentDraft.value = merged.length > 4000 ? `${merged.slice(0, 4000)}…` : merged
      }
      generatedContent.value = ""
      displayedContent.value = ""
      chunkBuffer = ""
      agentPhase.value = "tool"
      agentSteps.value.push({
        id: event.id,
        name: event.name,
        args: event.args,
        status: "pending",
        content: "",
        isError: false,
      })
      return
    }

    if (event.kind === "tool-result") {
      const step = agentSteps.value.find((item) => item.id === event.id)
      if (step) {
        step.status = event.isError
          ? (event.state === "skipped" ? "skipped" : event.state === "unknown" ? "unknown" : "error")
          : "done"
        step.content = event.content
        step.isError = event.isError
        step.blockIds = event.meta?.blockIds ?? []
      }
      agentPhase.value = "thinking"
      return
    }

    if (event.kind === "retry") {
      generationTip.value = localize(opts.i18n, "generationTipRetry", {
        attempt: event.attempt,
        max: event.maxAttempts,
      })
    }
  }

  // ===== 选项构建 =====

  /** 构建 API 调用选项（稳定闭包引用） */
  const buildGenerateOptions = (
    userInput: string,
    systemPrompt: string,
    searchQueryOverride?: string,
    agent?: AgentRequestContext | false,
  ): GenerateOptions => {
    // 绑定当前生成批次：旧批次迟到的流式/搜索回调不得写入新一批状态
    const runId = activeRunId
    const isActiveRun = () => runId !== null && runId === activeRunId
    // 思考模式是否真正生效：开关与模型能力同时满足，预算/回调/请求字段共用这一口径
    const thinkingEnabled = opts.enableThinking.value && supportsThinking.value

    return {
      userInput,
      systemPrompt,
      temperature: DEFAULT_TEMPERATURE,
      maxTokens: thinkingEnabled ? THINKING_MAX_TOKENS : DEFAULT_MAX_TOKENS,
      signal: abortController.value?.signal,
      onChunk: (chunk) => {
        if (!isActiveRun()) return
        defaultOnChunk(chunk)
      },
      ...(thinkingEnabled
        ? {
            onReasoningChunk: (chunk: string) => {
              if (!isActiveRun()) return
              defaultOnReasoningChunk(chunk)
            },
            onTruncationRetry: () => {
              if (!isActiveRun()) return
              stableTruncationRetry()
            },
          }
        : {}),
      model: opts.resolvedModel.value || undefined,
      enableThinking: thinkingEnabled,
      reasoningEffort: opts.reasoningEffort.value,
      webSearch: opts.webSearch.value,
      ...(searchQueryOverride ? { searchQuery: searchQueryOverride } : {}),
      onSearchStart: () => {
        if (!isActiveRun()) return
        stableSearchStart()
      },
      onSearchResults: (results) => {
        if (!isActiveRun()) return
        stableSearchResults(results)
      },
      onSearchError: (error) => {
        if (!isActiveRun()) return
        stableSearchError(error)
      },
      onRetry: (info) => {
        if (!isActiveRun()) return
        generationTip.value = localize(opts.i18n, "generationTipRetry", {
          attempt: info.attempt,
          max: info.maxAttempts,
        })
      },
      onAgentEvent: (event) => {
        if (!isActiveRun()) return
        handleAgentEvent(event)
      },
      onAgentUnsupported: (reason?: string) => {
        if (!isActiveRun()) return
        agentFallbackReason.value = reason || localize(opts.i18n, "agentFallbackUnsupported")
      },
      onAgentApproval: (request: AgentApprovalRequest) => {
        if (!isActiveRun()) return Promise.resolve({ approved: false, remember: false })
        return requestApproval(request)
      },
      onAgentWrite: () => {
        // 写入已落库：不受批次失效影响（停止/换轮后仍要能撤回）
        agentWriteCount.value += 1
      },
      onAgentSnapshot: (info) => {
        if (!isActiveRun()) return
        agentSnapshot.value = {
          status: info.status,
          ...(info.error ? { error: info.error } : {}),
        }
        if (info.status === "creating") {
          agentPhase.value = "snapshot"
        } else if (agentPhase.value === "snapshot") {
          agentPhase.value = "tool"
        }
      },
      ...(agent ? { agent } : {}),
    }
  }

  // ===== 执行封装 =====

  const executeGeneration = async (
    context: string,
    buildOptions: () => GenerateOptions,
    onSuccess?: () => void,
  ) => {
    // 防重入：生成进行中忽略新的生成请求（Ctrl+Enter/连点快捷操作可绕过按钮禁用）
    if (isGenerating.value) return

    const startedAt = Date.now()
    const logTarget = opts.getTargetTitle?.() || undefined
    let outcome: OperationLogOutcome = "failed"
    let logError: string | undefined
    let failed = false
    /** 本次运行是否走 Agent 分支（用于完成后的状态条） */
    let wasAgent = false
    /** 本轮 Agent 实际写入次数（只统计本轮，不取会话累计值） */
    let runWrites = 0
    const runId = startGeneration()
    const isActiveRun = () => runId === activeRunId
    try {
      const options = buildOptions()
      wasAgent = !!options.agent?.enabled
      if (options.onAgentWrite) {
        const forwardAgentWrite = options.onAgentWrite
        options.onAgentWrite = (event) => {
          runWrites += 1
          forwardAgentWrite(event)
        }
      }
      const result = await opts.onGenerate(options)
      // 已被"停止"或新一轮生成取代：旧请求不得再写入任何共享状态
      if (!isActiveRun()) {
        outcome = "cancelled"
        return
      }
      // 用户主动停止（signal 中止）时流可能已返回部分内容：
      // 视为失败，不触发成功回调
      if (options.signal?.aborted) {
        outcome = "cancelled"
        failed = true
        return
      }
      // 空结果视为失败：不触发成功回调（输入不清空）
      if (!result.trim()) {
        outcome = "failed"
        failed = true
        logError = localize(opts.i18n, "aiLogEmptyResult")
        return
      }
      outcome = "success"
      onSuccess?.()
    } catch (error) {
      // 中止/失败均标记 failed
      failed = true
      // 旧请求的异常不得污染新一轮生成的状态
      if (!isActiveRun()) {
        outcome = "cancelled"
        return
      }
      if (handleGenerationError(error as Error, context)) {
        outcome = "cancelled"
        return
      }
      outcome = "failed"
      // 上游异常原文可能含响应内容/请求信息：日志只留本模块已翻译的安全说明
      logError = localize(opts.i18n, "generationFailedLabel", { context })
    } finally {
      const activeAtReport = isActiveRun()
      /** 回退到单次生成时模块会给出原因，此时日志不应把本次记成实际 Agent 执行 */
      const usedAgent = wasAgent && !agentFallbackReason.value
      // 仅当前有效批次可重置共享状态：停止后旧请求的 finally 不得清掉新请求状态
      if (activeAtReport) {
        activeRunId = null
        // 未决确认按拒绝收尾（停止/异常时不再等待用户）
        settleApproval({ approved: false, remember: false })
        // 未结算的工具步骤按本次运行结果收尾，避免永远停在「执行中」
        for (const step of agentSteps.value) {
          if (step.status !== "pending") continue
          step.status = failed ? "error" : "done"
          if (failed) step.isError = true
        }
        agentPhase.value = "idle"
        agentRunCompleted.value = wasAgent && !failed
        resetAllGenerationStates()
        recordGenerationElapsed()
      }
      reportOperation({
        module: "aiContentGenerator",
        action: "aiContentGenerator.generate",
        title: localize(opts.i18n, "aiLogGenerate"),
        target: logTarget,
      }, {
        outcome,
        durationMs: Date.now() - startedAt,
        ...(logError ? { error: logError } : {}),
        facts: [
          {
            label: localize(opts.i18n, "aiLogMode"),
            value: localize(opts.i18n, usedAgent ? "aiLogModeAgent" : "aiLogModeStandard"),
          },
          // 旧批次已被新一轮取代时 agentSteps 属于新批次，不能拿来当本轮事实
          ...(usedAgent && activeAtReport
            ? [{ label: localize(opts.i18n, "aiLogToolCalls"), value: String(agentSteps.value.length) }]
            : []),
          ...(wasAgent && runWrites > 0
            ? [{ label: localize(opts.i18n, "aiLogWriteCount"), value: String(runWrites) }]
            : []),
        ],
      })
    }
  }

  /** 停止生成 */
  const handleStop = () => {
    // 先结算确认，再中止请求：弹窗立即消失，确认 Promise 不会悬挂
    settleApproval({ approved: false, remember: false })
    if (abortController.value) {
      abortController.value.abort()
    }
    // 使旧批次立即失效：其后续回调与 finally 不再改动新一轮生成的状态
    activeRunId = null
    for (const step of agentSteps.value) {
      if (step.status !== "pending") continue
      step.status = "error"
      step.isError = true
    }
    agentPhase.value = "idle"
    agentRunCompleted.value = false
    resetAllGenerationStates()
    generationElapsed.value = ""
    generationStartTime = null
  }

  /** 清理 RAF（供 onUnmounted 调用） */
  const cleanupRaf = () => {
    disposed = true
    if (rafId) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
  }

  /** 清除 Agent 回退判定（面板「重试 Agent」/模型切换时调用） */
  const resetAgentFallback = () => {
    agentFallbackReason.value = ""
  }

  /** 清除生成展示态（推理/搜索/提示/Agent），供"清除"按钮组合调用，避免残留区块渲染 */
  const clearDisplayState = () => {
    reasoningContent.value = ""
    showReasoning.value = false
    searchStatus.value = ""
    searchResults.value = []
    generationTip.value = ""
    reasoningBuffer = ""
    agentSteps.value = []
    agentPhase.value = "idle"
    agentStep.value = 0
    agentDraft.value = ""
    agentRunCompleted.value = false
    agentSnapshot.value = { status: "idle" }
    settleApproval({ approved: false, remember: false })
  }

  /** 撤回完成后清零写入计数 */
  const resetAgentWriteCount = (): void => {
    agentWriteCount.value = 0
  }

  return {
    // 状态
    generatedContent,
    displayedContent,
    isGenerating,
    errorMessage,
    generationElapsed,
    generationTip,
    reasoningContent,
    showReasoning,
    searchStatus,
    searchResults,
    // Agent
    agentSteps,
    agentPhase,
    agentStep,
    agentDraft,
    agentFallbackReason,
    agentRunCompleted,
    pendingApproval,
    agentSnapshot,
    agentWriteCount,
    // computed
    availableModels,
    supportsThinking,
    effectiveModelInfo,
    provider: providerRef,
    // 函数
    handleStop,
    cleanupRaf,
    buildGenerateOptions,
    executeGeneration,
    refreshProvider,
    clearDisplayState,
    resetAgentFallback,
    decideApproval,
    resetAgentWriteCount,
  }
}
