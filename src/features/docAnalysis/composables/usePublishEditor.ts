/**
 * 排版面板 - 编辑/渲染/导出逻辑（文档内容加载、防抖渲染、复制下载、推广文案持久化）
 */
import type { Plugin } from "siyuan"
import { showMessage } from "siyuan"
import {
  computed,
  onUnmounted,
  ref,
  watch,
} from "vue"
import { exportMdContent } from "@/api"
import { copyToClipboard, triggerBlobDownload } from "@/utils/domUtils"
import { parseMarkdown } from "@/utils/mdRenderer"
import type { DocI18n, PublishPromoteConfig, PublishTheme } from "../types/index"
import { DEFAULT_PUBLISH_PROMOTE } from "../types/index"
import { getDocAnalysisStorage } from "../utils/docStorage"
import {
  buildPromoteFooterHtml,
  buildPromoteFooterMd,
  copyDraftForPublish,
  getPromoteConfig,
  openExternalPublish,
  setPromoteConfig,
  stripFrontMatter,
} from "../utils/publishActions"
import { applyTheme, buildExportableHtml } from "../utils/themeApplicator"
import { DEFAULT_THEME } from "../utils/themes"

/** usePublishEditor 依赖注入 */
export interface UsePublishEditorDeps {
  plugin: Plugin
  /** 当前文档 id（发布页可能未带文档，返回 undefined） */
  getDocId: () => string | undefined
  i18n: DocI18n
}

/**
 * 排版编辑器逻辑（须在组件 setup 中调用，定时器随组件卸载清理）
 */
export function usePublishEditor(deps: UsePublishEditorDeps) {
  const storage = getDocAnalysisStorage(deps.plugin)

  const mdText = ref("")
  /** 从文档加载的原始正文，用于判断当前编辑区是否已修改 */
  const sourceMd = ref("")
  /** 当前文档标题（来自导出结果 hPath），用于发布时补标题 */
  const docTitle = ref("")
  /** 正文加载状态（切换文档时旧内容立即清空） */
  const loading = ref(false)
  const loadError = ref("")
  const currentTheme = ref<PublishTheme>(DEFAULT_THEME)
  const renderedHtml = ref("")
  const isDirty = computed(() => mdText.value !== sourceMd.value)

  // ============================================================
  // 推广文案设置（开关 + 自定义文案，持久化到 storage）
  // ============================================================
  const promoteOpen = ref(false)
  const promoteConfig = ref<PublishPromoteConfig>({ ...DEFAULT_PUBLISH_PROMOTE })
  let promoteSaveTimer: ReturnType<typeof setTimeout> | null = null

  /** 加载持久化的推广配置并同步到模块级单例（copyDocForPublish 等读取） */
  async function loadPromoteConfig() {
    try {
      const saved = await storage.publishPromote.loadOrDefault()
      promoteConfig.value = { enabled: saved.enabled, text: saved.text }
    } catch {
      promoteConfig.value = { ...DEFAULT_PUBLISH_PROMOTE }
    }
    setPromoteConfig(promoteConfig.value)
  }

  /** 防抖保存推广配置（开关/文案变化即同步单例并写入存储） */
  function schedulePromoteSave() {
    setPromoteConfig(promoteConfig.value)
    if (promoteSaveTimer) {
      clearTimeout(promoteSaveTimer)
    }
    promoteSaveTimer = setTimeout(async () => {
      try {
        await storage.publishPromote.save({ ...promoteConfig.value })
      }
      catch (e) {
        console.error("[文档分析] 保存推广文案配置失败:", e)
        showMessage(deps.i18n.savePromoteFailed, 3000, "error")
      }
    }, 300)
  }

  watch(promoteConfig, schedulePromoteSave, { deep: true })

  // ============================================================
  // 加载文档内容（docId 变化即重载，令牌失效在途旧请求）
  // ============================================================
  let contentToken = 0
  /** 300ms 防抖渲染管线状态提前声明，供加载时取消旧渲染 */
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let lastRenderedMd = ""

  async function loadDocContent() {
    const docId = deps.getDocId()
    const token = ++contentToken

    // 先清空上一次文档的状态：读取失败/空文档不能继续显示旧正文
    if (debounceTimer) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
    lastRenderedMd = ""
    mdText.value = ""
    sourceMd.value = ""
    docTitle.value = ""
    renderedHtml.value = ""
    loadError.value = ""
    loading.value = false
    if (!docId) return

    loading.value = true
    try {
      const result = await exportMdContent(docId)
      if (token !== contentToken) return
      // 剥离文档属性 front matter，编辑器内只保留正文
      const content = stripFrontMatter(result?.content || "")
      mdText.value = content
      sourceMd.value = content
      docTitle.value = (result?.hPath || "").split("/").filter(Boolean).pop() || ""
    } catch (e) {
      if (token !== contentToken) return
      console.error("[文档分析] 加载文档内容失败:", e)
      loadError.value = deps.i18n.publishFetchFailed
      showMessage(deps.i18n.publishFetchFailed, 3000, "error")
    } finally {
      if (token === contentToken) loading.value = false
    }
  }

  // docId 变更（切换文档）时重新拉取正文，首次挂载立即执行
  watch(() => deps.getDocId(), () => {
    void loadDocContent()
  }, { immediate: true })

  void loadPromoteConfig()

  // ============================================================
  // 占位文本与字数
  // ============================================================
  const placeholderText = computed(() => {
    if (loading.value) {
      return deps.i18n.publishLoading
    }
    if (deps.getDocId()) {
      return deps.i18n.editorLoaded
    }
    return deps.i18n.editorPlaceholder
  })

  const wordCount = computed(() => {
    const text = mdText.value || ""
    // 汉字按字计，连续的英文字母/数字按一个词计，得到页面内使用的估算字数
    const cnChars = (text.match(/[\u4e00-\u9fff]/g) || []).length
    const enWords = (text.match(/[A-Za-z0-9]+(?:[._'-][A-Za-z0-9]+)*/g) || []).length
    return (cnChars + enWords).toLocaleString()
  })

  // ============================================================
  // 300ms 防抖渲染管线
  // ============================================================
  function scheduleRender() {
    if (debounceTimer) {
      clearTimeout(debounceTimer)
    }

    const md = mdText.value
    // 内容未变，跳过渲染
    if (md === lastRenderedMd) {
      return
    }

    debounceTimer = setTimeout(() => {
      render()
    }, 300)
  }

  function render() {
    const md = mdText.value
    const theme = currentTheme.value

    if (!md.trim()) {
      renderedHtml.value = ""
      lastRenderedMd = ""
      return
    }

    try {
      // 微信公众号排版预设（微信兼容的内联样式 + hljs）
      const rawHtml = parseMarkdown(md, "wechat")
      renderedHtml.value = applyTheme(rawHtml, theme)
      lastRenderedMd = md
    } catch (e) {
      console.error("[文档分析] 渲染 Markdown 失败:", e)
      const reason = e instanceof Error ? e.message : deps.i18n.unknownError
      renderedHtml.value = `<p style="color:red;">${(deps.i18n.renderErrorDetail || "").replace("{message}", reason)}</p>`
    }
  }

  watch(mdText, () => {
    scheduleRender()
  })

  // ============================================================
  // 工具栏与导出动作
  // ============================================================
  function handleFormat() {
    // 一键排版：触发重新渲染
    lastRenderedMd = ""
    render()
    showMessage(deps.i18n.formatSuccess, 2000, "info")
  }

  async function copyHtml() {
    if (!renderedHtml.value) return
    // 末尾追加公众号推广文案（HTML 版，启用且文案非空时）
    const footer = buildPromoteFooterHtml(getPromoteConfig())
    const copied = await copyToClipboard(renderedHtml.value + footer)
    if (!copied) {
      showMessage(deps.i18n.publishClipboardFailed, 3000, "error")
      return
    }
    showMessage(deps.i18n.copyHtmlSuccess, 2000, "info")
  }

  async function copyMarkdown() {
    if (!mdText.value) return
    // 末尾追加公众号推广文案（Markdown 版，启用且文案非空时）
    const footer = buildPromoteFooterMd(getPromoteConfig())
    const md = mdText.value.trim() ? mdText.value + footer : mdText.value
    const copied = await copyToClipboard(md)
    if (!copied) {
      showMessage(deps.i18n.publishClipboardFailed, 3000, "error")
      return
    }
    showMessage(deps.i18n.copyMdSuccess, 2000, "info")
  }

  function downloadHtml() {
    if (!renderedHtml.value) return
    const fullHtml = buildExportableHtml(renderedHtml.value, deps.i18n.downloadFileName)
    const blob = new Blob([fullHtml], { type: "text/html;charset=utf-8" })
    triggerBlobDownload(blob, `article-${Date.now()}.html`)
    showMessage(deps.i18n.downloadSuccess, 2000, "info")
  }

  async function publishToDoocs() {
    if (!mdText.value || loading.value) return
    // “发布”明确使用当前编辑区草稿，而不是重新导出原文档
    const ok = await copyDraftForPublish(mdText.value, docTitle.value, deps.i18n)
    if (ok) openExternalPublish("https://md.doocs.org/", "md.doocs.org", deps.i18n, 400)
  }

  // ============================================================
  // 清理
  // ============================================================
  onUnmounted(() => {
    contentToken++
    if (debounceTimer) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
    if (promoteSaveTimer) {
      clearTimeout(promoteSaveTimer)
      promoteSaveTimer = null
    }
  })

  return {
    mdText,
    docTitle,
    loading,
    loadError,
    isDirty,
    renderedHtml,
    wordCount,
    placeholderText,
    promoteOpen,
    promoteConfig,
    handleFormat,
    copyHtml,
    copyMarkdown,
    downloadHtml,
    publishToDoocs,
  }
}
