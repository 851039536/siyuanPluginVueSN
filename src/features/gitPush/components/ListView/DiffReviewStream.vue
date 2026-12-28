<!--
  gitPush 改动审阅流（与数据源无关的展示壳）：
  多文件连续流 + 目录树索引 + 统一视图栏 + 滚动定位 / 键盘导航。
  工作区（可写）与提交历史（只读）各自由适配器提供每文件补丁状态与动作能力。
-->
<template>
  <Teleport
    to="body"
    :disabled="embedded"
  >
    <component
      :is="embedded ? 'div' : Dialog"
      :class="embedded ? 'wt-stream-embedded' : 'wt-stream-dialog'"
      v-bind="embedded ? { 'aria-label': i18n.diffStreamTitle } : { visible: true, size: 'large', headerSize: 'small', dismissableMask: true, draggable: true, 'aria-label': i18n.diffStreamTitle }"
      @update:visible="handleDialogVisibleUpdate"
    >
      <template
        v-if="!embedded"
        #header="{ headerId }"
      >
        <DialogHeading
          :title="i18n.diffStreamTitle"
          :title-id="headerId"
          :context="copySubtitle ? undefined : subtitle"
          :context-title="subtitleTitle || subtitle"
        >
          <template #icon>
            <Icon
              icon="mdi:drag-vertical"
              height="12"
              class="we-drag-grip"
              :title="i18n.workspaceFilesDragHint"
            />
            <Icon
              icon="mdi:file-compare"
              height="12"
            />
          </template>
          <template
            v-if="copySubtitle"
            #context
          >
            <span
              class="wt-stream-subtitle-copy"
              role="button"
              tabindex="0"
              :title="subtitleTitle || subtitle"
              :aria-label="i18n.copyHash"
              @click="copySubtitleText"
              @keydown.enter.prevent="copySubtitleText"
              @keydown.space.prevent="copySubtitleText"
            >{{ copied ? "✓" : subtitle }}</span>
          </template>
        </DialogHeading>
      </template>
      <template
        v-if="!embedded"
        #header-actions
      >
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="chevronLeft"
          :disabled="activeIndex <= 0"
          :title="i18n.prevFile"
          @click="stepFile(-1)"
        />
        <span class="wt-diff-pos">{{ activeIndex < 0 ? 0 : activeIndex + 1 }} / {{ streamFiles.length }}</span>
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="chevronRight"
          :disabled="activeIndex >= streamFiles.length - 1"
          :title="i18n.nextFile"
          @click="stepFile(1)"
        />
      </template>
      <DiffReviewStreamHeader
        v-if="embedded"
        :i18n="i18n"
        :subtitle="subtitle"
        :subtitle-title="subtitleTitle"
        :copy-subtitle="copySubtitle"
        :active-index="activeIndex"
        :total="streamFiles.length"
        @prev="stepFile(-1)"
        @next="stepFile(1)"
      />

      <!-- 整窗工具条：筛选 + 计数 / 暂存分布 + 树展开收起 -->
      <DiffStreamToolbar
        v-model:query="filterQuery"
        :i18n="i18n"
        :counts="counts"
        @expand-all="expandAllInSidebar"
        @collapse-all="collapseAllInSidebar"
      />

      <component
        :is="embedded ? 'div' : Splitter"
        :class="embedded ? 'wt-stream-body' : 'wt-stream-split'"
        v-bind="splitterProps"
      >
        <!-- 左侧目录树索引 -->
        <component
          :is="embedded ? 'div' : SplitterPanel"
          :class="embedded ? 'wt-stream-left-pane' : undefined"
          v-bind="leftPaneProps"
        >
          <DiffStreamSidebar
            ref="sidebarRef"
            :i18n="i18n"
            :files="files"
            :query="filterQuery"
            :active-path="activePath"
            :stats="stats"
            :stats-key="statsKey"
            :git-op-loading="gitOpLoading || false"
            :read-only="readOnly || false"
            @focus="gotoFile"
            @stage-file="(path: string) => $emit('stageFile', path)"
            @unstage-file="(path: string) => $emit('unstageFile', path)"
            @stage-all="$emit('stageAll')"
            @unstage-all="$emit('unstageAll')"
          />
        </component>

        <!-- 右侧连续流 -->
        <component
          :is="embedded ? 'div' : SplitterPanel"
          :class="embedded ? 'wt-stream-right-pane' : undefined"
          v-bind="rightPaneProps"
        >
          <div class="wt-stream-main">
            <!-- 全局视图开关：一条工具条控制所有文件段（文件段自身不再各带一条） -->
            <DiffViewBar
              v-model:layout="layout"
              v-model:show-line-numbers="showLineNumbers"
              v-model:only-changes="onlyChanges"
              v-model:wrap="wrap"
              :i18n="i18n"
            />

            <!-- 变更集不可用 / 整包补丁失败：给出可见原因与重试 -->
            <NoticeBar
              v-if="notice"
              class="wt-stream-notice"
              :text="notice.text"
              tone="error"
            >
              <Button
                variant="ghost"
                size="xsmall"
                dense
                @click="notice.onAction()"
              >
                {{ notice.actionText }}
              </Button>
            </NoticeBar>

            <div
              ref="scrollEl"
              class="wt-stream-scroll"
              @scroll.passive="handleScroll"
            >
              <!-- 首屏整包取数中 -->
              <EmptyState
                v-if="initialLoading && !hasAnyContent"
                icon="mdi:loading"
                spin
                :text="i18n.loading"
              />

              <EmptyState
                v-else-if="!streamFiles.length"
                icon="mdi:file-find-outline"
                :text="emptyText"
              />

              <template v-else>
                <DiffFileSection
                  v-for="file in visibleStreamFiles"
                  :key="file.path"
                  v-model:layout="layout"
                  v-model:show-line-numbers="showLineNumbers"
                  v-model:only-changes="onlyChanges"
                  v-model:wrap="wrap"
                  :i18n="i18n"
                  :file="file"
                  :scope="scopeOf(file)"
                  :context="contextOf(file)"
                  :diff-text="diffOf(file)"
                  :loading="loadingOf(file)"
                  :git-op-loading="gitOpLoading || false"
                  :project-path="projectPath"
                  :status="statusOf(file)"
                  :auto-load="autoLoadOf ? autoLoadOf(file) : undefined"
                  :read-only="readOnly || false"
                  :line-link="lineLinkOf ? lineLinkOf(file) : undefined"
                  :measurement="measureOf ? measureOf(file) : undefined"
                  :images-enabled="!!imageStateOf"
                  :image="imageStateOf ? imageStateOf(file, scopeOf(file)) : undefined"
                  @stage-toggle="(f: FileChange) => $emit('stageToggle', f)"
                  @discard="(f: FileChange) => $emit('discard', f)"
                  @hunk-action="(f: FileChange, action: DiffHunkAction, patch: string, partial: boolean) => $emit('hunkAction', f, action, patch, partial)"
                  @scope-change="(f: FileChange, staged: boolean) => $emit('scopeChange', f, staged)"
                  @expand-context="emit('expandContext', file)"
                  @retry="(f: FileChange) => $emit('retry', f)"
                  @image-load="(f: FileChange, scope: 'staged' | 'unstaged', force: boolean) => $emit('imageLoad', f, scope, force)"
                />
                <!-- 文件数分页：一次只挂前 N 个文件段，避免上百个文件同时建 DOM -->
                <LoadMoreButton
                  v-if="streamHasMore"
                  :i18n="i18n"
                  :visible="visibleStreamFiles.length"
                  :total="streamFiles.length"
                  @load-more="loadMoreFiles"
                />
              </template>
            </div>
          </div>
        </component>
      </component>
    </component>
  </Teleport>
</template>

<script setup lang="ts">
// gitPush 审阅流展示壳：不直接读 manager，不区分数据来源；每文件补丁与动作全部由宿主适配器提供。
import type { DiffHunkAction, DiffImageState, DiffStatus, FileChange } from "../../types"
import type { DiffLayout, DiffMeasure } from "../../utils"
import type { DiffLineLinkContext } from "../../utils/repoLinks"
import { Icon } from "@iconify/vue"
import { copyToClipboard } from "@/utils/domUtils"
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  watch,
} from "vue"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import DialogHeading from "@/components/DialogHeading.vue"
import Splitter from "@/components/Splitter.vue"
import SplitterPanel from "@/components/SplitterPanel.vue"
import { diffViewPrefs } from "../../composables/useDiffViewPrefs"
import { useCopyFeedback } from "../../composables/useCopyFeedback"
import { buildSectionedTreeRows } from "../../utils"
import DiffViewBar from "../common/DiffViewBar.vue"
import EmptyState from "../common/EmptyState.vue"
import LoadMoreButton from "../common/LoadMoreButton.vue"
import NoticeBar from "../common/NoticeBar.vue"
import DiffFileSection from "./DiffFileSection.vue"
import DiffStreamSidebar from "./DiffStreamSidebar.vue"
import DiffStreamToolbar from "./DiffStreamToolbar.vue"
import DiffReviewStreamHeader from "./DiffReviewStreamHeader.vue"

const props = defineProps<{
  i18n: Record<string, any>
  /** 嵌在宿主动窗体内（不再套自己的 Dialog / Teleport 遮罩） */
  embedded?: boolean
  /** 只读（提交历史）：文件段与侧栏隐藏全部写操作 */
  readOnly?: boolean
  /** 项目绝对路径（文件段据此拼所在目录） */
  projectPath: string
  /** 标题栏副标题（工作区 = 项目名；提交历史 = 提交短 hash） */
  subtitle: string
  subtitleTitle?: string
  /** 副标题可点击复制（提交历史传 true） */
  copySubtitle?: boolean
  counts: { total: number, staged?: number, unstaged?: number }
  /** 侧栏全部文件（按宿主排序） */
  files: FileChange[]
  /** 每文件增删统计；键由 statsKey 决定 */
  stats: Record<string, { add: number, del: number }>
  statsKey?: (file: FileChange) => string
  /** 当前文件段（含范围 / 上下文档位）的摘要；缺省时文件段自行从文本测量 */
  measureOf?: (file: FileChange) => DiffMeasure | undefined
  /** 适配器提供的图片预览状态；不传（提交只读 / 无此能力）时保持二进制提示 */
  imageStateOf?: (file: FileChange, scope: "staged" | "unstaged") => DiffImageState | undefined
  /** 打开时要定位到的文件（null = 不定位，停在该次打开的首个文件） */
  focusFile: FileChange | null
  gitOpLoading?: boolean
  /** 首屏整包取数中（没有内容时才显示整页 loading） */
  initialLoading?: boolean
  /** 顶部可见提示（带重试动作） */
  notice?: { text: string, actionText: string, onAction: () => void } | null
  emptyText: string
  diffOf: (file: FileChange) => string
  loadingOf: (file: FileChange) => boolean
  statusOf: (file: FileChange) => DiffStatus | undefined
  scopeOf: (file: FileChange) => "staged" | "unstaged"
  contextOf: (file: FileChange) => number
  autoLoadOf?: (file: FileChange) => boolean
  lineLinkOf?: (file: FileChange) => DiffLineLinkContext | null
}>()

const emit = defineEmits<{
  close: []
  stageFile: [path: string]
  unstageFile: [path: string]
  stageAll: []
  unstageAll: []
  stageToggle: [file: FileChange]
  discard: [file: FileChange]
  hunkAction: [file: FileChange, action: DiffHunkAction, patch: string, partial: boolean]
  scopeChange: [file: FileChange, staged: boolean]
  expandContext: [file: FileChange]
  retry: [file: FileChange]
  /** 当前实际挂载（分页后）的文件列表变化：工作区适配器只对这些文件触发逐文件回退取数 */
  visibleChange: [files: FileChange[]]
  /** 图片段进入可视 / 需要重试：由适配器决定缓存、版本与取数 */
  imageLoad: [file: FileChange, scope: "staged" | "unstaged", force: boolean]
}>()

/** 一次挂载的文件段数量 / 每次「加载更多」的步长 */
const STREAM_FILE_INITIAL = 20
const STREAM_FILE_STEP = 20

/** 整窗工具条持有的路径筛选词（侧栏树按它过滤） */
const filterQuery = ref("")
const sidebarRef = ref<InstanceType<typeof DiffStreamSidebar> | null>(null)

function expandAllInSidebar() {
  sidebarRef.value?.expandAll()
}

function collapseAllInSidebar() {
  sidebarRef.value?.collapseAll()
}

/** 独立窗体的左右分栏（嵌入模式只保留固定宽度侧栏，不提供可调分栏） */
const splitterProps = computed(() => (props.embedded ? {} : {
  layout: "horizontal" as const,
  gutterSize: 8,
  stateKey: "gitpush-review-stream-split",
  stateStorage: "local" as const,
}))
const leftPaneProps = computed(() => (props.embedded ? {} : { size: 32, minSize: 20, maxSize: 55 }))
const rightPaneProps = computed(() => (props.embedded ? {} : { size: 68, minSize: 45 }))

/** 副标题复制反馈（提交 hash；独立窗体与嵌入模式的标题栏共用同一交互） */
const { copied, notifyCopied } = useCopyFeedback()
async function copySubtitleText() {
  if (!props.copySubtitle) return
  if (await copyToClipboard(props.subtitleTitle || props.subtitle)) notifyCopied()
}

/** 视图偏好（模块级单例，重开弹窗保持上次选择） */
const prefs = diffViewPrefs()
const layout = computed<DiffLayout>({
  get: () => prefs.layout,
  set: (v) => { prefs.layout = v },
})
const showLineNumbers = computed<boolean>({
  get: () => prefs.showLineNumbers,
  set: (v) => { prefs.showLineNumbers = v },
})
const onlyChanges = computed<boolean>({
  get: () => prefs.onlyChanges,
  set: (v) => { prefs.onlyChanges = v },
})
const wrap = computed<boolean>({
  get: () => prefs.wrap,
  set: (v) => { prefs.wrap = v },
})

/** 当前所在文件（滚动联动侧栏高亮，也是 ←/→ 的基准） */
const activePath = ref("")
/** 已挂载的文件段数量（分页） */
const streamLimit = ref(STREAM_FILE_INITIAL)

const scrollEl = ref<HTMLElement | null>(null)

/**
 * 流的文件顺序 = 侧栏树的行顺序（已暂存区在前、目录分组与收纳顺序一致）。
 * 用空折叠集构建：侧栏折叠只影响索引，不影响右侧流的完整性。
 * 只读提交模式只有一个分区，所有文件在同一棵树里。
 */
const streamFiles = computed<FileChange[]>(() => {
  const sectioned = props.readOnly
    ? [{
      section: "unstaged" as const,
      name: "",
      files: props.files,
    }]
    : [
      {
        section: "staged" as const,
        name: "",
        files: props.files.filter((f) => f.staged),
      },
      {
        section: "unstaged" as const,
        name: "",
        files: props.files.filter((f) => !f.staged),
      },
    ]
  return buildSectionedTreeRows(sectioned, new Set())
    .filter((row) => row.type === "file")
    .map((row) => (row as { file: FileChange }).file)
})

const visibleStreamFiles = computed(() => streamFiles.value.slice(0, streamLimit.value))
const streamHasMore = computed(() => streamLimit.value < streamFiles.value.length)

/** 滚动联动与定位都按路径取下标，避免每次换当前文件都线性扫整张列表 */
const streamIndexByPath = computed(() => {
  const index = new Map<string, number>()
  for (let i = 0; i < streamFiles.value.length; i++) index.set(streamFiles.value[i].path, i)
  return index
})

/** 是否已有任何可渲染内容（决定首屏是否显示整页加载态） */
const hasAnyContent = computed(() => props.files.some((file) => !!props.diffOf(file)))

/** 当前文件在流中的下标（用于标题栏位置指示与 ←/→ 边界） */
const activeIndex = computed(() => streamIndexByPath.value.get(activePath.value) ?? -1)

/** 分页后实际挂载的列表变化：通知适配器继续补取可见文件的补丁 */
watch(visibleStreamFiles, (files) => emit("visibleChange", files), { immediate: true })

/**
 * 视图内滚动到指定文件：目标尚未挂载（超出分页）时先抬高上限再定位。
 * 侧栏点击、打开弹窗时的定位请求、←/→ 都走这里。
 * @returns 是否已找到并滚动到该文件段（false = 目标区段尚未渲染）
 */
async function gotoFile(file: FileChange, focusRetry = false): Promise<boolean> {
  if (!focusRetry) pendingFocusPath = ""
  const index = streamIndexByPath.value.get(file.path) ?? -1
  if (index < 0) return false
  activePath.value = file.path
  if (index >= streamLimit.value) {
    streamLimit.value = index + 1
    await nextTick()
  }
  const target = findSectionEl(file.path)
  if (!target) return false
  target.scrollIntoView({ block: "start" })
  return true
}

/** 按 data-path 精确查找文件段（路径含特殊字符，不做选择器拼接） */
function findSectionEl(path: string): HTMLElement | null {
  const container = scrollEl.value
  if (!container) return null
  for (const node of container.querySelectorAll<HTMLElement>("[data-path]")) {
    if (node.dataset.path === path) return node
  }
  return null
}

/** ←/→ 切换到相邻文件（越过可视区就滚过去） */
function stepFile(delta: number) {
  const list = streamFiles.value
  if (!list.length) return
  const current = activeIndex.value < 0 ? (delta > 0 ? -1 : list.length) : activeIndex.value
  const next = Math.min(list.length - 1, Math.max(0, current + delta))
  void gotoFile(list[next])
}

/** 滚动联动：以「顶部 40px 内最后一个已越过的文件段」为当前文件（侧栏高亮用） */
let scrollRaf = 0
function handleScroll() {
  if (scrollRaf) return
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0
    const container = scrollEl.value
    if (!container) return
    const containerTop = container.getBoundingClientRect().top
    let current = ""
    for (const node of container.querySelectorAll<HTMLElement>("[data-path]")) {
      if (node.getBoundingClientRect().top - containerTop <= 40) current = node.dataset.path ?? ""
      else break
    }
    if (current && current !== activePath.value) activePath.value = current
  })
}

/** 待定位的打开请求：内容尚未到达（初屏 loading 时区段根本没渲染）时保留到可定位为止 */
let pendingFocusPath = ""
/** 已完成定位的路径：同一路径后来换成新对象时不重复把用户拽回原位 */
let locatedFocusPath = ""

async function tryPendingFocus() {
  const path = pendingFocusPath
  if (!path) return
  const file = streamFiles.value.find((f) => f.path === path)
  if (!file) return
  const ok = await gotoFile(file, true)
  if (ok) {
    locatedFocusPath = path
    pendingFocusPath = ""
  }
}

/**
 * 打开时的定位请求。
 * 只在「目标路径变了」时才滚动：树刷新会把锚点文件换成新对象（同一路径），
 * 若按对象身份响应，用户刚滚到别处就会被拽回去。
 */
watch(
  () => props.focusFile,
  (file) => {
    if (!file) return
    if (file.path === pendingFocusPath || file.path === locatedFocusPath) return
    pendingFocusPath = file.path
    // immediate 回调发生在 setup 期，此时滚动容器还没挂载；延后到本轮渲染完成再定位。
    void nextTick(tryPendingFocus)
  },
  { immediate: true },
)

// 初屏 loading / 分页 / 补丁首次到达后，区段才真正渲染出来：此时把保留的定位请求补上
watch([() => props.initialLoading, visibleStreamFiles], () => {
  if (pendingFocusPath) void nextTick(tryPendingFocus)
})

/** 流的分页「加载更多」（模板中不直接给 ref 赋值） */
function loadMoreFiles() {
  streamLimit.value += STREAM_FILE_STEP
}

onMounted(() => {
  // 没有指定定位文件时，标题栏位置指示以第一个文件为基准（不滚动）
  if (!props.focusFile && streamFiles.value.length) activePath.value = streamFiles.value[0].path
  window.addEventListener("keydown", handleKeydown, true)
  if (pendingFocusPath) void nextTick(tryPendingFocus)
})

onUnmounted(() => {
  window.removeEventListener("keydown", handleKeydown, true)
  if (scrollRaf) cancelAnimationFrame(scrollRaf)
})

/** 布局快捷键（1 统一 / 2 并排 / 0 自适应） */
const LAYOUT_BY_KEY: Record<string, DiffLayout> = {
  1: "unified",
  2: "split",
  0: "auto",
}

/** 改动行游标（整个流内按 DOM 顺序计，-1 = 未定位） */
let changeCursor = -1
let cursorEl: HTMLElement | null = null

function resetChangeCursor() {
  cursorEl?.classList.remove("wt-dl-cursor")
  cursorEl = null
  changeCursor = -1
}

/** `]` / `[` 跳到下一处 / 上一处改动（跨文件段连续，落在当前已挂载的 DOM 上） */
function jumpChange(delta: number) {
  const container = scrollEl.value
  if (!container) return
  const rows = Array.from(container.querySelectorAll<HTMLElement>(".wt-diff-content [data-chg]"))
  if (!rows.length) return
  const next = changeCursor < 0
    ? (delta > 0 ? 0 : rows.length - 1)
    : Math.min(rows.length - 1, Math.max(0, changeCursor + delta))
  const atEdge = next === changeCursor
  changeCursor = next
  if (atEdge && cursorEl) return
  cursorEl?.classList.remove("wt-dl-cursor")
  cursorEl = rows[next]
  cursorEl.classList.add("wt-dl-cursor")
  cursorEl.scrollIntoView({ block: "center" })
}

/**
 * 非最上层弹窗不抢按键：多张卡片各自打开审阅流时，
 * 多个实例都会挂 window 捕获监听，首个注册者会把键全吞掉。
 * 共享 Dialog 未提供弹窗栈，按「谁的根节点在文档中最后出现」近似判定层级。
 */
function isTopmostDialog(): boolean {
  const masks = document.querySelectorAll(".si-dialog-mask")
  if (masks.length <= 1) return true
  const mine = scrollEl.value?.closest(".si-dialog-mask")
  return !mine || masks[masks.length - 1] === mine
}

/**
 * 事件目标是否为可编辑控件（输入框 / 多行文本 / contenteditable）。
 * 这类元素里的按键归它们自己：本弹窗的侧栏筛选框就在同一遮罩内，
 * 若在此处吞掉，输入 `1`/`2`/`0` 会顺手切布局、`←`/`→` 会顺手翻文件。
 */
function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el?.tagName) return false
  if (el.isContentEditable) return true
  const tag = el.tagName
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT"
}

/**
 * 事件目标是否落在分栏分隔条上（role=separator）。
 * 分隔条自己用方向键调整左右宽度，这里不能把 ←/→ 抢去翻文件。
 */
function isSeparatorTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return typeof el?.closest === "function" && !!el.closest("[role='separator']")
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === "Escape") {
    // 嵌在宿主动窗体里时，Esc 归宿主弹窗自己处理（同步关掉宿主），这里不消费
    if (props.embedded) return
    // 嵌套弹窗（提交修正 / 删除弹窗之上再开审阅流）都会在 window 上监听 Esc；
    // 只有最上层审阅流消费并关闭自己，否则一次 Esc 会把下面的宿主弹窗一起关掉。
    if (!isTopmostDialog()) return
    e.stopImmediatePropagation()
    e.preventDefault()
    emit("close")
    return
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return
  if (isEditableTarget(e.target) || isSeparatorTarget(e.target)) return
  if (!isTopmostDialog()) return
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    e.stopImmediatePropagation()
    stepFile(e.key === "ArrowLeft" ? -1 : 1)
    return
  }
  if (e.key === "]" || e.key === "[") {
    e.stopImmediatePropagation()
    jumpChange(e.key === "]" ? 1 : -1)
    return
  }
  const preset = LAYOUT_BY_KEY[e.key]
  if (preset) {
    e.stopImmediatePropagation()
    layout.value = preset
  }
}

// 布局切换会重建行 DOM（统一与并排结构不同），按下标定位的游标随之失效
watch(layout, resetChangeCursor)

/** Dialog 的 update:visible（点击遮罩等）只在外层独立弹窗模式转发关闭；嵌入模式没有 Dialog */
function handleDialogVisibleUpdate(visible: boolean) {
  if (!props.embedded && !visible) emit("close")
}
</script>

<style lang="scss">
@use "@/variables.scss" as *;
@use "../../styles/mixins" as *;
@use "../../styles/DiffStream.scss";
</style>
