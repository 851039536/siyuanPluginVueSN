<!--
  gitPush diff 共享渲染片段：图例 + 视图开关（统一 / 并排 / 自适应、行号、仅改动）+ 着色行。
  供工作区差异弹窗与提交内差异弹窗复用；宿主只负责弹窗外壳与数据下发，不关心行怎么摆。
-->
<template>
  <!-- 视图栏（审阅流把这条提到弹窗顶部全局共用，由 showBar=false 关闭单个文件上的重复条） -->
  <DiffViewBar
    v-if="showBar"
    v-model:layout="layout"
    v-model:show-line-numbers="showLineNumbers"
    v-model:only-changes="onlyChanges"
    v-model:wrap="wrap"
    :i18n="i18n"
  />

  <!-- 行链接工具栏：选中行号后出现；只读复制，不参与暂存 / 丢弃 -->
  <div
    v-if="hasLineLink && linkSelection && lineLinkSummary"
    class="wt-dl-link-bar"
    role="toolbar"
  >
    <span
      class="wt-dl-link-summary"
      :title="lineLinkUrl || lineLinkReference"
    >{{ lineLinkSummary }}</span>
    <span class="wt-dl-link-actions">
      <Button
        variant="ghost"
        size="xsmall"
        text
        @click="copyLineReference"
      >
        {{ copiedKey === "ref" ? i18n.diffLineLinkCopied : i18n.diffLineLinkCopyRef }}
      </Button>
      <Button
        v-if="lineLinkUrl"
        variant="ghost"
        size="xsmall"
        text
        :title="lineLinkUrl"
        @click="copyLinePermalink"
      >
        {{ copiedKey === "url" ? i18n.diffLineLinkCopied : i18n.diffLineLinkCopyUrl }}
      </Button>
      <span
        v-else
        class="wt-dl-link-hint"
      >{{ i18n.diffLineLinkNoPermalink }}</span>
      <Button
        variant="ghost"
        size="xsmall"
        dense
        icon="close"
        :title="i18n.diffLineLinkClear"
        @click="clearLinkSelection"
      />
    </span>
  </div>

  <!-- diff 内容区（空态 / 着色行） -->
  <div
    ref="contentEl"
    class="wt-diff-content"
    :class="{ 'is-nowrap': !wrap }"
  >
    <div
      v-if="!renderedLines.length"
      class="wt-diff-empty"
    >
      {{ i18n.diffEmpty }}
    </div>

    <!-- 并排视图：左右单元格按配对行对齐，hunk / meta / 折叠条跨整行 -->
    <template v-else-if="isSplit">
      <div
        v-for="(row, i) in splitRows"
        :key="i"
        class="wt-diff-row"
        :class="row.full ? `wt-diff-line wt-dl-${row.full.type}` : 'wt-dr-split'"
        :data-chg="isChangeRow(row) ? '1' : undefined"
      >
        <template v-if="row.full">
          <DiffGapRow
            v-if="row.full.type === 'gap'"
            :i18n="i18n"
            :count="row.full.gapCount ?? 0"
            :expandable="gapsExpandable"
            @expand="emit('expand')"
          />
          <template v-else>
            <!-- 跨整行的 hunk/meta：只留一列行号占位，符号列才能与左侧单元格对齐 -->
            <span
              v-if="showLineNumbers"
              class="wt-dl-no"
            ></span>
            <span class="wt-dl-text">
              <template v-if="row.full.segments">
                <span
                  v-for="(seg, j) in row.full.segments"
                  :key="j"
                  :class="{ 'wt-dl-seg-changed': seg.changed }"
                >{{ seg.text }}</span>
              </template>
              <template v-else>{{ row.full.text }}</template>
              <span
                v-if="row.full.type === 'hunk' && row.full.scope"
                class="wt-dl-scope"
                :title="row.full.scope"
              >{{ row.full.scope }}</span>
            </span>
            <!-- 宿主扩展点：hunk 行尾的操作按钮（如按块暂存）；未提供插槽时什么都不渲染 -->
            <slot
              v-if="row.full.type === 'hunk'"
              name="hunk-actions"
              :hunk-index="row.full.hunkIndex"
            />
          </template>
        </template>
        <template v-else>
          <!-- 左（旧文件）单元格 -->
          <div
            class="wt-ds-cell"
            :class="[cellClasses(row.left), { 'wt-dl-link-selected': isLinkSelected('old', row.left?.oldNo) }]"
          >
            <template v-if="showLineNumbers">
              <button
                  v-if="hasLineLink && row.left?.oldNo"
                  type="button"
                  tabindex="-1"
                  class="wt-dl-no wt-dl-no-link"
                :class="{ 'wt-dl-no--selected': isLinkSelected('old', row.left?.oldNo) }"
                :title="i18n.diffLineLinkPickHint"
                @click.stop="handleLineNumberClick('old', row.left?.oldNo, $event)"
              >{{ row.left?.oldNo }}</button>
              <span
                v-else
                class="wt-dl-no"
              >{{ row.left?.oldNo ?? "" }}</span>
            </template>
            <span
              v-if="lineSelection && row.left"
              class="wt-dl-check-col"
            >
              <input
                v-if="isLineSelectable(row.left)"
                type="checkbox"
                class="wt-dl-check"
                :checked="selectedLines.has(row.left.patchLineId!)"
                :aria-label="i18n.diffSelectLine"
                @click.stop
                @change="emit('toggleLine', row.left.patchLineId!)"
              >
            </span>
            <span
              v-if="row.left"
              class="wt-dl-text"
            >
              <template v-if="row.left.segments">
                <span
                  v-for="(seg, j) in row.left.segments"
                  :key="j"
                  :class="{ 'wt-dl-seg-changed': seg.changed }"
                >{{ seg.text }}</span>
              </template>
              <template v-else>{{ row.left.text }}</template>
              <span
                v-if="row.left.type === 'hunk' && row.left.scope"
                class="wt-dl-scope"
                :title="row.left.scope"
              >{{ row.left.scope }}</span>
            </span>
          </div>
          <!-- 右（新文件）单元格 -->
          <div
            class="wt-ds-cell"
            :class="[cellClasses(row.right), { 'wt-dl-link-selected': isLinkSelected('new', row.right?.newNo) }]"
          >
            <template v-if="showLineNumbers">
              <button
                  v-if="hasLineLink && row.right?.newNo"
                  type="button"
                  tabindex="-1"
                  class="wt-dl-no wt-dl-no-link"
                :class="{ 'wt-dl-no--selected': isLinkSelected('new', row.right?.newNo) }"
                :title="i18n.diffLineLinkPickHint"
                @click.stop="handleLineNumberClick('new', row.right?.newNo, $event)"
              >{{ row.right?.newNo }}</button>
              <span
                v-else
                class="wt-dl-no"
              >{{ row.right?.newNo ?? "" }}</span>
            </template>
            <span
              v-if="lineSelection && row.right"
              class="wt-dl-check-col"
            >
              <input
                v-if="isLineSelectable(row.right)"
                type="checkbox"
                class="wt-dl-check"
                :checked="selectedLines.has(row.right.patchLineId!)"
                :aria-label="i18n.diffSelectLine"
                @click.stop
                @change="emit('toggleLine', row.right.patchLineId!)"
              >
            </span>
            <span
              v-if="row.right"
              class="wt-dl-text"
            >
              <template v-if="row.right.segments">
                <span
                  v-for="(seg, j) in row.right.segments"
                  :key="j"
                  :class="{ 'wt-dl-seg-changed': seg.changed }"
                >{{ seg.text }}</span>
              </template>
              <template v-else>{{ row.right.text }}</template>
              <span
                v-if="row.right.type === 'hunk' && row.right.scope"
                class="wt-dl-scope"
                :title="row.right.scope"
              >{{ row.right.scope }}</span>
            </span>
          </div>
        </template>
      </div>
    </template>

    <!-- 统一视图：旧/新行号双列 + 符号列 + 文本 -->
    <template v-else>
      <div
          v-for="(line, i) in renderedLines"
          :key="i"
          class="wt-diff-line"
          :class="[`wt-dl-${line.type}`, { 'wt-dl-link-selected': isRowLinkSelected(line) }]"
          :data-chg="line.type === 'add' || line.type === 'del' ? '1' : undefined"
      >
        <!-- 折叠条：两个 hunk 之间被 git 省略的未变行数 -->
        <DiffGapRow
          v-if="line.type === 'gap'"
          :i18n="i18n"
          :count="line.gapCount ?? 0"
          :expandable="gapsExpandable"
          @expand="emit('expand')"
        />
        <template v-else>
            <!-- 旧/新文件行号双列（hunk/meta 行无行号，留空保持对齐） -->
            <template v-if="showLineNumbers">
              <button
                  v-if="hasLineLink && line.oldNo"
                  type="button"
                  tabindex="-1"
                  class="wt-dl-no wt-dl-no-link"
                :class="{ 'wt-dl-no--selected': isLinkSelected('old', line.oldNo) }"
                :title="i18n.diffLineLinkPickHint"
                @click.stop="handleLineNumberClick('old', line.oldNo, $event)"
              >{{ line.oldNo }}</button>
              <span
                v-else
                class="wt-dl-no"
              >{{ line.oldNo ?? "" }}</span>
              <button
                  v-if="hasLineLink && line.newNo"
                  type="button"
                  tabindex="-1"
                  class="wt-dl-no wt-dl-no-link"
                :class="{ 'wt-dl-no--selected': isLinkSelected('new', line.newNo) }"
                :title="i18n.diffLineLinkPickHint"
                @click.stop="handleLineNumberClick('new', line.newNo, $event)"
              >{{ line.newNo }}</button>
              <span
                v-else
                class="wt-dl-no"
              >{{ line.newNo ?? "" }}</span>
            </template>
          <!-- 行级选择：正文行统一留一列（勾选框只出现在 add/del 上），保证纵向对齐 -->
          <span
            v-if="lineSelection && isBodyLine(line)"
            class="wt-dl-check-col"
          >
            <input
              v-if="isLineSelectable(line)"
              type="checkbox"
              class="wt-dl-check"
              :checked="selectedLines.has(line.patchLineId!)"
              :aria-label="i18n.diffSelectLine"
              @click.stop
              @change="emit('toggleLine', line.patchLineId!)"
            >
          </span>
          <span class="wt-dl-text">
            <template v-if="line.segments">
              <span
                v-for="(seg, j) in line.segments"
                :key="j"
                :class="{ 'wt-dl-seg-changed': seg.changed }"
              >{{ seg.text }}</span>
            </template>
            <template v-else>{{ line.text }}</template>
            <span
              v-if="line.type === 'hunk' && line.scope"
              class="wt-dl-scope"
              :title="line.scope"
            >{{ line.scope }}</span>
          </span>
          <!-- 宿主扩展点：hunk 行尾的操作按钮（如按块暂存）；未提供插槽时什么都不渲染 -->
          <slot
            v-if="line.type === 'hunk'"
            name="hunk-actions"
            :hunk-index="line.hunkIndex"
          />
        </template>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
// gitPush diff 共享渲染片段（纯展示：视图开关 + 着色行，宿主负责 header 与容器布局）
import type { DiffLayout, DiffLine, DiffSplitRow } from "../../utils"
import type { DiffLineSelection, DiffLineSide } from "../../utils/diffLineSelection"
import type { DiffLineLinkContext } from "../../utils/repoLinks"
import {
  computed,
  onMounted,
  onUnmounted,
  ref,
  watch,
} from "vue"
import { filterOnlyChanges, isChangeLine, toSplitRows } from "../../utils"
import { clickDiffLineSelection, isDiffLineSelected } from "../../utils/diffLineSelection"
import { buildFileLineUrl, formatLineReference } from "../../utils/repoLinks"
import { useKeyedCopyFeedback } from "../../composables/useCopyFeedback"
import { copyToClipboard } from "@/utils/domUtils"
import Button from "@/components/Button.vue"
import DiffGapRow from "./DiffGapRow.vue"
import DiffViewBar from "./DiffViewBar.vue"

const props = withDefaults(defineProps<{
  i18n: Record<string, any>
  /** 已解析的 diff 行数组（由宿主经 parseDiffLines 产出） */
  lines: DiffLine[]
  /** 是否渲染顶部的图例 + 视图开关（审阅流多处并排时由宿主在弹窗顶部统一提供） */
  showBar?: boolean
  /** 折叠条是否可点击展开（宿主支持按更大上下文重取时开启） */
  gapsExpandable?: boolean
  /**
   * 行级选择的「可勾选集合」（`patchLineId` 集合；null/缺省 = 不启用行级选择）。
   * 传入后所有正文行都会留出一列勾选位，保证上下文行与增删行纵向对齐；
   * 只有真正的 add/del 行显示勾选框。
   */
  lineSelection?: ReadonlySet<number> | null
  /** 已勾选的行 id（与 lineSelection 配套） */
  selectedLines?: ReadonlySet<number>
  /**
   * 行链接上下文；缺省 = 不启用行号选择/复制。
   * 与上面的 lineSelection（行级暂存）相互独立，可同时存在。
   */
  lineLink?: DiffLineLinkContext | null
}>(), {
  showBar: true,
  gapsExpandable: false,
  lineSelection: null,
  selectedLines: () => new Set<number>(),
  lineLink: null,
})

const emit = defineEmits<{
  /** 点击折叠条：请求更大上下文的 diff（具体档位由宿主决定） */
  expand: []
  /** 勾选 / 取消勾选一行（行级暂存用） */
  toggleLine: [id: number]
}>()

/** 视图布局（自适应 = 按可用宽度在统一 / 并排之间切换） */
const layout = defineModel<DiffLayout>("layout", { default: "auto" })
/** 是否显示行号列 */
const showLineNumbers = defineModel<boolean>("showLineNumbers", { default: true })
/** 仅改动：隐去未变行与折叠条（过滤在宿主的分页之前完成，此处只做开关状态） */
const onlyChanges = defineModel<boolean>("onlyChanges", { default: false })
/** 自动换行（false = 保留原始单行 + 横向滚动） */
const wrap = defineModel<boolean>("wrap", { default: true })

// ── 行号链接：选一行 / Shift 选一段，复制 path:line 或仓库永久链接 ──
/** 当前行链接选区（与暂存勾选的 props.lineSelection 完全独立） */
const linkSelection = ref<DiffLineSelection | null>(null)
const { copiedKey, notifyCopied } = useKeyedCopyFeedback()
const hasLineLink = computed(() => !!props.lineLink?.path?.trim())

function linkPathFor(side: DiffLineSide): string {
  const ctx = props.lineLink
  if (!ctx) return ""
  return side === "old" ? (ctx.oldPath || ctx.path) : ctx.path
}

function linkRefFor(side: DiffLineSide): string | null {
  const ctx = props.lineLink
  const ref = side === "old" ? ctx?.oldRef : ctx?.newRef
  return ref?.trim() || null
}

const lineLinkReference = computed(() => {
  const selected = linkSelection.value
  if (!selected) return ""
  return formatLineReference(linkPathFor(selected.side), selected.start, selected.end)
})

const lineLinkUrl = computed(() => {
  const selected = linkSelection.value
  const target = props.lineLink?.target
  if (!selected || !target) return null
  const ref = linkRefFor(selected.side)
  if (!ref) return null
  return buildFileLineUrl({
    platform: target.platform,
    repoUrl: target.repoUrl,
    ref,
    path: linkPathFor(selected.side),
    startLine: selected.start,
    endLine: selected.end,
  })
})

/** 工具栏摘要：带上旧/新侧，避免同路径同范围在两个版本间看起来一样 */
const lineLinkSummary = computed(() => {
  const selected = linkSelection.value
  if (!lineLinkReference.value || !selected) return ""
  const labelKey = selected.side === "old" ? "diffLineLinkOldSide" : "diffLineLinkNewSide"
  const label = String(props.i18n[labelKey] ?? "")
  return label ? `${label} · ${lineLinkReference.value}` : lineLinkReference.value
})

function clearLinkSelection() {
  linkSelection.value = null
}

function handleLineNumberClick(
  side: DiffLineSide,
  line: number | undefined,
  event: MouseEvent,
) {
  if (!hasLineLink.value || line === undefined || line <= 0) return
  linkSelection.value = clickDiffLineSelection(linkSelection.value, side, line, event.shiftKey)
}

function isLinkSelected(side: DiffLineSide, line: number | undefined): boolean {
  if (line === undefined) return false
  return isDiffLineSelected(linkSelection.value, side, line)
}

function isRowLinkSelected(line: DiffLine): boolean {
  return isLinkSelected("old", line.oldNo) || isLinkSelected("new", line.newNo)
}

async function copyLineReference() {
  if (!lineLinkReference.value) return
  if (await copyToClipboard(lineLinkReference.value)) notifyCopied("ref")
}

async function copyLinePermalink() {
  if (!lineLinkUrl.value) return
  if (await copyToClipboard(lineLinkUrl.value)) notifyCopied("url")
}

// 行数组重载（切文件 / 增量加载 / 仅改动过滤）或行号隐藏时，旧选区不再对应可见行
watch(() => props.lines, clearLinkSelection)
watch(onlyChanges, clearLinkSelection)
watch(showLineNumbers, (visible) => {
  if (!visible) clearLinkSelection()
})
watch(() => props.lineLink, clearLinkSelection)

/**
 * 并排视图的最小可用宽度：每列低于约 440px 时代码折行严重，
 * 并排反而比统一视图更难读，此时自适应回退为统一。
 */
const SPLIT_MIN_WIDTH = 880
/**
 * 进出并排的阈值差（迟滞）。
 * 并排行数变化会改变内容区高度、进而让纵向滚动条出现或消失，宽度随之往复抖动——
 * 单一阈值会让布局在边界上反复翻转，故进入与退出的门槛错开。
 */
const SPLIT_HYSTERESIS = 48

/** diff 内容区根节点（尺寸探测用） */
const contentEl = ref<HTMLElement | null>(null)
/** 内容区可用宽度（自适应布局据此决定统一 / 并排） */
const availableWidth = ref(0)
let resizeObserver: ResizeObserver | null = null

onMounted(() => {
  const el = contentEl.value
  if (!el) return
  // 先同步读一次：挂载即定型，避免自适应布局在首帧先按 0 宽度渲染成统一视图再跳变
  availableWidth.value = el.clientWidth
  if (typeof ResizeObserver === "undefined") return
  resizeObserver = new ResizeObserver((entries) => {
    availableWidth.value = entries[0]?.contentRect.width ?? el.clientWidth
  })
  resizeObserver.observe(el)
})

onUnmounted(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
})

/** 自适应布局下的并排启用态（带迟滞，见 SPLIT_HYSTERESIS） */
const splitActive = ref(false)

watch(availableWidth, (width) => {
  if (splitActive.value) {
    if (width < SPLIT_MIN_WIDTH - SPLIT_HYSTERESIS) splitActive.value = false
  } else if (width >= SPLIT_MIN_WIDTH) {
    splitActive.value = true
  }
}, { immediate: true })

/** 是否走并排渲染（显式选择优先，auto 按可用宽度判定） */
const isSplit = computed(() =>
  layout.value === "split" || (layout.value === "auto" && splitActive.value),
)

/**
 * 参与渲染的行。宿主可能已按「仅改动」过滤过（工作区弹窗在分页前过滤以保证计数准确），
 * 这里再过滤一次是同口径的空操作；提交内弹窗直接把原始行传进来，由这里完成过滤。
 * 纯元数据变更（仅改文件模式 / 重命名）没有增删行，回退为全量，避免误报「无差异」。
 */
const renderedLines = computed(() => {
  if (!onlyChanges.value) return props.lines
  const changed = filterOnlyChanges(props.lines)
  return changed.length ? changed : props.lines
})

/** 并排行序列（统一行按 del/add 块配对重排） */
const splitRows = computed<DiffSplitRow[]>(() => toSplitRows(renderedLines.value))

/** 并排单元格的着色类（空位走 wt-ds-empty 的占位底色；hunk/meta/gap 永远跨整行，不进单元格） */
function cellClasses(line: DiffLine | undefined): Record<string, boolean> {
  return {
    "wt-ds-empty": !line,
    "wt-dl-ctx": line?.type === "ctx",
    "wt-dl-add": line?.type === "add",
    "wt-dl-del": line?.type === "del",
  }
}

/** 该行是否构成一次改动（改动跳转定位用，与统一视图的 data-chg 同口径） */
function isChangeRow(row: DiffSplitRow): boolean {
  return isChangeLine(row.left) || isChangeLine(row.right)
}

/** 正文行（ctx/add/del）：只有它们参与行级选择；hunk/meta/gap 不占勾选列 */
function isBodyLine(line: DiffLine | undefined): boolean {
  return !!line && line.patchLineId !== undefined
}

/** 是否给该行渲染勾选框：属于当前 hunk 的可勾选集合，且是真正的 add/del */
function isLineSelectable(line: DiffLine | undefined): boolean {
  if (!line || line.patchLineId === undefined) return false
  if (line.type !== "add" && line.type !== "del") return false
  return props.lineSelection?.has(line.patchLineId) === true
}
</script>

<style lang="scss">
@use "../../styles/DiffView.scss";
@use "../../styles/DiffLineLink.scss";
</style>
