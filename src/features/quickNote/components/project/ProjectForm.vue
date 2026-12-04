<template>
  <div
    ref="formRef"
    class="qn-proj-form"
  >
    <!-- 名称 + 状态 -->
    <div class="qn-proj-form__row">
      <input
        v-model="name"
        class="vp-input qn-proj-form__name"
        :placeholder="i18n.projNamePlaceholder"
        @focus="expanded = true"
        @blur="handleBlurCollapse"
      />
      <!-- 状态：共享 Select（纯受控 ⇒ 显式回写 status） -->
      <Select
        v-show="expanded"
        class="qn-proj-form__status"
        :model-value="status"
        :options="statusOptions"
        size="xsmall"
        :aria-label="i18n[STATUS_META[status].labelKey]"
        @update:model-value="(v) => status = toStatus(v)"
      />
      <!-- 次要字段展开/收起（收起态仅保留项目名输入） -->
      <button
        class="qn-icon-btn qn-proj-form__expand-btn"
        :title="expanded ? i18n.formCollapse : i18n.formExpand"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >
        <IconWrapper
          :name="expanded ? 'chevronUp' : 'chevronDown'"
          :size="12"
        />
      </button>
    </div>
    <!-- 当前进度 -->
    <input
      v-show="expanded"
      v-model="currentStep"
      class="vp-input qn-proj-form__field"
      :placeholder="i18n.currentStepPlaceholder"
    />
    <!-- 下一步 -->
    <input
      v-show="expanded"
      v-model="nextStep"
      class="vp-input qn-proj-form__field"
      :placeholder="i18n.nextStepPlaceholder"
    />
    <!-- 卡点 -->
    <input
      v-show="expanded"
      v-model="blockers"
      class="vp-input qn-proj-form__field"
      :placeholder="i18n.blockerPlaceholder"
    />
    <!-- 提交按钮区（编辑模式：保存 + 取消；新增模式：添加项目） -->
    <div
      v-show="expanded"
      class="qn-proj-form__actions"
    >
      <template v-if="editingProject">
        <!-- 取消按钮 -->
        <button
          class="qn-proj-form__cancel-btn"
          @click="emit('cancel')"
        >{{ i18n.cancel }}</button>
        <!-- 保存按钮（编辑模式） -->
        <button
          class="qn-proj-form__save-btn"
          :disabled="!name.trim()"
          @click="handleSubmit"
        >{{ i18n.save }}</button>
      </template>
      <template v-else>
        <!-- 添加项目按钮（新增模式） -->
        <button
          class="qn-proj-form__add-btn"
          :disabled="!name.trim()"
          @click="handleSubmit"
        >
          <IconWrapper
            name="plus"
            :size="12"
          />
          {{ i18n.addProject }}
        </button>
      </template>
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
} from "../../types"
import {
  computed,
  ref,
  watch,
} from "vue"
import IconWrapper from "@/components/IconWrapper.vue"
import Select from "@/components/Select.vue"
import {
  PROJECT_STATUSES,
  STATUS_META,
} from "../../types"

const props = defineProps<{
  i18n: Record<string, string>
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
/** 次要字段（状态/进度/下一步/卡点/提交）是否展开：默认收起为单行项目名输入，聚焦或编辑态展开 */
const expanded = ref(false)
/** 表单根节点（判断失焦后焦点是否仍落在表单内） */
const formRef = ref<HTMLElement | null>(null)

/** 失焦收起：焦点离开表单且项目名为空时回到单行态（内容未提交时不收起，避免输入丢失） */
const handleBlurCollapse = (e: FocusEvent) => {
  const next = e.relatedTarget as Node | null
  if (next && formRef.value?.contains(next)) return
  if (!name.value.trim()) expanded.value = false
}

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

/** 编辑项目变化时回填/清空表单（immediate 确保首次渲染时也不遗漏）；编辑态强制展开次要字段 */
watch(
  () => props.editingProject,
  (p) => {
    if (p) {
      expanded.value = true
      name.value = p.name
      status.value = p.status
      currentStep.value = p.currentStep
      nextStep.value = p.nextStep
      blockers.value = p.blockers
    } else {
      name.value = ""
      status.value = "active"
      currentStep.value = ""
      nextStep.value = ""
      blockers.value = ""
    }
  },
  { immediate: true },
)

/** 提交：编辑模式带 id 提交（不清空，由父清空 editingProject 触发 watch 复位），新增模式提交后清空 */
const handleSubmit = () => {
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
    // 新增模式：提交后立即清空表单，状态复位为「进行中」防止上次选择泄漏到后续新增
    name.value = ""
    status.value = "active"
    currentStep.value = ""
    nextStep.value = ""
    blockers.value = ""
  }
}
</script>

<style scoped lang="scss">
@use "../../styles/ProjectForm.scss";
@use "../../styles/index.scss";
</style>
