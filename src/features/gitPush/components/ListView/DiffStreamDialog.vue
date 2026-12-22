<!--
  gitPush 改动审阅弹窗（工作区适配器）：
  把工作区 changeset / 逐文件缓存 / 暂存与丢弃事件接到共享审阅流；
  展示壳（侧栏 + 多文件连续流 + 键盘导航）在 DiffReviewStream.vue。
-->
<template>
  <DiffReviewStream
    :i18n="i18n"
    :project-path="projectPath"
    :subtitle="projectName"
    :subtitle-title="projectPath"
    :counts="{ total: files.length, staged: stagedCount, unstaged: unstagedCount }"
    :files="files"
    :stats="measurements"
    :measure-of="measureOf"
    :focus-file="focusFile"
    :git-op-loading="gitOpLoading"
    :initial-loading="changesetLoading && !hasAnyContent"
    :notice="changesetNotice"
    :empty-text="i18n.diffEmpty"
    :diff-of="diffOf"
    :loading-of="loadingOf"
    :status-of="statusOf"
    :scope-of="scopeOf"
    :context-of="contextOf"
    :auto-load-of="shouldAutoLoad"
    @close="$emit('close')"
    @stage-file="handleSidebarStageFile"
    @unstage-file="handleSidebarUnstageFile"
    @stage-all="handleSidebarStageAll"
    @unstage-all="handleSidebarUnstageAll"
    @stage-toggle="handleSectionStageToggle"
    @discard="handleSectionDiscard"
    @hunk-action="handleSectionHunkAction"
    @scope-change="handleScopeChange"
    @expand-context="expandContext"
    @retry="handleSectionRetry"
    @visible-change="handleVisibleChange"
  />
</template>

<script setup lang="ts">
// gitPush 改动审阅流（工作区数据源）：changeset 取数、侧栏联动、关键字导航；
// 单文件操作仍 emit 回工作区面板，复用既有的暂存/丢弃确认链路。
import type { DiffHunkAction, DiffStatus, FileChange } from "../../types"
import {
  computed,
  inject,
  onMounted,
  ref,
  shallowRef,
  watch,
} from "vue"
import { CARD_SERVICES_KEY } from "../../types"
import type { DiffMeasure, NumstatEntry } from "../../utils"
import {
  diffCacheKey,
  isSamePatchMap,
  measureDiffText,
  nextDiffContext,
  planMissingDiffRequests,
  reconcileScopeOverrides,
  shouldAutoLoadDiff,
} from "../../utils"
import DiffReviewStream from "./DiffReviewStream.vue"

const props = defineProps<{
  i18n: Record<string, any>
  /** 全部变更文件（已按「暂存优先 → 路径」排序） */
  files: FileChange[]
  /** 单文件 diff 缓存（未跟踪文件与回退路径共用） */
  fileDiffs: Record<string, string>
  /** 单文件取数在途标记（与 fileDiffs 同键） */
  diffLoading: Record<string, boolean>
  /** 单文件取数状态（与 fileDiffs 同键；变更集路径的二进制由内容识别） */
  diffStatus: Record<string, DiffStatus>
  /** 单文件补丁摘要（数据层落表时一次算好；避免文件段再扫全文） */
  diffMeasures: Record<string, DiffMeasure>
  /** 单文件补丁缓存是否与当前工作区代数一致 */
  isDiffFresh: (key: string) => boolean
  /**
   * 工作区代数（调度器「查过一次」的计数）。
   * 文件清单没变、内容却变了（同一文件再改一次）时，只有它能触发变更集重取。
   */
  treeVersion: number
  gitOpLoading: boolean
  /** 打开时要定位到的文件（从文件列表 / 目录树 / 文件浏览器点进来） */
  focusFile: FileChange | null
  /**
   * 取整个变更集的补丁（一次 git diff 覆盖全部 tracked 文件）。
   * 未跟踪文件不在结果中，由本组件对缺失路径回退 loadDiff。
   * 返回 `null` 表示取数失败（超 maxBuffer / git 报错），用于区分「空变更集」。
   */
  getChangeset: (staged: boolean, opts?: { force?: boolean }) => Promise<Record<string, string> | null | undefined>
  /** 项目绝对路径（各文件段据此拼出所在目录，供「打开所在文件夹」用） */
  projectPath: string
}>()

// 卡片服务注入（仅用于变更集失败后的 numstat 概览；必须在 setup 同步阶段调用）
const services = inject(CARD_SERVICES_KEY)

const emit = defineEmits<{
  close: []
  stageFile: [path: string]
  unstageFile: [path: string]
  stageAll: []
  unstageAll: []
  stageToggle: [file: FileChange]
  discard: [file: FileChange]
  /** 按代码块操作（暂存 / 取消暂存 / 丢弃），patch 已由文件段重建 */
  hunkAction: [file: FileChange, action: DiffHunkAction, patch: string, partial: boolean]
  /** 单文件差异取数（未跟踪 / 变更集缺失时的回退） */
  loadDiff: [file: string, staged: boolean, opts?: { force?: boolean, status?: string, context?: number }]
}>()

/**
 * 变更集不可用时的占位空映射。
 * 模块级常量（引用稳定）：refreshChangesets 靠引用相等判断「内容没变」，
 * 每次新建 `{}` 会让短路失效，退化成每轮刷新都全量重算统计、全部文件段重渲染。
 */
const EMPTY_CHANGESET: Record<string, string> = {}

/**
 * 变更集补丁：两个范围各取一份，范围切换与首屏渲染都命中内存。
 *
 * 用 `shallowRef`：条目只整体替换、从不原地修改，深响应式会为上百个路径键各建一个 dep，
 * 而 `diffOf` / `loadingOf` 每帧都要按路径读一次 —— 这些读追踪全是白付的开销。
 */
const changesets = shallowRef<{ staged: Record<string, string>, unstaged: Record<string, string> }>({
  staged: EMPTY_CHANGESET,
  unstaged: EMPTY_CHANGESET,
})
/** 变更集取数中（仅首屏用于占位，后续刷新不闪白） */
const changesetLoading = ref(true)
/** 变更集是否取数失败（超 maxBuffer / git 报错）：已降级为逐文件加载，需要给用户一个可见原因 */
const changesetFailed = ref(false)

/**
 * 变更集失败后的文件规模概览（numstat）。
 * 用于区分「自动拉取」与「等用户点击」：整包都超限时，逐个 spawn 20+ 个 git 进程比失败本身更糟。
 */
const EMPTY_OVERVIEW: Record<string, NumstatEntry> = {}
const overview = shallowRef<{ staged: Record<string, NumstatEntry>, unstaged: Record<string, NumstatEntry> }>({
  staged: EMPTY_OVERVIEW,
  unstaged: EMPTY_OVERVIEW,
})
const overviewLoaded = ref(false)
const overviewStarted = ref(false)
/** 概览请求代次：文件集合变了以后，上一份清单的 numstat 不能再设加载门槛 */
let overviewSeq = 0

async function loadOverview() {
  if (overviewStarted.value) return
  overviewStarted.value = true
  const seq = ++overviewSeq
  if (!services) {
    overviewLoaded.value = true
    return
  }
  const [unstaged, staged] = await Promise.all([
    services.manager.getChangesetOverview(props.projectPath, false).catch(() => null),
    services.manager.getChangesetOverview(props.projectPath, true).catch(() => null),
  ])
  if (seq !== overviewSeq) return
  overview.value = {
    staged: staged ?? EMPTY_OVERVIEW,
    unstaged: unstaged ?? EMPTY_OVERVIEW,
  }
  overviewLoaded.value = true
}

watch(changesetFailed, (failed) => {
  if (failed) void loadOverview()
})

/**
 * 是否自动拉取该文件补丁。
 * 变更集可用时不需要门槛；失败后等概览到达，再按 numstat 规模判定（二进制/超大改为点击加载）。
 */
function shouldAutoLoad(file: FileChange): boolean {
  if (!changesetFailed.value) return true
  if (!overviewLoaded.value) return false
  const map = overview.value[scopeOf(file) === "staged" ? "staged" : "unstaged"]
  return shouldAutoLoadDiff(map[file.path])
}

/** 用户手动切过范围的文件（path → 是否暂存区），未记录时按文件自身暂存态决定 */
const scopeOverride = ref<Record<string, boolean>>({})
/** 已展开上下文的文件（path → 上下文行数），缺省 = git 默认 3 行 */
const contextByPath = ref<Record<string, number>>({})

interface PendingScope {
  /** 操作前的手动选择（失败 / 取消时回滚到它） */
  previous: boolean | undefined
  /** 操作发起时的工作区代数；结束时没前进说明没写成功或用户取消 */
  atVersion: number
  /** 是否观察到写操作进入 loading（确认框取消不会进 loading） */
  sawLoading: boolean
}

/** hunk 暂存 / 取消暂存的范围意图，等写操作生命周期结束后再确认或回滚 */
const pendingScopes = new Map<string, PendingScope>()

function setScopeOverride(path: string, staged: boolean | undefined) {
  const next = { ...scopeOverride.value }
  if (staged === undefined) delete next[path]
  else next[path] = staged
  scopeOverride.value = next
}

function beginScopeIntent(file: FileChange, target: boolean) {
  const pending = pendingScopes.get(file.path)
  pendingScopes.set(file.path, {
    previous: pending ? pending.previous : scopeOverride.value[file.path],
    atVersion: props.treeVersion,
    sawLoading: props.gitOpLoading || !!pending?.sawLoading,
  })
  setScopeOverride(file.path, target)
}

/**
 * 写操作结束：版本前进了说明改动已落地，按新的文件状态裁剪；
 * 版本没动（`--check` 失败、写失败或取消确认）就回滚到操作前的查看范围。
 */
watch(() => props.gitOpLoading, (loading) => {
  if (loading) {
    for (const pending of pendingScopes.values()) pending.sawLoading = true
    return
  }
  let settled = false
  for (const [path, pending] of pendingScopes) {
    if (!pending.sawLoading) continue
    pendingScopes.delete(path)
    if (props.treeVersion === pending.atVersion) {
      setScopeOverride(path, pending.previous)
      settled = true
    }
  }
  if (settled) scopeOverride.value = reconcileScopeOverrides(scopeOverride.value, props.files)
})

/** 文件真实状态变了：任何已不存在的那一侧意图都立即作废 */
watch([() => props.files, () => props.treeVersion], () => {
  scopeOverride.value = reconcileScopeOverrides(scopeOverride.value, props.files)
  for (const [path, pending] of pendingScopes) {
    // 成功写后 treeVersion 已前进，保留目标侧等写操作收尾；失败路径仍在 loading 结束时回滚。
    if (props.treeVersion !== pending.atVersion) pendingScopes.delete(path)
  }
})

/** 变更文件总数分布（标题栏展示） */
const stagedCount = computed(() => props.files.filter((f) => f.staged).length)
const unstagedCount = computed(() => props.files.filter((f) => !f.staged).length)

/** 项目名副标题（取项目路径最后一段；与工作区文件窗的头部层级一致） */
const projectName = computed(() => props.projectPath.split(/[\\/]/).filter(Boolean).pop() ?? "")

/** 变更集失败后的可见提示（可重试） */
const changesetNotice = computed(() => changesetFailed.value
  ? {
    text: props.i18n.diffChangesetUnavailable,
    actionText: props.i18n.diffRetry,
    onAction: () => { void refreshChangesets(true) },
  }
  : null)

/**
 * 每个文件的增删行数（侧栏右侧那列 +N −N）。
 * 直接扫原始补丁的行首字符，不走 parseDiffLines —— 上百个文件只为拿数字 / 阈值，
 * 没必要建行对象、跑词级对齐。变更集变化时重算一次，文件段不再重复扫。
 */
const changesetMeasures = computed<Record<string, DiffMeasure>>(() => {
  const out: Record<string, DiffMeasure> = {}
  for (const scope of ["staged", "unstaged"] as const) {
    const map = changesets.value[scope]
    for (const [path, raw] of Object.entries(map)) {
      out[diffCacheKey(path, scope === "staged")] = measureDiffText(raw)
    }
  }
  return out
})

/**
 * 侧栏与文件段共用的一份摘要：变更集优先，单文件回退补丁（未跟踪 / 展开档）补进来。
 * 两者都按「文本只算一次」生成，不在每个可见文件段里重复扫。
 */
const measurements = computed<Record<string, DiffMeasure>>(() => {
  const out = { ...changesetMeasures.value }
  for (const [key, measure] of Object.entries(props.diffMeasures)) {
    if (!(key in out)) out[key] = measure
  }
  return out
})

/** 当前文件段（沿用手动范围 / 上下文档位）对应的摘要 */
function measureOf(file: FileChange): DiffMeasure | undefined {
  const staged = scopeOf(file) === "staged"
  const context = contextOf(file)
  return measurements.value[diffCacheKey(file.path, staged, context)]
    ?? measurements.value[diffCacheKey(file.path, staged)]
}

/** 是否已有任何可渲染内容（决定首屏是否显示整页加载态） */
const hasAnyContent = computed(() => Object.keys(changesets.value.staged).length > 0
  || Object.keys(changesets.value.unstaged).length > 0
  || Object.keys(props.fileDiffs).length > 0)

/** 文件当前查看的范围：手动切换优先，否则按文件自身暂存态 */
function scopeOf(file: FileChange): "staged" | "unstaged" {
  const forced = scopeOverride.value[file.path]
  if (forced !== undefined) return forced ? "staged" : "unstaged"
  return file.staged ? "staged" : "unstaged"
}

/** 该文件已展开的上下文档位（0 = git 默认 3 行） */
function contextOf(file: FileChange): number {
  return contextByPath.value[file.path] ?? 0
}

/**
 * 该文件在当前范围下的 diff 文本。
 * 展开过上下文的文件走「按档位单文件取数」的缓存键：变更集永远是默认上下文，
 * 两套内容分开存放，收起前后互不覆盖。
 */
function diffOf(file: FileChange): string {
  const scope = scopeOf(file)
  const staged = scope === "staged"
  const context = contextOf(file)
  if (context > 0) {
    const expanded = props.fileDiffs[diffCacheKey(file.path, staged, context)]
    if (expanded) return expanded
    // 展开档还没回来 / 取数失败：先退回变更集里的默认档内容，不要整段空白
    // （loadingOf 对同一场景返回 false，才不会把这份兜底内容挡住）
    const map = changesets.value[scope]
    return (file.path in map) ? map[file.path] : ""
  }
  const map = changesets.value[scope]
  if (file.path in map) return map[file.path]
  return props.fileDiffs[diffCacheKey(file.path, staged)] ?? ""
}

/**
 * 该文件是否仍在取数中。
 * 变更集里没有该路径（未跟踪文件）时，用「缓存里连键都没有」也判为取数中——
 * 否则挂载到 emit loadDiff 之间的那一帧会闪一下「暂无差异内容」。
 */
function loadingOf(file: FileChange): boolean {
  const scope = scopeOf(file)
  const staged = scope === "staged"
  const context = contextOf(file)
  if (context > 0) {
    const key = diffCacheKey(file.path, staged, context)
    // 旧内容在刷新期间继续显示（数据层会在新版本到达后整体替换），不要闪成骨架屏。
    if (key in props.fileDiffs) return false
    // 展开档未到但变更集里有默认档内容：不切骨架，先展示默认档（与 diffOf 的兜底同口径）
    const map = changesets.value[scope]
    return !(file.path in map)
  }
  const map = changesets.value[scope]
  if (file.path in map) return false
  const key = diffCacheKey(file.path, staged)
  return !(key in props.fileDiffs)
}

/**
 * 变更集取数：两个范围并行取（4 个 git 进程 → 2 个），
 * 范围切换 / 首屏 / 单文件打开全部命中内存，不再逐文件 spawn。
 * force=false 时由数据层按工作区版本判断是否真的需要重取。
 *
 * ⚠️ 引用相等短路：树刷新（自动刷新 / 暂存 / 提交后）会再次调用本函数，但数据层按树版本
 * 命中同一份记录。原样再赋值一次会让 `changesetMeasures` 全量重算（两个范围每个文件扫一遍）、
 * 全部文件段重渲染 —— 内容没变时这全是白付的开销。
 */
/** 视图层刷新代次：旧调用即使等到了结果，也不能修改比它更新的调用所拥有的状态 */
let changesetRequestSeq = 0

async function refreshChangesets(force = false) {
  const seq = ++changesetRequestSeq
  try {
    const [unstagedRaw, stagedRaw] = await Promise.all([
      props.getChangeset(false, { force }),
      props.getChangeset(true, { force }),
    ])
    // undefined = 这轮请求已被更新的代次取代（force / 版本前进另起了新请求）。
    // 旧调用方不能把「被取代」当失败，否则会先清空/报错，再等新请求救回来。
    if (seq !== changesetRequestSeq || unstagedRaw === undefined || stagedRaw === undefined) return
    // null = 该范围取数失败（超 maxBuffer / git 报错），与「空变更集」区分
    changesetFailed.value = unstagedRaw === null || stagedRaw === null
    // 值未变化时 watch 不会触发：刷新后仍失败要主动重取概览，避免沿用旧规模的加载门槛
    if (changesetFailed.value) void loadOverview()
    const next = {
      staged: stagedRaw ?? EMPTY_CHANGESET,
      unstaged: unstagedRaw ?? EMPTY_CHANGESET,
    }
    if (changesets.value.staged === next.staged && changesets.value.unstaged === next.unstaged) return
    // 工作区代数变化会再取一次（覆盖「清单没变、内容变了」），但内容逐字相同时不替换：
    // 否则全部文件段重建 + 侧栏统计重算，白付一次重渲染
    if (isSamePatchMap(changesets.value.staged, next.staged)
      && isSamePatchMap(changesets.value.unstaged, next.unstaged)) return
    changesets.value = next
  } catch {
    if (seq !== changesetRequestSeq) return
    // 意外拒绝（数据层已把 git 失败包成 null，这里兜的是更上游的编程错误）：
    // 置为空映射而不是保留 null —— 空映射让 ensureMissingDiffs 按「变更集里没有该路径」
    // 逐文件回退 loadDiff，退化为逐个取但始终能看到内容。
    changesetFailed.value = true
    if (changesets.value.staged !== EMPTY_CHANGESET || changesets.value.unstaged !== EMPTY_CHANGESET) {
      changesets.value = {
        staged: EMPTY_CHANGESET,
        unstaged: EMPTY_CHANGESET,
      }
    }
  } finally {
    if (seq === changesetRequestSeq) changesetLoading.value = false
  }
}

/** 当前文件段对应的取数状态（键与 fileDiffs 同源，含上下文档位） */
function statusOf(file: FileChange): DiffStatus | undefined {
  return props.diffStatus[diffCacheKey(file.path, scopeOf(file) === "staged", contextOf(file))]
}

/** 失败/超限重试：force 另起代次（不等同一键的旧请求），按当前范围与档位重取 */
function handleSectionRetry(file: FileChange) {
  emit("loadDiff", file.path, scopeOf(file) === "staged", {
    force: true,
    status: file.status,
    context: contextOf(file),
  })
}

/** 文件段内切换差异范围（只改查看对象，不改暂存状态） */
function handleScopeChange(file: FileChange, staged: boolean) {
  scopeOverride.value = {
    ...scopeOverride.value,
    [file.path]: staged,
  }
  // 展开过上下文的文件：范围变了就按新范围重取同一档位
  const context = contextOf(file)
  if (context > 0) {
    emit("loadDiff", file.path, staged, { status: file.status, context })
    return
  }
  // 该范围若不在变更集内（未跟踪等），回退单文件取数
  const map = changesets.value[staged ? "staged" : "unstaged"]
  if (!(file.path in map)) {
    emit("loadDiff", file.path, staged, { status: file.status })
  }
}

/**
 * 展开折叠条：把该文件的上下文按阶梯提高一档并重取。
 *
 * 只能整文件重取（`git diff -U<n>` 的粒度就是文件），所以点任意一处折叠条，
 * 同文件内的其他折叠条也会一起变短——这一点在按钮文案里明确成「展开更多上下文」而非「展开这 N 行」。
 */
function expandContext(file: FileChange) {
  const next = nextDiffContext(contextOf(file))
  if (next === null) return
  contextByPath.value = {
    ...contextByPath.value,
    [file.path]: next,
  }
  emit("loadDiff", file.path, scopeOf(file) === "staged", {
    status: file.status,
    context: next,
  })
}

/**
 * 实际挂载（分页后）的文件列表：只对可见文件触发逐文件回退，避免为上百个不可见文件各 spawn 一个 git。
 * 侧栏的分页 / 折叠只影响索引，不影响这里的可见流。
 */
const visibleFiles = ref<FileChange[]>([])
function handleVisibleChange(files: FileChange[]) {
  visibleFiles.value = files
}

/**
 * 未跟踪 / 变更集缺失的文件：挂载即回退单文件取数。
 * ① 变更集尚未到达（首屏还在取）时整批跳过 —— 否则首屏会对每个文件各 spawn 一个 git 进程，
 *    正好抵消「一次取全量」的收益；
 * ② 缓存里已有（含「空串 = 取数失败」的占位）就不再请求，避免渲染期反复 emit。
 */
function ensureMissingDiffs() {
  const requests = planMissingDiffRequests({
    visibleFiles: visibleFiles.value,
    scopeOf,
    contextOf,
    hasCached: (key) => key in props.fileDiffs,
    isFresh: (key) => props.isDiffFresh(key),
    isLoading: (key) => !!props.diffLoading[key],
    inChangeset: (file, scope) => file.path in changesets.value[scope],
    isChangesetLoading: () => changesetLoading.value,
    shouldAutoLoad,
  })
  for (const request of requests) {
    emit("loadDiff", request.file.path, request.scope === "staged", {
      status: request.file.status,
      context: request.context,
    })
  }
}

// changesetLoading 也要监听：变更集为空/失败时 changesets 可能不发生引用变化，
// 只靠它无法触发第二轮；「取数结束」这个信号才是让逐文件回退真正启动的那个。
// treeVersion 也要在依赖里：清单和内容都没变引用时，展开档/未跟踪文件仍需按新版本重取。
watch(
  [visibleFiles, changesets, contextByPath, changesetLoading, overview, () => props.treeVersion],
  ensureMissingDiffs,
)

/**
 * 文件集合或工作区代数变化 → 只走这一条刷新入口。
 *
 * 两个输入同轮变化时不能各触发一次（会重复等同一批 Promise、重复比对整张变更集）；
 * `props.files` 换引用才重置上下文与概览，只有 `treeVersion` 前进时保留展开档位，
 * 由 ensureMissingDiffs 按新版本重取（版本门会丢弃旧响应）。
 */
watch([() => props.files, () => props.treeVersion], ([files], [previousFiles]) => {
  if (files !== previousFiles) {
    // 文件集合变化（暂存 / 丢弃 / 提交 / 外部改动刷新）→ 回到默认档并作废旧概览。
    if (Object.keys(contextByPath.value).length) contextByPath.value = {}
    overviewStarted.value = false
    overviewLoaded.value = false
    overviewSeq++
    overview.value = {
      staged: EMPTY_OVERVIEW,
      unstaged: EMPTY_OVERVIEW,
    }
  }
  void refreshChangesets()
})

onMounted(() => {
  void refreshChangesets()
})

/** 文件段内操作转发（模板里不写带类型的行内箭头，避免可读性下降） */
function handleSectionStageToggle(file: FileChange) {
  // 暂存状态翻转后旧的「手动范围」不再成立（另一侧的 diff 内容已被并入），清掉让它回到跟随文件状态
  pendingScopes.delete(file.path)
  setScopeOverride(file.path, undefined)
  emit("stageToggle", file)
}

function handleSectionDiscard(file: FileChange) {
  // 丢弃不是范围切换，不预先改用户正在看的另一侧；文件若留下由状态刷新后按真实性裁剪。
  emit("discard", file)
}

/**
 * 按代码块操作：本层不碰 git，也不改本地缓存 —— 写成功后工作区重载会推高 treeVersion，
 * 同一条刷新入口会重取变更集，补丁自然按新内容刷新。
 *
 * 但**当前范围要暂钉住**：按块暂存后文件会变成「已暂存 + 工作区仍有改动」，
 * `scopeOf` 跟随 `file.staged` 会把用户正看着的剩余 hunk 藏到另一侧去；
 * 逐块处理的目标就是留在原侧继续操作，所以这里不复用整文件暂存的「跟随文件状态」策略。
 * 这是操作意图而不是事实：写失败 / 取消要回滚，文件状态更新后不存在的那一侧要裁掉。
 */
function handleSectionHunkAction(file: FileChange, action: DiffHunkAction, patch: string, partial: boolean) {
  // 丢弃不改变用户正在看的范围；只有暂存 / 取消暂存需要留在操作目标侧。
  if (action !== "discard") beginScopeIntent(file, action === "stage")
  emit("hunkAction", file, action, patch, partial)
}

function handleSidebarStageFile(path: string) {
  pendingScopes.delete(path)
  setScopeOverride(path, undefined)
  emit("stageFile", path)
}

function handleSidebarUnstageFile(path: string) {
  pendingScopes.delete(path)
  setScopeOverride(path, undefined)
  emit("unstageFile", path)
}

function clearAllScopeIntents() {
  pendingScopes.clear()
  if (Object.keys(scopeOverride.value).length) scopeOverride.value = {}
}

function handleSidebarStageAll() {
  clearAllScopeIntents()
  emit("stageAll")
}

function handleSidebarUnstageAll() {
  clearAllScopeIntents()
  emit("unstageAll")
}

</script>
