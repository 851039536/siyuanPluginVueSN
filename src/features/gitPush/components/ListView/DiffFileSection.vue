<!--
  gitPush 审阅流中的单个文件段：sticky 文件头（状态 / 路径 / 增删统计 / 范围切换 / 行内操作）+ 着色 diff。
  文件头固定在滚动容器顶部，连续浏览多个文件时始终知道"当前在看哪个文件"。
-->
<template>
  <section
    class="wt-stream-file"
    :data-path="file.path"
  >
    <!-- sticky 文件头：点击折叠 / 展开本文件（整段可点，按钮区拦截冒泡） -->
    <header
      class="wt-stream-head"
      role="button"
      tabindex="0"
      :aria-expanded="!collapsed"
      :aria-label="`${collapsed ? i18n.diffFileExpand : i18n.diffFileCollapse} — ${file.path}`"
      @click="toggleCollapsed"
      @keydown.enter.prevent="toggleCollapsed"
      @keydown.space.prevent="toggleCollapsed"
    >
      <Icon
        icon="mdi:chevron-right"
        height="12"
        class="wt-stream-chev"
        :class="{ 'is-open': !collapsed }"
      />
      <!-- 文件状态图标（与文件列表同源：图标名与字符均来自 FILE_STATUS_META） -->
      <span
        class="wt-file-status"
        :class="`wt-s-${file.status}`"
        :title="fileStatusTitle(file, i18n)"
      >
        <IconWrapper
          v-if="isIconFileStatus(file)"
          :name="fileStatusIconKey(file)"
          :size="12"
        />
        <template v-else>
          {{ fileStatusIcon(file) }}
        </template>
      </span>
      <span
        class="wt-stream-path"
        :title="file.path"
      >{{ file.path }}</span>
      <!-- 重命名 / 复制的原路径 -->
      <span
        v-if="file.oldPath"
        class="wt-diff-old"
        :title="file.oldPath"
      >← {{ file.oldPath }}</span>
      <!-- 增删统计：着色来自 diff 实际行数（与标题行同源），不在变更集里时留空 -->
      <span
        v-if="stats.add || stats.del"
        class="wt-diff-stats"
      >
        <span class="wt-stat-add">+{{ stats.add }}</span>
        <span class="wt-stat-del">−{{ stats.del }}</span>
      </span>
      <!-- 内容尚未取数（大文件/变更集失败后的门槛文件）：明确「尚未加载」而非无差异 -->
      <span
        v-if="collapsed && !diffText"
        class="wt-diff-large-hint"
      >{{ i18n.diffLoadDiff }}</span>

      <span class="wt-stream-head-actions">
        <!-- 范围切换：仅「已暂存 + 工作区又改动」的文件存在两份差异 -->
        <template v-if="canSwitchScope">
          <Button
            v-for="opt in SCOPE_OPTIONS"
            :key="opt.value"
            :variant="scope === opt.value ? 'primary' : 'ghost'"
            text
            size="xsmall"
            :aria-pressed="scope === opt.value"
            :title="i18n.diffScope"
            @click.stop="setScope(opt.value)"
          >
            {{ i18n[opt.labelKey] }}
          </Button>
          <Divider
            class="wt-diff-header-sep"
            layout="vertical"
          />
        </template>
        <!-- 工作区写操作：提交历史审阅只读，整组隐藏（写入口不应存在，而不是禁用后仍可到达） -->
        <template v-if="!readOnly">
          <!-- 暂存 / 取消暂存 -->
          <Button
            variant="ghost"
            size="xsmall"
            dense
            :icon="file.staged ? 'minusBoxOutline' : 'plusBoxOutline'"
            :disabled="gitOpLoading"
            :title="file.staged ? i18n.unstageFile : i18n.stageFile"
            @click.stop="emit('stageToggle', file)"
          />
          <!-- 丢弃更改 -->
          <Button
            variant="ghost"
            size="xsmall"
            dense
            severity="danger"
            icon="undoVariant"
            :disabled="gitOpLoading"
            :title="discardTitle"
            @click.stop="emit('discard', file)"
          />
        </template>
        <!-- 复制本文件差异全文 -->
        <Button
          variant="ghost"
          size="xsmall"
          dense
          :icon="copiedWhat === 'diff' ? 'check' : 'contentCopy'"
          :disabled="!diffText"
          :title="copiedWhat === 'diff' ? i18n.copied : i18n.copyDiff"
          @click.stop="handleCopyDiff"
        />
        <!-- 复制文件路径 -->
        <Button
          variant="ghost"
          size="xsmall"
          dense
          :icon="copiedWhat === 'path' ? 'check' : 'linkVariant'"
          :title="copiedWhat === 'path' ? i18n.copied : i18n.copyPath"
          @click.stop="handleCopyPath"
        />
        <!-- 打开所在文件夹（目录语义：审阅完直接跳到编辑器 / 文件管理器） -->
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="folderOpen"
          :disabled="!projectPath"
          :title="i18n.diffOpenFolder"
          @click.stop="handleOpenFolder"
        />
      </span>
    </header>

    <!-- 正文：折叠时不渲染（大 diff 靠折叠整段省掉全部 DOM） -->
    <div
      v-if="!collapsed"
      class="wt-stream-body"
    >
      <!-- 加载中（仅未跟踪文件走单文件取数时出现，变更集命中的文件直接出内容） -->
      <div
        v-if="loading"
        class="wt-diff-content wt-diff-loading"
      >
        <Icon
          icon="mdi:loading"
          height="12"
          class="gp-spin"
        />
        <span>{{ i18n.loading }}</span>
      </div>
      <!-- 二进制 / 超限 / 失败：给可解释状态，不再只是空白内容区 -->
      <div
        v-else-if="effectiveStatus === 'binary' || effectiveStatus === 'tooLarge' || effectiveStatus === 'error'"
        class="wt-diff-notice"
        role="status"
      >
        <Icon
          icon="mdi:alert-circle-outline"
          height="12"
        />
        <span>{{ noticeText }}</span>
        <Button
          v-if="effectiveStatus === 'binary'"
          variant="ghost"
          size="xsmall"
          dense
          :disabled="!projectPath"
          @click.stop="handleOpenFolder"
        >
          {{ i18n.diffOpenFolder }}
        </Button>
        <Button
          v-else
          variant="ghost"
          size="xsmall"
          dense
          @click.stop="emit('retry', file)"
        >
          {{ i18n.diffRetry }}
        </Button>
      </div>
      <template v-else>
        <DiffLines
          v-model:layout="layout"
          v-model:show-line-numbers="showLineNumbers"
          v-model:only-changes="onlyChanges"
          v-model:wrap="wrap"
          :i18n="i18n"
          :lines="visibleLines"
          :show-bar="false"
          :gaps-expandable="canExpandGap"
          :line-selection="selectableLineIds"
          :selected-lines="lineSelected"
          :line-link="resolvedLineLink"
          @expand="emit('expandContext')"
          @toggle-line="toggleLine"
        >
          <!-- 按代码块 / 按行操作：入口挂在 hunk 行尾，避免每个文件再占一条工具栏 -->
          <template #hunk-actions="{ hunkIndex }">
            <span
              v-if="hunkActionable && typeof hunkIndex === 'number' && (lineSelectHunk === null || lineSelectHunk === hunkIndex)"
              class="wt-hunk-actions"
            >
              <!-- 行级选择模式：只对当前 hunk 生效，按钮改为「所选」语义 -->
              <template v-if="lineSelectHunk === hunkIndex">
                <Button
                  v-if="scope === 'staged'"
                  variant="ghost"
                  size="xsmall"
                  dense
                  icon="minusBoxOutline"
                  :disabled="gitOpLoading || selectedCount === 0"
                  :title="unstageSelectedTitle"
                  @click.stop="applySelected(hunkIndex, 'unstage')"
                />
                <template v-else>
                  <Button
                    variant="ghost"
                    size="xsmall"
                    dense
                    icon="plusBoxOutline"
                    :disabled="gitOpLoading || selectedCount === 0"
                    :title="stageSelectedTitle"
                    @click.stop="applySelected(hunkIndex, 'stage')"
                  />
                  <Button
                    variant="ghost"
                    size="xsmall"
                    dense
                    severity="danger"
                    icon="undoVariant"
                    :disabled="gitOpLoading || selectedCount === 0"
                    :title="discardSelectedTitle"
                    @click.stop="applySelected(hunkIndex, 'discard')"
                  />
                </template>
                <Button
                  variant="ghost"
                  size="xsmall"
                  dense
                  icon="close"
                  :title="i18n.hunkSelectCancel"
                  @click.stop="cancelLineSelect"
                />
              </template>
              <template v-else>
                <Button
                  v-if="scope === 'staged'"
                  variant="ghost"
                  size="xsmall"
                  dense
                  icon="minusBoxOutline"
                  :disabled="gitOpLoading"
                  :title="i18n.hunkUnstage"
                  @click.stop="handleHunkAction(hunkIndex, 'unstage')"
                />
                <template v-else>
                  <Button
                    variant="ghost"
                    size="xsmall"
                    dense
                    icon="plusBoxOutline"
                    :disabled="gitOpLoading"
                    :title="i18n.hunkStage"
                    @click.stop="handleHunkAction(hunkIndex, 'stage')"
                  />
                  <Button
                    variant="ghost"
                    size="xsmall"
                    dense
                    severity="danger"
                    icon="undoVariant"
                    :disabled="gitOpLoading"
                    :title="i18n.hunkDiscard"
                    @click.stop="handleHunkAction(hunkIndex, 'discard')"
                  />
                </template>
                <Button
                  variant="ghost"
                  size="xsmall"
                  dense
                  icon="checkboxMultipleOutline"
                  :disabled="gitOpLoading"
                  :title="i18n.hunkSelectLines"
                  @click.stop="startLineSelect(hunkIndex)"
                />
              </template>
            </span>
          </template>
        </DiffLines>
        <!-- 单文件行数上限：超长 diff 先渲染前 N 行，其余按需增量展开（避免一屏几千行卡住滚动） -->
        <div
          v-if="hiddenCount > 0"
          class="wt-stream-more"
        >
          <Button
            variant="ghost"
            size="xsmall"
            dense
            @click="lineCap += STREAM_LINE_STEP"
          >
            {{ i18n.reportDiffTruncated.replace("{0}", String(hiddenCount)) }}
          </Button>
        </div>
      </template>
    </div>
  </section>
</template>

<script setup lang="ts">
// gitPush 审阅流单文件段（自含折叠 / 范围切换 / 复制；行解析与渲染交给共享 DiffLines）
import type { DiffHunkAction, DiffImageState, DiffStatus, FileChange } from "../../types"
import type { DiffLayout, DiffMeasure, FilePatch } from "../../utils"
import type { DiffLineLinkContext } from "../../utils/repoLinks"
import { Icon } from "@iconify/vue"
import { showMessage } from "siyuan"
import {
  computed,
  onUnmounted,
  ref,
  watch,
} from "vue"
import Button from "@/components/Button.vue"
import Divider from "@/components/Divider.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import { copyToClipboard } from "@/utils/domUtils"
import { openFolderInExplorer } from "@/utils/electronDialog"
import { TimerRegistry } from "@/utils/timerRegistry"
import {
  detectBinaryDiff,
  fileStatusIcon,
  fileStatusIconKey,
  fileStatusTitle,
  filterOnlyChanges,
  isIconFileStatus,
  measureDiffText,
  nextDiffContext,
  parseDiffLines,
} from "../../utils"
import { buildHunkPatch, buildSelectedPatch } from "../../utils/hunkPatch"
import { parsePatch } from "../../utils/patchModel"
import DiffLines from "../common/DiffLines.vue"

const props = defineProps<{
  i18n: Record<string, any>
  /** 本段对应的变更文件 */
  file: FileChange
  /** 当前查看的差异范围（暂存区 / 工作区，由弹窗统一持有） */
  scope: "staged" | "unstaged"
  /** 本段已展开的上下文档位（0 = git 默认 3 行；>0 表示按该行数重取过） */
  context: number
  /** 该文件在当前范围下的 diff 文本（缺失且未加载时为空串） */
  diffText: string
  /** 单文件取数在途标记（未跟踪文件回退路径） */
  loading: boolean
  gitOpLoading: boolean
  /** 项目绝对路径（与 file.path 拼出该文件所在目录） */
  projectPath: string
  /** 单文件取数状态（变更集路径没有该字段，靠文本内容识别二进制） */
  status?: DiffStatus
  /** 是否允许自动取数（变更集失败后的超大/二进制文件为 false，等用户点击加载） */
  autoLoad?: boolean
  /** 只读（历史提交审阅）：隐藏暂存/丢弃/hunk/行选择 */
  readOnly?: boolean
  /** 行链接上下文覆盖；不传沿用工作区语义（无稳定版本，只给纯文本引用） */
  lineLink?: DiffLineLinkContext | null
  /** 适配器已按当前文本算好的摘要；缺省时本段自行测量（统计 / 阈值 / 二进制同一次扫描） */
  measurement?: DiffMeasure
  /** 是否启用图片预览（由适配器能力决定；插件侧当前没有该能力） */
  imagesEnabled?: boolean
  /** 当前版本下的图片状态（由适配器缓存与失效；插件侧不传） */
  image?: DiffImageState
}>()

const emit = defineEmits<{
  /** 暂存 / 取消暂存（父层按文件当前状态翻转） */
  stageToggle: [file: FileChange]
  discard: [file: FileChange]
  /** 切换差异范围（暂存区 / 工作区） */
  scopeChange: [file: FileChange, staged: boolean]
  /** 点击折叠条：请求该文件下一档上下文的 diff */
  expandContext: []
  /** 取数失败/超限后重试（force 重取该文件当前范围） */
  retry: [file: FileChange]
  /**
   * 按代码块操作：patch 已按当前展示的 diff 重建（含文件头与重算后的行号），
   * 父层直接交给 manager，不需要再解析。`partial` 表示只选了部分行。
   */
  hunkAction: [file: FileChange, action: DiffHunkAction, patch: string, partial: boolean]
  /** 图片段进入可视 / 需要重试：由适配器决定缓存、版本与取数（插件侧无图片能力时不触发） */
  imageLoad: [file: FileChange, scope: "staged" | "unstaged", force: boolean]
}>()

/** 视图偏好由弹窗统一持有，逐段透传（一条工具条控制所有文件段） */
const layout = defineModel<DiffLayout>("layout", { default: "auto" })
const showLineNumbers = defineModel<boolean>("showLineNumbers", { default: true })
const onlyChanges = defineModel<boolean>("onlyChanges", { default: false })
const wrap = defineModel<boolean>("wrap", { default: true })

/** 工作区 diff 没有可引用的稳定版本，只启用纯文本行引用；提交审阅由宿主传入 hash 上下文 */
const fallbackLineLink = computed<DiffLineLinkContext>(() => ({
  path: props.file.path,
  oldPath: props.file.oldPath,
}))
const resolvedLineLink = computed<DiffLineLinkContext>(() => props.lineLink ?? fallbackLineLink.value)

/** 本段折叠态（大文件默认折叠；用户手动切换后不再被自动折叠覆盖） */
const collapsed = ref(false)
const userToggledCollapse = ref(false)

function toggleCollapsed() {
  userToggledCollapse.value = true
  const opening = collapsed.value
  collapsed.value = !collapsed.value
  // 用户主动展开一个尚未自动加载的文件（超大/二进制门槛）：此时才发取数请求
  if (opening && !props.diffText && !props.loading) emit("retry", props.file)
}

/** 仅「已暂存 + 工作区又改动」的文件有两份差异可切；只读审阅不提供范围切换 */
const canSwitchScope = computed(() => !props.readOnly && !!(props.file.staged && props.file.unstaged))

/** 还有更大的上下文档位可请求时，折叠条才显示展开入口 */
const canExpandGap = computed(() => nextDiffContext(props.context) !== null)

const SCOPE_OPTIONS: { value: "staged" | "unstaged", labelKey: string }[] = [
  {
    value: "staged",
    labelKey: "staged",
  },
  {
    value: "unstaged",
    labelKey: "unstaged",
  },
]

/** 单段初始渲染行数 / 每次「展开更多」的步长 */
const STREAM_LINE_INITIAL = 200
const STREAM_LINE_STEP = 500
const lineCap = ref(STREAM_LINE_INITIAL)

/**
 * 词级高亮的启用阈值（原始 diff 行数）。
 * 逐行配对走字符级差分，长行上是 O(n²)，而审阅流一次会挂起多个文件段；
 * 超大补丁保留结构与增删配色、放弃行内染色，避免打开弹窗那一帧被行内对齐占满。
 */
const INLINE_DIFF_MAX_LINES = 3000

/** 大文件默认折叠阈值：超过后不建行数组、不渲染，用户点击文件头才加载 */
const STREAM_AUTO_COLLAPSE_LINES = 2000

/**
 * 同一次测量供统计、折叠阈值与二进制判定共用；适配器已按当前版本算好时直接使用，
 * 不再在文件段里扫第二遍全文。
 */
const localMeasure = computed<DiffMeasure | null>(() =>
  props.measurement ?? (props.diffText ? measureDiffText(props.diffText) : null),
)
const isHugeDiff = computed(() => (localMeasure.value?.lineCount ?? 0) > INLINE_DIFF_MAX_LINES)
const largeDiff = computed(() => (localMeasure.value?.lineCount ?? 0) > STREAM_AUTO_COLLAPSE_LINES)

// 变更集到达后才知道行数：大文件自动折叠；门槛文件（autoLoad=false）保持折叠等用户点击。
// 用户手动展开/折叠后不再覆盖其选择。
watch([largeDiff, () => props.autoLoad], ([large, autoLoad]) => {
  if (userToggledCollapse.value) return
  collapsed.value = large || autoLoad === false
}, { immediate: true })

/** 解析后的全量行（词级高亮只算当前可见窗口，展开更多时随 lineCap 扩大） */
const allLines = computed(() => parseDiffLines(props.diffText, {
  inlineDiff: !isHugeDiff.value,
  inlineDiffLimit: lineCap.value,
}))
/**
 * 「仅改动」必须在截断之前过滤：否则只显示「前 200 行里的改动」，
 * 而文件后半段的增删要一直点「展开更多」才会露出来。空结果回退全量（纯元数据变更不算无差异）。
 */
const filteredLines = computed(() => {
  if (!onlyChanges.value) return allLines.value
  const changed = filterOnlyChanges(allLines.value)
  return changed.length ? changed : allLines.value
})
/** 实际渲染的行（按上限截断） */
const visibleLines = computed(() => filteredLines.value.slice(0, lineCap.value))
/** 未渲染的行数（0 = 已全部展示） */
const hiddenCount = computed(() => Math.max(0, filteredLines.value.length - lineCap.value))
/** 增删统计：与阈值 / 二进制判定同一份测量，不再独立扫原文 */
const stats = computed(() => ({
  add: localMeasure.value?.add ?? 0,
  del: localMeasure.value?.del ?? 0,
}))

/**
 * 有效展示状态：取数层给出的 binary/tooLarge/error 优先；
 * 变更集路径没有状态字段，用文本内容识别二进制。
 */
const effectiveStatus = computed<DiffStatus>(() => {
  if (props.status === "tooLarge" || props.status === "error") return props.status
  const binary = localMeasure.value ? localMeasure.value.binary : detectBinaryDiff(props.diffText)
  if (props.status === "binary" || binary) return "binary"
  return props.status ?? "ok"
})

const noticeText = computed(() => {
  if (effectiveStatus.value === "binary") return props.i18n.diffBinaryNotice
  if (effectiveStatus.value === "tooLarge") return props.i18n.diffTooLargeNotice
  return props.i18n.diffLoadFailed
})

/**
 * 当前段的单文件补丁模型（按块操作的补丁源）。
 * 只在「恰好一个 diff 块」时启用：变更集按路径下发，正常就是一块；
 * 出现多块时按块序号定位容易错，宁可不开入口。
 *
 * 解析不放在渲染路径：未点击按块/按行操作前只做一次轻量的补丁形态判断，
 * 真正需要重建 patch 时才 `parsePatch`，避免与 `parseDiffLines` 对同一文本各解析一遍。
 */
let patchCacheText: string | null = null
let patchCache: FilePatch[] = []

function getFilePatch(): FilePatch | null {
  if (props.readOnly) return null
  if (patchCacheText !== props.diffText) {
    patchCacheText = props.diffText
    patchCache = parsePatch(props.diffText)
  }
  return patchCache.length === 1 ? patchCache[0] : null
}

/** 轻量判断是否可能是单文件、带 hunk 的文本补丁（不解析行） */
const singlePatchCandidate = computed(() => {
  if (props.readOnly || props.file.status === "untracked" || effectiveStatus.value !== "ok") return false
  const raw = props.diffText
  if (!raw) return false
  const first = raw.indexOf("diff --git ")
  if (first >= 0 && raw.indexOf("diff --git ", first + 1) >= 0) return false
  return raw.startsWith("@@") || raw.includes("\n@@")
})

/**
 * 是否提供按块操作入口：
 * - 未跟踪文件没有 index 侧补丁（`git diff` 走 --no-index 合成），apply 不成立；
 * - 二进制 / 超限 / 取数失败没有可应用的补丁；
 * - 已折叠时行还没建，插槽本来也不会渲染。
 */
const hunkActionable = computed(() =>
  singlePatchCandidate.value,
)

/** 按块操作：补丁在这里重建（父层不再持有 diff 文本），空补丁直接忽略 */
function handleHunkAction(hunkIndex: number, action: DiffHunkAction) {
  const filePatch = getFilePatch()
  if (!filePatch || filePatch.binary || !filePatch.hunks[hunkIndex]) return
  const patch = buildHunkPatch(filePatch, hunkIndex)
  if (!patch) return
  emit("hunkAction", props.file, action, patch, false)
}

// ── 行级选择 ──
//
// 选择状态按「当前 hunk」隔离：跨 hunk 勾选后再暂存，用户很难预期哪些行被带走；
// 一次只处理一个 hunk 的选择，语义与 git 的「按 hunk 应用」一致。

/** 正在行级选择的 hunk（null = 未进入行级选择） */
const lineSelectHunk = ref<number | null>(null)
/** 行级选择中已勾选的行 id（与 patchModel 的 PatchLine.id 同口径） */
const lineSelected = ref<ReadonlySet<number>>(new Set())

/** 当前 hunk 里允许勾选的行 id（只有 add / del 可选） */
const selectableLineIds = computed<ReadonlySet<number>>(() => {
  const hunkIndex = lineSelectHunk.value
  const patch = hunkIndex === null ? null : getFilePatch()
  if (hunkIndex === null || !patch) return new Set()
  const hunk = patch.hunks[hunkIndex]
  if (!hunk) return new Set()
  return new Set(
    hunk.lines
      .filter((line) => line.kind === "add" || line.kind === "del")
      .map((line) => line.id),
  )
})

const selectedCount = computed(() => lineSelected.value.size)

/** 选择模式的按钮标题带上已选行数，避免「以为全选了」的误操作 */
function selectedTitle(key: string): string {
  return String(props.i18n[key] ?? "").replace("{0}", String(selectedCount.value))
}
const stageSelectedTitle = computed(() => selectedTitle("hunkStageSelected"))
const unstageSelectedTitle = computed(() => selectedTitle("hunkUnstageSelected"))
const discardSelectedTitle = computed(() => selectedTitle("hunkDiscardSelected"))

function startLineSelect(hunkIndex: number) {
  const patch = getFilePatch()
  if (!patch || !patch.hunks[hunkIndex]) return
  lineSelectHunk.value = hunkIndex
  lineSelected.value = new Set()
}

function cancelLineSelect() {
  lineSelectHunk.value = null
  lineSelected.value = new Set()
}

function toggleLine(id: number) {
  const next = new Set(lineSelected.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  lineSelected.value = next
}

/** 用「选中行」重建补丁：未选中的 + 丢弃、未选中的 - 降为上下文（见 hunkPatch） */
function applySelected(hunkIndex: number, action: DiffHunkAction) {
  const patch = getFilePatch()
  if (!patch || lineSelected.value.size === 0) return
  const text = buildSelectedPatch(patch, lineSelected.value, new Set([hunkIndex]))
  if (!text) return
  emit("hunkAction", props.file, action, text, true)
}

// diff 内容 / 范围 / 文件变化后旧的行 id 全部失效：退出选择，避免拿过期 id 重建补丁
watch([() => props.diffText, () => props.scope, () => props.file.path], () => {
  if (lineSelectHunk.value !== null) cancelLineSelect()
})

/** 丢弃按钮提示：按暂存/未跟踪状态区分文案 */
const discardTitle = computed(() =>
  props.file.staged
    ? props.i18n.unstageDiscard
    : props.file.status === "untracked" ? props.i18n.discardUntracked : props.i18n.discardChanges,
)

/** 复制反馈保持时长 */
const COPY_FEEDBACK_MS = 2000

/**
 * 复制反馈（2 秒后自动复位）。
 * 定时器走 TimerRegistry（项目规范：计时器句柄集中托管，禁裸 setTimeout），
 * 卸载时统一清理 —— 否则 2 秒内被折叠/关闭会留下一个写向已卸载组件的回调。
 */
const copiedWhat = ref<"diff" | "path" | null>(null)
const copyTimers = new TimerRegistry()
let copyTimer: number | null = null

async function copyText(text: string, what: "diff" | "path") {
  const ok = await copyToClipboard(text)
  if (!ok) return
  copyTimers.clear(copyTimer)
  copiedWhat.value = what
  copyTimer = copyTimers.setTimeout(() => {
    copiedWhat.value = null
    copyTimer = null
  }, COPY_FEEDBACK_MS)
}

onUnmounted(() => {
  copyTimers.clearAll()
})

function handleCopyDiff() {
  if (!props.diffText) return
  void copyText(props.diffText, "diff")
}

function handleCopyPath() {
  void copyText(props.file.path, "path")
}

/**
 * 该文件所在目录的绝对路径（根级文件回退到项目根）。
 * 目录不存在时不给按钮兜底：`openFolderInExplorer` 自带存在性检查，失败由下方提示承接。
 */
function containingDir(): string {
  if (!props.projectPath) return ""
  const slash = props.file.path.lastIndexOf("/")
  return slash > 0 ? `${props.projectPath}/${props.file.path.slice(0, slash)}` : props.projectPath
}

/**
 * 打开所在文件夹（目录语义，不是用默认程序打开文件本身）。
 * 审阅完 diff 多半要跳去编辑器 / 文件管理器，按目录打开由系统统一承接；
 * 整目录被删（文件随之消失）时打开会失败，给一次性提示而不是静默无反应。
 */
function handleOpenFolder() {
  const dir = containingDir()
  if (!dir) return
  void openFolderInExplorer(dir).then((ok) => {
    if (!ok) showMessage(props.i18n.diffOpenFolderFailed, 3000, "error")
  })
}

/** 切换范围：只改变本段查看对象，不改文件暂存状态（父层更新范围映射后本段内容随之下发） */
function setScope(next: "staged" | "unstaged") {
  if (props.scope === next) return
  emit("scopeChange", props.file, next === "staged")
}
</script>
