<!-- 速记 — 项目新增/编辑表单（名称、状态、当前进度、下一步、卡点） -->
<template>
  <div
    :ref="setFormRef"
    class="qn-proj-form"
  >
    <!-- 名称 + 状态 -->
    <div class="qn-proj-form__row">
      <Input
        class="qn-proj-form__name"
        :model-value="name"
        size="small"
        :placeholder="i18n.projNamePlaceholder"
        :aria-label="i18n.projNamePlaceholder"
        @update:model-value="handleNameInput"
        @focus="expanded = true"
        @blur="handleBlurCollapse"
      />
      <!-- 状态：共享 Select（纯受控 ⇒ 显式回写 status） -->
      <Select
        v-show="expanded"
        class="qn-proj-form__status"
        :model-value="status"
        :options="statusOptions"
        size="small"
        :aria-label="i18n.status"
        @update:model-value="handleStatusInput"
      />
      <!-- 次要字段展开/收起（收起态仅保留项目名输入） -->
      <Button
        class="qn-proj-form__expand-btn"
        variant="ghost"
        size="small"
        :icon="expanded ? 'chevronUp' : 'chevronDown'"
        :title="expanded ? i18n.formCollapse : i18n.formExpand"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      />
    </div>

    <!-- 进度详情：当前 / 下一步两列（窄面板自动单列），卡点独占整行 -->
    <div
      v-show="expanded"
      class="qn-proj-form__grid"
    >
      <Input
        class="qn-proj-form__field"
        :model-value="currentStep"
        size="small"
        :placeholder="i18n.currentStepPlaceholder"
        :aria-label="i18n.currentStepPlaceholder"
        @update:model-value="handleCurrentStepInput"
      />
      <Input
        class="qn-proj-form__field"
        :model-value="nextStep"
        size="small"
        :placeholder="i18n.nextStepPlaceholder"
        :aria-label="i18n.nextStepPlaceholder"
        @update:model-value="handleNextStepInput"
      />
      <Input
        class="qn-proj-form__field qn-proj-form__field--full"
        :model-value="blockers"
        size="small"
        :placeholder="i18n.blockerPlaceholder"
        :aria-label="i18n.blockerPlaceholder"
        @update:model-value="handleBlockersInput"
      />
    </div>

    <!-- 提交按钮区（编辑模式：保存 + 取消；新增模式：添加项目） -->
    <div
      v-show="expanded"
      class="qn-proj-form__actions"
    >
      <template v-if="editingProject">
        <Button
          variant="secondary"
          outlined
          size="small"
          @click="emit('cancel')"
        >
          {{ i18n.cancel }}
        </Button>
        <Button
          variant="primary"
          size="small"
          :disabled="!name.trim()"
          @click="handleSubmit"
        >
          {{ i18n.save }}
        </Button>
      </template>
      <Button
        v-else
        variant="primary"
        size="small"
        icon="plus"
        :disabled="!name.trim()"
        @click="handleSubmit"
      >
        {{ i18n.addProject }}
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 速记功能 — 项目新增/编辑表单（共用组件）
 * 自包含表单状态：名称、状态（进行中/已完成/卡住）、当前进度、下一步、卡点；
 * 新增模式：提交后清空表单；编辑模式：通过 editingProject prop 回填，
 * 保存 emit(submit + id)、取消 emit(cancel)，表单由 watch(editingProject) 自动复位
 */
import type {
  ProjectItem,
  ProjectSubmitPayload,
  QuickNoteI18n,
} from "../../types"
import {
  computed,
  ref,
  watch,
} from "vue"
import Button from "@/components/Button.vue"
import Input from "@/components/Input.vue"
import Select from "@/components/Select.vue"
import { useAutoCollapse } from "../../composables/useAutoCollapse"
import {
  PROJECT_STATUSES,
  STATUS_META,
} from "../../types"

const props = defineProps<{
  i18n: QuickNoteI18n
  /** 编辑中的项目（非 null 时为编辑模式，null/undefined 为新增模式） */
  editingProject?: ProjectItem | null
}>()

const emit = defineEmits<{
  submit: [payload: ProjectSubmitPayload]
  cancel: []
}>()

// 表单本地状态
const name = ref("")
const status = ref<ProjectItem["status"]>("active")
const currentStep = ref("")
const nextStep = ref("")
const blockers = ref("")

/** 次要字段展开态与失焦收起（三个表单共用逻辑） */
const {
  expanded,
  setFormRef,
  expand,
  handleBlurCollapse,
} = useAutoCollapse(() => !!name.value.trim())

/** 状态选项（STATUS_META 提供 i18n 键；值与 ProjectStatus 联合类型一致） */
const statusOptions = computed(() =>
  PROJECT_STATUSES.map((s) => ({
    value: s,
    label: props.i18n[STATUS_META[s].labelKey],
  })),
)

/** Select 载荷收窄为 ProjectStatus：非枚举值回退默认档 */
function toStatus(value: string | number | boolean | null): ProjectItem["status"] {
  const next = value === null ? "" : String(value)
  return (PROJECT_STATUSES as string[]).includes(next)
    ? next as ProjectItem["status"]
    : "active"
}

/** Input 载荷统一收窄为字符串（空值即空串） */
function toText(value: string | number | null): string {
  return value === null ? "" : String(value)
}

const handleNameInput = (value: string | number | null): void => {
  name.value = toText(value)
}

const handleStatusInput = (value: string | number | boolean | null): void => {
  status.value = toStatus(value)
}

const handleCurrentStepInput = (value: string | number | null): void => {
  currentStep.value = toText(value)
}

const handleNextStepInput = (value: string | number | null): void => {
  nextStep.value = toText(value)
}

const handleBlockersInput = (value: string | number | null): void => {
  blockers.value = toText(value)
}

/** 编辑项目变化时回填/清空表单；编辑态强制展开次要字段 */
watch(
  () => props.editingProject,
  (p) => {
    if (p) {
      expand()
      name.value = p.name
      status.value = p.status
      currentStep.value = p.currentStep
      nextStep.value = p.nextStep
      blockers.value = p.blockers
    } else {
      resetForm()
      expanded.value = false
    }
  },
  { immediate: true },
)

/** 重置表单到新增默认值（状态复位为「进行中」防止上次选择泄漏） */
function resetForm(): void {
  name.value = ""
  status.value = "active"
  currentStep.value = ""
  nextStep.value = ""
  blockers.value = ""
}

/** 提交：编辑模式带 id 提交（由父清空 editingProject 触发 watch 复位），新增模式提交后立即清空 */
const handleSubmit = (): void => {
  if (!name.value.trim()) return
  const payload: ProjectSubmitPayload = {
    name: name.value,
    status: status.value,
    currentStep: currentStep.value,
    nextStep: nextStep.value,
    blockers: blockers.value,
  }
  if (props.editingProject) {
    payload.id = props.editingProject.id
  }
  emit("submit", payload)
  if (!props.editingProject) {
    resetForm()
  }
}
</script>

<style scoped lang="scss">
@use "../../styles/ProjectForm.scss";
</style>
