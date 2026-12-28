/**
 * 灵感生成器 — 引导发散状态机（主题输入 → 多轮方向深挖 → 发散灵感）
 * 方向生成与灵感发散走 callAI 非流式，详情/细化复用 useIdeaDetail
 */
import type { Plugin } from "siyuan"
import {
  computed,
  ref,
} from "vue"
import { isAbortError } from "@/utils/abortSignal"
import {
  callAI,
  getApiConfigFromPlugin,
} from "@/utils/aiApi"
import { reportOperation } from "@/utils/operationLog"
import type {
  GuideDirection,
  GuideStage,
  IdeaGeneratorI18n,
  IdeaItem,
} from "../types"
import {
  buildDirectionsPrompt,
  buildDivergePrompt,
  parseDirectionsResponse,
  parseIdeasResponse,
  SYSTEM_PROMPT_DIRECTIONS,
  SYSTEM_PROMPT_DIVERGE,
} from "../utils"
import { useIdeaDetail } from "./useIdeaDetail"

export function useGuideDiverge(plugin: Plugin, i18n: IdeaGeneratorI18n) {
  /** 当前引导阶段 */
  const stage = ref<GuideStage>("input")
  /** 用户输入的发散主题 */
  const topic = ref("")
  /** 当前轮的方向选项 */
  const directions = ref<GuideDirection[]>([])
  /** 已选方向路径（按选择顺序） */
  const steps = ref<GuideDirection[]>([])
  /** 发散出的灵感列表 */
  const ideas = ref<IdeaItem[]>([])
  /** 错误信息 */
  const errorMessage = ref("")
  /** 是否正在生成方向/发散灵感 */
  const isBusy = ref(false)

  let abort: AbortController | null = null

  /** 详情/细化公共逻辑 */
  const detail = useIdeaDetail(plugin, i18n)

  /** 当前展开的灵感对象 */
  const expandedIdea = computed<IdeaItem | null>(() =>
    ideas.value.find((i) => i.id === detail.expandedId.value) || null,
  )

  /** 已选方向路径文本（用于面包屑与细化上下文） */
  const pathText = computed<string>(() =>
    steps.value.map((d) => d.label).join(" > "),
  )

  /**
   * 取消进行中的请求并归位 busy。
   * 先摘掉 controller 再 abort：旧请求的 catch/finally 随后判定自己不是当前请求，
   * 不会清空/覆盖调用方紧接着登记的新一轮 controller 与 isBusy。
   */
  function cancelPending(): void {
    const controller = abort
    abort = null
    isBusy.value = false
    controller?.abort()
  }

  /** 开始发散：重置状态并生成首轮方向 */
  async function startDiverge(): Promise<void> {
    const t = topic.value.trim()
    if (!t) {
      errorMessage.value = i18n.guideEmptyTopic || ""
      return
    }
    errorMessage.value = ""
    steps.value = []
    ideas.value = []
    detail.resetDetail()
    await generateDirections()
  }

  /** 生成当前轮方向（基于主题 + 已选路径） */
  async function generateDirections(): Promise<void> {
    cancelPending()
    const controller = new AbortController()
    abort = controller
    const isCurrent = (): boolean => abort === controller
    stage.value = "guiding"
    isBusy.value = true
    errorMessage.value = ""
    const startedAt = Date.now()
    let outcome: "success" | "failed" | "cancelled" = "failed"
    let logError: string | undefined
    let directionCount = 0

    try {
      const config = getApiConfigFromPlugin(plugin)
      const result = await callAI(
        buildDirectionsPrompt(topic.value.trim(), steps.value),
        config,
        {
          systemPrompt: SYSTEM_PROMPT_DIRECTIONS,
          temperature: 0.9,
          maxTokens: 1200,
          signal: controller.signal,
        },
      )
      // 已被新一轮取代：迟到的结果不写状态，日志按取消记录
      if (!isCurrent()) {
        outcome = "cancelled"
        return
      }
      const parsed = parseDirectionsResponse(result)
      directions.value = parsed
      directionCount = parsed.length
      outcome = "success"
    } catch (error: unknown) {
      // 已不是当前请求（被取消/被新一轮取代）或主动取消：不写 errorMessage
      if (!isCurrent() || isAbortError(error)) {
        outcome = "cancelled"
        return
      }
      console.error("[IdeaGenerator] 生成方向失败:", error)
      errorMessage.value = (error as Error)?.message || i18n.generateError || ""
      outcome = "failed"
      logError = i18n.generateError || ""
    } finally {
      // 仅当前请求负责清空自己的 controller 并归位 isBusy；旧请求不得影响新一轮
      if (isCurrent()) {
        abort = null
        isBusy.value = false
      }
      reportOperation({
        module: "ideaGenerator",
        action: "ideaGenerator.directions",
        title: i18n.logDirections || "",
      }, {
        outcome,
        durationMs: Date.now() - startedAt,
        ...(outcome === "success"
          ? { facts: [{ label: i18n.logResultCount || "", value: String(directionCount) }] }
          : {}),
        ...(logError ? { error: logError } : {}),
      })
    }
  }

  /** 选择方向继续深挖：追加到路径并生成下一轮方向 */
  async function selectDirection(dir: GuideDirection): Promise<void> {
    if (isBusy.value) return
    steps.value = [...steps.value, dir]
    await generateDirections()
  }

  /** 换一批：重新生成当前轮方向（路径不变） */
  async function regenerateDirections(): Promise<void> {
    await generateDirections()
  }

  /** 回退一步：撤销上一次选择；路径为空时回到输入态 */
  async function stepBack(): Promise<void> {
    if (isBusy.value) return
    if (steps.value.length === 0) {
      stage.value = "input"
      directions.value = []
      return
    }
    steps.value = steps.value.slice(0, -1)
    await generateDirections()
  }

  /** 发散灵感：基于完整路径产出具体灵感 */
  async function divergeIdeas(): Promise<void> {
    if (steps.value.length === 0) return
    cancelPending()
    const controller = new AbortController()
    abort = controller
    const isCurrent = (): boolean => abort === controller
    stage.value = "ideas"
    isBusy.value = true
    errorMessage.value = ""
    detail.resetDetail()
    const startedAt = Date.now()
    let outcome: "success" | "failed" | "cancelled" = "failed"
    let logError: string | undefined
    let ideaCount = 0

    try {
      const config = getApiConfigFromPlugin(plugin)
      const result = await callAI(
        buildDivergePrompt(topic.value.trim(), steps.value),
        config,
        {
          systemPrompt: SYSTEM_PROMPT_DIVERGE,
          temperature: 0.9,
          maxTokens: 1600,
          signal: controller.signal,
        },
      )
      // 已被新一轮取代：迟到的结果不写状态，日志按取消记录
      if (!isCurrent()) {
        outcome = "cancelled"
        return
      }
      const parsed = parseIdeasResponse(result)
      ideas.value = parsed
      ideaCount = parsed.length
      if (ideaCount > 0) {
        outcome = "success"
      } else {
        logError = i18n.generateError || ""
      }
    } catch (error: unknown) {
      // 已不是当前请求（被取消/被新一轮取代）或主动取消：不写 errorMessage
      if (!isCurrent() || isAbortError(error)) {
        outcome = "cancelled"
        return
      }
      console.error("[IdeaGenerator] 发散灵感失败:", error)
      errorMessage.value = (error as Error)?.message || i18n.generateError || ""
      outcome = "failed"
      logError = i18n.generateError || ""
    } finally {
      // 仅当前请求负责清空自己的 controller 并归位 isBusy；旧请求不得影响新一轮
      if (isCurrent()) {
        abort = null
        isBusy.value = false
      }
      reportOperation({
        module: "ideaGenerator",
        action: "ideaGenerator.diverge",
        title: i18n.guideDiverge || "",
      }, {
        outcome,
        durationMs: Date.now() - startedAt,
        ...(outcome === "success"
          ? { facts: [{ label: i18n.logResultCount || "", value: String(ideaCount) }] }
          : {}),
        ...(logError ? { error: logError } : {}),
      })
    }
  }

  /** 重新开始：清空所有状态回到输入态 */
  function restart(): void {
    cancelPending()
    stage.value = "input"
    topic.value = ""
    directions.value = []
    steps.value = []
    ideas.value = []
    errorMessage.value = ""
    detail.resetDetail()
  }

  /** 细化当前灵感（传入发散路径作为上下文） */
  function refineIdea(idea: IdeaItem): Promise<void> {
    return detail.refineIdea(idea, pathText.value)
  }

  return {
    stage,
    topic,
    directions,
    steps,
    ideas,
    errorMessage,
    isBusy,
    expandedIdea,
    pathText,
    startDiverge,
    selectDirection,
    regenerateDirections,
    stepBack,
    divergeIdeas,
    restart,
    refineIdea,
    // 详情/细化相关（透传公共逻辑）
    expandedId: detail.expandedId,
    detailText: detail.detailText,
    refineStatus: detail.refineStatus,
    isRefining: detail.isRefining,
    toggleExpand: detail.toggleExpand,
    copyIdea: detail.copyIdea,
    cancelRefine: detail.cancelRefine,
    copyDetail: detail.copyDetail,
  }
}
