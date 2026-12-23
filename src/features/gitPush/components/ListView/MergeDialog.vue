<!-- gitPush 合并分支确认弹窗：打开即预览（只读），确认后执行 --no-ff 合并 -->
<template>
  <!-- Teleport 到 body：卡片内弹窗脱离面板 overflow，避免顶部标题栏被裁切 -->
  <Teleport to="body">
    <Dialog
      :visible="visible"
      size="small"
      @update:visible="emit('update:visible', $event)"
    >
      <template #header="{ headerId }">
        <DialogHeading
          :title="i18n.mergeDialogTitle"
          :title-id="headerId"
          :context="project.name"
        >
          <template #icon>
            <Icon
              icon="mdi:source-branch-sync"
              height="12"
            />
          </template>
        </DialogHeading>
      </template>
      <!-- 合并执行中禁止关闭：在共享动作位内覆盖关闭按钮，保留忙碌态 -->
      <template #closebutton>
        <Button
          variant="ghost"
          size="xsmall"
          dense
          icon="close"
          :title="i18n.close"
          :disabled="busy"
          @click="close"
        />
      </template>
      <div class="gp-merge">
        <p class="gp-merge__target">
          {{ i18n.mergeTargetTip.replace("{0}", branch) }}
        </p>
        <div
          v-if="checking"
          class="gp-merge__hint"
        >
          {{ i18n.mergePreviewChecking }}
        </div>
        <template v-else>
          <!-- 旧版 git 不支持 merge-tree 预览：明确告知「直接合并」，不假装没有冲突 -->
          <div
            v-if="!preview || !preview.supported"
            class="gp-merge__hint"
          >
            {{ i18n.mergePreviewUnsupported }}
          </div>
          <template v-else-if="preview.conflicts.length === 0">
            <div class="gp-merge__hint">
              {{ i18n.mergePreviewClean }}
            </div>
          </template>
          <template v-else>
            <div class="gp-merge__hint gp-merge__hint--warn">
              {{ i18n.mergePreviewConflicts.replace("{0}", String(preview.conflicts.length)) }}
            </div>
            <ul class="gp-merge__conflicts">
              <li
                v-for="path in preview.conflicts"
                :key="path"
                :title="path"
              >
                {{ path }}
              </li>
            </ul>
          </template>
          <div
            v-if="error"
            class="gp-merge__error"
            role="alert"
          >
            {{ error }}
          </div>
        </template>
      </div>
      <template #footer>
        <div class="gp-merge__footer">
          <Button
            variant="ghost"
            size="small"
            :disabled="busy"
            @click="close"
          >
            {{ i18n.cancel }}
          </Button>
          <Button
            variant="primary"
            size="small"
            :disabled="busy || checking || !branch"
            @click="submit"
          >
            {{ i18n.mergeStart }}
          </Button>
        </div>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
// gitPush 合并确认弹窗：预览与执行全部经 ops（MergeOps 负责校验与命令），
// 冲突不是失败——开始合并后若产生冲突，关闭弹窗让卡片冲突区接管解决流程。
import type { GitProject } from "../../types"
import { Icon } from "@iconify/vue"
import { ref, watch } from "vue"
import { showMessage } from "siyuan"
import { getErrorMessage } from "@/utils/stringUtils"
import { useCardServices } from "../../composables/useCardServices"
import Button from "@/components/Button.vue"
import Dialog from "@/components/Dialog.vue"
import DialogHeading from "@/components/DialogHeading.vue"

const props = defineProps<{
  visible: boolean
  project: GitProject
  /** 要合并进当前分支的源分支 */
  branch: string
}>()

const emit = defineEmits<{
  "update:visible": [value: boolean]
}>()

const { services } = useCardServices(() => props.project)
const { ops, shared } = services
const i18n = shared.i18n

const checking = ref(false)
const busy = ref(false)
const error = ref("")
const preview = ref<{ supported: boolean, conflicts: string[] } | null>(null)

/** 打开时预览一次；预览失败不阻断合并（降级为无预览） */
async function loadPreview() {
  if (!props.branch) return
  checking.value = true
  preview.value = null
  try {
    preview.value = await ops.previewMerge(props.project.id, props.branch)
  } catch {
    preview.value = null
  } finally {
    checking.value = false
  }
}

watch(() => props.visible, (visible) => {
  if (!visible) {
    checking.value = false
    busy.value = false
    error.value = ""
    preview.value = null
    return
  }
  void loadPreview()
})

function close() {
  if (busy.value) return
  emit("update:visible", false)
}

async function submit() {
  if (busy.value || !props.branch) return
  busy.value = true
  error.value = ""
  try {
    const result = await ops.handleMergeBranch(props.project.id, props.branch)
    if (result.merged) {
      showMessage(i18n.mergeDone.replace("{0}", props.branch), 4000, "info")
    } else {
      // 冲突态已建立：提示去冲突区解决，弹窗关闭（否则会挡住卡片上的冲突区）
      showMessage(i18n.mergeConflictStarted.replace("{0}", String(result.conflicts.length)), 6000, "info")
    }
    emit("update:visible", false)
  } catch (e) {
    error.value = getErrorMessage(e) || String(e)
  } finally {
    busy.value = false
  }
}
</script>

<style lang="scss">
@use "../../styles/MergeDialog.scss";
</style>
