<!-- 排版面板 - Markdown 编辑器 + 微信排版预览（窄屏分段 / 宽屏分栏）+ 吸底导出操作栏 -->
<template>
  <div
    class="publish-panel"
    :class="`publish-panel--mode-${viewMode}`"
  >
    <!-- 顶部：编辑/预览切换（窄屏）+ 推广设置 + 一键排版 -->
    <div class="publish-toolbar">
      <div
        class="publish-mode-switch"
        role="group"
        aria-label="编辑/预览切换"
      >
        <Button
          variant="ghost"
          size="xsmall"
          dense
          :aria-pressed="viewMode === 'edit'"
          @click="viewMode = 'edit'"
        >
          编辑
        </Button>
        <Button
          variant="ghost"
          size="xsmall"
          dense
          :aria-pressed="viewMode === 'preview'"
          @click="viewMode = 'preview'"
        >
          预览
        </Button>
      </div>
      <div class="publish-toolbar__left">
        <Button
          variant="ghost"
          size="xsmall"
          dense
          :aria-pressed="promoteOpen"
          :title="props.i18n.promoteBtnTitle"
          @click="promoteOpen = !promoteOpen"
        >
          {{ props.i18n.promoteBtn }}
        </Button>
      </div>
      <div class="publish-toolbar__right">
        <Button
          variant="primary"
          size="xsmall"
          dense
          icon="themeColor"
          :disabled="!mdText"
          title="一键应用微信公众号排版规则"
          @click="handleFormat"
        >
          一键排版
        </Button>
      </div>
    </div>

    <!-- 流程提示（可关闭，点击 × 后不再显示） -->
    <Message
      v-if="showTip"
      class="publish-tip"
      severity="info"
      closable
      close-label="关闭提示"
      @close="showTip = false"
    >
      提示：排版完成后点击<strong>「发布」</strong>按钮，内容将复制到剪贴板并跳转至 <strong>md.doocs.org</strong>；如需同步到多平台，请配合 <strong>COSE - 多平台文章同步插件</strong> 使用
    </Message>

    <!-- 推广文案设置 -->
    <div
      v-if="promoteOpen"
      class="promote-settings"
    >
      <Checkbox
        v-model="promoteConfig.enabled"
        binary
        :label="props.i18n.promoteToggle"
      />
      <Textarea
        v-model="promoteConfig.text"
        size="small"
        :rows="2"
        :placeholder="props.i18n.promoteTextPlaceholder"
      />
      <p class="promote-settings__hint">
        {{ props.i18n.promoteHint }}
      </p>
    </div>

    <!-- 编辑 / 预览：窄屏按模式单栏显示，宽屏（≥520px）并排 -->
    <div class="publish-body">
      <div class="publish-pane publish-editor">
        <MarkdownEditor
          v-model="mdText"
          :placeholder="placeholderText"
        />
      </div>
      <div class="publish-divider" />
      <div class="publish-pane publish-preview">
        <PreviewPane
          :html="renderedHtml"
          :i18n="props.i18n"
        />
      </div>
    </div>

    <!-- 吸底操作栏：字数 + 复制/下载/发布 -->
    <div class="publish-actions">
      <span class="publish-actions__meta">{{ props.i18n.statusWordCount }} {{ wordCount }}</span>
      <div class="publish-actions__group">
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="copy"
          :disabled="!renderedHtml"
          title="复制微信兼容的 HTML（可直接粘贴到公众号后台）"
          @click="copyHtml"
        >
          复制 HTML
        </Button>
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="copy"
          :disabled="!mdText"
          title="复制 Markdown 原文"
          @click="copyMarkdown"
        >
          复制 MD
        </Button>
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="download"
          :disabled="!renderedHtml"
          title="下载为 HTML 文件"
          @click="downloadHtml"
        >
          下载
        </Button>
        <Button
          variant="success"
          size="xsmall"
          dense
          icon="openInNew"
          :disabled="!mdText"
          title="复制 Markdown 内容后跳转到 md.doocs.org 发布"
          @click="publishToDoocs"
        >
          发布
        </Button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { Plugin } from "siyuan"
import { showMessage } from "siyuan"
import {
  computed,
  onUnmounted,
  ref,
  watch,
} from "vue"
import { exportMdContent } from "@/api"
import Button from "@/components/Button.vue"
import Checkbox from "@/components/Checkbox.vue"
import Message from "@/components/Message.vue"
import Textarea from "@/components/Textarea.vue"
import { copyToClipboard, triggerBlobDownload } from "@/utils/domUtils"
import { parseMarkdown } from "@/utils/mdRenderer"
import type { DocI18n, PublishPromoteConfig, PublishTheme } from "../../types/index"
import { DEFAULT_PUBLISH_PROMOTE } from "../../types/index"
import { DocAnalysisStorage } from "../../types/storage"
import {
  buildPromoteFooterHtml,
  buildPromoteFooterMd,
  copyDocForPublish,
  getPromoteConfig,
  openExternalPublish,
  setPromoteConfig,
  stripFrontMatter,
} from "../../utils/publishActions"
import { applyTheme, buildExportableHtml } from "../../utils/themeApplicator"
import { DEFAULT_THEME } from "../../utils/themes"
import MarkdownEditor from "./MarkdownEditor.vue"
import PreviewPane from "./PreviewPane.vue"

interface Props {
  plugin: Plugin
  docId?: string
  /** docAnalysis 分片 i18n（提供发布操作提示文案） */
  i18n: DocI18n
}

const props = defineProps<Props>()

/** 窄屏视图模式（宽屏由 CSS 强制并排，本状态不生效） */
type ViewMode = "edit" | "preview"

// ============================================================
// 状态
// ============================================================
const mdText = ref("")
const currentTheme = ref<PublishTheme>(DEFAULT_THEME)
const renderedHtml = ref("")
const showTip = ref(true)
const viewMode = ref<ViewMode>("edit")

// ============================================================
// 推广文案设置（开关 + 自定义文案，持久化到 storage）
// ============================================================
const storage = new DocAnalysisStorage(props.plugin)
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
      console.error("保存推广文案配置失败:", e)
    }
  }, 300)
}

// 监听开关/文案变化自动保存
watch(promoteConfig, schedulePromoteSave, { deep: true })

// ============================================================
// 加载文档内容（docId 变化即重载，令牌失效在途旧请求）
// ============================================================
let contentToken = 0

async function loadDocContent() {
  const docId = props.docId
  if (!docId) return

  const token = ++contentToken
  try {
    const result = await exportMdContent(docId)
    if (token !== contentToken) return
    if (result?.content) {
      // 剥离文档属性 front matter，编辑器内只保留正文
      mdText.value = stripFrontMatter(result.content)
    }
  } catch (e) {
    if (token !== contentToken) return
    console.error("加载文档内容失败:", e)
  }
}

// docId 变更（切换文档）时重新拉取正文，首次挂载立即执行
watch(() => props.docId, () => {
  void loadDocContent()
}, { immediate: true })

void loadPromoteConfig()

// ============================================================
// 占位文本
// ============================================================
const placeholderText = computed(() => {
  if (props.docId) {
    return props.i18n.editorLoaded
  }
  return props.i18n.editorPlaceholder
})

// ============================================================
// 字数统计
// ============================================================
const wordCount = computed(() => {
  const text = mdText.value || ""
  // 中文字符计数 + 英文单词计数
  const cnChars = (text.match(/[\u4e00-\u9fff]/g) || []).length
  return cnChars > 0 ? cnChars.toLocaleString() : "0"
})

// ============================================================
// 300ms 防抖渲染管线
// ============================================================
let debounceTimer: ReturnType<typeof setTimeout> | null = null
let lastRenderedMd = ""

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
    const themedHtml = applyTheme(rawHtml, theme)
    renderedHtml.value = themedHtml
    lastRenderedMd = md
  } catch (e) {
    console.error("渲染 Markdown 失败:", e)
    renderedHtml.value = `<p style="color:red;">渲染失败: ${e instanceof Error ? e.message : "未知错误"}</p>`
  }
}

// 监听 mdText 变化
watch(mdText, () => {
  scheduleRender()
})

// ============================================================
// 工具栏事件
// ============================================================
function handleFormat() {
  // 一键排版：触发重新渲染
  lastRenderedMd = ""
  render()
  showMessage("已应用微信公众号排版", 2000, "info")
}

// ============================================================
// 导出功能
// ============================================================
async function copyHtml() {
  if (!renderedHtml.value) return
  // 末尾追加公众号推广文案（HTML 版，启用且文案非空时）
  const footer = buildPromoteFooterHtml(getPromoteConfig())
  await copyToClipboard(renderedHtml.value + footer)
  showMessage("HTML 已复制到剪贴板，可直接粘贴到公众号后台", 2000, "info")
}

async function copyMarkdown() {
  if (!mdText.value) return
  // 末尾追加公众号推广文案（Markdown 版，启用且文案非空时）
  const footer = buildPromoteFooterMd(getPromoteConfig())
  const md = mdText.value.trim() ? mdText.value + footer : mdText.value
  await copyToClipboard(md)
  showMessage("Markdown 原文已复制到剪贴板", 2000, "info")
}

function downloadHtml() {
  if (!renderedHtml.value) return
  const fullHtml = buildExportableHtml(renderedHtml.value, "发布文章")
  const blob = new Blob([fullHtml], { type: "text/html;charset=utf-8" })
  triggerBlobDownload(blob, `article-${Date.now()}.html`)
  showMessage("HTML 文件下载中...", 2000, "info")
}

async function publishToDoocs() {
  if (!mdText.value) return
  const ok = await copyDocForPublish(props.docId || "", "", props.i18n)
  if (ok) openExternalPublish("https://md.doocs.org/", "md.doocs.org", props.i18n, 400)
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
</script>

<style lang="scss" scoped>
@use "../../styles/PublishPanel.scss";
</style>
