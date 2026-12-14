<!-- 速记 — 「今天要处理的」聚焦区（今日到期/逾期任务 + 卡住项目） -->
<template>
  <div class="qn-today-focus">
    <!-- 区块标题行：整行可点，折叠/展开聚焦区（折叠态仅保留标题 + 计数） -->
    <Button
      class="qn-today-focus__header"
      variant="ghost"
      size="xsmall"
      block
      :icon="collapsed ? 'chevronDown' : 'chevronUp'"
      icon-position="right"
      :aria-expanded="!collapsed"
      aria-controls="qn-today-focus-body"
      @click="collapsed = !collapsed"
    >
      <span class="qn-today-focus__title">
        <IconWrapper
          name="alertCircle"
          :size="12"
        />
        {{ i18n.todayFocus }}
      </span>
      <!-- 计数徽标（0 条不渲染） -->
      <span
        v-if="totalCount > 0"
        class="qn-today-focus__count"
      >{{ totalCount }}</span>
    </Button>

    <!-- 折叠态不渲染列表（v-show 保留 DOM，aria-controls 恒有效） -->
    <div
      id="qn-today-focus-body"
      v-show="!collapsed"
      class="qn-today-focus__body"
    >
      <!-- 无紧急事项时的绿色柔和提示 -->
      <div
        v-if="totalCount === 0"
        class="qn-today-focus__empty"
      >
        <IconWrapper
          name="checkCircle"
          :size="12"
        />
        {{ i18n.todayFocusEmpty }}
      </div>

      <!-- 今日到期 + 逾期任务 + 卡住项目列表（限量 3 条，超出走「还有 N 项」出口） -->
      <ul
        v-else
        class="qn-today-focus__list"
      >
        <!-- 逾期未完成的任务 -->
        <li
          v-for="todo in visibleTodos"
          :key="`t-${todo.id}`"
          class="qn-today-focus__item qn-today-focus__item--todo"
        >
          <IconWrapper
            name="alertCircle"
            :size="11"
          />
          <span class="qn-today-focus__text">{{ todo.content }}</span>
          <span
            v-if="todo.dueDate"
            class="qn-today-focus__due"
            :class="{ 'qn-today-focus__due--overdue': todo.overdue }"
          >{{ todo.dueDate }}</span>
        </li>
        <!-- 卡住的项目 -->
        <li
          v-for="project in visibleProjects"
          :key="`p-${project.id}`"
          class="qn-today-focus__item qn-today-focus__item--project"
        >
          <IconWrapper
            name="folderAlert"
            :size="11"
          />
          <span class="qn-today-focus__text">{{ project.name }}</span>
          <span
            v-if="project.blockers"
            class="qn-today-focus__blocker"
          >{{ project.blockers }}</span>
        </li>
      </ul>

      <!-- 超出限量：跳到待办 Tab 查看完整列表（避免聚焦区自建滚动容器） -->
      <Button
        v-if="restCount > 0"
        class="qn-today-focus__more"
        variant="ghost"
        size="xsmall"
        icon="chevronRight"
        icon-position="right"
        @click="emit('showAll')"
      >
        {{ i18n.focusMore.replace("{n}", String(restCount)) }}
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { ProjectItem, QuickNoteI18n } from "../../types"
import type { TodoFocusItem } from "../../composables/useTodoList"
/**
 * 速记功能 — 「今天要处理的」聚焦区
 * 顶部固定展示今日到期/逾期未完成任务与卡住项目，逾期项红色警示；
 * 标题行可折叠（折叠态仅保留计数），展开态最多渲染 3 条、其余经「还有 N 项」跳到待办 Tab，
 * 聚焦区自身不建立滚动容器（唯一滚动容器为面板 panel-body）；
 * 数据由父层经 props 注入（todayFocus 条目 + 卡住项目），无紧急事项时显示绿色柔和提示
 */
import { computed, ref } from "vue"
import Button from "@/components/Button.vue"
import IconWrapper from "@/components/IconWrapper.vue"

/** 展开态最多渲染的条目数（任务 + 卡住项目合计） */
const MAX_VISIBLE = 3

const props = defineProps<{
  /** 今日到期 + 逾期未完成任务（逾期项排前，含 overdue 标记） */
  focusTodos: TodoFocusItem[]
  /** 卡住项目 */
  blockedProjects: ProjectItem[]
  i18n: QuickNoteI18n
}>()

const emit = defineEmits<{
  /** 超出限量的条目由父层切到待办 Tab 展示 */
  showAll: []
}>()

/** 折叠状态（面板为 persistent 实例，本地状态即可保持，不写入存储） */
const collapsed = ref(false)

/** 总条数 = 今日/逾期任务 + 卡住项目 */
const totalCount = computed(() => props.focusTodos.length + props.blockedProjects.length)
/** 限量内的任务条目（任务优先占位） */
const visibleTodos = computed(() => props.focusTodos.slice(0, MAX_VISIBLE))
/** 限量内的卡住项目（任务占位后剩余额度） */
const visibleProjects = computed(() =>
  props.blockedProjects.slice(0, Math.max(0, MAX_VISIBLE - props.focusTodos.length)),
)
/** 超出限量的剩余条数 */
const restCount = computed(() =>
  totalCount.value - visibleTodos.value.length - visibleProjects.value.length,
)
</script>

<style scoped lang="scss">
@use "../../styles/TodayFocus.scss";
</style>
