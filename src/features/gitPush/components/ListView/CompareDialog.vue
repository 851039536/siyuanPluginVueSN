<!-- gitPush 分支对比弹窗：ref 选择 + merge-base / 方向计数 + 提交列表 + 文件差异（只读） -->
<template>
  <!-- Teleport 到 body：卡片内弹窗脱离面板 overflow，避免顶部标题栏被裁切 -->
  <Teleport to="body">
    <Dialog
      :visible="visible"
      :closable="false"
      size="large"
      @update:visible="emit('update:visible', $event)"
    >
      <!-- 自定义标题栏：图标 + 标题 + 项目 / 对比区间，关闭按钮由这里显式渲染 -->
      <template #header="{ headerId }">
        <div class="gp-compare__title-row">
          <Icon
            icon="mdi:file-compare"
            height="12"
          />
          <span
            :id="headerId"
            class="gp-compare__title"
          >{{ i18n.compareTitle }}</span>
          <span
            class="gp-compare__title-context"
            :title="headerContext"
          >{{ headerContext }}</span>
        </div>
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="close"
          :title="i18n.close"
          @click="emit('update:visible', false)"
        />
      </template>
      <div class="gp-compare">
        <!-- 左栏：对比范围 / 提交列表 / 文件清单 -->
        <div class="gp-compare__side">
          <div class="gp-compare__controls">
            <div class="gp-compare__ref-field">
              <span class="gp-compare__ref-label">{{ i18n.compareBaseRef }}</span>
              <Select
                class="gp-compare__ref-select"
                :model-value="baseRef"
                :options="refOptions"
                size="xsmall"
                filterable
                :disabled="refsLoading"
                :aria-label="i18n.compareBaseRef"
                @update:model-value="changeBaseRef"
              />
            </div>
            <div class="gp-compare__ref-field">
              <span class="gp-compare__ref-label">{{ i18n.compareTargetRef }}</span>
              <Select
                class="gp-compare__ref-select"
                :model-value="targetRef"
                :options="refOptions"
                size="xsmall"
                filterable
                :disabled="refsLoading"
                :aria-label="i18n.compareTargetRef"
                @update:model-value="changeTargetRef"
              />
            </div>
            <div class="gp-compare__ref-actions">
              <Button
                variant="ghost"
                size="xsmall"
                text
                :disabled="refsLoading"
                @click="swapRefs"
              >
                {{ i18n.compareSwapRefs }}
              </Button>
              <Checkbox
                size="xsmall"
                binary
                :model-value="includeWorktree"
                :disabled="!canIncludeWorktree"
                :label="i18n.compareIncludeWorktree"
                @update:model-value="onWorktreeChange"
              />
            </div>
            <div class="gp-compare__refs-hint">
              {{ i18n.compareIncludeWorktreeHint }}
            </div>
          </div>
  
          <div
            v-if="refsError"
            class="gp-compare__refs-error"
            role="alert"
          >
            {{ i18n.compareRefsLoadFailed.replace("{0}", refsError) }}
          </div>
  
          <div
            v-if="!baseRef || !targetRef"
            class="gp-compare__hint"
          >
            {{ i18n.compareRefsRequired }}
          </div>
          <div
            v-else-if="loading"
            class="gp-compare__hint"
          >
            {{ i18n.loading }}
          </div>
          <template v-else-if="summary">
            <div class="gp-compare__meta">
              <div
                v-if="summary.mergeBase"
                class="gp-compare__merge-base"
                :title="summary.mergeBase.subject"
              >
                <span class="gp-compare__meta-label">{{ i18n.compareMergeBase }}</span>
                <code>{{ summary.mergeBase.shortHash }}</code>
                <span class="gp-compare__merge-subject">{{ summary.mergeBase.subject }}</span>
              </div>
              <div
                v-else-if="summary.noCommonBase"
                class="gp-compare__warning"
                role="status"
              >
                {{ i18n.compareNoCommonBase }}
              </div>
              <div class="gp-compare__direction">
                <span
                  v-if="includeWorktree"
                  class="gp-compare__worktree-badge"
                >{{ i18n.compareWorktreeBadge }}</span>
                <span>{{ i18n.compareTargetOnly.replace("{0}", String(summary.targetOnly)) }}</span>
                <span>{{ i18n.compareBaseOnly.replace("{0}", String(summary.baseOnly)) }}</span>
              </div>
            </div>
            <div class="gp-compare__section">
              <div class="gp-compare__section-title">
                {{ i18n.compareCommits.replace("{0}", String(summary.commits.length)) }}
              </div>
              <ul class="gp-compare__commits">
                <li
                  v-for="c in summary.commits"
                  :key="c.hash"
                  :title="`${c.hash.slice(0, 7)} ${c.subject}\n${c.author} · ${c.date}`"
                >
                  <code>{{ c.hash.slice(0, 7) }}</code>
                  <span class="gp-compare__commit-subject">{{ c.subject }}</span>
                </li>
              </ul>
            </div>
            <div class="gp-compare__section gp-compare__section--files">
              <div class="gp-compare__section-title">
                {{ i18n.compareFiles.replace("{0}", String(summary.files.length)) }}
              </div>
              <ul class="gp-compare__files">
                <li
                  v-for="f in summary.files"
                  :key="f.path"
                  :class="{ 'is-active': f.path === activeFile }"
                  :title="f.oldPath ? `${f.oldPath} → ${f.path}` : f.path"
                  @click="selectFile(f.path)"
                >
                  <span
                    class="gp-compare__badge"
                    :class="`is-${f.status}`"
                  >{{ statusLetter(f.status) }}</span>
                  <span class="gp-compare__path">{{ f.path }}</span>
                </li>
              </ul>
            </div>
          </template>
          <div
            v-if="error"
            class="gp-compare__error"
            role="alert"
          >
            {{ error }}
          </div>
        </div>
  
        <!-- 右栏：当前文件差异 -->
        <div class="gp-compare__diff">
          <div
            v-if="loading"
            class="gp-compare__hint"
          >
            {{ i18n.loading }}
          </div>
          <div
            v-else-if="summary?.noCommonBase"
            class="gp-compare__hint"
          >
            {{ i18n.compareNoCommonBase }}
          </div>
          <div
            v-else-if="!activeFile"
            class="gp-compare__hint"
          >
            {{ i18n.comparePickFile }}
          </div>
          <div
            v-else-if="fileLoading"
            class="gp-compare__hint"
          >
            {{ i18n.loading }}
          </div>
          <div
            v-else-if="fileStatus === 'binary'"
            class="gp-compare__hint"
          >
            {{ i18n.diffBinaryNotice }}
          </div>
          <div
            v-else-if="fileStatus === 'tooLarge'"
            class="gp-compare__hint"
          >
            {{ i18n.diffTooLargeNotice }}
          </div>
          <div
            v-else-if="fileStatus === 'empty'"
            class="gp-compare__hint"
          >
            {{ i18n.diffEmpty }}
          </div>
          <DiffLines
            v-else
            :i18n="i18n"
            :lines="diffLines"
            :line-link="lineLink"
          />
        </div>
      </div>
      <template #footer>
        <div class="gp-compare__footer">
          <Button
            variant="ghost"
            size="small"
            @click="emit('update:visible', false)"
          >
            {{ i18n.cancel }}
          </Button>
        </div>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
// gitPush 分支对比弹窗：ref 列表、摘要与单文件补丁全部只读；
// base / target / 工作区模式变化时清空缓存，并用请求序号丢弃乱序结果。
import type { DiffStatus, GitProject } from "../../types"
import type { CompareSummary } from "../../managers/CompareOps"
import type { CompareRef } from "../../utils/compareRefs"
import type { DiffLineLinkContext } from "../../utils/repoLinks"
import type { SelectGroupOption, SelectOption } from "@/components/Select.vue"
import { Icon } from "@iconify/vue"
import { computed, ref, watch } from "vue"
import { getErrorMessage } from "@/utils/stringUtils"
import { useCardServices } from "../../composables/useCardServices"
import { parseDiffLines, relativeTime } from "../../utils"
import { resolveProjectLineLinkTarget } from "../../utils/repoLinks"
import Button from "@/components/Button.vue"
import Checkbox from "@/components/Checkbox.vue"
import Select from "@/components/Select.vue"
import Dialog from "@/components/Dialog.vue"
import DiffLines from "../common/DiffLines.vue"

const props = defineProps<{
  visible: boolean
  project: GitProject
  /** 基线（入口默认传当前分支，打开后可在弹窗内切换） */
  base: string
  /** 目标分支（入口传入；打开后可在弹窗内切换 / 交换） */
  target: string
}>()

const emit = defineEmits<{
  "update:visible": [value: boolean]
}>()

const { services } = useCardServices(() => props.project)
const { ops, shared } = services
const i18n = shared.i18n

const loading = ref(false)
const error = ref("")
const summary = ref<CompareSummary | null>(null)

const refs = ref<CompareRef[]>([])
const refsLoading = ref(false)
const refsError = ref("")
const baseRef = ref("")
const targetRef = ref("")
const includeWorktree = ref(false)
/** 标题栏上下文：长项目名 / ref 只省略这一段，标题本身不换行 */
const headerContext = computed(() => {
  const base = baseRef.value.trim()
  const target = targetRef.value.trim()
  const range = base && target ? `${base} ← ${target}` : ""
  return [props.project.name, range].filter(Boolean).join(" · ")
})

const activeFile = ref("")
const fileLoading = ref(false)
const fileStatus = ref<DiffStatus>("ok")
const diffText = ref("")
/** 本次打开内的逐文件补丁缓存（path → 结果）；ref / 工作区模式切换时整体清空 */
const fileCache = ref<Record<string, { status: DiffStatus, text: string }>>({})

/** 请求序号：关闭或切换 base / target / 模式后，旧请求的结果不再写回界面 */
let summarySeq = 0
let fileSeq = 0
let refsSeq = 0

const diffLines = computed(() => parseDiffLines(diffText.value))

const refNameCounts = computed(() => {
  const counts = new Map<string, number>()
  for (const item of refs.value) counts.set(item.name, (counts.get(item.name) ?? 0) + 1)
  return counts
})

/** 选项值：短名唯一时用短名；本地 / 远程同名时用完整 refname 区分（Git 命令两种写法都接受） */
function refOptionValue(item: CompareRef): string {
  return (refNameCounts.value.get(item.name) ?? 0) > 1 ? item.refname : item.name
}

const currentRef = computed(() => refs.value.find((item) => item.current) ?? null)
const canIncludeWorktree = computed(() => {
  const target = targetRef.value.trim()
  if (target === "HEAD") return true
  const current = currentRef.value
  return !!current && target === refOptionValue(current)
})

function refOptionLabel(item: CompareRef, duplicate: boolean): string {
  const current = item.current ? ` (${i18n.branchCurrentBadge})` : ""
  const kind = duplicate
    ? ` · ${item.kind === "local" ? i18n.compareLocalRefs : i18n.compareRemoteRefs}`
    : ""
  const meta = [item.shortHash, item.date ? relativeTime(item.date, i18n) : ""].filter(Boolean).join(" · ")
  return meta ? `${item.name}${current}${kind} · ${meta}` : `${item.name}${current}${kind}`
}

const refOptions = computed<Array<SelectOption | SelectGroupOption>>(() => {
  const local = refs.value.filter((item) => item.kind === "local")
  const remote = refs.value.filter((item) => item.kind === "remote")
  const known = new Set(refs.value.map(refOptionValue))
  const optionOf = (item: CompareRef): SelectOption => ({
    value: refOptionValue(item),
    label: refOptionLabel(item, (refNameCounts.value.get(item.name) ?? 0) > 1),
    keywords: [item.name, item.refname, item.shortHash, item.date].filter(Boolean).join(" "),
  })
  const groups: Array<SelectOption | SelectGroupOption> = []
  if (local.length) {
    groups.push({
      isGroup: true,
      label: i18n.compareLocalRefs,
      options: local.map(optionOf),
    })
  }
  if (remote.length) {
    groups.push({
      isGroup: true,
      label: i18n.compareRemoteRefs,
      options: remote.map(optionOf),
    })
  }
  // 入口传入的 ref 还没出现在列表里（或 ref 列表读取失败）时仍保留可选项，避免当前对比被清空
  const fallback = [...new Set([baseRef.value.trim(), targetRef.value.trim()])]
    .filter((name) => name && !known.has(name))
  if (fallback.length) {
    groups.push({
      isGroup: true,
      label: i18n.compareCurrentRefs,
      options: fallback.map((value) => ({ value, label: value })),
    })
  }
  return groups
})

/**
 * 把入口传入的短 ref 或完整 ref 解析成当前选项值。
 * 同名时优先本地分支；只有确实发生变化时才让调用方重载摘要，避免每次打开都多跑一轮 git。
 */
function resolveRefOptionValue(value: string, items: CompareRef[]): string {
  const raw = value.trim()
  if (!raw || raw === "HEAD") return raw
  const counts = new Map<string, number>()
  for (const item of items) counts.set(item.name, (counts.get(item.name) ?? 0) + 1)
  const valueOf = (item: CompareRef): string =>
    (counts.get(item.name) ?? 0) > 1 ? item.refname : item.name
  const direct = items.find((item) => valueOf(item) === raw || item.refname === raw)
  if (direct) return valueOf(direct)
  const matches = items.filter((item) => item.name === raw)
  if (matches.length === 1) return valueOf(matches[0])
  if (matches.length > 1) return valueOf(matches.find((item) => item.kind === "local") ?? matches[0])
  return raw
}

const activeEntry = computed(() =>
  summary.value?.files.find((file) => file.path === activeFile.value) ?? null,
)

/**
 * 只为已确认为本地分支的 ref 生成文件行永久链接：远程跟踪短名（origin/main）不是托管平台上的
 * 分支名，项目又未记录远端归属；无法确认时宁可不生成坏链，只保留纯文本引用。
 */
function linkRefFor(name: string): string | null {
  const value = name.trim()
  if (!value || value === "HEAD") return null
  const known = refs.value.find((item) => refOptionValue(item) === value || item.refname === value)
    ?? refs.value.find((item) => item.name === value)
  return known?.kind === "local" ? known.name : null
}

/**
 * 三点模式下旧侧是 merge-base（不是 base 尖端）；工作区模式旧侧是 base、新侧没有稳定 ref。
 * 两类模式分别给对应的 ref，行号永久链接才不会指错位置。
 */
const lineLink = computed<DiffLineLinkContext>(() => {
  const worktree = includeWorktree.value
  return {
    path: activeFile.value,
    oldPath: activeEntry.value?.oldPath,
    newRef: worktree ? null : linkRefFor(targetRef.value),
    oldRef: worktree ? linkRefFor(baseRef.value) : (summary.value?.mergeBase?.hash ?? null),
    target: resolveProjectLineLinkTarget(props.project),
  }
})

const LETTER: Record<string, string> = {
  added: "A",
  deleted: "D",
  modified: "M",
  renamed: "R",
  copied: "C",
  untracked: "?",
  unmerged: "U",
}

function statusLetter(status: string): string {
  return LETTER[status] ?? "M"
}

async function loadRefs() {
  const seq = ++refsSeq
  refsLoading.value = true
  refsError.value = ""
  try {
    const result = await ops.listCompareRefs(props.project.id)
    if (seq !== refsSeq) return
    refs.value = result
    const nextBase = resolveRefOptionValue(baseRef.value, result)
    const nextTarget = resolveRefOptionValue(targetRef.value, result)
    const changed = nextBase !== baseRef.value || nextTarget !== targetRef.value
    baseRef.value = nextBase
    targetRef.value = nextTarget
    if (!canIncludeWorktree.value) includeWorktree.value = false
    // 同名短 ref 被消歧为完整 refname 时，重新按最终选择的 ref 取摘要
    if (changed) void loadSummary()
  } catch (e) {
    if (seq !== refsSeq) return
    refs.value = []
    refsError.value = getErrorMessage(e) || String(e)
  } finally {
    if (seq === refsSeq) refsLoading.value = false
  }
}

async function loadSummary() {
  const base = baseRef.value.trim()
  const target = targetRef.value.trim()
  const worktree = includeWorktree.value
  const seq = ++summarySeq
  // 任何新的摘要请求都让旧的单文件请求失效（base / target / 工作区模式可能已变）
  fileSeq++
  error.value = ""
  summary.value = null
  activeFile.value = ""
  diffText.value = ""
  fileCache.value = {}
  fileLoading.value = false
  fileStatus.value = "ok"

  if (!base || !target) {
    loading.value = false
    return
  }

  loading.value = true
  try {
    const result = await ops.compareRefs(props.project.id, base, target, { includeWorktree: worktree })
    if (seq !== summarySeq) return
    summary.value = result
    const first = result.files[0]?.path ?? ""
    if (first) void selectFile(first)
  } catch (e) {
    if (seq !== summarySeq) return
    error.value = getErrorMessage(e) || String(e)
  } finally {
    if (seq === summarySeq) loading.value = false
  }
}

async function selectFile(path: string) {
  const base = baseRef.value.trim()
  const target = targetRef.value.trim()
  const worktree = includeWorktree.value
  if (!base || !target) return

  const seq = ++fileSeq
  activeFile.value = path
  error.value = ""

  const cached = fileCache.value[path]
  if (cached) {
    fileStatus.value = cached.status
    diffText.value = cached.text
    fileLoading.value = false
    return
  }

  fileLoading.value = true
  try {
    // 透传摘要快照 OID：对话框打开期间 ref 若被移动，补丁仍取打开时刻的同一快照，
    // 与文件列表同源；不传则 compareFile 会按已漂移的 ref 名重新解析
    const result = await ops.compareFile(props.project.id, base, target, path, {
      includeWorktree: worktree,
      baseOid: summary.value?.baseOid,
      targetOid: summary.value?.targetOid,
    })
    if (seq !== fileSeq || activeFile.value !== path) return
    fileCache.value = { ...fileCache.value, [path]: result }
    fileStatus.value = result.status
    diffText.value = result.text
  } catch (e) {
    if (seq !== fileSeq || activeFile.value !== path) return
    fileStatus.value = "error"
    diffText.value = ""
    error.value = getErrorMessage(e) || String(e)
  } finally {
    if (seq === fileSeq && activeFile.value === path) fileLoading.value = false
  }
}

function changeBaseRef(value: string | number | boolean | null) {
  if (value === null) return
  baseRef.value = String(value)
  void loadSummary()
}

function changeTargetRef(value: string | number | boolean | null) {
  if (value === null) return
  targetRef.value = String(value)
  // 目标不再是当前分支时，工作区模式必须关闭，不能把非当前分支当成工作区
  if (!canIncludeWorktree.value) includeWorktree.value = false
  void loadSummary()
}

function onWorktreeChange(value: boolean | unknown[]) {
  if (typeof value !== "boolean" || !canIncludeWorktree.value) return
  includeWorktree.value = value
  void loadSummary()
}

function swapRefs() {
  const nextBase = targetRef.value
  const nextTarget = baseRef.value
  baseRef.value = nextBase
  targetRef.value = nextTarget
  if (!canIncludeWorktree.value) includeWorktree.value = false
  void loadSummary()
}

function openDialog() {
  refs.value = []
  refsError.value = ""
  baseRef.value = props.base || ""
  targetRef.value = props.target || ""
  includeWorktree.value = false
  summary.value = null
  activeFile.value = ""
  diffText.value = ""
  fileCache.value = {}
  error.value = ""
  fileLoading.value = false
  loading.value = false
  fileStatus.value = "ok"
  void loadRefs()
  void loadSummary()
}

function closeDialog() {
  summarySeq++
  fileSeq++
  refsSeq++
  loading.value = false
  refsLoading.value = false
  fileLoading.value = false
  error.value = ""
  refsError.value = ""
  summary.value = null
  refs.value = []
  baseRef.value = ""
  targetRef.value = ""
  includeWorktree.value = false
  activeFile.value = ""
  diffText.value = ""
  fileCache.value = {}
  fileStatus.value = "ok"
}

watch(
  () => [props.visible, props.base, props.target] as const,
  ([visible]) => {
    if (!visible) {
      closeDialog()
      return
    }
    openDialog()
  },
  { immediate: true },
)
</script>

<style lang="scss">
@use "../../styles/CompareDialog.scss";
</style>
