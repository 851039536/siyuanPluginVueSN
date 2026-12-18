<!-- 列表视图入口容器：工具栏 + 分组循环卡片（纯渲染，领域状态由 gitPush 根组件经 CARD_SERVICES_KEY 注入） -->
<template>
  <!-- 筛选工具栏 + 分类 TAB -->
  <ListViewToolbar
    v-model:view-mode="viewMode"
    v-model:active-category="activeCategory"
    v-model:show-archived="showArchived"
    v-model:git-ops-paused="gitOpsPaused"
    v-model:card-layout="cardLayout"
    v-model:card-compact="cardCompact"
    :i18n="i18n"
    :grouped-projects="groupedProjects"
    :all-tags="allTags"
    :selected-tags="selectedTags"
    :batch-push-running="batchPushRunning"
    :batch-push-done="batchPushDone"
    :batch-push-total="batchPushTotal"
    :batch-push-eligible="batchPushEligible"
    :remote-refreshing="remoteRefreshing"
    :remote-refresh-done="remoteRefreshDone"
    :remote-refresh-targets="remoteRefreshTargets"
    :remote-sync-running="remoteSyncRunning"
    @toggle-tag="emit('toggleTag', $event)"
    @clear-tag-filter="emit('clearTagFilter')"
    @batch-push="emit('batchPush')"
    @cancel-batch-push="emit('cancelBatchPush')"
    @refresh-remotes="emit('refreshRemotes')"
  />

  <!-- 「需同步」检查进度：阶段 + 计数 + 进度条 + 停止（数据由根组件的 useNeedsSyncCheck 提供）
       只在「需同步」视图渲染：轮次在面板内切视图时不中止，别的视图不该看到这条进度条 -->
  <NeedsSyncProgress
    v-if="viewMode === 'needsSync' && syncProgress.phase !== 'idle'"
    :i18n="i18n"
    :progress="syncProgress"
    @cancel="emit('cancelSyncCheck')"
  />
  <div
    v-if="viewMode === 'needsSync' && remoteCheckScopeText"
    class="gp-needs-sync-scope"
  >{{ i18n.needsSyncScope ? i18n.needsSyncScope.replace("{0}", remoteCheckScopeText) : remoteCheckScopeText }}</div>

  <!-- 全局搜索提示条：说明搜索已忽略当前视图/分类，并给出命中数与清除入口 -->
  <div
    v-if="searchActive"
    class="gp-search-scope"
  >
    <Icon
      icon="mdi:magnify"
      height="12"
    />
    <span class="gp-search-scope-text">
      <span class="gp-search-scope-strong">{{ i18n.searchScopeGlobal }}</span>
      <!-- 命中数："命中 {0} 个项目" -->
      · {{ i18n.searchResultCount.replace("{0}", String(searchResultCount)) }}
      · {{ i18n.searchScopeIgnored }}
    </span>
    <!-- 标签叠加提示："已按 {0} 个标签筛选" -->
    <span
      v-if="selectedTags.length > 0"
      class="gp-search-scope-tag"
    >{{ i18n.searchTagFiltered.replace("{0}", String(selectedTags.length)) }}</span>
    <!-- 一键清空搜索词 -->
    <Button
      variant="ghost"
      size="xsmall"
      dense
      @click="emit('clearSearch')"
    >
      {{ i18n.clearSearch }}
    </Button>
  </div>

  <!-- 空态提示：搜索零命中 / 未选择分类 / 智能视图为空。文案由 index.vue 计算，本组件保持纯渲染 -->
  <EmptyState
    v-if="emptyHint"
    :icon="emptyIcon"
    :text="emptyHint"
    :spin="syncActive"
  >
    <!-- 搜索零命中时提供一键清除（其余空态不需要操作） -->
    <template
      v-if="searchActive"
      #action
    >
      <Button
        class="gp-empty-action"
        variant="ghost"
        size="xsmall"
        @click="emit('clearSearch')"
      >
        {{ i18n.clearSearch }}
      </Button>
    </template>
  </EmptyState>

  <!-- 分组循环卡片列表；搜索态跨分类命中，故补分类分组头 -->
  <div
    v-else
    class="gp-list"
    :class="{
      'gp-list--accordion': cardLayout === 'accordion',
      'gp-list--detailed': cardLayout === 'detailed',
      'gp-list--compact': cardCompact,
    }"
  >
    <template
      v-for="group in filteredGroups"
      :key="group.category.id"
    >
      <div
        v-if="searchActive"
        class="gp-group-header"
      >
        <span
          class="gp-group-dot"
          :style="{ background: group.category.color }"
        />
        <span class="gp-group-name">{{ group.category.name }}</span>
        <span class="gp-group-count">{{ group.projects.length }}</span>
      </div>
      <ProjectCard
        v-for="project in group.projects"
        :key="project.id"
        :project="project"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
// 列表视图容器（纯渲染，卡片数据与操作全部经 useCardServices 注入，无领域状态）
import type { CardLayout, GroupedProject, ViewMode } from "../../types"
import type { NeedsSyncProgressView } from "../../types/syncProgress"
import { computed, watch } from "vue"
import { Icon } from "@iconify/vue"
import Button from "@/components/Button.vue"
import EmptyState from "../common/EmptyState.vue"
import ListViewToolbar from "./ListViewToolbar.vue"
import NeedsSyncProgress from "./NeedsSyncProgress.vue"
import ProjectCard from "./ProjectCard.vue"
import { provideCardAccordion } from "../../composables/useCardAccordion"
import { isNeedsSyncActivePhase } from "../../types/syncProgress"

const props = defineProps<{
  i18n: Record<string, any>
  groupedProjects: GroupedProject[]
  filteredGroups: GroupedProject[]
  /** 全部项目标签（工具栏筛选 chips 数据源） */
  allTags: string[]
  /** 已选标签（多选，空数组 = 不筛选） */
  selectedTags: string[]
  /** 空态提示文案（null = 不显示空态，走卡片列表；由 index.vue 综合视图模式与搜索词计算） */
  emptyHint: string | null
  /** 是否处于全局搜索态（决定提示条、分组头与空态图标/操作） */
  searchActive: boolean
  /** 全局搜索命中总数（提示条展示） */
  searchResultCount: number
  /** 批量推送批次状态（编排与提示由根组件负责，本层只透传） */
  batchPushRunning: boolean
  batchPushDone: number
  batchPushTotal: number
  batchPushEligible: number
  /** 批量刷新远程是否运行中（工具栏按钮 loading） */
  remoteRefreshing: boolean
  /** 本轮批量刷新已完成的项目数（运行中显示 done/total） */
  remoteRefreshDone: number
  /** 「刷新远程」目标项目数（0 = 禁用按钮） */
  remoteRefreshTargets: number
  /** 「需同步」检查进度（idle 时组件不渲染；空态图标据此旋转） */
  syncProgress: NeedsSyncProgressView
  /** 当前需同步检查的平台范围文案（空 = 不展示） */
  remoteCheckScopeText?: string
}>()

const emit = defineEmits<{
  toggleTag: [tag: string]
  clearTagFilter: []
  clearSearch: []
  batchPush: []
  cancelBatchPush: []
  refreshRemotes: []
  /** 手动停止「需同步」的后台远程检查 */
  cancelSyncCheck: []
  /** 手风琴展开的项目上报给根组件（跨视图「当前项目」，单项目视图据此默认定位） */
  focusProject: [projectId: string]
}>()

/** 空态图标旋转：只在检查进行中（准备/本地/远程）转，完成后停 */
const syncActive = computed(() => isNeedsSyncActivePhase(props.syncProgress.phase))

/**
 * 「需同步」检查的任何活动阶段（准备 / 本地 / 远程）都禁用工具栏「刷新远程」。
 * 只拦远程阶段不够：本地阶段点下去会先起一批全量 fetch，等远程阶段再起自动检查，
 * 同一轮里两次网络往返。
 */
const remoteSyncRunning = computed(() => isNeedsSyncActivePhase(props.syncProgress.phase))

const viewMode = defineModel<ViewMode>("viewMode", { required: true })
const activeCategory = defineModel<string>("activeCategory", { required: true })
const showArchived = defineModel<boolean>("showArchived", { required: true })
const gitOpsPaused = defineModel<boolean>("gitOpsPaused", { required: true })
const cardLayout = defineModel<CardLayout>("cardLayout", { required: true })
const cardCompact = defineModel<boolean>("cardCompact", { required: true })

/** 空态图标：零项目 / 搜索零命中 / 收藏 / 有变更 / 归档各用能自我解释的图标；其余沿用文件夹 */
const emptyIcon = computed(() => {
  // 零项目时文案是「去添加项目」，不能沿用视图图标：默认落地视图是收藏，会配成星标（图文不符）
  if (props.groupedProjects.length === 0) return "mdi:folder-multiple-outline"
  if (props.searchActive) return "mdi:file-search-outline"
  if (viewMode.value === "starred") return "mdi:star-outline"
  if (viewMode.value === "uncommitted") return "mdi:file-document-edit-outline"
  if (viewMode.value === "archived") return "mdi:archive-outline"
  return "mdi:folder-multiple-outline"
})

/** 手风琴上下文：一次只展开一张卡片（会话内恢复上次展开项） */
const accordion = provideCardAccordion(() => cardLayout.value)

// 展开即「当前项目」：immediate 让本次会话恢复的展开项也能在挂载时就上报
watch(
  () => accordion.expandedId.value,
  (id) => {
    if (id) emit("focusProject", id)
  },
  { immediate: true },
)

/** 「有变更」视图本轮是否已自动展开过（避免数据刷新反复重置用户的选择） */
let autoExpandedUncommitted = false

/**
 * 切到「有变更」视图（或该视图数据就绪）时展开第一个命中项目：
 * 用户进入该视图的目的就是看变更，直接把他带到内容，省一次点击。
 */
function expandFirstUncommitted() {
  if (autoExpandedUncommitted || viewMode.value !== "uncommitted" || cardLayout.value !== "accordion") return
  const first = props.filteredGroups[0]?.projects[0]
  if (!first) return
  autoExpandedUncommitted = true
  accordion.expand(first.id)
}

watch(viewMode, (mode) => {
  autoExpandedUncommitted = false
  if (mode === "uncommitted") expandFirstUncommitted()
})

// 数据晚于视图切换就绪（首次加载 / 暂停恢复）时补一次
watch(() => props.filteredGroups, expandFirstUncommitted)

// 切到手风琴时，若已在「有变更」视图也直接展开首项
watch(cardLayout, (layout) => {
  if (layout === "accordion") expandFirstUncommitted()
})
</script>

<style lang="scss">
@use "../../styles/ListView.scss";
</style>
