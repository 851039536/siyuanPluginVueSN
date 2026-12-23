<!-- 速记 — 弹窗主面板壳层（聚焦区 + 四大 Tab 导航 + 缩放把手 + 状态同步 + composable 编排） -->
<template>
  <div class="quick-note-panel">
    <!-- 最小化态：纯图标小按钮，按住可拖动，点击展开 -->
    <MiniBar
      v-if="minimized"
      :i18n="i18n"
      :count="pendingCount"
      @drag="props.manager.startDrag($event)"
      @restore="handleMiniBarClick"
    />

    <!-- 展开态：完整面板 -->
    <template v-else>
      <PanelHeader
        :i18n="i18n"
        :position="position"
        :collapse-icon="collapseIcon"
        @drag="props.manager.startDrag($event)"
        @select-position="handleSelectPreset"
        @minimize="handleToggleMinimize"
        @close="props.onClose?.()"
      />

      <!-- 「今天要处理的」聚焦区（今日到期/逾期任务 + 卡住项目标红）；数据就绪前不渲染 -->
      <TodayFocus
        v-if="loaded"
        :focus-todos="todayFocus"
        :blocked-projects="blockedProjects"
        :i18n="i18n"
        @show-all="handleFocusShowAll"
      />

      <PanelTabs
        :i18n="i18n"
        :active="activeTab"
        :counts="visibleCounts"
        @update:active="activeTab = $event"
      />

      <!-- Tab 内容区（唯一滚动容器）；数据就绪前渲染骨架屏，加载失败渲染重试入口 -->
      <div
        ref="panelBodyRef"
        class="panel-body"
        :aria-busy="!loaded"
      >
        <template v-if="loaded">
          <!-- KeepAlive 保留各 Tab 表单草稿与编辑态，切 Tab 不再丢失输入 -->
          <KeepAlive>
            <TodoTab
              v-if="activeTab === 'todo'"
              id="qn-tabpanel-todo"
              role="tabpanel"
              aria-labelledby="qn-tab-todo"
              :i18n="i18n"
              :todo-list="todoList"
              :projects-api="projectsApi"
              :polishing="polishing"
              :polish="polish"
              :confirm="confirmDialog"
            />

            <InspirationTab
              v-else-if="activeTab === 'inspiration'"
              id="qn-tabpanel-inspiration"
              role="tabpanel"
              aria-labelledby="qn-tab-inspiration"
              :i18n="i18n"
              :inspirations="inspirations"
              :polishing="polishing"
              :polish="polish"
              :confirm="confirmDialog"
            />

            <ProjectTab
              v-else-if="activeTab === 'project'"
              id="qn-tabpanel-project"
              role="tabpanel"
              aria-labelledby="qn-tab-project"
              :i18n="i18n"
              :projects-api="projectsApi"
              :confirm="confirmDialog"
            />

            <WeeklyReview
              v-else
              id="qn-tabpanel-review"
              role="tabpanel"
              aria-labelledby="qn-tab-review"
              :i18n="i18n"
              :review="review"
            />
          </KeepAlive>
        </template>

        <!-- 加载失败：不渲染表单，避免在空数据上继续编辑并覆盖既有记录 -->
        <div
          v-else-if="loadError"
          class="qn-load-error"
          role="alert"
        >
          <IconWrapper
            name="alertCircle"
            :size="16"
          />
          <span>{{ i18n.loadFailed }}</span>
          <Button
            variant="primary"
            size="xsmall"
            @click="loadData"
          >
            {{ i18n.retry }}
          </Button>
        </div>

        <!-- 数据未就绪：骨架屏占位（替代白屏） -->
        <PanelSkeleton
          v-else
          :label="i18n.loading"
        />
      </div>

      <!-- 删除二次确认弹窗（三个 Tab 共用，状态由 index.vue 单实例持有） -->
      <Teleport to="body">
        <ConfirmDialog
          :visible="confirmDialog.state.value.visible"
          :header="confirmDialog.state.value.header"
          :accept-label="confirmDialog.state.value.acceptLabel"
          :reject-label="confirmDialog.state.value.rejectLabel"
          accept-severity="danger"
          @confirm="confirmDialog.confirm"
          @cancel="confirmDialog.cancel"
          @update:visible="(v) => !v && confirmDialog.cancel()"
        />
      </Teleport>

      <!-- 右下角缩放把手（按住拖拽调整面板大小） -->
      <div
        class="quick-note-resize-handle"
        :title="i18n.resize"
        @pointerdown="props.manager.startResize($event)"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
/**
 * 速记 — 弹窗主面板壳层
 * 顶部页头 + 「今天要处理的」聚焦区 + Tab 导航；四个 Tab 内容由独立组件承载，
 * 此处仅负责壳层编排、数据加载/失败重试、定位/最小化状态同步与滚动位置记忆
 */
import type { Plugin } from "siyuan"
import type { QuickNoteManager } from "./index"
import type {
  QuickNoteI18n,
  QuickNotePlacement,
  QuickNotePosition,
  QuickNoteTabKey,
} from "./types"
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  watch,
} from "vue"
import { pushMsg } from "@/api"
import Button from "@/components/Button.vue"
import ConfirmDialog from "@/components/ConfirmDialog.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import MiniBar from "./components/shell/MiniBar.vue"
import PanelHeader from "./components/shell/PanelHeader.vue"
import PanelSkeleton from "./components/shell/PanelSkeleton.vue"
import PanelTabs from "./components/shell/PanelTabs.vue"
import InspirationTab from "./components/inspiration/InspirationTab.vue"
import ProjectTab from "./components/project/ProjectTab.vue"
import WeeklyReview from "./components/review/WeeklyReview.vue"
import TodayFocus from "./components/today/TodayFocus.vue"
import TodoTab from "./components/todo/TodoTab.vue"
import { useAiPolish } from "./composables/useAiPolish"
import { useConfirmDialog } from "./composables/useConfirmDialog"
import { useInspirations } from "./composables/useInspirations"
import { useProjects } from "./composables/useProjects"
import { useTodoList } from "./composables/useTodoList"
import { useWeeklyReview } from "./composables/useWeeklyReview"
import {
  POSITION_COLLAPSE_ICONS,
  QUICK_NOTE_MASK_MINIMIZE_EVENT,
  QUICK_NOTE_STATE_EVENT,
} from "./types"

const props = defineProps<{
  plugin: Plugin
  i18n: QuickNoteI18n
  manager: QuickNoteManager
  onClose?: () => void
}>()

// i18n 文案（script 内多处引用）
const i18n = props.i18n

// ==================== 四大 composable ====================
const todoList = useTodoList(props.manager.storage, i18n)
const inspirations = useInspirations(props.manager.storage, i18n)
// 关联待办列表经构造参数注入，供项目进度计算与删除时跨槽落盘
const projectsApi = useProjects(props.manager.storage, todoList.todos, i18n)
// 复盘为纯计算派生
const review = useWeeklyReview(todoList.todos, projectsApi.projects)
// AI 润色：此处唯一实例，经 props 下传三个使用点，保证 polishing 并发锁跨入口生效
const {
  polishing,
  polish,
} = useAiPolish(props.plugin)
// 删除二次确认：单实例持有，经 props 下传三个 Tab
const confirmDialog = useConfirmDialog()

// ==================== Tab 导航 ====================
const activeTab = ref<QuickNoteTabKey>("todo")

/** 零计数（数据未就绪时传给 Tab 栏，避免 0→N 跳动） */
const EMPTY_COUNTS: Record<QuickNoteTabKey, number> = {
  todo: 0,
  inspiration: 0,
  project: 0,
  review: 0,
}

/** 各 Tab 条目计数：待办=未完成、灵感=总数（不随筛选变化）、项目=未完成，复盘为派生统计不计数 */
const tabCounts = computed<Record<QuickNoteTabKey, number>>(() => ({
  todo: todoList.pendingCount.value,
  inspiration: inspirations.inspirations.value.length,
  project: projectsApi.visibleProjects.value.filter((p) => p.status !== "completed").length,
  review: 0,
}))

/** 聚焦区「还有 N 项」出口：切到待办 Tab 查看完整列表 */
const handleFocusShowAll = (): void => {
  activeTab.value = "todo"
}

// ==================== 定位/最小化（沿用 Manager 机制） ====================
const position = ref<QuickNotePlacement>(props.manager.getPosition())
const minimized = ref(props.manager.isMinimized())
/** 头部收起按钮的方向图标（最小化态本身固定为纯图标小按钮） */
const collapseIcon = computed(() => POSITION_COLLAPSE_ICONS[position.value])

// ==================== 壳层数据访问 ====================
/** 数据是否已从存储加载完成 */
const loaded = ref(false)
/** 加载进行中（防重入） */
const loading = ref(false)
/** 加载是否失败（失败时不渲染表单，避免空数据回写） */
const loadError = ref(false)
/** Tab 内容区滚动容器（滚动位置按 Tab 记忆） */
const panelBodyRef = ref<HTMLElement | null>(null)
/** 各 Tab 的滚动位置（KeepAlive 不保证父级滚动容器位置，需手动记忆恢复） */
const scrollTopByTab: Record<string, number> = {}
/** 未完成待办计数（最小化图标徽标用） */
const pendingCount = todoList.pendingCount
/** 今日到期 + 逾期未完成任务（聚焦区用） */
const todayFocus = todoList.todayFocus
/** 卡住项目（聚焦区用） */
const blockedProjects = projectsApi.blockedProjects

/** 仅数据就绪后展示计数（避免 0→N 跳动） */
const visibleCounts = computed(() => (loaded.value ? tabCounts.value : EMPTY_COUNTS))

// ==================== 定位/最小化事件 ====================
/**
 * 从 Manager 同步权威状态
 * 面板为 persistent 实例，reset / 初始化回放等外部路径改动 Manager 状态时，
 * 本地 ref 不会自动更新，必须经 quickNoteStateChange 事件拉回
 */
const syncFromManager = (): void => {
  position.value = props.manager.getPosition()
  minimized.value = props.manager.isMinimized()
  // 面板重开 / 状态回放时校准日期基准：常驻面板跨天后分组与复盘周界不滞留
  todoList.refreshNow()
  review.refreshNow()
}

/**
 * 从存储加载统一数据快照并分发给三个 composable。
 * 失败时保持 loaded=false 并展示重试入口 —— 空列表一旦可编辑，新增就会覆盖旧数据。
 */
const loadData = async (): Promise<void> => {
  if (loading.value) return
  loading.value = true
  loadError.value = false
  try {
    // 单次读取统一数据槽后分发，避免三次重复 IO 与加载期竞态
    const snapshot = await props.manager.storage.loadAll()
    await todoList.load(snapshot)
    await inspirations.load(snapshot)
    await projectsApi.load(snapshot)
    loaded.value = true
    // load 期间 Manager 状态可能已变化（例如 init 完成后的回放），统一再同步一次
    syncFromManager()
  } catch (err) {
    console.error("[quickNote] 数据加载失败:", err)
    loadError.value = true
    pushMsg(i18n.loadFailed, 5000, "error")
  } finally {
    loading.value = false
  }
}

const handleSelectPreset = (pos: QuickNotePosition): void => {
  position.value = pos
  props.manager.setPosition(pos).catch((err) => {
    console.error("[quickNote] 位置保存失败:", err)
    pushMsg(i18n.saveFailed, 5000, "error")
  })
}

const handleToggleMinimize = (): void => {
  minimized.value = !minimized.value
  props.manager.setMinimized(minimized.value)
}

const handleMaskMinimize = (): void => {
  if (minimized.value) return
  handleToggleMinimize()
}

const handleMiniBarClick = (): void => {
  if (props.manager.consumeDragClick()) return
  handleToggleMinimize()
}

// ==================== 生命周期 ====================
onMounted(async () => {
  // 交互监听先于数据加载注册：初次 load 期间用户仍可能点遮罩/触发状态回放
  window.addEventListener(QUICK_NOTE_MASK_MINIMIZE_EVENT, handleMaskMinimize)
  window.addEventListener(QUICK_NOTE_STATE_EVENT, syncFromManager)
  await loadData()
})

// 进入复盘/待办 Tab 时校准日期基准；并记录离开 Tab 的滚动位置，切回时恢复
watch(activeTab, (tab, prev) => {
  if (prev && panelBodyRef.value) scrollTopByTab[prev] = panelBodyRef.value.scrollTop
  nextTick(() => {
    if (panelBodyRef.value) panelBodyRef.value.scrollTop = scrollTopByTab[tab] ?? 0
  })
  if (tab === "review") review.refreshNow()
  if (tab === "todo") todoList.refreshNow()
})

onUnmounted(() => {
  window.removeEventListener(QUICK_NOTE_MASK_MINIMIZE_EVENT, handleMaskMinimize)
  window.removeEventListener(QUICK_NOTE_STATE_EVENT, syncFromManager)
})
</script>

<style scoped lang="scss">
@use "./styles/panel.scss";
</style>
