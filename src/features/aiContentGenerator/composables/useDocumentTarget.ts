/**
 * 文档/块目标选择 Composable
 * 封装自动跟随当前页面、手动选择、生成前刷新等逻辑
 */
import { onMounted, onUnmounted, type Ref } from "vue"
import { showMessage, type Plugin } from "siyuan"
import type { IProtyle } from "siyuan"
import type { TargetDoc } from "@/types/ai"
import * as api from "@/api"
import { getCurrentBlockId } from "@/utils/domUtils"
import { getActiveEditorInfo } from "@/utils/siyuanEditor"
import {
  localize,
  removeFrontmatter,
} from "../utils"

export interface UseDocumentTargetDeps {
  editTargetDoc: Ref<TargetDoc | null>
  originalContent: Ref<string>
  generatedContent: Ref<string>
  displayedContent: Ref<string>
  /** 清除自定义输入的回调 */
  onClearCustomInput: () => void
  /** 运行时文案（toast/默认标题）的国际化数据源 */
  i18n: Record<string, string>
  /** 思源插件实例（用于订阅编辑器切换事件） */
  plugin: Plugin
  /** 生成/审核/应用等占用中：暂停自动跟随，避免把结果写到错误文档 */
  isBusy?: () => boolean
  /** 已有未应用的生成结果：暂停自动跟随，避免覆盖当前目标 */
  hasGeneratedResult?: () => boolean
}

/** 自动跟随防抖：快速连续切换只加载最后一次 */
const AUTO_FOLLOW_DEBOUNCE_MS = 150
/** 首次挂载时编辑器可能尚未就绪：有界重试（非无限轮询） */
const AUTO_LOAD_RETRY_MS = 250
const AUTO_LOAD_MAX_RETRIES = 4
type ProtyleEvent = CustomEvent<{ protyle?: IProtyle }>

export function useDocumentTarget(deps: UseDocumentTargetDeps) {
  const {
    editTargetDoc, originalContent, generatedContent,
    displayedContent, onClearCustomInput, i18n, plugin,
    isBusy = () => false,
    hasGeneratedResult = () => false,
  } = deps

  /** 并发代际：自动跟随/手动选择交错时只接受最后一次加载结果 */
  let loadToken = 0
  let disposed = false
  /** 手动选择进行中：自动加载/自动跟随不得插入，避免两边互相覆盖 */
  let manualSelecting = false
  let autoFollowTimer: ReturnType<typeof setTimeout> | null = null
  let autoLoadRetryTimer: ReturnType<typeof setTimeout> | null = null

  /** 加载文档内容（silent 时不弹 toast，供自动识别使用） */
  const loadDocument = async (
    docId: string,
    options: { silent?: boolean, fallbackTitle?: string } = {},
  ): Promise<{ title: string; content: string } | null> => {
    const { silent = false, fallbackTitle = "" } = options
    try {
      const docBlock = await api.getBlockByID(docId)
      const docContent = await api.exportMdContent(docId)
      if (!docContent) {
        if (!silent) showMessage(localize(i18n, "docLoadNoContent"), 3000, "error")
        return null
      }
      return {
        // 空文档允许继续：标题缺失时回退编辑器标题/“未命名文档”
        title: docBlock?.content || fallbackTitle || localize(i18n, "untitledDoc"),
        content: docContent.content ?? "",
      }
    } catch (error) {
      console.error("加载文档失败:", error)
      if (!silent) {
        showMessage(
          localize(i18n, "docLoadFailed", { error: (error as Error).message }),
          3000,
          "error",
        )
      }
      return null
    }
  }

  /** 设置目标文档状态 */
  const setTargetDocState = (doc: TargetDoc) => {
    editTargetDoc.value = doc
    originalContent.value = doc.content
    generatedContent.value = doc.content
    displayedContent.value = doc.content
    onClearCustomInput()
  }

  /**
   * 加载目标文档并写入状态。
   * 返回 false 表示请求已过期（被更新的加载取代）或加载失败。
   */
  const loadTargetDocument = async (
    docId: string,
    options: { silent?: boolean, fallbackTitle?: string } = {},
  ): Promise<boolean> => {
    const token = ++loadToken
    const result = await loadDocument(docId, options)
    if (!result || disposed || token !== loadToken) return false

    setTargetDocState({
      id: docId,
      title: result.title,
      content: removeFrontmatter(result.content),
      isBlock: false,
    })
    return true
  }

  /** 自动跟随是否允许：生成中/有结果/手动选中块时都不覆盖用户状态 */
  const canAutoFollow = (docId: string): boolean => {
    if (disposed || manualSelecting) return false
    const target = editTargetDoc.value
    if (target?.id === docId) return false
    if (target?.isBlock) return false
    if (isBusy()) return false
    if (hasGeneratedResult()) return false
    return true
  }

  /**
   * 取消待执行的自动跟随（手动选择/清除目标时调用）。
   * 同时递增 loadToken：已经发出的自动加载返回后也不得再覆盖手动状态。
   */
  const cancelAutoFollow = () => {
    loadToken++
    if (autoFollowTimer) {
      clearTimeout(autoFollowTimer)
      autoFollowTimer = null
    }
    // 首次挂载的“等编辑器就绪”重试也必须取消，否则清除目标后会被它重新加载
    if (autoLoadRetryTimer) {
      clearTimeout(autoLoadRetryTimer)
      autoLoadRetryTimer = null
    }
  }

  /** 安排一次自动跟随（防抖） */
  const scheduleAutoFollow = (docId: string) => {
    cancelAutoFollow()
    autoFollowTimer = setTimeout(() => {
      autoFollowTimer = null
      if (!canAutoFollow(docId)) return
      void loadTargetDocument(docId, { silent: true })
    }, AUTO_FOLLOW_DEBOUNCE_MS)
  }

  /**
   * 打开面板时自动加载当前文档。
   * 编辑器可能尚未就绪：仅在“完全取不到编辑器”时做有界重试，加载失败不重试。
   */
  const autoLoadCurrentDocument = async (attempt = 0): Promise<void> => {
    if (autoLoadRetryTimer) {
      clearTimeout(autoLoadRetryTimer)
      autoLoadRetryTimer = null
    }
    if (disposed || manualSelecting || editTargetDoc.value) return

    const info = getActiveEditorInfo()
    if (info) {
      await loadTargetDocument(info.id, {
        silent: true,
        fallbackTitle: info.title,
      })
      return
    }

    if (attempt >= AUTO_LOAD_MAX_RETRIES) return
    autoLoadRetryTimer = setTimeout(() => {
      autoLoadRetryTimer = null
      void autoLoadCurrentDocument(attempt + 1)
    }, AUTO_LOAD_RETRY_MS)
  }

  /** 事件 detail.protyle 直接给出文档 id；返回 null 表示不是可跟随的文档 */
  const resolveEventDocId = (event: ProtyleEvent): string | null => {
    const protyle = event.detail?.protyle
    return protyle?.block?.rootID || protyle?.block?.id || null
  }

  /** 判断文档是否值得跟随（目标不同、非占用中、无未应用结果） */
  const shouldFollowDoc = (docId: string): boolean =>
    !disposed
    && !manualSelecting
    && editTargetDoc.value?.id !== docId
    && !isBusy()
    && !hasGeneratedResult()

  /**
   * 页签切换：事件就是当前激活的 tab，可直接跟随。
   */
  const handleSwitchProtyle = (event: ProtyleEvent) => {
    const docId = resolveEventDocId(event)
    if (!docId || !shouldFollowDoc(docId)) return
    scheduleAutoFollow(docId)
  }

  /**
   * 编辑器加载事件也会在反链/搜索预览里触发，不能见一个跟一个。
   * 只有事件文档与官方“当前活动文档”一致时才跟随；暂时识别不到活动文档时
   * 走有界自动加载，等编辑器就绪后再取当前页。
   */
  const handleLoadedProtyle = (event: ProtyleEvent) => {
    const docId = resolveEventDocId(event)
    if (!docId || !shouldFollowDoc(docId)) return

    const activeId = getActiveEditorInfo()?.id
    if (!activeId) {
      void autoLoadCurrentDocument()
      return
    }
    if (activeId !== docId) return
    scheduleAutoFollow(docId)
  }

  /**
   * 生成前刷新目标正文：用户可能已编辑文档，不能用选择时的旧快照写作。
   * 返回 false 时调用方应中止本次生成。
   */
  const refreshTargetContent = async (): Promise<boolean> => {
    const target = editTargetDoc.value
    if (!target) return true

    try {
      const info = await api.getBlockByID(target.id)
      const fresh = target.isBlock
        ? await api.getBlockMarkdown(target.id)
        : (await api.exportMdContent(target.id))?.content

      if (info?.content) target.title = info.content
      if (typeof fresh === "string") {
        target.content = target.isBlock ? fresh : removeFrontmatter(fresh)
        originalContent.value = target.content
      }
      return true
    } catch (error) {
      console.error("刷新目标文档失败:", error)
      return false
    }
  }

  /** 选择目标文档（手动入口：当前活动文档优先，光标块回退） */
  const selectTargetDocument = async () => {
    if (isBusy()) return
    cancelAutoFollow()
    manualSelecting = true

    try {
      const info = getActiveEditorInfo()
      let docId = info?.id ?? null

      if (!docId) {
        const currentBlockId = getCurrentBlockId()
        if (currentBlockId) {
          docId = await api.getDocIdByBlockId(currentBlockId)
        }
      }

      if (!docId) {
        showMessage(localize(i18n, "docSelectNoCurrent"), 2000, "error")
        return
      }

      await loadTargetDocument(docId, {
        silent: false,
        fallbackTitle: info?.title,
      })
    } catch (error) {
      console.error("选择文档失败:", error)
      showMessage(
        localize(i18n, "docSelectFailed", { error: (error as Error).message }),
        3000,
        "error",
      )
    } finally {
      manualSelecting = false
    }
  }

  /** 选择当前光标所在的块（手动固定块目标后自动跟随暂停） */
  const selectTargetBlock = async () => {
    if (isBusy()) return
    cancelAutoFollow()
    manualSelecting = true

    try {
      const blockId = getCurrentBlockId()
      if (!blockId) {
        showMessage(localize(i18n, "blockSelectNoCurrent"), 2000, "error")
        return
      }

      const blockContent = await api.getBlockMarkdown(blockId)
      if (!blockContent) {
        showMessage(localize(i18n, "blockLoadNoContent"), 2000, "error")
        return
      }

      const blockInfo = await api.getBlockByID(blockId)
      const docTitle = blockInfo?.content || localize(i18n, "blockUntitled")

      setTargetDocState(
        { id: blockId, title: docTitle, content: blockContent, isBlock: true },
      )
    } catch (error) {
      console.error("选择块失败:", error)
      showMessage(
        localize(i18n, "blockSelectFailed", { error: (error as Error).message }),
        3000,
        "error",
      )
    } finally {
      manualSelecting = false
    }
  }

  onMounted(() => {
    // 先监听再自动加载：编辑器若在加载期间切换，事件不会丢
    plugin.eventBus.on("switch-protyle", handleSwitchProtyle)
    plugin.eventBus.on("loaded-protyle-static", handleLoadedProtyle)
    plugin.eventBus.on("loaded-protyle-dynamic", handleLoadedProtyle)
    void autoLoadCurrentDocument()
  })

  onUnmounted(() => {
    disposed = true
    cancelAutoFollow()
    plugin.eventBus.off("switch-protyle", handleSwitchProtyle)
    plugin.eventBus.off("loaded-protyle-static", handleLoadedProtyle)
    plugin.eventBus.off("loaded-protyle-dynamic", handleLoadedProtyle)
  })

  return {
    selectTargetDocument,
    selectTargetBlock,
    autoLoadCurrentDocument,
    refreshTargetContent,
    cancelAutoFollow,
  }
}
