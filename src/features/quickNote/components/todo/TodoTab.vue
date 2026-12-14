<!-- 速记 — 待办 Tab（表单 + 按日期分组列表 + 已完成列表） -->
<template>
  <section class="panel-section">
    <!-- 待办新增/编辑表单 -->
    <TodoForm
      :projects="projects"
      :editing-todo="editingTodo"
      :i18n="i18n"
      :polishing="polishing"
      :polish="polish"
      @submit="handleTodoSubmit"
      @cancel="handleTodoCancel"
    />
    <!-- 空态：无任何待办时给出引导（表单就在上方，不再重复操作入口） -->
    <EmptyState
      v-if="isEmpty"
      icon="circleOutline"
      :text="i18n.todoEmpty"
    />
    <div class="todo-group-list">
      <!-- 按日期分组的未完成任务 -->
      <template v-for="group in todoGroups">
        <div
          v-if="group.list.length > 0"
          :key="group.key"
          class="todo-group"
        >
          <!-- 分组标题 -->
          <div class="todo-group__label">
            {{ i18n[GROUP_LABEL_KEYS[group.key]] }}
            <span class="todo-group__count">{{ group.list.length }}</span>
          </div>
          <TodoItem
            v-for="todo in group.list"
            :key="todo.id"
            :todo="todo"
            :overdue="todoList.isOverdue(todo)"
            :project-name="projectNameOf(todo)"
            :i18n="i18n"
            @toggle-done="todoList.toggleDone(todo.id)"
            @rollover="todoList.rolloverToTomorrow(todo.id)"
            @edit="startTodoEdit(todo)"
            @remove="handleTodoRemove(todo.id)"
          />
        </div>
      </template>
      <!-- 已完成待办 -->
      <div
        v-if="doneTodos.length > 0"
        class="todo-group"
      >
        <div class="todo-group__label">
          {{ i18n.done }}
          <span class="todo-group__count">{{ doneTodos.length }}</span>
        </div>
        <TodoItem
          v-for="todo in doneTodos"
          :key="todo.id"
          :todo="todo"
          :overdue="false"
          :project-name="projectNameOf(todo)"
          :i18n="i18n"
          @toggle-done="todoList.toggleDone(todo.id)"
          @rollover="todoList.rolloverToTomorrow(todo.id)"
          @edit="startTodoEdit(todo)"
          @remove="handleTodoRemove(todo.id)"
        />
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { PolishFn } from "../../composables/useAiPolish"
import type { ConfirmDialogApi } from "../../composables/useConfirmDialog"
/**
 * 速记功能 — 待办 Tab
 * 待办新增/编辑表单 + 按日期分组列表 + 已完成列表；持有编辑中待办状态，
 * CRUD 直达 todoList composable，关联项目名经 projectsApi 解析；
 * AI 润色函数由父层注入并透传给 TodoForm（子组件不自行创建 composable）
 */
import type {
  DateGroup,
  QuickNoteI18n,
  TodoItem as TodoItemType,
  TodoSubmitPayload,
} from "../../types"
import type { ProjectsApi } from "../../composables/useProjects"
import type { TodoListApi } from "../../composables/useTodoList"
import {
  computed,
  ref,
} from "vue"
import EmptyState from "../common/EmptyState.vue"
import TodoForm from "./TodoForm.vue"
import TodoItem from "./TodoItem.vue"
import { GROUP_LABEL_KEYS } from "../../types"

const props = defineProps<{
  i18n: QuickNoteI18n
  todoList: TodoListApi
  projectsApi: ProjectsApi
  /** AI 润色进行中（透传 TodoForm） */
  polishing: boolean
  /** AI 润色函数（透传 TodoForm） */
  polish: PolishFn
  /** 删除确认弹窗（父层单实例，本组件只调用 open） */
  confirm: ConfirmDialogApi
}>()

const todoList = props.todoList
const projectsApi = props.projectsApi

/** 可关联项目列表（供 TodoForm 下拉选择） */
const projects = projectsApi.projects

/** 编辑中的待办（null 为新增模式） */
const editingTodo = ref<TodoItemType | null>(null)

/** 按日期分组的未完成任务（今天/明天/本周/更远） */
const todoGroups = computed<Array<{ key: DateGroup, list: TodoItemType[] }>>(() => [
  {
    key: "today",
    list: todoList.groupedPending.value.today,
  },
  {
    key: "tomorrow",
    list: todoList.groupedPending.value.tomorrow,
  },
  {
    key: "week",
    list: todoList.groupedPending.value.week,
  },
  {
    key: "future",
    list: todoList.groupedPending.value.future,
  },
])

/** 已完成待办（按完成时间倒序） */
const doneTodos = todoList.doneTodos

/** 是否无任何待办（未完成分组与已完成列表均为空） */
const isEmpty = computed(() =>
  todoGroups.value.every((group) => group.list.length === 0) && doneTodos.value.length === 0,
)

/** 关联项目名（无则返回空字符串） */
const projectNameOf = (todo: TodoItemType): string =>
  projectsApi.projects.value.find((p) => p.id === todo.projectId)?.name ?? ""

/** 删除待办（经父层确认弹窗二次确认） */
const handleTodoRemove = (id: string): void => {
  props.confirm.open({
    header: props.i18n.deleteConfirm,
    acceptLabel: props.i18n.delete,
    rejectLabel: props.i18n.cancel,
    onConfirm: () => {
      todoList.remove(id)
    },
  })
}

/** 开始编辑待办（回填表单） */
const startTodoEdit = (todo: TodoItemType): void => {
  editingTodo.value = todo
}

/** 提交待办（分发新增/更新） */
const handleTodoSubmit = (payload: TodoSubmitPayload): void => {
  if (payload.id) {
    const {
      id,
      ...patch
    } = payload
    todoList.update(id, patch)
    editingTodo.value = null
  } else {
    todoList.add(payload)
  }
}

/** 取消编辑（清空回填，回到新增模式） */
const handleTodoCancel = (): void => {
  editingTodo.value = null
}
</script>

<style scoped lang="scss">
@use "../../styles/utilities.scss";
</style>
