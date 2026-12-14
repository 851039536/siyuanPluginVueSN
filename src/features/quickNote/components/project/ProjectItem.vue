<!-- 速记 — 项目卡片（状态徽章、进度流程、卡点警示、关联待办进度与折叠列表） -->
<template>
  <div
    class="qn-proj-item"
    :class="{ 'qn-proj-item--blocked': project.status === 'blocked' }"
  >
    <!-- 卡片头部：项目名 + 状态徽章 + 操作 -->
    <div class="qn-proj-item__header">
      <div class="qn-proj-item__title-group">
        <span class="qn-proj-item__name">{{ project.name }}</span>
        <Tag
          size="xsmall"
          :variant="statusVariant"
        >
          {{ i18n[statusMeta.labelKey] }}
        </Tag>
      </div>
      <div class="qn-proj-item__actions">
        <ItemActions
          :i18n="i18n"
          @edit="emit('edit')"
          @remove="emit('remove')"
        />
      </div>
    </div>

    <!-- 进度信息（当前步 → 下一步，箭头式流程感） -->
    <div class="qn-proj-item__flow">
      <div class="qn-proj-item__flow-col">
        <!-- 辅助文字："当前" -->
        <span class="qn-proj-item__flow-label">{{ i18n.currentStep }}</span>
        <span class="qn-proj-item__flow-text">{{ project.currentStep || "—" }}</span>
      </div>
      <IconWrapper
        name="arrowRight"
        :size="12"
        class="qn-proj-item__flow-arrow"
      />
      <div class="qn-proj-item__flow-col">
        <!-- 辅助文字："下一步" -->
        <span class="qn-proj-item__flow-label">{{ i18n.nextStep }}</span>
        <span class="qn-proj-item__flow-text">{{ project.nextStep || "—" }}</span>
      </div>
    </div>

    <!-- 卡点（仅卡住态显示） -->
    <div
      v-if="project.blockers"
      class="qn-proj-item__blocker"
    >
      <IconWrapper
        name="alertCircle"
        :size="12"
      />
      <span>{{ i18n.blockerLabel }}: {{ project.blockers }}</span>
    </div>

    <!-- 关联待办进度 + 折叠列表（无关联待办时整块不渲染） -->
    <div
      v-if="progress.total > 0"
      class="qn-proj-item__todos"
    >
      <div class="qn-proj-item__progress-row">
        <!-- 进度条（共享 ProgressBar：单值进度，右侧旁注已完成数/总数） -->
        <ProgressBar
          class="qn-proj-item__progress"
          size="small"
          :value="progressPercent"
          :show-value="false"
        />
        <span class="qn-proj-item__progress-text">{{ progress.done }}/{{ progress.total }}</span>
      </div>
      <!-- 关联待办折叠切换 -->
      <Button
        class="qn-proj-item__toggle"
        variant="ghost"
        size="xsmall"
        :icon="showTodos ? 'chevronUp' : 'chevronDown'"
        :aria-expanded="showTodos"
        @click="showTodos = !showTodos"
      >
        {{ showTodos ? i18n.hideTodos : i18n.showTodos }}
      </Button>
      <!-- 关联待办列表（折叠显示） -->
      <ul
        v-if="showTodos"
        class="qn-proj-item__todo-list"
      >
        <li
          v-for="todo in linkedTodos"
          :key="todo.id"
          class="qn-proj-item__todo"
          :class="{ 'qn-proj-item__todo--done': todo.done }"
        >
          <IconWrapper
            :name="todo.done ? 'check' : 'circleOutline'"
            :size="12"
          />
          {{ todo.content }}
        </li>
      </ul>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 速记功能 — 项目卡片组件
 * 展示项目状态徽章、进度流程、卡点警示、关联待办进度条与折叠列表；
 * 删除仅 emit 事件，关联待办与进度由父层经 props 注入
 */
import type {
  ProjectItem,
  ProjectProgress,
  QuickNoteI18n,
  TodoItem,
} from "../../types"
import {
  computed,
  ref,
} from "vue"
import Button from "@/components/Button.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import ProgressBar from "@/components/ProgressBar.vue"
import Tag from "@/components/Tag.vue"
import ItemActions from "../common/ItemActions.vue"
import { STATUS_META } from "../../types"

const props = defineProps<{
  project: ProjectItem
  /** 关联待办列表 */
  linkedTodos: TodoItem[]
  /** 完成进度（已完成数/总数） */
  progress: ProjectProgress
  i18n: QuickNoteI18n
}>()

const emit = defineEmits<{
  remove: []
  edit: []
}>()

const showTodos = ref(false)

/** 当前项目状态元数据（标签 i18n 键） */
const statusMeta = computed(() => STATUS_META[props.project.status])

/** 状态徽章颜色族（走共享 Tag 的主题语义色，避免硬编码十六进制） */
const statusVariant = computed<"info" | "success" | "danger">(() => {
  if (props.project.status === "blocked") return "danger"
  if (props.project.status === "completed") return "success"
  return "info"
})

/** 进度百分比（无待办时按 0%） */
const progressPercent = computed(() =>
  props.progress.total === 0 ? 0 : Math.round((props.progress.done / props.progress.total) * 100),
)
</script>

<style scoped lang="scss">
@use "../../styles/ProjectItem.scss";
</style>
