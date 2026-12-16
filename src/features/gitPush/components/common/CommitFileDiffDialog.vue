<!-- gitPush 提交内文件 diff 弹窗：着色展示某提交对单个文件的修改（词级高亮 + 文件上下导航） -->
<template>
  <Teleport to="body">
    <div
      class="gp-mask cdf-overlay"
      @click.self="emit('close')"
    >
      <div class="cdf-dialog">
        <!-- 头部：文件路径 + 增删统计 + 导航/关闭 -->
        <div class="wt-diff-header">
          <div class="wt-diff-title-row">
            <Icon
              icon="mdi:file-compare"
              height="12"
            />
            <span
              class="wt-diff-title"
              :title="file.path"
            >{{ file.path }}</span>
            <!-- 重命名/复制旧路径 -->
            <span
              v-if="file.oldPath"
              class="cdf-old"
              :title="file.oldPath"
            >← {{ file.oldPath }}</span>
            <!-- 提交 hash 徽章（完整 hash 截断展示，悬停看全值，点击复制） -->
            <span
              class="cdf-hash-badge"
              role="button"
              tabindex="0"
              :title="`${hash}\n${i18n.copyHash}`"
              :aria-label="i18n.copyHash"
              @click="copyHash"
              @keydown.enter.prevent="copyHash"
              @keydown.space.prevent="copyHash"
            >{{ copied ? "✓" : hash.slice(0, 7) }}</span>
            <!-- 增/删行数统计 -->
            <span
              v-if="stats.add || stats.del"
              class="wt-diff-stats"
            >
              <span class="wt-stat-add">+{{ stats.add }}</span>
              <span class="wt-stat-del">−{{ stats.del }}</span>
            </span>
          </div>
          <div class="wt-diff-header-actions">
            <!-- 上一个文件 -->
            <button
              class="vp-btn vp-btn--ghost vp-btn--sm"
              :disabled="fileIndex <= 0"
              :title="i18n.prevFile"
              @click="navigate(-1)"
            >
              <Icon
                icon="mdi:chevron-left"
                height="12"
              />
            </button>
            <!-- 文件位置指示（如 3 / 12） -->
            <span class="wt-diff-pos">{{ fileIndex + 1 }} / {{ files.length }}</span>
            <!-- 下一个文件 -->
            <button
              class="vp-btn vp-btn--ghost vp-btn--sm"
              :disabled="fileIndex >= files.length - 1"
              :title="i18n.nextFile"
              @click="navigate(1)"
            >
              <Icon
                icon="mdi:chevron-right"
                height="12"
              />
            </button>
            <span class="wt-diff-header-sep" />
            <!-- 关闭 -->
            <button
              class="vp-btn vp-btn--ghost vp-btn--sm"
              :title="i18n.close"
              @click="emit('close')"
            >
              <Icon
                icon="mdi:close"
                height="12"
              />
            </button>
          </div>
        </div>

        <!-- 正文面板（与工作区文件窗同制式：描边圆角 + 8px 外边距） -->
        <div class="cdf-body">
          <!-- 加载中（异步 git show 期间，图例暂不展示） -->
          <div
            v-if="loading"
            class="wt-diff-content cdf-loading"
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
            class="wt-diff-content wt-diff-notice"
            role="status"
          >
            <Icon
              icon="mdi:alert-circle-outline"
              height="12"
            />
            <span>{{ noticeText }}</span>
            <Button
              v-if="effectiveStatus !== 'binary'"
              variant="ghost"
              size="xsmall"
              dense
              @click="load"
            >
              {{ i18n.diffRetry }}
            </Button>
          </div>

          <!-- 图例 + 着色行（复用共享 DiffLines 片段；本地分页 1500 行，大补丁经「加载更多」增量渲染，
               与 WorkingTreeDiffDialog / FileDetailModal 同口径——全量建 DOM 会让大 diff 打开即卡死） -->
          <template v-else>
            <DiffLines
              v-model:layout="layout"
              v-model:show-line-numbers="showLineNumbers"
              v-model:only-changes="onlyChanges"
              v-model:wrap="wrap"
              :i18n="i18n"
              :lines="visibleLines"
              :line-link="lineLink"
            />
            <!-- 剩余行增量渲染（仅 diff 正文分页；标题 +N/−N 统计仍按全量计算） -->
            <LoadMoreButton
              v-if="hasMoreLines"
              :i18n="i18n"
              :visible="visibleLines.length"
              :total="lines.length"
              @load-more="loadMoreLines"
            />
          </template>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
// gitPush 提交内文件 diff 弹窗（自包含：按 hash+file 拉取补丁并着色展示，复用共享 DiffLines 片段）
import type {
  DiffStatus,
  FileChange,
  GitProject,
} from "../../types"
import type { DiffLineLinkContext } from "../../utils/repoLinks"
import { Icon } from "@iconify/vue"
import {
  computed,
  inject,
  onMounted,
  onUnmounted,
  ref,
  watch,
} from "vue"
import Button from "@/components/Button.vue"
import { diffViewPrefs } from "../../composables/useDiffViewPrefs"
import { copyToClipboard } from "@/utils/domUtils"
import { useCopyFeedback } from "../../composables/useCopyFeedback"
import { usePagedList } from "../../composables/usePagedList"
import { CARD_SERVICES_KEY } from "../../types"
import {
  countRawDiffLines,
  detectBinaryDiff,
  parseDiffLines,
  resolveValidPath,
} from "../../utils"
import { resolveProjectLineLinkTarget } from "../../utils/repoLinks"
import DiffLines from "./DiffLines.vue"
import LoadMoreButton from "./LoadMoreButton.vue"

const props = defineProps<{
  i18n: Record<string, any>
  /** 所属项目（diff 路径解析用） */
  project: GitProject
  /** 目标提交 hash（短 hash 可被 git 解析） */
  hash: string
  /** 当前查看的文件 */
  file: FileChange
  /** 提交涉及的完整文件列表（用于上一个/下一个导航） */
  files: FileChange[]
}>()

const emit = defineEmits<{
  close: []
  navigate: [file: FileChange]
}>()

const services = inject(CARD_SERVICES_KEY)!
const { manager } = services

// 视图偏好（与审阅流共用；弹窗重开后保持上次布局/换行选择）
const prefs = diffViewPrefs()
const layout = computed({
  get: () => prefs.layout,
  set: (v) => { prefs.layout = v },
})
const showLineNumbers = computed({
  get: () => prefs.showLineNumbers,
  set: (v) => { prefs.showLineNumbers = v },
})
const onlyChanges = computed({
  get: () => prefs.onlyChanges,
  set: (v) => { prefs.onlyChanges = v },
})
const wrap = computed({
  get: () => prefs.wrap,
  set: (v) => { prefs.wrap = v },
})

/** hash 徽章复制反馈（2s 对勾；定时器清理由 composable 承担） */
const {
  copied,
  notifyCopied,
} = useCopyFeedback()

/** 点击 hash 徽章复制完整哈希（git 定位/分享用；徽章内截断展示，完整值经 title 悬停可查） */
async function copyHash() {
  const ok = await copyToClipboard(props.hash)
  if (ok) notifyCopied()
}

/** 原始 diff 文本（按文件加载） */
const diffText = ref("")
const loading = ref(true)
const status = ref<DiffStatus>("ok")

/** 将 diff 文本解析为带类型/行号/词级分段的行数组（词级对齐只算首屏可见页） */
const lines = computed(() => parseDiffLines(diffText.value, {
  inlineDiffLimit: DIFF_PAGE_SIZE,
}))

// ── diff 正文本地分页：解析全量（供标题统计与截断计数）、只分页渲染（与 WorkingTreeDiffDialog 同口径），
//    切换文件时 lines 换新数组 → usePagedList 内置重置回首页
/** diff 正文每页行数 */
const DIFF_PAGE_SIZE = 1500
const {
  paged: visibleLines,
  hasMore: hasMoreLines,
  loadMore: loadMoreLines,
} = usePagedList(lines, DIFF_PAGE_SIZE)

/** 增/删行数统计（标题行展示；直接扫原文行首，不复用行数组） */
const stats = computed(() => countRawDiffLines(diffText.value))

/** 行链接上下文：新侧指向本提交；旧侧需要父提交，暂时只提供纯引用 */
const lineLink = computed<DiffLineLinkContext>(() => ({
  path: props.file.path,
  oldPath: props.file.oldPath,
  newRef: props.hash,
  oldRef: null,
  target: resolveProjectLineLinkTarget(props.project),
}))

/** 有效状态：取数层状态优先，变更集/补丁文本里的二进制标记兜底 */
const effectiveStatus = computed<DiffStatus>(() => {
  if (status.value === "tooLarge" || status.value === "error") return status.value
  if (status.value === "binary" || detectBinaryDiff(diffText.value)) return "binary"
  return status.value
})

const noticeText = computed(() => {
  if (effectiveStatus.value === "binary") return props.i18n.diffBinaryNotice
  if (effectiveStatus.value === "tooLarge") return props.i18n.diffTooLargeNotice
  return props.i18n.diffLoadFailed
})

/** 当前文件在列表中的下标（路径匹配；单个提交内路径唯一） */
const fileIndex = computed(() => props.files.findIndex((f) => f.path === props.file.path))

function navigate(delta: number) {
  const target = props.files[fileIndex.value + delta]
  if (target) emit("navigate", target)
}

/** 拉取该提交对当前文件的补丁 */
async function load() {
  loading.value = true
  try {
    const path = resolveValidPath(props.project)
    if (!path) {
      diffText.value = ""
      status.value = "error"
      return
    }
    const result = await manager.getCommitFilePatchResult(path, props.hash, props.file.path)
    diffText.value = result.text
    status.value = result.status
  } catch {
    diffText.value = ""
    status.value = "error"
  } finally {
    loading.value = false
  }
}

// 上下文件切换时重新加载（组件保持挂载，watch 替代重建）
watch(() => props.file.path, () => {
  void load()
})

// Esc 关闭 / ← → 切换文件（组件仅在打开时挂载，onMounted/onUnmounted 即等价于开关监听）
// 捕获阶段拦截并阻止继续派发，避免按键穿透触发下层弹窗（如提交文件/修正信息弹窗）的 Esc 监听
function handleKeydown(e: KeyboardEvent) {
  const handled = e.key === "Escape" || e.key === "ArrowLeft" || e.key === "ArrowRight"
  if (!handled) return
  e.stopImmediatePropagation()
  if (e.key === "Escape") emit("close")
  else if (e.key === "ArrowLeft") navigate(-1)
  else if (e.key === "ArrowRight") navigate(1)
}
onMounted(() => {
  window.addEventListener("keydown", handleKeydown, true)
  void load()
})
onUnmounted(() => {
  window.removeEventListener("keydown", handleKeydown, true)
})
</script>

<style lang="scss">
@use "../../styles/CommitFileDiffDialog.scss";
</style>
