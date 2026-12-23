<!-- gitPush 新建本地分支弹窗：名称 + 可选起始点（分支 / Tag / 提交）+ 创建后切换 -->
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
          :title="i18n.branchCreateTitle"
          :title-id="headerId"
          :context="project.name"
        >
          <template #icon>
            <Icon
              icon="mdi:source-branch"
              height="12"
            />
          </template>
        </DialogHeading>
      </template>
      <!-- 创建分支期间禁止关闭：在共享动作位内覆盖关闭按钮，保留忙碌态 -->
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
      <div class="gp-branch-create">
        <label class="gp-branch-create__field">
          <span class="gp-branch-create__label">{{ i18n.branchCreateName }}</span>
          <Input
            v-model="name"
            size="small"
            :placeholder="i18n.branchCreateNamePlaceholder"
            :disabled="busy"
            @keydown.enter.prevent="submit"
          />
        </label>
        <label class="gp-branch-create__field">
          <span class="gp-branch-create__label">{{ i18n.branchCreateStart }}</span>
          <Input
            v-model="start"
            size="small"
            :placeholder="i18n.branchCreateStartPlaceholder"
            :disabled="busy"
            @keydown.enter.prevent="submit"
          />
        </label>
        <Checkbox
          v-model="checkout"
          size="xsmall"
          :disabled="busy"
        >
          {{ i18n.branchCreateCheckout }}
        </Checkbox>
        <!-- 创建失败信息（非法名 / 已存在 / 脏工作区 / 起始点不存在） -->
        <div
          v-if="error"
          class="gp-branch-create__error"
          role="alert"
        >
          {{ error }}
        </div>
      </div>
      <template #footer>
        <div class="gp-branch-create__footer">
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
            :disabled="!name.trim() || busy"
            @click="submit"
          >
            {{ i18n.branchCreateSubmit }}
          </Button>
        </div>
      </template>
    </Dialog>
  </Teleport>
</template>

<script setup lang="ts">
// gitPush 新建分支弹窗：校验与写操作全在 BranchOps（合法名 / 重名 / 起始点 / 脏工作区），
// 这里只收集输入与呈现错误；创建成功由卡片的分支列表脏标记自动重载。
import type { GitProject } from "../../types"
import { Icon } from "@iconify/vue"
import { ref, watch } from "vue"
import { getErrorMessage } from "@/utils/stringUtils"
import { useCardServices } from "../../composables/useCardServices"
import Button from "@/components/Button.vue"
import Checkbox from "@/components/Checkbox.vue"
import Dialog from "@/components/Dialog.vue"
import DialogHeading from "@/components/DialogHeading.vue"
import Input from "@/components/Input.vue"

const props = defineProps<{
  visible: boolean
  project: GitProject
}>()

const emit = defineEmits<{
  "update:visible": [value: boolean]
}>()

const { services } = useCardServices(() => props.project)
const { ops, shared } = services
const i18n = shared.i18n

const name = ref("")
/** 起始点：分支 / Tag / 提交；留空 = 当前 HEAD */
const start = ref("")
const checkout = ref(true)
const busy = ref(false)
const error = ref("")

watch(() => props.visible, (visible) => {
  if (!visible) return
  name.value = ""
  start.value = ""
  checkout.value = true
  error.value = ""
  busy.value = false
})

function close() {
  if (busy.value) return
  emit("update:visible", false)
}

async function submit() {
  if (busy.value) return
  const branch = name.value.trim()
  if (!branch) return
  busy.value = true
  error.value = ""
  try {
    await ops.createBranch(props.project.id, branch, {
      ...(start.value.trim() ? { start: start.value.trim() } : {}),
      checkout: checkout.value,
    })
    emit("update:visible", false)
  } catch (e) {
    error.value = getErrorMessage(e) || String(e)
  } finally {
    busy.value = false
  }
}
</script>

<style lang="scss">
@use "../../styles/BranchCreateDialog.scss";
</style>
