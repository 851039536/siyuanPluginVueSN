<!-- 冲突处理弹窗：逐文件查看冲突块，按块保留本地/远程（或两边），解决后写回并标记 -->
<template>
  <Teleport to="body">
    <div
      class="gp-mask"
      @click.self="onMaskClick"
    >
      <div class="gp-dialog cfr-dialog">
        <div class="gp-dialog-header">
          <span class="gp-dialog-title">
            {{ i18n.conflictManageTitle }}
            <span class="cfr-type">{{ typeLabel }}</span>
          </span>
          <button
            class="vp-btn vp-btn--ghost vp-btn--xs"
            :disabled="busy"
            @click="onMaskClick"
          >
            <Icon
              icon="mdi:close"
              height="10"
            />
          </button>
        </div>

        <div
          v-if="loading"
          class="gp-loading cfr-loading"
        >
          <Loader />
        </div>

        <div
          v-else-if="loadError"
          class="cfr-error-wrap"
        >
          <div class="cfr-error">
            <Icon
              icon="mdi:alert-circle-outline"
              height="12"
            />
            <span>{{ loadError }}</span>
          </div>
          <Button
            variant="ghost"
            size="xsmall"
            dense
            @click="loadDetails"
          >
            {{ i18n.remoteCommitsRetry }}
          </Button>
        </div>

        <!-- 无冲突文件：可能已全部解决（等待提交），也可能本来就没有 -->
        <div
          v-else-if="files.length === 0"
          class="cfr-empty"
        >
          <Icon
            icon="mdi:check-circle-outline"
            height="14"
          />
          <span>{{ type === "none" ? i18n.conflictNoActiveOp : i18n.conflictAllResolved }}</span>
          <span class="cfr-empty-hint">{{ type === "none" ? "" : i18n.conflictCommitHint }}</span>
        </div>

        <div
          v-else
          class="cfr-body"
        >
          <!-- 左侧：全部冲突文件 -->
          <aside class="cfr-files">
            <div class="cfr-files-head">{{ fmtTemplate(i18n.conflictFileCount, files.length) }}</div>
            <button
              v-for="file in files"
              :key="file.path"
              class="cfr-file"
              :class="{ 'cfr-file--active': file.path === selectedPath }"
              :title="file.path"
              @click="selectFile(file.path)"
            >
              <span class="cfr-file-path">{{ file.path }}</span>
              <span
                v-if="file.code"
                class="cfr-file-code"
                :title="conflictCodeTitle(file.code)"
              >{{ file.code }}</span>
            </button>
          </aside>

          <!-- 右侧：选中文件的冲突块与操作 -->
          <section
            ref="mainEl"
            class="cfr-main"
          >
            <template v-if="selectedFile">
              <div class="cfr-main-head">
                <span
                  class="cfr-main-path"
                  :title="selectedFile.path"
                >{{ selectedFile.path }}</span>
                <span class="cfr-main-actions">
                  <Button
                    variant="ghost"
                    size="xsmall"
                    dense
                    :disabled="busy || !capabilities.canUseOurs"
                    :title="i18n.conflictUseOursHint"
                    @click="resolveWholeFile('ours')"
                  >{{ useOursText }}</Button>
                  <Button
                    variant="ghost"
                    size="xsmall"
                    dense
                    :disabled="busy || !capabilities.canUseTheirs"
                    :title="i18n.conflictUseTheirsHint"
                    @click="resolveWholeFile('theirs')"
                  >{{ useTheirsText }}</Button>
                  <Button
                    v-if="capabilities.canRemove"
                    variant="ghost"
                    size="xsmall"
                    dense
                    :disabled="busy"
                    :title="i18n.conflictRemoveFileHint"
                    @click="removeFile"
                  >{{ i18n.conflictRemoveFile }}</Button>
                  <Button
                    variant="ghost"
                    size="xsmall"
                    dense
                    :disabled="busy"
                    :title="i18n.conflictMarkResolvedHint"
                    @click="markResolved"
                  >{{ i18n.conflictMarkResolved }}</Button>
                </span>
              </div>

              <div
                v-if="fileLoading"
                class="gp-loading cfr-loading"
              >
                <Loader />
              </div>

              <div
                v-else-if="fileError"
                class="cfr-error"
              >
                <Icon
                  icon="mdi:alert-circle-outline"
                  height="12"
                />
                <span>{{ fileError }}</span>
              </div>

              <div
                v-else-if="binaryHint"
                class="cfr-note"
              >
                <Icon
                  icon="mdi:file-alert-outline"
                  height="12"
                />
                <span>{{ binaryHint }}</span>
              </div>

              <template v-else-if="doc">
                <div
                  v-if="!doc.ok"
                  class="cfr-warn"
                >
                  <Icon
                    icon="mdi:alert-outline"
                    height="12"
                  />
                  <span>{{ i18n.conflictUnparsable }}</span>
                </div>

                <div
                  v-if="doc.hunks.length === 0"
                  class="cfr-note"
                >{{ i18n.conflictNoMarkers }}</div>

                <div
                  v-for="hunk in doc.hunks"
                  :key="hunk.index"
                  class="cfr-hunk"
                  :class="{ 'cfr-hunk--active': activeHunk === hunk.index }"
                  :data-hunk-index="hunk.index"
                >
                  <div class="cfr-hunk-head">
                    <span>{{ fmtTemplate(i18n.conflictHunkTitle, hunk.index + 1) }}</span>
                    <span class="cfr-hunk-line">{{ fmtTemplate(i18n.conflictHunkLine, hunk.startLine) }}</span>
                  </div>
                  <div class="cfr-sides">
                    <div class="cfr-side">
                      <div
                        class="cfr-side-btn"
                        :class="{ 'cfr-side-btn--chosen': choices[hunk.index] === 'ours' }"
                        role="button"
                        tabindex="0"
                        :title="i18n.conflictChooseOurs"
                        @click="toggleChoice(hunk.index, 'ours')"
                        @keydown.enter.prevent="toggleChoice(hunk.index, 'ours')"
                        @keydown.space.prevent="toggleChoice(hunk.index, 'ours')"
                      >
                        <span class="cfr-side-label">{{ oursSideText }}<em v-if="hunk.oursLabel"> · {{ hunk.oursLabel }}</em></span>
                        <pre class="cfr-code">{{ previewLines(hunk.ours) }}</pre>
                        <span
                          v-if="hunk.ours.length > HUNK_PREVIEW_LINES"
                          class="cfr-more"
                        >{{ fmtTemplate(i18n.conflictMoreLines, hunk.ours.length - HUNK_PREVIEW_LINES) }}</span>
                      </div>
                    </div>
                    <div class="cfr-side">
                      <div
                        class="cfr-side-btn"
                        :class="{ 'cfr-side-btn--chosen': choices[hunk.index] === 'theirs' }"
                        role="button"
                        tabindex="0"
                        :title="i18n.conflictChooseTheirs"
                        @click="toggleChoice(hunk.index, 'theirs')"
                        @keydown.enter.prevent="toggleChoice(hunk.index, 'theirs')"
                        @keydown.space.prevent="toggleChoice(hunk.index, 'theirs')"
                      >
                        <span class="cfr-side-label">{{ theirsSideText }}<em v-if="hunk.theirsLabel"> · {{ hunk.theirsLabel }}</em></span>
                        <pre class="cfr-code">{{ previewLines(hunk.theirs) }}</pre>
                        <span
                          v-if="hunk.theirs.length > HUNK_PREVIEW_LINES"
                          class="cfr-more"
                        >{{ fmtTemplate(i18n.conflictMoreLines, hunk.theirs.length - HUNK_PREVIEW_LINES) }}</span>
                      </div>
                    </div>
                  </div>
                  <div
                    v-if="hunkDiffs[hunk.index]?.lines.length"
                    class="cfr-hunk-diff"
                  >
                    <div class="cfr-diff-head">
                      <span class="cfr-diff-title">
                        {{ fmtTemplate(i18n.conflictDiffLabel, oursSideText, theirsSideText) }}
                      </span>
                      <span
                        v-if="hunkDiffs[hunk.index]?.truncated"
                        class="cfr-diff-more"
                      >{{ fmtTemplate(i18n.conflictDiffTruncated, HUNK_PREVIEW_LINES) }}</span>
                    </div>
                    <DiffLines
                      :i18n="i18n"
                      :lines="hunkDiffs[hunk.index]!.lines"
                      :show-bar="false"
                      layout="unified"
                      :show-line-numbers="false"
                    />
                  </div>
                  <div class="cfr-hunk-foot">
                    <button
                      class="cfr-choice"
                      :class="{ 'cfr-choice--chosen': choices[hunk.index] === 'both' }"
                      @click="toggleChoice(hunk.index, 'both')"
                    >{{ i18n.conflictChooseBoth }}</button>
                  </div>
                </div>

                <div
                  v-if="doc.hunks.length > 0"
                  class="cfr-apply"
                >
                  <span class="cfr-apply-hint">
                    {{ unresolved === 0 ? i18n.conflictApplyReady : fmtTemplate(i18n.conflictUnresolved, unresolved) }}
                  </span>
                  <span class="cfr-apply-actions">
                    <Button
                      variant="ghost"
                      size="xsmall"
                      dense
                      :disabled="busy || unresolved === 0"
                      :title="i18n.conflictPrevUnresolvedHint"
                      @click="goToUnresolved(-1)"
                    >{{ i18n.conflictPrevUnresolved }}</Button>
                    <Button
                      variant="ghost"
                      size="xsmall"
                      dense
                      :disabled="busy || unresolved === 0"
                      :title="i18n.conflictNextUnresolvedHint"
                      @click="goToUnresolved(1)"
                    >{{ i18n.conflictNextUnresolved }}</Button>
                    <button
                      v-if="hasBothChoice"
                      type="button"
                      class="cfr-choice cfr-order-btn"
                      :title="i18n.conflictBothOrderHint"
                      @click="toggleBothOrder"
                    >{{ bothOrderText }}</button>
                    <Button
                      variant="primary"
                      size="xsmall"
                      :loading="busy"
                      :disabled="busy || !canApply"
                      @click="applyHunkChoices"
                    >{{ i18n.conflictApplyResolved }}</Button>
                  </span>
                </div>
              </template>

              <div
                v-if="actionError"
                class="cfr-error"
              >
                <Icon
                  icon="mdi:alert-circle-outline"
                  height="12"
                />
                <span>{{ actionError }}</span>
              </div>
            </template>

            <div
              v-else
              class="cfr-note"
            >{{ i18n.conflictSelectFile }}</div>
          </section>
        </div>

        <div class="gp-dialog-footer cfr-footer">
          <div class="cfr-footer-info">
            <span>{{ operationHint }}</span>
            <span
              v-if="actionError"
              class="cfr-footer-error"
              :title="actionError"
            >{{ actionError }}</span>
          </div>
          <Button
            variant="ghost"
            size="xsmall"
            :disabled="busy || type === 'none'"
            :title="i18n.conflictAbortHint"
            @click="handleAbortClick"
          >
            {{ abortArmed ? fmtTemplate(i18n.conflictAbortArmed, typeLabel) : i18n.conflictAbort }}
          </Button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
// 冲突处理弹窗：把「整文件选边」升级为「按冲突块选边」。
// 解析与写回逻辑分别在 utils/conflictText（纯函数）与 manager（写锁 + 路径校验）里，本组件只做编排。
import type {
  ConflictDetails,
  ConflictFile,
  ConflictOpType,
  GitProject,
} from "../../types"
import type { ConflictBothOrder, ConflictChoice, ConflictDocument } from "../../utils/conflictText"
import type { ConflictDiffResult } from "../../utils/conflictDiff"
import { Icon } from "@iconify/vue"
import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
} from "vue"
import Button from "@/components/Button.vue"
import Loader from "@/components/Loader.vue"
import { getErrorMessage } from "@/utils/stringUtils"
import { useDialogClose } from "../../composables/useDialogClose"
import { CARD_SERVICES_KEY } from "../../types"
import { resolveValidPath } from "../../utils"
import {
  applyConflictChoices,
  conflictCapabilities,
  parseConflictText,
} from "../../utils/conflictText"
import { buildConflictHunkDiff } from "../../utils/conflictDiff"
import { fmtTemplate } from "../../utils/i18nFormat"
import DiffLines from "./DiffLines.vue"

/** 单侧内容在弹窗里的展示行数上限（超出的行仍会参与写回，只是不渲染，避免长文件撑爆 DOM） */
const HUNK_PREVIEW_LINES = 80

const props = defineProps<{
  i18n: Record<string, any>
  project: GitProject
}>()

const emit = defineEmits<{
  close: []
  /** 发生了写操作（选边/标记/终止）：父层刷新工作区与冲突状态 */
  changed: []
}>()

const services = inject(CARD_SERVICES_KEY)!
const { manager } = services
const projectPath = computed(() => resolveValidPath(props.project))

const loading = ref(true)
const loadError = ref("")
const details = ref<ConflictDetails | null>(null)
const selectedPath = ref("")
const fileLoading = ref(false)
const fileError = ref("")
const doc = ref<ConflictDocument | null>(null)
const binaryHint = ref("")
/** 每个冲突块的选择（null = 尚未选择；长度与 doc.hunks 对齐） */
const choices = ref<(ConflictChoice | null)[]>([])
const busy = ref(false)
const actionError = ref("")
const abortArmed = ref(false)
/** 两边都保留时的顺序；按文件复位，默认保持旧的「当前在前」 */
const bothOrder = ref<ConflictBothOrder>("ours-first")
/** 上一处 / 下一处导航的当前位置；-1 = 尚未导航 */
const activeHunk = ref(-1)
/** 右侧滚动容器，供定位冲突块 */
const mainEl = ref<HTMLElement | null>(null)

const type = computed<ConflictOpType>(() => details.value?.type ?? "none")
const files = computed<ConflictFile[]>(() => details.value?.files ?? [])
const selectedFile = computed(() => files.value.find((f) => f.path === selectedPath.value) ?? null)
const unresolved = computed(() => choices.value.filter((c) => c === null).length)
const canApply = computed(() =>
  !!doc.value && doc.value.ok && doc.value.hunks.length > 0 && unresolved.value === 0 && !busy.value,
)

/** 整文件操作能力：缺 stage 的一侧不允许 checkout，删除型冲突才提供 git rm 收尾 */
const capabilities = computed(() => conflictCapabilities(selectedFile.value?.code))

/** 尚未选择的冲突块下标（导航按钮与键盘快捷键共用） */
const unresolvedIndexes = computed(() => {
  const out: number[] = []
  choices.value.forEach((choice, index) => {
    if (choice === null) out.push(index)
  })
  return out
})

const hasBothChoice = computed(() => choices.value.includes("both"))

/** 与侧边预览同口径：每块只对前 HUNK_PREVIEW_LINES 行计算差异 */
const hunkDiffs = computed<ConflictDiffResult[]>(() => (doc.value?.hunks ?? []).map((hunk) =>
  buildConflictHunkDiff(hunk.ours, hunk.theirs, HUNK_PREVIEW_LINES),
))

const typeLabel = computed(() => {
  switch (type.value) {
    case "merge": return props.i18n.conflictTypeMerge
    case "rebase": return props.i18n.conflictTypeRebase
    case "cherry-pick": return props.i18n.conflictTypeCherryPick
    case "revert": return props.i18n.conflictTypeRevert
    default: return props.i18n.conflictTypeNone
  }
})

/** 底部说明：不同操作类型的「解决之后做什么」不同（merge 提交，其余继续该操作） */
const operationHint = computed(() => {
  switch (type.value) {
    case "merge": return props.i18n.conflictCommitHint
    case "rebase": return props.i18n.conflictContinueHintRebase
    case "cherry-pick": return props.i18n.conflictContinueHintCherryPick
    case "revert": return props.i18n.conflictContinueHintRevert
    default: return props.i18n.conflictStashHint
  }
})

/**
 * 两侧文案。
 *
 * rebase 场景必须区别对待：git 的 `--ours` 指**上游（HEAD）**、`--theirs` 指**你正在重放的提交**，
 * 与 merge 的「本地 / 远程」直觉相反。沿用 merge 文案会让用户按反（把上游当本地全部覆盖）。
 */
const oursSideText = computed(() => {
  switch (type.value) {
    case "rebase": return props.i18n.conflictOursSideRebase
    case "cherry-pick":
    case "revert": return props.i18n.conflictOursSideApplied
    default: return props.i18n.conflictOursSide
  }
})

const theirsSideText = computed(() => {
  switch (type.value) {
    case "rebase": return props.i18n.conflictTheirsSideRebase
    case "cherry-pick": return props.i18n.conflictTheirsSideCherryPick
    case "revert": return props.i18n.conflictTheirsSideRevert
    default: return props.i18n.conflictTheirsSide
  }
})

const useOursText = computed(() => {
  if (type.value === "rebase") return props.i18n.conflictUseOursRebase
  if (type.value === "cherry-pick" || type.value === "revert") return props.i18n.conflictUseOursApplied
  return props.i18n.conflictUseOurs
})

const useTheirsText = computed(() => {
  if (type.value === "rebase") return props.i18n.conflictUseTheirsRebase
  if (type.value === "cherry-pick") return props.i18n.conflictUseTheirsCherryPick
  if (type.value === "revert") return props.i18n.conflictUseTheirsRevert
  return props.i18n.conflictUseTheirs
})

/** 两边都保留时的顺序提示：用操作类型对应的侧名，避免 merge/rebase 语义混淆 */
const bothOrderText = computed(() => fmtTemplate(
  props.i18n.conflictBothOrderLabel,
  bothOrder.value === "ours-first" ? oursSideText.value : theirsSideText.value,
))

function conflictCodeTitle(code: string): string {
  const map: Record<string, string> = {
    UU: props.i18n.conflictCodeUU,
    AA: props.i18n.conflictCodeAA,
    DD: props.i18n.conflictCodeDD,
    DU: props.i18n.conflictCodeDU,
    UD: props.i18n.conflictCodeUD,
    AU: props.i18n.conflictCodeAU,
    UA: props.i18n.conflictCodeUA,
  }
  return map[code] || code
}

function previewLines(lines: string[]): string {
  return lines.slice(0, HUNK_PREVIEW_LINES).join("\n") || " "
}

async function loadDetails() {
  loading.value = true
  loadError.value = ""
  actionError.value = ""
  try {
    details.value = await manager.getConflictDetails(projectPath.value)
    const next = files.value.find((f) => f.path === selectedPath.value) ?? files.value[0]
    selectedPath.value = next?.path ?? ""
    if (selectedPath.value) await loadFile(selectedPath.value)
    else {
      doc.value = null
      choices.value = []
    }
  } catch (e: unknown) {
    loadError.value = `${props.i18n.conflictLoadFailed}：${getErrorMessage(e) || String(e)}`
  } finally {
    loading.value = false
  }
}

async function loadFile(path: string) {
  fileLoading.value = true
  fileError.value = ""
  binaryHint.value = ""
  doc.value = null
  choices.value = []
  bothOrder.value = "ours-first"
  activeHunk.value = -1
  try {
    const result = await manager.readConflictFile(projectPath.value, path)
    if (result.tooLarge) {
      binaryHint.value = props.i18n.conflictTooLarge
      return
    }
    if (result.binary) {
      binaryHint.value = props.i18n.conflictBinary
      return
    }
    const parsed = parseConflictText(result.content)
    doc.value = parsed
    choices.value = Array.from({ length: parsed.hunks.length }, () => null)
  } catch (e: unknown) {
    const message = getErrorMessage(e) || String(e)
    fileError.value = /ENOENT|no such file/i.test(message)
      ? props.i18n.conflictFileMissing
      : `${props.i18n.conflictReadFailed}：${message}`
  } finally {
    fileLoading.value = false
  }
}

async function selectFile(path: string) {
  if (path === selectedPath.value) return
  selectedPath.value = path
  abortArmed.value = false
  await loadFile(path)
}

function toggleChoice(index: number, choice: ConflictChoice) {
  const next = [...choices.value]
  next[index] = next[index] === choice ? null : choice
  choices.value = next
}

function toggleBothOrder() {
  bothOrder.value = bothOrder.value === "ours-first" ? "theirs-first" : "ours-first"
}

/** 把目标冲突块滚到右侧容器中部；导航只负责定位，不改变选择 */
function scrollToHunk(index: number) {
  const el = mainEl.value?.querySelector<HTMLElement>(`[data-hunk-index="${index}"]`)
  el?.scrollIntoView?.({ block: "center", behavior: "smooth" })
}

/** 跳到上一处 / 下一处尚未选择的冲突块；找不到时循环到另一端 */
function goToUnresolved(direction: 1 | -1) {
  const indexes = unresolvedIndexes.value
  if (indexes.length === 0) return
  const current = activeHunk.value
  let next: number | undefined
  if (current < 0) {
    next = direction === 1 ? indexes[0] : indexes[indexes.length - 1]
  } else if (direction === 1) {
    next = indexes.find((i) => i > current) ?? indexes[0]
  } else {
    next = [...indexes].reverse().find((i) => i < current) ?? indexes[indexes.length - 1]
  }
  activeHunk.value = next
  void nextTick(() => scrollToHunk(next))
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable
}

/** Alt+↑/↓：按未解决块导航（输入框内不接管，避免影响文本操作） */
function handleNavKeydown(event: KeyboardEvent) {
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return
  if (busy.value || isTypingTarget(event.target) || unresolvedIndexes.value.length === 0) return
  event.preventDefault()
  goToUnresolved(event.key === "ArrowDown" ? 1 : -1)
}

/** 写操作成功后统一收尾：通知父层刷新 → 重载冲突列表 → 自动跳到下一个未解决文件 */
async function afterWrite() {
  emit("changed")
  await loadDetails()
}

async function applyHunkChoices() {
  const current = doc.value
  if (!current || !selectedFile.value || !canApply.value) return
  busy.value = true
  actionError.value = ""
  try {
    const content = applyConflictChoices(current, choices.value as ConflictChoice[], {
      bothOrder: bothOrder.value,
    })
    await manager.resolveConflictWithContent(projectPath.value, selectedFile.value.path, content)
    await afterWrite()
  } catch (e: unknown) {
    actionError.value = `${props.i18n.conflictWriteFailed}：${getErrorMessage(e) || String(e)}`
  } finally {
    busy.value = false
  }
}

async function resolveWholeFile(strategy: "ours" | "theirs") {
  if (!selectedFile.value || busy.value) return
  if (strategy === "ours" && !capabilities.value.canUseOurs) return
  if (strategy === "theirs" && !capabilities.value.canUseTheirs) return
  busy.value = true
  actionError.value = ""
  try {
    await manager.resolveConflictFile(projectPath.value, selectedFile.value.path, strategy)
    await afterWrite()
  } catch (e: unknown) {
    actionError.value = getErrorMessage(e) || String(e)
  } finally {
    busy.value = false
  }
}

async function markResolved() {
  if (!selectedFile.value || busy.value) return
  busy.value = true
  actionError.value = ""
  try {
    await manager.stageFile(projectPath.value, selectedFile.value.path)
    await afterWrite()
  } catch (e: unknown) {
    actionError.value = getErrorMessage(e) || String(e)
  } finally {
    busy.value = false
  }
}

/** 删除型冲突收尾：git rm -f 即「接受删除」 */
async function removeFile() {
  if (!selectedFile.value || busy.value) return
  if (!capabilities.value.canRemove) return
  busy.value = true
  actionError.value = ""
  try {
    await manager.removeConflictFile(projectPath.value, selectedFile.value.path)
    await afterWrite()
  } catch (e: unknown) {
    actionError.value = getErrorMessage(e) || String(e)
  } finally {
    busy.value = false
  }
}

/** 终止是破坏性操作（丢弃本次合并/变基已产生的解决结果），第一次点击只进入确认态 */
function handleAbortClick() {
  if (busy.value) return
  if (!abortArmed.value) {
    abortArmed.value = true
    return
  }
  void abortOperation()
}

async function abortOperation() {
  busy.value = true
  actionError.value = ""
  try {
    await manager.abortConflictOperation(projectPath.value)
    emit("changed")
    abortArmed.value = false
    await loadDetails()
  } catch (e: unknown) {
    actionError.value = getErrorMessage(e) || String(e)
  } finally {
    busy.value = false
  }
}

const { onMaskClick } = useDialogClose({
  onClose: () => emit("close"),
  busy,
  lockBodyScroll: true,
})

onMounted(() => {
  window.addEventListener("keydown", handleNavKeydown)
  void loadDetails()
})

onBeforeUnmount(() => {
  window.removeEventListener("keydown", handleNavKeydown)
})
</script>

<style lang="scss">
@use "../../styles/ConflictResolveDialog.scss";
@use "../../styles/index.scss";
</style>
