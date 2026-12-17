<!-- gitPush 文件历史弹窗：左侧提交历史（--follow 跟随重命名），右侧可切换「逐行归属 / 提交改动」 -->
<template>
  <!-- Teleport 到 body：卡片内弹窗脱离面板 overflow，避免顶部标题栏被裁切 -->
  <Teleport to="body">
    <Dialog
      :visible="visible"
      :closable="false"
      size="large"
      :style="dialogStyle"
      @update:visible="emit('update:visible', $event)"
    >
      <!-- 自定义标题栏：图标 + 标题 + 完整路径 + 关闭（默认标题容不下长路径，且与工作区弹窗顶栏观感一致） -->
      <template #header="{ headerId }">
        <div class="gp-fh__title-row">
          <Icon
            icon="mdi:history"
            height="12"
          />
          <span
            :id="headerId"
            class="gp-fh__title"
          >{{ i18n.fileHistoryTitle.replace("{0}", fileName) }}</span>
          <span
            class="gp-fh__title-path"
            :title="filePath"
          >{{ filePath }}</span>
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
      <div class="gp-fh">
        <!-- 左栏：路径 + 提交历史（点击查看该提交对文件的改动） -->
        <div class="gp-fh__side">
          <div
            class="gp-fh__path"
            :title="filePath"
          >
            {{ filePath }}
          </div>
          <div
            v-if="historyLoading"
            class="gp-fh__hint"
          >
            {{ i18n.loading }}
          </div>
          <div
            v-else-if="historyError"
            class="gp-fh__error"
            role="alert"
          >
            {{ historyError }}
          </div>
          <div
            v-else-if="history.length === 0"
            class="gp-fh__hint"
          >
            {{ i18n.fileHistoryEmpty }}
          </div>
          <template v-else>
            <div class="gp-fh__section-title">
              {{ i18n.fileHistoryCommits.replace("{0}", String(history.length)) }}
            </div>
            <ul class="gp-fh__commits">
              <li
                v-for="entry in history"
                :key="entry.hash"
                role="button"
                tabindex="0"
                :class="{ 'is-active': selected?.hash === entry.hash }"
                :title="`${entry.hash}\n${entry.author} · ${entry.date}`"
                @click="selectCommit(entry)"
                @keydown.enter.prevent="selectCommit(entry)"
                @keydown.space.prevent="selectCommit(entry)"
              >
                <code>{{ entry.hash.slice(0, 7) }}</code>
                <span class="gp-fh__subject">{{ entry.subject }}</span>
                <span class="gp-fh__meta">{{ relativeTime(entry.date, i18n) }}</span>
              </li>
            </ul>
            <div
              v-if="historyTruncated"
              class="gp-fh__hint"
            >
              {{ i18n.fileHistoryTruncated.replace("{0}", String(history.length)) }}
            </div>
          </template>
        </div>

        <!-- 右栏：逐行归属 / 选中提交的改动 -->
        <div class="gp-fh__main">
          <div class="gp-fh__main-head">
            <div class="gp-fh__tabs">
              <Button
                size="xsmall"
                :variant="mode === 'blame' ? 'primary' : 'ghost'"
                @click="showBlame"
              >
                {{ i18n.blameTitle }}
              </Button>
              <Button
                size="xsmall"
                :variant="mode === 'diff' ? 'primary' : 'ghost'"
                :disabled="!selected"
                @click="showDiff"
              >
                {{ i18n.fileHistoryCommitDiff }}
              </Button>
            </div>
            <span
              v-if="selected"
              class="gp-fh__selected"
              :title="`${selected.hash}\n${selected.subject}`"
            >{{ selected.hash.slice(0, 7) }} · {{ selected.subject }}</span>
          </div>

          <!-- 逐行归属 -->
          <template v-if="mode === 'blame'">
            <div
              v-if="blameLoading"
              class="gp-fh__hint"
            >
              {{ i18n.loading }}
            </div>
            <div
              v-else-if="blameError"
              class="gp-fh__error"
              role="alert"
            >
              {{ blameError }}
            </div>
            <div
              v-else-if="blameLines.length === 0"
              class="gp-fh__hint"
            >
              {{ i18n.blameEmpty }}
            </div>
            <template v-else>
              <ol class="gp-blame">
                <li
                  v-for="line in blameLines"
                  :key="line.lineNumber"
                  :title="lineTitle(line)"
                >
                  <span
                    class="gp-blame__hash"
                    :class="{ 'is-dirty': isDirty(line.hash) }"
                  >{{ isDirty(line.hash) ? i18n.blameUncommitted : line.hash.slice(0, 7) }}</span>
                  <span class="gp-blame__no">{{ line.lineNumber }}</span>
                  <pre class="gp-blame__text">{{ line.text || " " }}</pre>
                </li>
              </ol>
              <div
                v-if="blameTruncated"
                class="gp-fh__hint"
              >
                {{ i18n.blameTruncated.replace("{0}", String(blameLines.length)) }}
              </div>
            </template>
          </template>

          <!-- 选中提交的改动 -->
          <template v-else>
            <div
              v-if="patchLoading"
              class="gp-fh__hint"
            >
              {{ i18n.loading }}
            </div>
            <div
              v-else-if="patchError"
              class="gp-fh__error"
              role="alert"
            >
              {{ patchError }}
            </div>
            <div
              v-else-if="patchStatus === 'binary'"
              class="gp-fh__hint"
            >
              {{ i18n.diffBinaryNotice }}
            </div>
            <div
              v-else-if="patchStatus === 'tooLarge'"
              class="gp-fh__hint"
            >
              {{ i18n.diffTooLargeNotice }}
            </div>
            <div
              v-else-if="patchStatus === 'empty'"
              class="gp-fh__hint"
            >
              {{ i18n.diffEmpty }}
            </div>
            <div
              v-else
              class="gp-fh__diff"
            >
              <DiffLines
                :i18n="i18n"
                :lines="diffLines"
                :line-link="lineLink"
              />
            </div>
          </template>
        </div>
      </div>
      <template #footer>
        <div class="gp-fh__footer">
          <Button
            variant="ghost"
            size="small"
            @click="emit('update:visible', false)"
          >
            {{ i18n.close }}
          </Button>
        </div>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
// gitPush 文件历史弹窗：数据全部经 manager.listFileHistory / blameFile / filePatch（只读），
// 本组件只管加载态、错误态与「逐行归属 ↔ 提交改动」切换；补丁按提交缓存，来回点击不重复取数。
import type { DiffStatus, GitProject } from "../../types"
import type { BlameLine } from "../../utils/blameParse"
import type { FileHistoryCommit } from "../../utils/fileHistoryParse"
import type { DiffLineLinkContext } from "../../utils/repoLinks"
import { computed, ref, watch } from "vue"
import { Icon } from "@iconify/vue"
import { getErrorMessage } from "@/utils/stringUtils"
import { useCardServices } from "../../composables/useCardServices"
import {
  formatDate,
  parseDiffLines,
  relativeTime,
  resolveValidPath,
} from "../../utils"
import { resolveProjectLineLinkTarget } from "../../utils/repoLinks"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import DiffLines from "../common/DiffLines.vue"

const props = defineProps<{
  visible: boolean
  project: GitProject
  /** 文件相对仓库根的路径 */
  filePath: string
}>()

const emit = defineEmits<{
  "update:visible": [value: boolean]
}>()

const { services } = useCardServices(() => props.project)
const i18n = services.shared.i18n

const history = ref<FileHistoryCommit[]>([])
const historyLoading = ref(false)
const historyError = ref("")
const historyTruncated = ref(false)

const blameLines = ref<BlameLine[]>([])
const blameLoading = ref(false)
const blameError = ref("")
const blameTruncated = ref(false)

/** 选中提交与右栏模式：打开时默认看逐行归属，点历史提交切到改动 */
const selected = ref<FileHistoryCommit | null>(null)
const mode = ref<"blame" | "diff">("blame")
const patchLoading = ref(false)
const patchStatus = ref<DiffStatus>("ok")
const patchText = ref("")
const patchError = ref("")
/** 本次打开内的补丁缓存（`hash:path` → 结果），来回切换不重复取数 */
const patchCache = ref(new Map<string, { status: DiffStatus, text: string }>())

const diffLines = computed(() => parseDiffLines(patchText.value))

/** 新侧指向所选提交；旧侧无父提交信息，只提供纯引用 */
const lineLink = computed<DiffLineLinkContext>(() => ({
  path: selected.value?.path || props.filePath,
  newRef: selected.value?.hash ?? null,
  oldRef: null,
  target: resolveProjectLineLinkTarget(props.project),
}))

/** 打开序号：快速关开/切文件时只应用最后一次加载结果 */
let loadSeq = 0
/** 补丁请求序号：连续点多个提交时只应用最后一次 */
let patchSeq = 0

const fileName = computed(() => props.filePath.split("/").pop() || props.filePath)

/**
 * 弹窗宽度覆盖 Dialog 的 large 档（680px）：
 * 左栏历史 + 右栏逐行归属/diff 两列并排，680px 下右栏只剩约 350px，代码列频繁横向滚动。
 * 用内联 CSS 变量覆盖（Dialog 的 attrs 会合并到面板元素上），窄屏仍按 94vw 收敛。
 */
const dialogStyle = {
  "--si-dialog-width": "min(1040px, 94vw)",
} as Record<string, string>

/** 未提交行：blame 用 40 个 0 表示工作区改动 */
function isDirty(hash: string): boolean {
  return /^0{40}$/.test(hash)
}

function lineTitle(line: BlameLine): string {
  const when = line.date ? formatDate(line.date) : ""
  const meta = [line.author, when].filter(Boolean).join(" · ")
  return line.summary ? `${meta}\n${line.summary}` : meta
}

function reset() {
  history.value = []
  historyError.value = ""
  historyTruncated.value = false
  blameLines.value = []
  blameError.value = ""
  blameTruncated.value = false
  selected.value = null
  mode.value = "blame"
  patchLoading.value = false
  patchStatus.value = "ok"
  patchText.value = ""
  patchError.value = ""
  patchCache.value = new Map()
  historyLoading.value = false
  blameLoading.value = false
}

async function loadHistory(projectPath: string, path: string, seq: number) {
  historyLoading.value = true
  try {
    const result = await services.manager.listFileHistory(projectPath, path)
    if (seq !== loadSeq) return
    history.value = result.commits
    historyTruncated.value = result.truncated
  } catch (e) {
    if (seq === loadSeq) historyError.value = getErrorMessage(e) || String(e)
  } finally {
    if (seq === loadSeq) historyLoading.value = false
  }
}

async function loadBlame(projectPath: string, path: string, seq: number) {
  blameLoading.value = true
  try {
    const result = await services.manager.blameFile(projectPath, path)
    if (seq !== loadSeq) return
    blameLines.value = result.lines
    blameTruncated.value = result.truncated
  } catch (e) {
    if (seq === loadSeq) blameError.value = i18n.blameReadFailed.replace("{0}", getErrorMessage(e) || String(e))
  } finally {
    if (seq === loadSeq) blameLoading.value = false
  }
}

async function load() {
  const path = props.filePath
  if (!props.visible || !path) return
  const seq = ++loadSeq
  reset()
  const projectPath = resolveValidPath(props.project)
  if (!projectPath) {
    historyError.value = i18n.workspaceFilesNoPath
    blameError.value = i18n.workspaceFilesNoPath
    return
  }
  await Promise.all([
    loadHistory(projectPath, path, seq),
    loadBlame(projectPath, path, seq),
  ])
}

/** 点击历史提交：选中并展示该提交对该文件的改动 */
function selectCommit(entry: FileHistoryCommit) {
  selected.value = entry
  mode.value = "diff"
  void loadPatch(entry)
}

function showBlame() {
  mode.value = "blame"
}

function showDiff() {
  if (selected.value) mode.value = "diff"
}

async function loadPatch(entry: FileHistoryCommit) {
  const projectPath = resolveValidPath(props.project)
  if (!projectPath) return
  const key = `${entry.hash}:${entry.path}`
  const cached = patchCache.value.get(key)
  if (cached) {
    patchStatus.value = cached.status
    patchText.value = cached.text
    patchError.value = ""
    patchLoading.value = false
    return
  }
  const seq = ++patchSeq
  patchLoading.value = true
  patchError.value = ""
  patchText.value = ""
  try {
    const result = await services.manager.filePatch(projectPath, entry.hash, entry.path)
    if (seq !== patchSeq) return
    patchCache.value.set(key, result)
    patchStatus.value = result.status
    patchText.value = result.text
  } catch (e) {
    if (seq === patchSeq) patchError.value = getErrorMessage(e) || String(e)
  } finally {
    if (seq === patchSeq) patchLoading.value = false
  }
}

watch(() => [props.visible, props.filePath], () => { void load() }, { immediate: true })
</script>

<style lang="scss">
@use "../../styles/FileHistoryDialog.scss";
</style>
