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
    :stats="fileMeasures"
    :stats-key="statsKeyOf"
    :measure-of="measureOf"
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
import type { DiffMeasure, NumstatEntry } from "../../utils"
import {
  computed,
  inject,
  ref,
  shallowRef,
  watch,
} from "vue"
import { CARD_SERVICES_KEY } from "../../types"
import {
  diffCacheKey,
  measureDiffText,
  nextDiffContext,
  planMissingDiffRequests,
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

/** 目标（项目路径 + hash）代次：切换目标后旧变化集 / 概览 / 单文件响应全部作废 */
let targetGeneration = 0
let loadedTarget = ""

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
let changesetSeq = 0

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

/** 整包补丁摘要：提交不可变，同一份变化集只扫一次 */
const changesetMeasures = computed<Record<string, DiffMeasure>>(() => {
  const out: Record<string, DiffMeasure> = {}
  for (const [path, raw] of Object.entries(changeset.value)) {
    out[path] = measureDiffText(raw)
  }
  return out
})

/** 整包缺失时补进来的单文件默认档摘要（不随展开档新增而重扫整包） */
const fallbackMeasures = computed<Record<string, DiffMeasure>>(() => {
  const out: Record<string, DiffMeasure> = {}
  for (const file of props.files) {
    if (file.path in changesetMeasures.value) continue
    const raw = diffs.value[keyOf(file, 0)]
    if (raw) out[file.path] = measureDiffText(raw)
  }
  return out
})

/** 侧栏与文件段共用的默认档摘要 */
const fileMeasures = computed<Record<string, DiffMeasure>>(() => ({
  ...fallbackMeasures.value,
  ...changesetMeasures.value,
}))

/** 展开档按实际文本测量（默认档摘要不能代表更大的上下文，阈值判定必须用当前展示文本） */
const contextMeasures = computed<Record<string, DiffMeasure>>(() => {
  const out: Record<string, DiffMeasure> = {}
  for (const [key, raw] of Object.entries(diffs.value)) {
    if (/@\d+$/.test(key)) out[key] = measureDiffText(raw)
  }
  return out
})

function measureOf(file: FileChange): DiffMeasure | undefined {
  const context = contextOf(file)
  if (context > 0) {
    const measure = contextMeasures.value[keyOf(file, context)]
    if (measure) return measure
  }
  return fileMeasures.value[file.path]
}

const hasAnyContent = computed(() =>
  Object.keys(changeset.value).length > 0 || Object.keys(diffs.value).length > 0,
)

const changesetNotice = computed(() => changesetFailed.value
  ? {
    text: props.i18n.diffChangesetUnavailable,
    actionText: props.i18n.diffRetry,
    onAction: () => { void loadChangeset(targetGeneration) },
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

async function loadOverview(gen: number) {
  if (overviewStarted.value) return
  overviewStarted.value = true
  const path = projectPath.value
  const hash = props.hash
  try {
    const result = await manager.getCommitChangesetOverview(path, hash).catch(() => null)
    if (gen !== targetGeneration) return
    overview.value = result ?? EMPTY_OVERVIEW
  } finally {
    if (gen === targetGeneration) overviewLoaded.value = true
  }
}

/** 整包补丁取数（一次 git show）；失败 / 超限则按文件逐个回退 */
async function loadChangeset(gen: number) {
  const seq = ++changesetSeq
  const path = projectPath.value
  const hash = props.hash
  if (!path) {
    if (gen === targetGeneration && seq === changesetSeq) {
      changesetLoading.value = false
      changesetFailed.value = true
    }
    return
  }
  changesetLoading.value = true
  changesetFailed.value = false
  try {
    const map = await manager.getCommitChangesetDiff(path, hash)
    if (gen !== targetGeneration || seq !== changesetSeq) return
    if (map === null) {
      changesetFailed.value = true
      void loadOverview(gen)
      return
    }
    changeset.value = map
  } catch {
    if (gen !== targetGeneration || seq !== changesetSeq) return
    changesetFailed.value = true
    void loadOverview(gen)
  } finally {
    if (gen === targetGeneration && seq === changesetSeq) changesetLoading.value = false
  }
}

async function loadFile(file: FileChange, context: number, force = false) {
  const gen = targetGeneration
  const path = projectPath.value
  const hash = props.hash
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
    const result = await manager.getCommitFilePatchResult(path, hash, file.path, context, file.oldPath ?? "")
    if (gen !== targetGeneration || loadSeq.get(key) !== seq) return
    diffs.value = { ...diffs.value, [key]: result.text }
    diffStatus.value = { ...diffStatus.value, [key]: result.status }
  } catch {
    if (gen !== targetGeneration || loadSeq.get(key) !== seq) return
    diffs.value = { ...diffs.value, [key]: "" }
    diffStatus.value = { ...diffStatus.value, [key]: "error" }
  } finally {
    if (gen === targetGeneration && loadSeq.get(key) === seq) {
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
  const requests = planMissingDiffRequests({
    visibleFiles: visibleFiles.value,
    scopeOf: () => "unstaged",
    contextOf,
    hasCached: (key) => key in diffs.value,
    // 提交内容在目标不变期间不可变；切 hash 由代次整批丢弃，不参与逐键版本比较。
    isFresh: () => true,
    isLoading: (key) => !!diffLoading.value[key],
    inChangeset: (file) => file.path in changeset.value,
    isChangesetLoading: () => changesetLoading.value,
    shouldAutoLoad,
  })
  for (const request of requests) {
    void loadFile(request.file, request.context)
  }
}

watch(
  [visibleFiles, changeset, contextByPath, changesetLoading, overview],
  ensureMissingDiffs,
)

/**
 * 目标（项目路径 + 提交 hash）变化：整批重置内部缓存并重取。
 * 组件不再假设「挂载后 hash 永远不变」，宿主复用一个实例切换提交也不会串内容。
 */
function resetForTarget() {
  const key = `${projectPath.value}\0${props.hash}`
  if (key === loadedTarget) return
  loadedTarget = key
  targetGeneration++
  changesetSeq++
  loadSeq.clear()
  changeset.value = {}
  diffs.value = {}
  diffStatus.value = {}
  diffLoading.value = {}
  contextByPath.value = {}
  visibleFiles.value = []
  overviewStarted.value = false
  overviewLoaded.value = false
  overview.value = EMPTY_OVERVIEW
  changesetFailed.value = false
  changesetLoading.value = true
  void loadChangeset(targetGeneration)
}

watch(
  [projectPath, () => props.hash],
  resetForTarget,
  { immediate: true },
)
</script>
