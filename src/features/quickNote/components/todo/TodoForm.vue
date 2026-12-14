<!-- 速记 — 待办新增/编辑表单（优先级、截止日期、关联项目、AI 润色） -->
<template>
  <div
    :ref="setFormRef"
    class="qn-todo-form"
  >
    <div class="qn-todo-form__row qn-todo-form__row--top">
      <!-- 内容输入框（Enter 换行，Ctrl/⌘+Enter 快速提交） -->
      <Textarea
        v-model="content"
        class="qn-todo-form__input"
        size="small"
        :rows="expanded ? 2 : 1"
        :placeholder="i18n.todoPlaceholder"
        :aria-label="i18n.todoPlaceholder"
        @focus="expanded = true"
        @blur="handleBlurCollapse"
        @keydown="handleKeydown"
      />
      <!-- AI 润色按钮（新增/编辑模式均可用，流式回填内容） -->
      <Button
        class="qn-todo-form__polish"
        variant="ghost"
        size="small"
        icon="sparkles"
        :disabled="!canPolish"
        :title="i18n.polish"
        :aria-label="i18n.polish"
        @click="handlePolish"
      />
      <!-- 编辑模式：取消 + 保存；新增模式：添加 -->
      <template v-if="editingTodo">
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
          :disabled="!content.trim()"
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
        :disabled="!content.trim()"
        :title="i18n.add"
        :aria-label="i18n.add"
        @click="handleSubmit"
      />
      <!-- 次要字段展开/收起（收起态仅保留单行输入） -->
      <Button
        class="qn-todo-form__expand-btn"
        variant="ghost"
        size="small"
        :icon="expanded ? 'chevronUp' : 'chevronDown'"
        :title="expanded ? i18n.formCollapse : i18n.formExpand"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      />
    </div>

    <div
      v-show="expanded"
      class="qn-todo-form__row"
    >
      <!-- 优先级选择（四个圆形色块，无等价共享控件） -->
      <div
        class="qn-todo-form__priorities"
        role="radiogroup"
        :aria-label="i18n.priority"
      >
        <button
          v-for="(p, index) in TODO_PRIORITIES"
          :key="p"
          type="button"
          class="qn-todo-form__prio"
          role="radio"
          :aria-checked="priority === p"
          :tabindex="priority === p ? 0 : -1"
          :class="{ 'qn-todo-form__prio--active': priority === p }"
          :style="{ background: PRIORITY_META[p].color }"
          :title="i18n[PRIORITY_META[p].labelKey]"
          :aria-label="i18n[PRIORITY_META[p].labelKey]"
          @click="priority = p"
          @keydown="handlePriorityKeydown($event, index)"
        />
      </div>

      <!-- 截止日期 -->
      <DatePicker
        class="qn-todo-form__date"
        :model-value="dueDate"
        size="small"
        manual-input
        show-clear
        date-format="yy-mm-dd"
        value-format
        :aria-label="i18n.dueDate"
        @update:model-value="handleDueDate"
      />

      <!-- 关联项目下拉：共享 Select（纯受控 ⇒ 显式回写 projectId） -->
      <Select
        class="qn-todo-form__project"
        :model-value="projectId"
        :options="projectOptions"
        size="small"
        :aria-label="i18n.linkProject"
        @update:model-value="handleProject"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import type { PolishFn } from "../../composables/useAiPolish"
import type {
  ProjectItem,
  QuickNoteI18n,
  TodoItem,
  TodoSubmitPayload,
} from "../../types"
/**
 * 速记功能 — 待办新增/编辑表单（共用组件）
 * 自包含表单状态：优先级（紧急/高/中/低）、截止日期、关联项目下拉；
 * 编辑模式通过 editingTodo prop 回填，保存 emit(submit + id)、取消 emit(cancel)；
 * AI 润色函数由父层注入（polish prop），本组件仅负责调用与流式回填
 */
import {
  computed,
  ref,
  watch,
} from "vue"
import Button from "@/components/Button.vue"
import DatePicker from "@/components/DatePicker.vue"
import Select from "@/components/Select.vue"
import Textarea from "@/components/Textarea.vue"
import { useAutoCollapse } from "../../composables/useAutoCollapse"
import {
  PRIORITY_META,
  TODO_PRIORITIES,
} from "../../types"
import {
  createPolishHandler,
  handleSubmitShortcut,
} from "../../utils"

const props = defineProps<{
  /** 可关联的项目列表（供下拉选择，空则不显示可选项目） */
  projects: ProjectItem[]
  /** 编辑中的待办（非 null 时为编辑模式，null/undefined 为新增模式） */
  editingTodo?: TodoItem | null
  i18n: QuickNoteI18n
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

/** 次要字段（优先级/日期/项目）展开态与失焦收起（三个表单共用逻辑） */
const {
  expanded,
  setFormRef,
  expand,
  handleBlurCollapse,
} = useAutoCollapse(() => !!content.value.trim())

/** 关联项目选项：空串代表「不关联」（与 projectId 的空值语义一致） */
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

/** AI 润色可用性（空内容或润色中禁用） */
const canPolish = computed(() => !!content.value.trim() && !props.polishing)

/** AI 润色：流式回填内容草稿，失败恢复原稿并提示 */
const handlePolish = createPolishHandler(props.polish, () => props.polishing, content, props.i18n)

/** 编辑待办变化时回填/清空表单；编辑态强制展开次要字段 */
watch(
  () => props.editingTodo,
  (todo) => {
    if (todo) {
      expand()
      content.value = todo.content
      priority.value = todo.priority
      dueDate.value = todo.dueDate ?? ""
      projectId.value = todo.projectId ?? ""
    } else {
      resetForm()
      expanded.value = false
    }
  },
  { immediate: true },
)

/** 重置表单到新增默认值（优先级复位为「中」防止上次选择泄漏） */
function resetForm(): void {
  content.value = ""
  priority.value = "medium"
  dueDate.value = ""
  projectId.value = ""
}

/** 提交：编辑模式带 id 提交（由父清空 editingTodo 触发 watch 复位），新增模式提交后立即清空 */
const handleSubmit = (): void => {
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
    resetForm()
  }
}

/** Ctrl/⌘+Enter 快速提交（Enter 仍用于换行） */
const handleKeydown = (event: KeyboardEvent): void => {
  handleSubmitShortcut(event, handleSubmit)
}

/** 日期选择器回写：valueFormat 下为 "YYYY-MM-DD" 字符串，清空时为 null */
const handleDueDate = (value: unknown): void => {
  dueDate.value = typeof value === "string" ? value : ""
}

/** 关联项目回写：空值统一为「不关联」 */
const handleProject = (value: string | number | boolean | null): void => {
  projectId.value = value === null ? "" : String(value)
}

/** 优先级单选组键盘导航（←↑↓→ 循环切换并移动焦点，roving tabindex） */
const handlePriorityKeydown = (event: KeyboardEvent, index: number): void => {
  const last = TODO_PRIORITIES.length - 1
  let next = -1
  if (event.key === "ArrowRight" || event.key === "ArrowDown") next = index === last ? 0 : index + 1
  else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = index === 0 ? last : index - 1
  else return
  event.preventDefault()
  const target = TODO_PRIORITIES[next]
  if (!target) return
  priority.value = target
  const group = (event.currentTarget as HTMLElement).parentElement
  group?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus()
}
</script>

<style scoped lang="scss">
@use "../../styles/TodoForm.scss";
</style>
