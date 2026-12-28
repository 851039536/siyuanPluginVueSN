/**
 * 灵感生成器 — 灵感详情与细化公共逻辑（展开/复制/流式细化）
 * 快捷生成与引导发散两模式共用，避免复制粘贴
 */
import type { Plugin } from "siyuan"
import {
  showMessage,
} from "siyuan"
import {
  computed,
  ref,
} from "vue"
import { isAbortError } from "@/utils/abortSignal"
import {
  callAIStream,
  getApiConfigFromPlugin,
} from "@/utils/aiApi"
import { copyToClipboard } from "@/utils/domUtils"
import { reportOperation } from "@/utils/operationLog"
import type {
  IdeaGeneratorI18n,
  IdeaItem,
} from "../types"
import {
  buildIdeaCopyText,
  buildRefinePrompt,
  SYSTEM_PROMPT_REFINE,
} from "../utils"

/** 技术方案细化状态 */
export type RefineStatus = "idle" | "loading" | "streaming" | "done" | "error"

/** 灵感详情与细化公共逻辑（两模式共用） */
export function useIdeaDetail(plugin: Plugin, i18n: IdeaGeneratorI18n) {
  /** 当前展开的灵感 ID */
  const expandedId = ref<string | null>(null)
  /** 流式细化的技术方案文本 */
  const detailText = ref("")
  /** 细化状态 */
  const refineStatus = ref<RefineStatus>("idle")

  let refineAbort: AbortController | null = null

  /** 正在流式细化中 */
  const isRefining = computed(() =>
    refineStatus.value === "loading" || refineStatus.value === "streaming",
  )

  /** 切换灵感展开状态 */
  function toggleExpand(id: string): void {
    expandedId.value = expandedId.value === id ? null : id
  }

  /** 复制单条灵感文本 */
  async function copyIdea(idea: IdeaItem): Promise<void> {
    const ok = await copyToClipboard(buildIdeaCopyText(idea))
    showMessage(
      ok ? i18n.copied || "" : i18n.generateError || "",
      2000,
      ok ? "info" : "error",
    )
  }

  /** AI 流式细化为完整技术方案（contextLabel 为「所属分类」或「发散路径」） */
  async function refineIdea(idea: IdeaItem, contextLabel: string): Promise<void> {
    if (!idea) return
    expandedId.value = idea.id
    // 先取消上一轮（abort + refineStatus 归位 idle），随后才登记新一轮并置 loading
    cancelRefine()
    detailText.value = ""
    refineStatus.value = "loading"

    const controller = new AbortController()
    refineAbort = controller
    // 仅当前细化请求可写状态：旧流式回调/迟到结果/迟到异常一律忽略
    const isCurrent = (): boolean => refineAbort === controller
    const startedAt = Date.now()
    let outcome: "success" | "failed" | "cancelled" = "failed"
    let logError: string | undefined
    try {
      const config = getApiConfigFromPlugin(plugin)
      const prompt = buildRefinePrompt(idea, contextLabel)
      await callAIStream(
        prompt,
        config,
        (chunk: string) => {
          if (!isCurrent()) return
          detailText.value += chunk
          refineStatus.value = "streaming"
        },
        {
          systemPrompt: SYSTEM_PROMPT_REFINE,
          temperature: 0.6,
          maxTokens: 2500,
          signal: controller.signal,
        },
      )
      // 已被取消/被新一轮取代：不写 done，日志按取消记录
      if (!isCurrent()) {
        outcome = "cancelled"
        return
      }
      refineStatus.value = "done"
      outcome = "success"
    } catch (error: unknown) {
      // 已不是当前请求（被取消/被新一轮取代）或主动取消：不写 error/detailText
      if (!isCurrent() || isAbortError(error)) {
        outcome = "cancelled"
        return
      }
      console.error("[IdeaGenerator] 细化方案失败:", error)
      refineStatus.value = "error"
      detailText.value = (error as Error)?.message || i18n.refineError || ""
      outcome = "failed"
      logError = i18n.refineError || ""
    } finally {
      // 仅当前请求负责在结束时清空自己的 controller
      if (isCurrent()) refineAbort = null
      reportOperation({
        module: "ideaGenerator",
        action: "ideaGenerator.refine",
        title: i18n.refine || "",
      }, {
        outcome,
        durationMs: Date.now() - startedAt,
        ...(logError ? { error: logError } : {}),
      })
    }
  }

  /**
   * 取消进行中的细化：中止请求并把 refineStatus 从 loading/streaming 归位 idle。
   * refineIdea 会先调用本函数再置 loading，因此这里归位不会覆盖新一轮。
   */
  function cancelRefine(): void {
    const controller = refineAbort
    refineAbort = null
    controller?.abort()
    refineStatus.value = "idle"
  }

  /** 复制完整技术方案文本 */
  async function copyDetail(): Promise<void> {
    if (!detailText.value) return
    const ok = await copyToClipboard(detailText.value)
    showMessage(
      ok ? i18n.copied || "" : i18n.generateError || "",
      2000,
      ok ? "info" : "error",
    )
  }

  /** 重置详情区状态（切换生成时清空） */
  function resetDetail(): void {
    cancelRefine()
    expandedId.value = null
    detailText.value = ""
    refineStatus.value = "idle"
  }

  return {
    expandedId,
    detailText,
    refineStatus,
    isRefining,
    toggleExpand,
    copyIdea,
    refineIdea,
    cancelRefine,
    copyDetail,
    resetDetail,
  }
}
