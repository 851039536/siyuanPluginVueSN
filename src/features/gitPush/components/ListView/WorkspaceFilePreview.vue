<!-- gitPush 工作区文件预览（文本 / Markdown / 图片；二进制与超大文件只给元信息 + 外部打开） -->
<template>
  <div class="we-preview">
    <!-- 空态："选择左侧文件查看内容" -->
    <EmptyState
      v-if="!filePath"
      icon="mdi:file-search-outline"
      :text="i18n.workspaceFilesSelectHint"
    />

    <template v-else>
      <!-- 预览头：图标 + 路径 + 大小 + 操作（复制 / 定位 / 外部打开） -->
      <div class="we-preview-header">
        <Icon
          :icon="workspaceFileIcon(filePath)"
          height="12"
          class="we-preview-icon"
        />
        <span
          class="we-preview-path"
          :title="filePath"
        >{{ filePath }}</span>
        <span
          v-if="preview"
          class="we-preview-size"
        >{{ formatBytes(preview.size) }}</span>
        <!-- 同路径重读时旧内容先留着，这里只做非阻塞的进行中提示 -->
        <span
          v-if="loading"
          class="we-preview-loading"
          role="status"
        >{{ i18n.loading }}</span>
        <!-- 复制相对路径（反馈态："已复制"） -->
        <Button
          variant="ghost"
          size="xsmall"
          dense
          :icon="copied ? 'check' : 'copy'"
          :title="copied ? i18n.workspaceFilesCopied : i18n.workspaceFilesCopyPath"
          @click="copyPath"
        />
        <!-- 在文件管理器中显示 -->
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="folderOpen"
          :title="i18n.workspaceFilesReveal"
          @click="revealInFolder"
        />
        <!-- 用默认程序打开 -->
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="openInNew"
          :title="i18n.workspaceFilesOpenDefault"
          @click="openDefault"
        />
        <!-- 文件历史 + 逐行归属（--follow 跟随重命名） -->
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="history"
          :title="i18n.fileHistoryOpen"
          @click="emit('history', filePath)"
        />
      </div>

      <!-- 预览体（按 kind 分流；文本/Markdown 可直接阅读，其余给出原因与外部打开入口） -->
      <div
        ref="bodyEl"
        class="we-preview-body"
      >
        <!-- 首次读取 / 切换文件：旧内容已清掉，先给加载态，不能落到下面的读取失败兜底 -->
        <EmptyState
          v-if="loading && !preview"
          icon="mdi:loading"
          spin
          :text="i18n.loading"
        />
        <template v-else-if="preview && preview.kind === 'image'">
          <img
            class="we-preview-image"
            :src="preview.dataUrl"
            :alt="filePath"
            :title="filePath"
          >
        </template>
        <!-- Markdown 渲染（parseMarkdown 已消毒；排版复用文档预览弹窗的 .gp-md-content） -->
        <article
          v-else-if="preview && preview.kind === 'markdown' && !markdownAsText"
          ref="markdownEl"
          class="gp-md-content we-preview-md"
          @click="onMarkdownClick"
          v-html="markdownHtml"
        />
        <pre
          v-else-if="preview && (preview.kind === 'text' || markdownAsText)"
          ref="codeEl"
          class="we-preview-code"
          :class="{ 'is-wrapped': softWrap }"
        >{{ preview.content }}</pre>
        <!-- 不可预览原因："二进制文件不支持预览" / "文件过大，不预览内容" / "文件不存在或已被删除" / "预览读取失败" -->
        <EmptyState
          v-else
          :icon="preview?.kind === 'binary' ? 'mdi:file-eye-outline' : 'mdi:file-alert-outline'"
          :text="fallbackText"
        >
          <template
            v-if="preview?.kind === 'oversized' || preview?.kind === 'binary'"
            #action
          >
            <!-- 按钮："用默认程序打开" -->
            <Button
              variant="ghost"
              size="xsmall"
              icon="openInNew"
              @click="openDefault"
            >
              {{ i18n.workspaceFilesOpenDefault }}
            </Button>
          </template>
        </EmptyState>
      </div>

      <!-- 截断提示："文件过大，仅显示前 256 KB" -->
      <div
        v-if="preview?.truncated"
        class="we-preview-foot"
      >
        <Icon
          icon="mdi:alert-circle-outline"
          height="12"
        />
        {{ i18n.workspaceFilesTruncated }}
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
// gitPush 工作区文件预览（只读；读取逻辑与大小上限在 utils/workspaceFile，组件只管展示与三个本地动作）
import { Icon } from "@iconify/vue"
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue"
import { copyToClipboard, openExternalUrl } from "@/utils/domUtils"
import { formatBytes } from "@/utils/format"
import { parseMarkdown } from "@/utils/mdRenderer"
import {
  classifyWorkspaceFile,
  openLocalPath,
  readWorkspaceImageDataUrlAsync,
  resolveWorkspacePath,
  resolveWorkspaceRelative,
  revealLocalPath,
  workspaceFileIcon,
} from "../../utils"
import { useCopyFeedback } from "../../composables/useCopyFeedback"
import { useWorkspaceFilePreview } from "../../composables/useWorkspaceFilePreview"
import { locateLineRange } from "../../utils/workspaceSearch"
import Button from "@/components/Button.vue"
import EmptyState from "../common/EmptyState.vue"

const props = defineProps<{
  i18n: Record<string, any>
  /** 项目根绝对路径（当前设备有效路径） */
  projectPath: string
  /** 当前选中文件（相对仓库根；空串 = 未选中） */
  filePath: string
  /** 外部刷新序号（「刷新文件列表」后递增，用于重读当前文件的磁盘内容） */
  reloadKey?: number
  /** 搜索定位目标行（1-based；0/省略 = 不定位） */
  focusLine?: number
  /** 搜索定位目标列（1-based；用于长行横向滚动到命中处） */
  focusColumn?: number
  /** 同一行重复点击时递增，触发重新滚动 */
  focusKey?: number
}>()

const emit = defineEmits<{
  /** Markdown 内点站内相对链接：请求在上层切换到该文件（同库浏览，不离开本弹窗） */
  navigate: [path: string]
  /** 查看该文件的提交历史与逐行归属 */
  history: [path: string]
}>()

/** 当前文件的预览结果与加载态（路径变化清旧内容；同路径重读保留旧内容） */
const { preview, loading } = useWorkspaceFilePreview({
  projectPath: () => props.projectPath,
  filePath: () => props.filePath,
  reloadKey: () => props.reloadKey ?? 0,
})

/** Markdown 在搜索定位时切到源码视图：行号来自原始文本，渲染后的 HTML 无法定位到源行 */
const markdownAsText = computed(() => (props.focusLine ?? 0) > 0 && preview.value?.kind === "markdown")

/**
 * 文本预览是否软换行：仅在「存在超长行」时开启。
 * minified 文件（一整行几万字符）不换行就是一条几千 px 宽的横向滚动，
 * 屏幕上什么都看不到 —— 这种文件自动换行，正常代码仍保持不换行（对齐不乱）。
 */
const softWrap = computed(() => {
  const content = preview.value?.kind === "text" || markdownAsText.value
    ? preview.value?.content
    : undefined
  if (!content) return false
  return hasVeryLongLine(content)
})

/** 是否存在超过 limit 字符的行（单次扫描，命中即返回） */
function hasVeryLongLine(text: string, limit = 240): boolean {
  let lineLength = 0
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      lineLength = 0
      continue
    }
    if (++lineLength > limit) return true
  }
  return false
}

/** Markdown 渲染（仅在选中 .md 时执行） */
const markdownHtml = computed(() => {
  // 搜索定位时 Markdown 走源码视图：此时不必再跑一遍 Markdown 渲染
  if (preview.value?.kind !== "markdown" || markdownAsText.value || !preview.value.content) return ""
  return parseMarkdown(preview.value.content, { codeHighlight: true })
})

// ── Markdown 站内资源后处理（图片内联 / 相对链接点击）──
// 为什么在渲染后改 DOM 而不是渲染前改写 HTML：
// ① 打包后 CSP 是 `img-src 'self' data: blob:`，`file://` 一律被拦；
// ② `sanitizeHtml` 会把 HTML 字符串里的 `data:` src 直接剥掉（安全边界，不放宽）。
// 所以唯一可行路径是：v-html 出 DOM → 从磁盘读图 → 赋 data URL。
const markdownEl = ref<HTMLElement | null>(null)
/** 预览滚动容器（定位行时按它的视口坐标计算 scrollTop / scrollLeft） */
const bodyEl = ref<HTMLElement | null>(null)
/** 源码预览节点（文本节点的偏移即搜索命中的列 / 行区间） */
const codeEl = ref<HTMLElement | null>(null)

/** 行高亮走 CSS Custom Highlight API（Chromium 105+）；不支持时只滚动、不高亮 */
const LINE_HIGHLIGHT_NAME = "gp-search-line"

interface HighlightRegistryLike {
  set: (name: string, highlight: unknown) => void
  delete: (name: string) => void
}

interface HighlightCtorLike {
  new (...ranges: Range[]): unknown
}

function lineHighlightRegistry(): HighlightRegistryLike | null {
  const css = (globalThis as unknown as { CSS?: { highlights?: HighlightRegistryLike } }).CSS
  return css?.highlights ?? null
}

function clearLineHighlight(): void {
  lineHighlightRegistry()?.delete(LINE_HIGHLIGHT_NAME)
}

/**
 * 把预览滚动到搜索命中的行并高亮整行。
 * 用 Range 在 `<pre>` 的文本节点上取行区间：无需拆分行节点（大文件不会生成上万 DOM 节点），
 * 软换行下 Range 的矩形也会覆盖多行；列用于长行横向滚动到命中位置。
 */
function showLineFocus(): void {
  clearLineHighlight()
  const line = props.focusLine ?? 0
  if (line <= 0) return
  const content = preview.value?.content
  if (content === undefined) return
  const target = locateLineRange(content, line)
  if (!target) return

  void nextTick(() => {
    const pre = codeEl.value
    const body = bodyEl.value
    const node = pre?.firstChild
    if (!pre || !body || !node || node.nodeType !== Node.TEXT_NODE) return
    const text = node as Text
    // 内容与已渲染文本不一致（正在切文件 / 切换渲染形态）：等下一次 preview 变化再定位
    if (text.length !== content.length) return

    const lineRange = document.createRange()
    lineRange.setStart(text, target.start)
    lineRange.setEnd(text, target.end)

    const columnOffset = Math.min(Math.max((props.focusColumn ?? 1) - 1, 0), target.end - target.start)
    const caret = Math.min(target.start + columnOffset, text.length)
    const caretRange = document.createRange()
    caretRange.setStart(text, caret)
    caretRange.collapse(true)
    const bodyRect = body.getBoundingClientRect()
    let rect = caretRange.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) rect = lineRange.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) return
    body.scrollTop += rect.top - bodyRect.top - 24
    body.scrollLeft += rect.left - bodyRect.left - 24

    const registry = lineHighlightRegistry()
    const ctor = (globalThis as unknown as { Highlight?: HighlightCtorLike }).Highlight
    if (!registry || !ctor) return
    try {
      registry.set(LINE_HIGHLIGHT_NAME, new ctor(lineRange))
    } catch {
      // 旧宿主不支持或 Range 已失效：定位已完成，高亮失败不影响阅读
    }
  })
}

watch(
  [() => props.focusLine, () => props.focusColumn, () => props.focusKey, () => preview.value],
  () => { showLineFocus() },
  { flush: "post" },
)

onBeforeUnmount(clearLineHighlight)
/** 已做过处理的「元素 + HTML」组合：同一份内容不重复读盘；
 *  元素身份参与判定，切走再切回（v-else-if 重建 DOM）时能重新内联。 */
let enrichedEl: HTMLElement | null = null
let enrichedHtml = ""

/** 内联图片预算：单文档最多内联张数与总字节（防大图文档一次读盘把主线程拖住；软上限，最后一张可能小幅超出） */
const MD_INLINE_MAX_IMAGES = 20
const MD_INLINE_MAX_TOTAL_BYTES = 8 * 1024 * 1024

watch([markdownHtml, markdownEl], ([html, el]) => {
  if (!html || !el) return
  if (el === enrichedEl && html === enrichedHtml) return
  enrichedEl = el
  enrichedHtml = html
  void enrichMarkdownAssets(el, html)
}, { immediate: true, flush: "post" })

/**
 * 把相对 `<img src>` 换成 data URL；读不到或超出内联预算的换成占位文本（不留破图图标）。
 * 逐张 await（顺序内联，避免一次性并发读盘）；每次 await 后检查内容是否已被切换，切换即中止。
 */
async function enrichMarkdownAssets(root: HTMLElement, html: string) {
  if (!props.projectPath || !props.filePath) return
  let count = 0
  let totalBytes = 0
  for (const img of Array.from(root.querySelectorAll("img"))) {
    // 已切走（v-html 重渲染/换文件）：旧 DOM 的后续处理没有意义
    if (root !== enrichedEl || html !== enrichedHtml) return
    const src = img.getAttribute("src") ?? ""
    if (!src) continue
    // 绝对 URL / data: / 锚点：不是站内文件，原样保留（远程图片仍受 CSP 限制）
    const rel = resolveWorkspaceRelative(props.projectPath, props.filePath, src)
    if (!rel) continue
    if (count >= MD_INLINE_MAX_IMAGES || totalBytes >= MD_INLINE_MAX_TOTAL_BYTES) {
      replaceWithPlaceholder(img, src)
      continue
    }
    const asset = await readWorkspaceImageDataUrlAsync(props.projectPath, rel)
    if (root !== enrichedEl || html !== enrichedHtml) return
    if (asset) {
      img.setAttribute("src", asset.dataUrl)
      count++
      totalBytes += asset.bytes
      continue
    }
    replaceWithPlaceholder(img, src)
  }
}

/** 读不到 / 超预算的图片降级为文本占位 */
function replaceWithPlaceholder(img: HTMLImageElement, src: string) {
  const placeholder = document.createElement("span")
  placeholder.className = "we-md-asset-missing"
  placeholder.textContent = src
  placeholder.title = src
  img.replaceWith(placeholder)
}

/**
 * Markdown 内链接点击：
 * - http(s) → 系统浏览器（默认行为会被主进程导航拦截，这里显式接管）；
 * - 站内 `.md` → 在上层切换预览文件（README 里链到 docs/xxx.md 是高频场景）；
 * - 其他站内文件 → 用默认程序打开；
 * - `#anchor` / `mailto:` 与其他站外协议 → 吞掉（消毒后无 id 可定位，非 http 也不便外开）。
 */
function onMarkdownClick(e: MouseEvent) {
  const anchor = (e.target as HTMLElement | null)?.closest("a")
  if (!anchor) return
  const href = anchor.getAttribute("href") ?? ""
  if (!href) return
  e.preventDefault()
  if (/^https?:\/\//i.test(href)) {
    void openExternalUrl(href)
    return
  }
  if (href.startsWith("#")) return
  const rel = resolveWorkspaceRelative(props.projectPath, props.filePath, href)
  if (!rel) return
  if (classifyWorkspaceFile(rel) === "markdown") {
    emit("navigate", rel)
    return
  }
  const abs = resolveWorkspacePath(props.projectPath, rel)
  if (abs) void openLocalPath(abs)
}

/** 不可预览时的原因文案（二进制 / 超大 / 已删除 / 读取失败） */
const fallbackText = computed(() => {
  switch (preview.value?.kind) {
    case "binary":
      return props.i18n.workspaceFilesBinary
    case "oversized":
      return props.i18n.workspaceFilesOversized
    case "missing":
      return props.i18n.workspaceFilesMissing
    default:
      return props.i18n.workspaceFilesReadFailed
  }
})

const { copied, notifyCopied } = useCopyFeedback()

/** 当前文件绝对路径（越界或 Node 不可用为 null）；打开与定位共用，避免重复解析 */
const absoluteFilePath = computed(() => (
  props.projectPath && props.filePath
    ? resolveWorkspacePath(props.projectPath, props.filePath)
    : null
))

/** 复制相对路径 */
async function copyPath() {
  if (!props.filePath) return
  const ok = await copyToClipboard(props.filePath)
  if (ok) notifyCopied()
}

/** 用系统默认程序打开 */
function openDefault() {
  const abs = absoluteFilePath.value
  if (abs) openLocalPath(abs)
}

/** 在文件管理器中显示并选中该文件（无 shell 能力时降级为打开所在目录） */
function revealInFolder() {
  const absFile = absoluteFilePath.value
  if (absFile && revealLocalPath(absFile)) return
  const idx = props.filePath.lastIndexOf("/")
  const dirRel = idx === -1 ? "." : props.filePath.slice(0, idx)
  const absDir = props.projectPath ? resolveWorkspacePath(props.projectPath, dirRel) : null
  if (absDir) openLocalPath(absDir)
}
</script>
