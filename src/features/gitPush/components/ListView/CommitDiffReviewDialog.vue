<!--
  gitPush 提交改动审阅弹窗（只读）：
  复用改动审阅流（目录树 + 多文件连续流），数据源是一次提交的 `git show` 补丁。
  与工作区审阅共用壳，但没有任何暂存 / 丢弃 / hunk / 行选择入口。
-->
<template>
  <DiffReviewStream
    :i18n="i18n"
    :embedded="embedded"
    read-only
    :project-path="projectPath"
    :subtitle="shortHash"
    :subtitle-title="hash"
    copy-subtitle
    :counts="{ total: files.length }"
    :files="files"
    :stats="fileStats"
    :stats-key="statsKeyOf"
    :focus-file="focusFile ?? null"
    :initial-loading="changesetLoading && !hasAnyContent"
    :notice="changesetNotice"
    :empty-text="i18n.diffEmpty"
    :diff-of="diffOf"
    :loading-of="loadingOf"
    :status-of="statusOf"
    :scope-of="scopeOf"
    :context-of="contextOf"
    :auto-load-of="shouldAutoLoad"
    :line-link-of="lineLinkOf"
    @close="$emit('close')"
    @expand-context="expandContext"
    @retry="handleRetry"
    @visible-change="handleVisibleChange"
  />
</template>

<script setup lang="ts">
// gitPush 提交改动审阅流：整次提交补丁优先、超限 / 失败时按文件回退；只读、无自动刷新。
import type {
  DiffStatus,
  FileChange,
  GitProject,
} from "../../types"
import type { DiffLineLinkContext } from "../../utils/repoLinks"
import type { NumstatEntry } from "../../utils"
import {
  computed,
  inject,
  onMounted,
  ref,
  shallowRef,
  watch,
} from "vue"
import { CARD_SERVICES_KEY } from "../../types"
import {
  countRawDiffLines,
  diffCacheKey,
  nextDiffContext,
  resolveValidPath,
  shouldAutoLoadDiff,
} from "../../utils"
import { resolveProjectLineLinkTarget } from "../../utils/repoLinks"
import DiffReviewStream from "./DiffReviewStream.vue"

const props = defineProps<{
  i18n: Record<string, any>
  /** 所属项目（解析仓库路径 / 行链接目标用） */
  project: GitProject
  /** 目标提交 hash */
  hash: string
  /** 该提交涉及的文件（由 CommitFilesList 的 getCommitFiles 取得） */
  files: FileChange[]
  /** 从文件清单点进来的文件：打开后直接定位到它 */
  focusFile?: FileChange | null
  /** 嵌在宿主动窗体内（提交信息修正弹窗的页签）：不再另开一层 Dialog */
  embedded?: boolean
}>()

const emit = defineEmits<{
  close: []
}>()

const services = inject(CARD_SERVICES_KEY)!
const { manager } = services

const projectPath = computed(() => resolveValidPath(props.project))
const shortHash = computed(() => props.hash.slice(0, 7))

/** 本弹窗内提交不可变：默认档整包补丁 + 展开档 / 回退路径的单文件补丁分别缓存 */
const changeset = shallowRef<Record<string, string>>({})
const changesetLoading = ref(true)
const changesetFailed = ref(false)
const EMPTY_OVERVIEW: Record<string, NumstatEntry> = {}
const overview = shallowRef<Record<string, NumstatEntry>>(EMPTY_OVERVIEW)
const overviewLoaded = ref(false)
const overviewStarted = ref(false)

/** 展开过上下文的文件（path → 上下文行数），缺省 = git 默认 3 行 */
const contextByPath = ref<Record<string, number>>({})

/** 单文件补丁缓存（`u::path[@context]` → 文本），以及它的加载 / 状态表 */
const diffs = shallowRef<Record<string, string>>({})
const diffLoading = ref<Record<string, boolean>>({})
const diffStatus = ref<Record<string, DiffStatus>>({})
/** 同一键的请求序号：只应用最后一次（强制重试与首轮并发时防旧响应回写） */
const loadSeq = new Map<string, number>()

/** 当前挂载（分页后）的文件：只为可见文件触发逐文件回退 */
const visibleFiles = ref<FileChange[]>([])

function keyOf(file: FileChange, context: number): string {
  return diffCacheKey(file.path, false, context)
}

function contextOf(file: FileChange): number {
  return contextByPath.value[file.path] ?? 0
}

/** 提交只有单一范围；`readOnly` 会隐藏范围切换与全部写操作 */
function scopeOf(_file: FileChange): "staged" | "unstaged" {
  return "unstaged"
}

function diffOf(file: FileChange): string {
  const context = contextOf(file)
  const key = keyOf(file, context)
  if (context > 0) {
    const expanded = diffs.value[key]
    if (expanded) return expanded
    // 展开档还未回来 / 失败：先保留默认档内容，不要整段空白
    return changeset.value[file.path] ?? ""
  }
  if (file.path in changeset.value) return changeset.value[file.path]
  return diffs.value[keyOf(file, 0)] ?? ""
}

function loadingOf(file: FileChange): boolean {
  const context = contextOf(file)
  const key = keyOf(file, context)
  if (context > 0) {
    if (key in diffs.value) return !!diffLoading.value[key]
    return !(file.path in changeset.value)
  }
  if (file.path in changeset.value) return false
  if (!(key in diffs.value)) return true
  return !!diffLoading.value[key]
}

function statusOf(file: FileChange): DiffStatus | undefined {
  return diffStatus.value[keyOf(file, contextOf(file))]
}

function statsKeyOf(file: FileChange): string {
  return file.path
}

/** 侧栏每文件增删统计：默认档补丁（整包优先，回退时用已取到的单文件补丁） */
const fileStats = computed<Record<string, { add: number, del: number }>>(() => {
  const out: Record<string, { add: number, del: number }> = {}
  for (const [path, raw] of Object.entries(changeset.value)) {
    out[path] = countRawDiffLines(raw)
  }
  for (const file of props.files) {
    if (file.path in out) continue
    const raw = diffs.value[keyOf(file, 0)]
    if (raw) out[file.path] = countRawDiffLines(raw)
  }
  return out
})

const hasAnyContent = computed(() =>
  Object.keys(changeset.value).length > 0 || Object.keys(diffs.value).length > 0,
)

const changesetNotice = computed(() => changesetFailed.value
  ? {
    text: props.i18n.diffChangesetUnavailable,
    actionText: props.i18n.diffRetry,
    onAction: () => { void loadChangeset() },
  }
  : null)

function shouldAutoLoad(file: FileChange): boolean {
  if (!changesetFailed.value) return true
  if (!overviewLoaded.value) return false
  return shouldAutoLoadDiff(overview.value[file.path])
}

/**
 * 行链接上下文：新侧指向本提交，旧侧需要父提交（当前旧侧为空，只给纯引用）。
 * 重命名取旧文件名供展示，路径仍取新侧路径。
 */
function lineLinkOf(file: FileChange): DiffLineLinkContext {
  return {
    path: file.path,
    oldPath: file.oldPath,
    newRef: props.hash,
    oldRef: null,
    target: resolveProjectLineLinkTarget(props.project),
  }
}

async function loadOverview() {
  if (overviewStarted.value) return
  overviewStarted.value = true
  try {
    const result = await manager.getCommitChangesetOverview(projectPath.value, props.hash).catch(() => null)
    overview.value = result ?? EMPTY_OVERVIEW
  } finally {
    overviewLoaded.value = true
  }
}

/** 整包补丁取数（一次 git show）；失败 / 超限则按文件逐个回退 */
async function loadChangeset() {
  const path = projectPath.value
  if (!path) {
    changesetLoading.value = false
    changesetFailed.value = true
    return
  }
  changesetLoading.value = true
  changesetFailed.value = false
  try {
    const map = await manager.getCommitChangesetDiff(path, props.hash)
    if (map === null) {
      changesetFailed.value = true
      void loadOverview()
      return
    }
    changeset.value = map
  } catch {
    changesetFailed.value = true
    void loadOverview()
  } finally {
    changesetLoading.value = false
  }
}

async function loadFile(file: FileChange, context: number, force = false) {
  const path = projectPath.value
  if (!path) return
  const key = keyOf(file, context)
  if (!force) {
    if (key in diffs.value || diffLoading.value[key]) return
  } else {
    const nextDiffs = { ...diffs.value }
    delete nextDiffs[key]
    diffs.value = nextDiffs
  }
  const seq = (loadSeq.get(key) ?? 0) + 1
  loadSeq.set(key, seq)
  diffLoading.value = { ...diffLoading.value, [key]: true }
  try {
    const result = await manager.getCommitFilePatchResult(path, props.hash, file.path, context, file.oldPath ?? "")
    if (loadSeq.get(key) !== seq) return
    diffs.value = { ...diffs.value, [key]: result.text }
    diffStatus.value = { ...diffStatus.value, [key]: result.status }
  } catch {
    if (loadSeq.get(key) !== seq) return
    diffs.value = { ...diffs.value, [key]: "" }
    diffStatus.value = { ...diffStatus.value, [key]: "error" }
  } finally {
    if (loadSeq.get(key) === seq) {
      diffLoading.value = { ...diffLoading.value, [key]: false }
    }
  }
}

function expandContext(file: FileChange) {
  const next = nextDiffContext(contextOf(file))
  if (next === null) return
  contextByPath.value = {
    ...contextByPath.value,
    [file.path]: next,
  }
  void loadFile(file, next)
}

function handleRetry(file: FileChange) {
  void loadFile(file, contextOf(file), true)
}

function handleVisibleChange(files: FileChange[]) {
  visibleFiles.value = files
}

/** 只对当前挂载的文件补取缺失补丁（整包缺失、展开档、重命名回退等） */
function ensureMissingDiffs() {
  for (const file of visibleFiles.value) {
    const context = contextOf(file)
    const key = keyOf(file, context)
    if (context > 0) {
      if (key in diffs.value || diffLoading.value[key]) continue
      void loadFile(file, context)
      continue
    }
    if (changesetLoading.value) continue
    if (file.path in changeset.value) continue
    if (!shouldAutoLoad(file)) continue
    if (key in diffs.value || diffLoading.value[key]) continue
    void loadFile(file, context)
  }
}

watch(
  [visibleFiles, changeset, contextByPath, changesetLoading, overview],
  ensureMissingDiffs,
)

onMounted(() => {
  void loadChangeset()
})
</script>
