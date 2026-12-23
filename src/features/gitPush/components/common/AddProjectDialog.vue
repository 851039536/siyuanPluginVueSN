<!-- 添加 Git 项目弹窗：本地目录 / 从仓库链接克隆（两个入口共用一个提交壳） -->
<template>
  <Teleport to="body">
    <Dialog
      :visible="visible"
      :close-on-escape="!busy"
      :dismissable-mask="!busy"
      @update:visible="onDialogVisible"
    >
      <template #header="{ headerId }">
        <DialogHeading
          :title="i18n.addProjectTitle"
          :title-id="headerId"
        >
          <template #icon>
            <Icon
              icon="mdi:plus-circle-outline"
              height="14"
            />
          </template>
        </DialogHeading>
      </template>
      <!-- 提交中禁止关闭：在共享动作位内覆盖关闭按钮，保留忙碌态 -->
      <template #closebutton>
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="close"
          :title="i18n.close"
          :disabled="busy"
          @click="requestClose"
        />
      </template>

      <div class="gp-add-dialog">
        <div
          class="gp-add-tabs"
          role="tablist"
          :aria-label="i18n.addProjectTitle"
        >
          <button
            class="gp-toggle-chip"
            :class="{ active: mode === 'local' }"
            role="tab"
            :aria-selected="mode === 'local'"
            :disabled="busy"
            @click="mode = 'local'"
          >
            <Icon
              icon="mdi:folder-outline"
              height="10"
            />
            {{ i18n.addFromLocalTab }}
          </button>
          <button
            class="gp-toggle-chip"
            :class="{ active: mode === 'clone' }"
            role="tab"
            :aria-selected="mode === 'clone'"
            :disabled="busy"
            @click="mode = 'clone'"
          >
            <Icon
              icon="mdi:source-repository"
              height="10"
            />
            {{ i18n.addFromLinkTab }}
          </button>
        </div>

        <Input
          v-model="name"
          :label="i18n.projectName"
          size="xsmall"
          :placeholder="i18n.namePlaceholder"
          :disabled="busy"
          autofocus
          @keydown.enter="submitCurrent"
        />

        <template v-if="mode === 'local'">
          <div class="gp-form-group">
            <label class="gp-label">{{ i18n.projectPath }} <span class="gp-label-hint">{{ i18n.crossDeviceHint }}</span></label>
            <PathRowsEditor
              :rows="rows"
              :i18n="i18n"
              :disabled="busy"
              @add="addRow"
              @remove="removeRow"
              @pick="pickRow"
              @submit="submitCurrent"
            />
          </div>
        </template>

        <template v-else>
          <Input
            v-model="url"
            :label="i18n.cloneUrlLabel"
            size="xsmall"
            :placeholder="i18n.cloneUrlPlaceholder"
            :disabled="busy"
            @keydown.enter="submitCurrent"
          />
          <div class="gp-form-group">
            <label class="gp-label">{{ i18n.cloneParentDirLabel }}</label>
            <div class="gp-add-parent-row">
              <Input
                v-model="parentDir"
                class="gp-add-parent-input"
                size="xsmall"
                :placeholder="i18n.cloneParentPlaceholder"
                :disabled="busy"
                readonly
                @keydown.enter="submitCurrent"
              />
              <button
                class="vp-btn vp-btn--ghost vp-btn--xs"
                :title="i18n.selectCloneDir"
                :disabled="busy"
                @click="pickParent"
              >
                <Icon
                  icon="mdi:folder-outline"
                  height="10"
                />
              </button>
            </div>
            <div
              v-if="targetPreview"
              class="gp-add-target"
              :title="targetPreview"
            >
              {{ i18n.cloneTargetHint.replace("{0}", targetPreview) }}
            </div>
          </div>
        </template>

        <Select
          v-model="catId"
          :label="i18n.category"
          size="xsmall"
          :options="categoryOptions"
          :disabled="busy"
        />

        <CloneLogPanel
          v-if="mode === 'clone'"
          :lines="cloneLines"
          :running="cloneRunning"
          :i18n="i18n"
          @clear="cloneClear"
        />

        <div
          v-if="submitError"
          class="gp-error"
        >
          {{ submitError }}
        </div>
      </div>

      <template #footer>
        <div class="gp-add-footer">
          <template v-if="cloneActive">
            <button
              v-if="clonePhase === 'cloning'"
              class="vp-btn vp-btn--ghost vp-btn--sm"
              @click="cancelClone"
            >
              {{ i18n.cloneCancelAction }}
            </button>
            <button
              v-else
              class="vp-btn vp-btn--primary vp-btn--sm"
              disabled
            >
              {{ i18n.cloneAdding }}
            </button>
          </template>
          <template v-else>
            <button
              class="vp-btn vp-btn--ghost vp-btn--sm"
              :disabled="busy"
              @click="requestClose"
            >
              {{ i18n.cancel }}
            </button>
            <button
              class="vp-btn vp-btn--primary vp-btn--sm"
              :disabled="busy || !canSubmit"
              @click="submitCurrent"
            >
              {{ mode === "clone" ? i18n.cloneAddAction : i18n.add }}
            </button>
          </template>
        </div>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
import type { GitProject } from "../../types/storage"
import type { CloneProjectDraft, ProjectAddPayload, ProjectClonePhase } from "../../types/projectAdd"
import type { CloneRunContext } from "../../composables/useRepoClone"
import { Icon } from "@iconify/vue"
import { computed, onBeforeUnmount, ref, watch } from "vue"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import DialogHeading from "@/components/DialogHeading.vue"
import Input from "@/components/Input.vue"
import type { SelectOption } from "@/components/Select.vue"
import Select from "@/components/Select.vue"
import { pickDirectory } from "@/utils/electronDialog"
import { getErrorMessage } from "@/utils/stringUtils"
import { UNGROUPED_ID } from "../../types"
import { usePathRows } from "../../composables/usePathRows"
import { isCloneAbort, useRepoClone } from "../../composables/useRepoClone"
import { cloneUrlForDisplay, normalizeCloneUrl, repoDirNameFromUrl } from "../../utils/cloneSource"
import CloneLogPanel from "./CloneLogPanel.vue"
import PathRowsEditor from "./PathRowsEditor.vue"

const props = defineProps<{
  i18n: Record<string, any>
  categories: { id: string, name: string }[]
  onAdd: (data: ProjectAddPayload) => Promise<GitProject>
  onCloneAndAdd: (
    draft: CloneProjectDraft,
    ctx: CloneRunContext & { onPhase: (phase: ProjectClonePhase) => void },
  ) => Promise<GitProject>
}>()

const visible = defineModel<boolean>("visible", { required: true })

const mode = ref<"local" | "clone">("local")
const name = ref("")
const catId = ref(UNGROUPED_ID)
const url = ref("")
const parentDir = ref("")
const submitError = ref("")
const submitting = ref(false)
const clonePhase = ref<ProjectClonePhase>("cloning")
/** 上一次由链接自动填入的名称；名称仍等于它时，URL 变化可以继续更新 */
const lastSuggestedName = ref("")
const busy = computed(() => submitting.value)

const categoryOptions = computed<SelectOption[]>(() =>
  props.categories.map(c => ({ value: c.id, label: c.name })),
)

const { rows, initEmpty, addRow, removeRow, pickRow, hasValidPath, toPayload } = usePathRows(
  () => props.i18n.selectProjectDirTitle,
)

const {
  lines: cloneLines,
  running: cloneRunning,
  active: cloneActive,
  run: cloneRun,
  finish: cloneFinish,
  cancel: cloneCancel,
  clear: cloneClear,
} = useRepoClone()

const targetPreview = computed(() => {
  const parent = parentDir.value.trim()
  if (!parent || !url.value.trim()) return ""
  try {
    const dirName = repoDirNameFromUrl(url.value)
    const sep = parent.includes("\\") ? "\\" : "/"
    return `${parent.replace(/[\\/]+$/, "")}${sep}${dirName}`
  } catch {
    return ""
  }
})

const canSubmit = computed(() => {
  if (!name.value.trim()) return false
  if (mode.value === "local") return hasValidPath.value
  return !!url.value.trim() && !!parentDir.value.trim()
})

function resetForm(): void {
  mode.value = "local"
  name.value = ""
  catId.value = UNGROUPED_ID
  initEmpty()
  url.value = ""
  parentDir.value = ""
  lastSuggestedName.value = ""
  submitError.value = ""
  submitting.value = false
  clonePhase.value = "cloning"
  cloneClear()
}

watch(visible, (open) => {
  if (open) resetForm()
})

/** URL 是空名时的建议来源；用户手动改过名称后不再覆盖 */
function suggestNameFromUrl(): void {
  if (mode.value !== "clone") return
  let suggested = ""
  try { suggested = repoDirNameFromUrl(url.value) } catch { return }
  if (!suggested) return
  if (!name.value.trim() || name.value === lastSuggestedName.value) name.value = suggested
  lastSuggestedName.value = suggested
}

watch(url, suggestNameFromUrl)
watch(mode, (next) => {
  submitError.value = ""
  if (next === "clone") suggestNameFromUrl()
})

async function pickParent(): Promise<void> {
  if (busy.value) return
  const dir = await pickDirectory(props.i18n.selectCloneDir)
  if (dir) parentDir.value = dir
}

function onDialogVisible(next: boolean): void {
  if (!next) requestClose()
}

function requestClose(): void {
  if (busy.value) return
  visible.value = false
}

function submitCurrent(): void {
  if (mode.value === "local") void submitLocal()
  else void submitClone()
}

async function submitLocal(): Promise<void> {
  if (busy.value) return
  submitError.value = ""
  const trimmedName = name.value.trim()
  const payload = toPayload()
  if (!trimmedName) {
    submitError.value = String(props.i18n.errNeedName)
    return
  }
  if (!payload) {
    submitError.value = String(props.i18n.errNeedPath)
    return
  }
  submitting.value = true
  clonePhase.value = "cloning"
  try {
    await props.onAdd({ name: trimmedName, ...payload, catId: catId.value })
    visible.value = false
  } catch (error: unknown) {
    submitError.value = getErrorMessage(error) || String(props.i18n.errSaveProject)
  } finally {
    submitting.value = false
  }
}

async function submitClone(): Promise<void> {
  if (busy.value) return
  submitError.value = ""
  const trimmedName = name.value.trim()
  if (!trimmedName) {
    submitError.value = String(props.i18n.errNeedName)
    return
  }
  let normalizedUrl = ""
  try {
    normalizedUrl = normalizeCloneUrl(url.value)
    // 提前校验可由链接推导的目录名，避免等用户选完目录才提示非法字符
    repoDirNameFromUrl(normalizedUrl)
  } catch (error: unknown) {
    submitError.value = getErrorMessage(error)
    return
  }
  const parent = parentDir.value.trim()
  if (!parent) {
    submitError.value = String(props.i18n.cloneParentRequired)
    return
  }
  submitting.value = true
  try {
    const project = await cloneRun(
      `$ git clone --progress ${cloneUrlForDisplay(normalizedUrl)}`,
      ({ signal, onOutput }) => props.onCloneAndAdd({
        name: trimmedName,
        categoryId: catId.value,
        parentDir: parent,
        url: normalizedUrl,
      }, {
        signal,
        onOutput,
        onPhase: phase => { clonePhase.value = phase },
      }),
    )
    cloneFinish(String(props.i18n.cloneSuccess).replace("{0}", project.path))
    visible.value = false
  } catch (error: unknown) {
    if (isCloneAbort(error)) {
      cloneFinish(props.i18n.cloneCanceled)
      return
    }
    const message = getErrorMessage(error) || String(props.i18n.errCloneRepo)
    submitError.value = message
    cloneFinish(`${props.i18n.errCloneRepo}: ${message}`)
  } finally {
    submitting.value = false
  }
}

function cancelClone(): void {
  if (clonePhase.value !== "cloning") return
  cloneCancel()
}

onBeforeUnmount(() => {
  if (submitting.value) cloneCancel()
})
</script>

<style lang="scss">
@use "../../styles/AddProjectDialog.scss";
</style>
