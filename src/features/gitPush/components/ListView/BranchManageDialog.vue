<!-- gitPush 本地分支管理弹窗（列出分支并删除非当前分支；未合并分支需二次确认后强制删除） -->
<template>
  <!-- Teleport 到 body：卡片内弹窗脱离面板 overflow，避免顶部标题栏被裁切 -->
  <Teleport to="body">
    <Dialog
      :visible="visible"
      :closable="false"
      size="small"
      @update:visible="emit('update:visible', $event)"
    >
      <template #header="{ headerId }">
        <div class="gp-card-dialog__title-row">
          <Icon
            icon="mdi:source-branch"
            height="12"
          />
          <span
            :id="headerId"
            class="gp-card-dialog__title"
          >{{ i18n.branchManage }}</span>
          <span
            class="gp-card-dialog__context"
            :title="project.name"
          >{{ project.name }}</span>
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
      <div class="gp-branch-manage">
        <div class="gp-branch-manage__head">
          <p class="gp-branch-manage__hint">
            {{ i18n.branchManageHint }}
          </p>
          <Button
            class="gp-branch-manage__create"
            variant="ghost"
            text
            size="xsmall"
            dense
            icon="plus"
            :title="i18n.branchManageCreate"
            :aria-label="i18n.branchManageCreate"
            @click="emit('create')"
          />
        </div>
        <div
          v-if="!branches.length"
          class="gp-branch-manage__empty"
        >
          {{ i18n.branchManageEmpty }}
        </div>
        <div
          v-for="b in branches"
          :key="b.name"
        >
          <div
            class="gp-branch-manage__row"
            :class="{ 'is-current': b.current }"
          >
            <Icon
              :icon="b.current ? 'mdi:check' : 'mdi:source-branch'"
              height="13"
              class="gp-branch-manage__icon"
            />
            <span
              class="gp-branch-manage__name"
              :title="b.name"
            >{{ b.name }}</span>
            <!-- 上游短名（未设置时不显示，避免一行全是占位符） -->
            <span
              v-if="b.upstream"
              class="gp-branch-manage__upstream"
              :title="b.upstream"
            >→ {{ b.upstream }}</span>
            <Tag
              v-if="b.current"
              size="xsmall"
              variant="secondary"
              :content="i18n.branchCurrentBadge"
            />
            <span class="gp-branch-manage__actions">
              <Button
                variant="ghost"
                size="xsmall"
                dense
                icon="edit"
                :title="i18n.branchRename"
                :aria-label="`${i18n.branchRename} ${b.name}`"
                :disabled="busy || !!deleting"
                @click="startRename(b.name)"
              />
              <Button
                variant="ghost"
                size="xsmall"
                dense
                icon="linkVariant"
                :title="i18n.branchUpstream"
                :aria-label="`${i18n.branchUpstream} ${b.name}`"
                :disabled="busy || !!deleting"
                @click="startUpstream(b.name)"
              />
              <Button
                v-if="!b.current"
                class="gp-branch-manage__delete"
                variant="ghost"
                text
                size="xsmall"
                dense
                icon="deleteOutline"
                :title="i18n.branchDeleteTitle.replace('{0}', b.name)"
                :aria-label="i18n.branchDeleteTitle.replace('{0}', b.name)"
                :disabled="busy || !!deleting"
                @click="askDelete(b.name)"
              />
              <Button
                v-if="!b.current"
                variant="ghost"
                size="xsmall"
                dense
                icon="merge"
                :title="i18n.mergeToCurrent"
                :aria-label="`${i18n.mergeToCurrent} ${b.name}`"
                :disabled="busy || !!deleting"
                @click="emit('merge', b.name)"
              />
              <Button
                v-if="!b.current"
                variant="ghost"
                size="xsmall"
                dense
                icon="textDiff"
                :title="i18n.compareWithCurrent"
                :aria-label="`${i18n.compareWithCurrent} ${b.name}`"
                :disabled="busy || !!deleting"
                @click="emit('compare', b.name)"
              />
            </span>
          </div>
          <!-- 行内编辑：重命名 / 设置上游（不另开弹窗，避免遮罩嵌套） -->
          <div
            v-if="editing && editing.branch === b.name"
            class="gp-branch-manage__editor"
          >
            <template v-if="editing.kind === 'upstream'">
              <Select
                v-model="editing.remote"
                size="xsmall"
                :options="remoteOptions"
              />
            </template>
            <Input
              v-model="editing.value"
              size="xsmall"
              :placeholder="editing.kind === 'rename' ? i18n.branchRenamePlaceholder : i18n.branchUpstreamBranchPlaceholder"
              :disabled="busy"
              @keydown.enter.prevent="confirmEdit"
            />
            <Button
              variant="primary"
              size="xsmall"
              :disabled="busy || !editing.value.trim() || (editing.kind === 'upstream' && !editing.remote)"
              @click="confirmEdit"
            >
              {{ i18n.branchActionConfirm }}
            </Button>
            <Button
              variant="ghost"
              size="xsmall"
              :disabled="busy"
              @click="cancelEdit"
            >
              {{ i18n.cancel }}
            </Button>
          </div>
        </div>
        <!-- 操作失败信息（分支已不存在 / 非法名 / 上游不存在等） -->
        <div
          v-if="error"
          class="gp-branch-manage__error"
          role="alert"
        >
          {{ error }}
        </div>
      </div>
    </Dialog>
  </Teleport>

  <!-- 删除确认必须 Teleport 到 body：它与管理弹窗同为 z-index 10000，只剩 DOM 顺序决胜负；
       管理弹窗已在 body 末尾，不 Teleport 的确认框就排在后面被盖住（实测遮罩盖住确认框）。独立 Teleport 不进上面的子树，避免 Teleport 嵌套。 -->
  <Teleport to="body">
    <ConfirmDialog
      :visible="confirm.visible"
      :header="confirm.force ? i18n.deleteBranchForceConfirm : i18n.deleteBranchConfirm"
      :message="(confirm.force ? i18n.deleteBranchForceBody : i18n.deleteBranchConfirmBody).replace('{0}', confirm.branch)"
      :accept-label="i18n.delete"
      :reject-label="i18n.cancel"
      accept-severity="danger"
      :accept-loading="!!deleting"
      @update:visible="onConfirmVisible"
      @confirm="doDelete"
      @cancel="confirm.visible = false"
    />
  </Teleport>
</template>

<script setup lang="ts">
// gitPush 分支管理弹窗：删除本地分支（默认 -d；未合并时二次确认后 -D），列表由卡片自持数据驱动
import type { BranchInfo, GitProject } from "../../types"
import type { SelectOption } from "@/components/Select.vue"
import { Icon } from "@iconify/vue"
import { computed, ref, watch } from "vue"
import { getErrorMessage } from "@/utils/stringUtils"
import { useCardServices } from "../../composables/useCardServices"
import Button from "@/components/Button.vue"
import ConfirmDialog from "@/components/ConfirmDialog.vue"
import Dialog from "@/components/Dialog.vue"
import Input from "@/components/Input.vue"
import Select from "@/components/Select.vue"
import Tag from "@/components/Tag.vue"

const props = defineProps<{
  visible: boolean
  project: GitProject
  /** 卡片自持分支列表（删除成功后经 bumpCardRefresh 自动重载） */
  branches: BranchInfo[]
}>()

const emit = defineEmits<{
  "update:visible": [value: boolean]
  /** 请求打开「新建分支」弹窗（由卡片顶栏在同一层渲染，避免遮罩嵌套） */
  create: []
  /** 请求把指定分支合并进当前分支（合并确认弹窗同样由卡片顶栏承载） */
  merge: [branch: string]
  /** 请求与指定分支对比（对比弹窗由卡片顶栏承载） */
  compare: [branch: string]
}>()

const { services } = useCardServices(() => props.project)
const { ops, shared, records } = services
const i18n = shared.i18n

/** 正在删除的分支名（空串 = 空闲；同时驱动按钮与确认框的 loading） */
const deleting = ref("")
/** 删除 / 改名 / 设上游共用的写操作在途标记 */
const busy = ref(false)
/** 删除失败信息（在弹窗内呈现，不打断分支列表） */
const error = ref("")
const confirm = ref({ visible: false, branch: "", force: false })

/** 行内编辑器：同一时刻只编辑一个分支，避免多行输入框互相抢焦点 */
type BranchEdit =
  | { kind: "rename", branch: string, value: string }
  | { kind: "upstream", branch: string, value: string, remote: string }
const editing = ref<BranchEdit | null>(null)

/** 上游候选远程：取最近一次推送状态里的远程名（本地读取，不发网络） */
const remoteOptions = computed<SelectOption[]>(() => {
  const status = records.pushStatuses.value[props.project.id]
  return Object.keys(status?.remotes ?? {}).map((name) => ({
    label: name,
    value: name,
  }))
})

function startRename(branch: string) {
  error.value = ""
  editing.value = { kind: "rename", branch, value: branch }
}

function startUpstream(branch: string) {
  error.value = ""
  const remotes = remoteOptions.value
  if (!remotes.length) {
    // 没有任何远程时先提示，而不是让用户在一个空下拉框前干瞪眼
    editing.value = null
    error.value = i18n.branchUpstreamNoRemote
    return
  }
  editing.value = {
    kind: "upstream",
    branch,
    value: branch,
    remote: String(remotes[0].value),
  }
}

function cancelEdit() {
  editing.value = null
}

async function confirmEdit() {
  const draft = editing.value
  if (!draft || busy.value) return
  const value = draft.value.trim()
  if (!value) return
  busy.value = true
  error.value = ""
  try {
    if (draft.kind === "rename") {
      await ops.renameBranch(props.project.id, draft.branch, value)
    } else {
      // 远程分支名与本地同名时省略第二参，交给 BranchOps 走默认同名逻辑
      await ops.setBranchUpstream(props.project.id, draft.branch, draft.remote, value === draft.branch ? undefined : value)
    }
    editing.value = null
  } catch (e) {
    error.value = getErrorMessage(e) || String(e)
  } finally {
    busy.value = false
  }
}

function askDelete(branch: string) {
  error.value = ""
  confirm.value = { visible: true, branch, force: false }
}

/** 删除进行中忽略外部关闭请求，避免确认框消失后结果无处呈现 */
function onConfirmVisible(value: boolean) {
  if (!value && !deleting.value) confirm.value.visible = false
}

async function doDelete() {
  const branch = confirm.value.branch
  if (!branch || deleting.value) return
  deleting.value = branch
  error.value = ""
  try {
    await ops.deleteBranch(props.project.id, branch, confirm.value.force)
    confirm.value.visible = false
  } catch (e) {
    const message = getErrorMessage(e) || String(e)
    // 安全删除被 git 拒绝（分支含未合并提交）→ 同一确认框切换为强制删除说明
    if (!confirm.value.force && /not fully merged|未完全合并|未合并/i.test(message)) {
      confirm.value = { ...confirm.value, force: true }
      return
    }
    confirm.value.visible = false
    error.value = message
  } finally {
    deleting.value = ""
  }
}

watch(() => props.visible, (value) => {
  if (value) return
  confirm.value.visible = false
  editing.value = null
  error.value = ""
})
</script>

<style lang="scss">
@use "../../styles/BranchManageDialog.scss";
</style>
