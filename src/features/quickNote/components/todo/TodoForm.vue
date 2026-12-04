<template>
  <div
    ref="formRef"
    class="qn-todo-form"
  >
    <div class="qn-todo-form__row qn-todo-form__row--top">
      <!-- 内容输入框（多行，Enter 换行，Ctrl+Enter 快速提交）："输入待办事项，Enter 换行，Ctrl+Enter 快速添加" -->
      <textarea
        ref="inputRef"
        v-model="content"
        class="vp-input qn-todo-form__input qn-todo-form__textarea"
        :rows="expanded ? 2 : 1"
        :placeholder="i18n.todoPlaceholder"
        @focus="expanded = true"
        @blur="handleBlurCollapse"
        @keydown.enter.ctrl.prevent="handleSubmit"
        @keydown.enter.meta.prevent="handleSubmit"
      />
      <!-- AI 润色按钮（新增/编辑模式均可用，流式回填内容） -->
      <button
        class="qn-todo-form__icon-btn"
        :disabled="!content.trim() || polishing"
        :title="i18n.polish"
        @click="handlePolish"
      >
        <IconWrapper
          name="sparkles"
          :size="12"
        />
      </button>
      <!-- 编辑模式：取消 + 保存；新增模式：添加 -->
      <template v-if="editingTodo">
        <!-- 取消按钮 -->
        <button
          class="qn-todo-form__cancel-btn"
          @click="emit('cancel')"
        >{{ i18n.cancel }}</button>
        <!-- 保存按钮 -->
        <button
          class="qn-todo-form__save-btn"
          :disabled="!content.trim()"
          @click="handleSubmit"
        >{{ i18n.save }}</button>
      </template>
      <template v-else>
        <!-- 添加按钮："添加" -->
        <button
          class="qn-todo-form__add-btn"
          :disabled="!content.trim()"
          @click="handleSubmit"
        >
          <IconWrapper
            name="plus"
            :size="12"
          />
        </button>
      </template>
      <!-- 次要字段展开/收起（收起态仅保留单行输入） -->
      <button
        class="qn-icon-btn qn-todo-form__expand-btn"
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

    <div
      v-show="expanded"
      class="qn-todo-form__row"
    >
      <!-- 优先级选择（四个圆形色块） -->
      <div class="qn-todo-form__priorities">
        <button
          v-for="p in TODO_PRIORITIES"
          :key="p"
          class="qn-todo-form__prio"
          :class="{ 'qn-todo-form__prio--active': priority === p }"
          :style="{ background: PRIORITY_META[p].color }"
          :title="i18n[PRIORITY_META[p].labelKey]"
          @click="priority = p"
        />
      </div>

      <!-- 截止日期 -->
      <label class="qn-todo-form__date">
        <IconWrapper
          name="calendar"
          :size="12"
        />
        <input
          v-model="dueDate"
          type="date"
          class="vp-input qn-todo-form__date-input"
        />
      </label>

      <!-- 关联项目下拉：共享 Select（纯受控 ⇒ 显式回写 projectId） -->
      <Select
        class="qn-todo-form__project"
        :model-value="projectId"
        :options="projectOptions"
        size="xsmall"
        :aria-label="i18n.linkProject"
        @update:model-value="(v) => projectId = v === null ? '' : String(v)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import type { PolishFn } from "../../composables/useAiPolish"
/**
 * 速记功能 — 待办新增/编辑表单（共用组件）
 * 自包含表单状态：优先级（紧急/高/中/低）、截止日期、关联项目下拉；
 * 编辑模式通过 editingTodo prop 回填，保存 emit(submit + id)、取消 emit(cancel)；
 * AI 润色函数由父层注入（polish prop），本组件仅负责调用与流式回填，不自行创建 composable
 */
import type {
  ProjectItem,
  TodoItem,
  TodoSubmitPayload,
} from "../../types"
import {
  computed,
  nextTick,
  ref,
  watch,
} from "vue"
import IconWrapper from "@/components/IconWrapper.vue"
import Select from "@/components/Select.vue"
import {
  PRIORITY_META,
  TODO_PRIORITIES,
} from "../../types"
import { polishText } from "../../utils"

const props = defineProps<{
  /** 可关联的项目列表（供下拉选择，空则不显示可选项目） */
  projects: ProjectItem[]
  /** 编辑中的待办（非 null 时为编辑模式，null/undefined 为新增模式） */
  editingTodo?: TodoItem | null
  i18n: Record<string, string>
  /** AI 润色进行中（父层唯一实例的并发锁状态，供按钮 disabled） */
  polishing: boolean
  /** AI 润色函数（父层唯一实例注入） */
  polish: PolishFn
}>()

const emit = defineEmits<{
  submit: [payload: TodoSubmitPayload]
  cancel: []
}>()

// 表单本地状态
const content = ref("")
const priority = ref<TodoItem["priority"]>("medium")
const dueDate = ref<string>("")
const projectId = ref<string>("")
/** 次要字段（优先级/日期/项目）是否展开：默认收起为单行输入，聚焦或编辑态展开 */
const expanded = ref(false)
/** 表单根节点（判断失焦后焦点是否仍落在表单内） */
const formRef = ref<HTMLElement | null>(null)
/** 内容输入框（供 expand 聚焦） */
const inputRef = ref<HTMLTextAreaElement | null>(null)

/** 展开次要字段并聚焦输入框（父层空态「添加待办」入口调用） */
const expand = async () => {
  expanded.value = true
  await nextTick()
  inputRef.value?.focus()
}

defineExpose({ expand })

/** 失焦收起：焦点离开表单且内容为空时回到单行态（内容未提交时不收起，避免输入丢失） */
const handleBlurCollapse = (e: FocusEvent) => {
  const next = e.relatedTarget as Node | null
  if (next && formRef.value?.contains(next)) return
  if (!content.value.trim()) expanded.value = false
}

/** 关联项目选项：空串代表"不关联"（与 projectId 的空值语义一致） */
const projectOptions = computed(() => [
  {
    value: "",
    label: props.i18n.noProject,
  },
  ...props.projects.map((proj) => ({
    value: proj.id,
    label: proj.name,
  })),
])

/** 编辑待办变化时回填/清空表单（immediate 确保首次渲染时也不遗漏）；编辑态强制展开次要字段 */
watch(
  () => props.editingTodo,
  (todo) => {
    if (todo) {
      expanded.value = true
      content.value = todo.content
      priority.value = todo.priority
      dueDate.value = todo.dueDate ?? ""
      projectId.value = todo.projectId ?? ""
    } else {
      content.value = ""
      priority.value = "medium"
      dueDate.value = ""
      projectId.value = ""
    }
  },
  { immediate: true },
)

// AI 润色：调用父层注入的 polish，润色结果流式回填内容草稿（由用户确认后保存）
const { polish } = props

/** AI 润色草稿：缓存原稿 → 清空后流式回填 → 失败恢复原稿并提示（复用共享辅助函数） */
const handlePolish = async () => {
  if (props.polishing) return
  if (!content.value.trim()) return
  await polishText(polish, content, content.value, props.i18n)
}

/** 提交：编辑模式带 id 提交（不清空，由父清空 editingTodo 触发 watch 复位），新增模式提交后清空 */
const handleSubmit = () => {
  if (!content.value.trim()) return
  const payload: TodoSubmitPayload = {
    content: content.value,
    priority: priority.value,
    dueDate: dueDate.value || null,
    projectId: projectId.value || null,
  }
  if (props.editingTodo) {
    payload.id = props.editingTodo.id
  }
  emit("submit", payload)
  if (!props.editingTodo) {
    // 新增模式：提交后立即清空表单，优先级复位为「中」防止上次选择泄漏到后续新增
    content.value = ""
    priority.value = "medium"
    dueDate.value = ""
    projectId.value = ""
  }
}
</script>

<style scoped lang="scss">
@use "../../styles/TodoForm.scss";
@use "../../styles/index.scss";
</style>
