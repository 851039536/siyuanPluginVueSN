<!-- gitPush 分支对比弹窗：提交列表 + 文件清单 + 逐文件差异（三点 diff，只读） -->
<template>
  <Dialog
    :visible="visible"
    :header="`${i18n.compareTitle} · ${project.name}`"
    size="large"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="gp-compare">
      <!-- 左栏：对比范围 / 提交列表 / 文件清单 -->
      <div class="gp-compare__side">
        <div
          class="gp-compare__range"
          :title="`${base} ← ${target}`"
        >
          <code>{{ base }}</code>
          <span>←</span>
          <code>{{ target }}</code>
        </div>
        <div
          v-if="loading"
          class="gp-compare__hint"
        >
          {{ i18n.loading }}
        </div>
        <template v-else>
          <div class="gp-compare__section">
            <div class="gp-compare__section-title">
              {{ i18n.compareCommits.replace("{0}", String(summary?.commits.length ?? 0)) }}
            </div>
            <ul class="gp-compare__commits">
              <li
                v-for="c in summary?.commits ?? []"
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
              {{ i18n.compareFiles.replace("{0}", String(summary?.files.length ?? 0)) }}
            </div>
            <ul class="gp-compare__files">
              <li
                v-for="f in summary?.files ?? []"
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
          v-if="!activeFile"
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
</template>

<script setup lang="ts">
// gitPush 分支对比弹窗：数据全部经 ops.compareRefs / compareFile（只读），
// 本组件只管选中态与渲染；同一文件的补丁在本次打开内缓存，来回切换不重复取数。
import type { DiffStatus, GitProject } from "../../types"
import type { CompareCommit, CompareFileEntry } from "../../utils/compareParse"
import type { DiffLineLinkContext } from "../../utils/repoLinks"
import { computed, ref, watch } from "vue"
import { getErrorMessage } from "@/utils/stringUtils"
import { useCardServices } from "../../composables/useCardServices"
import { parseDiffLines } from "../../utils"
import { resolveProjectLineLinkTarget } from "../../utils/repoLinks"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import DiffLines from "../common/DiffLines.vue"

const props = defineProps<{
  visible: boolean
  project: GitProject
  /** 基线（通常是当前分支） */
  base: string
  /** 目标分支 */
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
const summary = ref<{ commits: CompareCommit[], files: CompareFileEntry[] } | null>(null)

const activeFile = ref("")
const fileLoading = ref(false)
const fileStatus = ref<DiffStatus>("ok")
const diffText = ref("")
/** 本次打开内的逐文件补丁缓存（path → 结果） */
const fileCache = ref<Record<string, { status: DiffStatus, text: string }>>({})

const diffLines = computed(() => parseDiffLines(diffText.value))

const activeEntry = computed(() =>
  summary.value?.files.find((file) => file.path === activeFile.value) ?? null,
)
/** 新侧是 target；三点 diff 的旧侧是 merge-base 而非 base 尖端，故旧侧只给纯引用 */
const lineLink = computed<DiffLineLinkContext>(() => ({
  path: activeFile.value,
  oldPath: activeEntry.value?.oldPath,
  newRef: props.target || null,
  oldRef: null,
  target: resolveProjectLineLinkTarget(props.project),
}))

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

async function loadSummary() {
  if (!props.base || !props.target) return
  loading.value = true
  error.value = ""
  summary.value = null
  activeFile.value = ""
  fileCache.value = {}
  try {
    const result = await ops.compareRefs(props.project.id, props.base, props.target)
    summary.value = result
    const first = result.files[0]?.path ?? ""
    if (first) selectFile(first)
  } catch (e) {
    error.value = getErrorMessage(e) || String(e)
  } finally {
    loading.value = false
  }
}

async function selectFile(path: string) {
  activeFile.value = path
  const cached = fileCache.value[path]
  if (cached) {
    fileStatus.value = cached.status
    diffText.value = cached.text
    return
  }
  fileLoading.value = true
  try {
    const result = await ops.compareFile(props.project.id, props.base, props.target, path)
    fileCache.value = { ...fileCache.value, [path]: result }
    // 取数期间用户可能已切到别的文件：只把结果写回仍处于选中态的那一个
    if (activeFile.value === path) {
      fileStatus.value = result.status
      diffText.value = result.text
    }
  } catch (e) {
    if (activeFile.value === path) {
      fileStatus.value = "error"
      diffText.value = ""
      error.value = getErrorMessage(e) || String(e)
    }
  } finally {
    if (activeFile.value === path) fileLoading.value = false
  }
}

watch(() => props.visible, (visible) => {
  if (!visible) {
    loading.value = false
    fileLoading.value = false
    error.value = ""
    summary.value = null
    activeFile.value = ""
    fileCache.value = {}
    return
  }
  void loadSummary()
})
</script>

<style lang="scss">
@use "../../styles/CompareDialog.scss";
</style>
