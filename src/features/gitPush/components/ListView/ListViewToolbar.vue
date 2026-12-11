<!-- gitPush 列表视图顶部工具栏（视图模式 + 归档/暂停切换 + 分类TAB） -->
<template>
  <!-- 筛选工具栏（智能视图 + 归档 toggle + 暂停 toggle） -->
  <div
    v-if="hasAnyProject"
    class="gp-filter-bar"
  >
    <!-- 智能视图：一组互斥选项 ⇒ Button 分组 + aria-pressed（不引入面板，故不用 Tabs） -->
    <div class="gp-view-modes">
      <Button
        v-for="vm in VIEW_MODES"
        :key="vm"
        class="gp-vm-btn"
        variant="ghost"
        size="xsmall"
        dense
        :icon="VIEW_MODE_ICONS[vm]"
        :aria-pressed="viewMode === vm"
        :title="i18n[VIEW_MODE_META[vm].labelKey]"
        @click="viewMode = vm"
      >
        <!-- 视图模式标签："全部 / 需同步 / 有变更 / 收藏 / 归档" -->
        {{ i18n[VIEW_MODE_META[vm].labelKey] }}
      </Button>
    </div>
    <div class="gp-filter-toggles">
      <!-- 归档 toggle（归档视图下开关无效，直接隐藏；按下时显示"含归档"） -->
      <ToggleButton
        v-if="viewMode !== 'archived'"
        v-model="showArchived"
        class="gp-ft-btn"
        size="xsmall"
        dense
        on-icon="archiveOutline"
        off-icon="archiveOutline"
        :on-label="i18n.archivedIncluded"
        :aria-label="i18n.toggleArchivedTip"
        :title="i18n.toggleArchivedTip"
      />
      <!-- Git 状态加载暂停 toggle（悬停提示随状态变化，可访问名称固定为"暂停 Git 状态加载"） -->
      <ToggleButton
        v-model="gitOpsPaused"
        class="gp-ft-btn"
        size="xsmall"
        dense
        on-icon="pauseCircle"
        off-icon="pauseCircleOutline"
        :on-label="i18n.gitOpsPausedLabel"
        :aria-label="i18n.gitOpsPauseTip"
        :title="gitOpsPaused ? i18n.gitOpsPausedTip : i18n.gitOpsPauseTip"
      />
      <!-- 卡片布局切换（手风琴：一次只展开一张卡片；关闭 = 详细模式全部展开） -->
      <ToggleButton
        v-model="accordionMode"
        class="gp-ft-btn"
        size="xsmall"
        dense
        on-icon="viewAccordion"
        off-icon="layoutGrid"
        :aria-label="i18n.cardLayoutAccordion"
        :title="accordionMode ? i18n.cardLayoutAccordion : i18n.cardLayoutDetailed"
      />
      <!-- 紧凑密度（开启后隐藏 Markdown / 标签 / 备注与活动时间等次要信息行） -->
      <ToggleButton
        v-model="cardCompact"
        class="gp-ft-btn"
        size="xsmall"
        dense
        on-icon="viewCompact"
        off-icon="viewCompact"
        :aria-label="i18n.cardCompact"
        :title="i18n.cardCompactTip"
      />
      <!-- 批量推送：只在「需同步」视图出现，避免在其他视图占用工具栏；运行中切换为取消 -->
      <div
        v-if="viewMode === 'needsSync'"
        class="gp-batch-push"
      >
        <span
          v-if="batchPushRunning"
          class="gp-batch-progress"
        >{{ batchProgressText }}</span>
        <!-- 刷新远程：fetch 所有项目的追踪分支并重算领先 / 落后，让「需推送」判断基于最新远端 -->
        <Button
          class="gp-batch-refresh-btn"
          variant="ghost"
          size="xsmall"
          dense
          icon="cloudRefreshOutline"
          :loading="remoteRefreshing"
          :disabled="remoteRefreshing || batchPushRunning || remoteSyncRunning || remoteRefreshTargets === 0"
          :title="remoteSyncRunning ? i18n.refreshRemotesSyncing : i18n.refreshRemotesAllHint"
          @click="emit('refreshRemotes')"
        >
          {{ refreshButtonLabel }}
        </Button>
        <Button
          v-if="!batchPushRunning"
          class="gp-batch-push-btn"
          variant="primary"
          size="xsmall"
          dense
          icon="cloudUpload"
          :disabled="batchPushEligible === 0"
          :title="batchPushEligible === 0 ? i18n.pushAllNoPending : i18n.batchPushTooltip"
          @click="emit('batchPush')"
        >
          {{ i18n.pushAllPending }}
          <span
            v-if="batchPushEligible > 0"
            class="gp-batch-count"
          >{{ batchPushEligible }}</span>
        </Button>
        <Button
          v-else
          class="gp-batch-push-btn"
          variant="danger"
          size="xsmall"
          dense
          :title="i18n.cancelAllPush"
          @click="emit('cancelBatchPush')"
        >
          {{ i18n.cancelAllPush }}
        </Button>
      </div>
    </div>
  </div>

  <!-- 标签筛选（点击切换多选；无标签项目时不渲染） -->
  <div
    v-if="allTags.length > 0"
    class="gp-tag-filter-bar"
  >
    <span
      class="gp-tag-filter-label"
      :title="i18n.tagsFilter"
    >
      <Icon
        icon="mdi:tag-outline"
        height="12"
      />
    </span>
    <Button
      v-for="tag in allTags"
      :key="tag"
      class="gp-tag-filter-chip"
      variant="ghost"
      size="xsmall"
      dense
      :aria-pressed="selectedTags.includes(tag)"
      :title="tag"
      @click="emit('toggleTag', tag)"
    >
      {{ tag }}
    </Button>
    <!-- 清除标签筛选（仅在已选中标签时出现；文案："清除标签筛选"） -->
    <Button
      v-if="selectedTags.length > 0"
      class="gp-tag-filter-clear"
      variant="ghost"
      size="xsmall"
      dense
      :title="i18n.clearTagFilter"
      @click="emit('clearTagFilter')"
    >
      {{ i18n.clearTagFilter }}
    </Button>
  </div>

  <!-- 分类 TAB 导航（仅 all 模式显示；宽度不足时用鼠标滚轮横滑） -->
  <div
    v-if="viewMode === 'all' && groupedProjects.length > 0"
    ref="tabsRef"
    class="gp-tabs"
  >
    <Button
      v-for="g in groupedProjects"
      :key="g.category.id"
      class="gp-tab"
      variant="ghost"
      size="xsmall"
      dense
      :aria-pressed="activeCategory === g.category.id"
      :style="activeCategory === g.category.id ? { borderBottomColor: g.category.color } : {}"
      @click="activeCategory = g.category.id"
    >
      <span
        class="gp-tab-dot"
        :style="{ background: g.category.color }"
      />
      <span>{{ g.category.name }}</span>
      <span class="gp-tab-count">{{ g.projects.length }}</span>
    </Button>
  </div>
</template>

<script setup lang="ts">
import type { CardLayout, GroupedProject, ViewMode } from "../../types"
import { VIEW_MODE_META, VIEW_MODES } from "../../types"
import { computed, onBeforeUnmount, ref, watch } from "vue"
import type { IconKey } from "@/components/kit/icons"
import { Icon } from "@iconify/vue"
import Button from "@/components/Button.vue"
import ToggleButton from "@/components/ToggleButton.vue"

/** 视图模式 → IconKey 投影（共享 Button 的 icon 只接受已注册 IconKey，不接受任意 Iconify 名） */
const VIEW_MODE_ICONS: Record<ViewMode, IconKey> = {
  all: "layoutGrid",
  needsSync: "swapVertical",
  uncommitted: "sourceBranch",
  starred: "star",
  archived: "archiveOutline",
}

const props = defineProps<{
  i18n: Record<string, any>
  groupedProjects: GroupedProject[]
  /** 全部项目标签（筛选 chips 数据源） */
  allTags: string[]
  /** 已选标签（多选，空数组 = 不筛选） */
  selectedTags: string[]
  /** 批量推送批次是否运行中（运行中按钮切换为取消） */
  batchPushRunning: boolean
  /** 批次已完成 / 总数（运行中进度文案） */
  batchPushDone: number
  batchPushTotal: number
  /** 当前列表内待推送项目数（按钮禁用判据与计数展示） */
  batchPushEligible: number
  /** 批量刷新远程是否运行中（按钮 loading 与禁用判据） */
  remoteRefreshing: boolean
  /** 「需同步」的远程自动检查进行中（此时禁用批量刷新，避免同一轮两遍网络） */
  remoteSyncRunning: boolean
  /** 「刷新远程」目标项目数（0 = 没有可刷新的项目，按钮禁用） */
  remoteRefreshTargets: number
  /** 本轮批量刷新已完成的项目数（运行中按钮显示 done/total） */
  remoteRefreshDone: number
}>()

const emit = defineEmits<{
  toggleTag: [tag: string]
  clearTagFilter: []
  batchPush: []
  cancelBatchPush: []
  refreshRemotes: []
}>()

/** 批量推送进度文案（运行中替换 {0}/{1}） */
const batchProgressText = computed(() =>
  String(props.i18n.batchPushRunning ?? "")
    .replace("{0}", String(props.batchPushDone))
    .replace("{1}", String(props.batchPushTotal)),
)

/**
 * 「刷新远程」按钮文案：运行中显示 done/total，让 N 个项目的批次有可见进度。
 * 并发池没有统一进度回调，done 由 useRefreshOps 逐项目自增。
 */
const refreshButtonLabel = computed(() => props.remoteRefreshing
  ? `${props.remoteRefreshDone}/${props.remoteRefreshTargets}`
  : props.i18n.refreshRemotesAll)

/**
 * 是否存在任何项目（工具栏整体显隐判据，原 projects prop 的唯一用途）。
 * 与 projects.length > 0 等价：每个项目必落入某分类桶或「未分组」合成桶（恒存在，见 useGitStats / types/storage）。
 */
const hasAnyProject = computed(() => props.groupedProjects.some((g) => g.projects.length > 0))

const viewMode = defineModel<ViewMode>("viewMode", { required: true })
const activeCategory = defineModel<string>("activeCategory", { required: true })
const showArchived = defineModel<boolean>("showArchived", { required: true })
const gitOpsPaused = defineModel<boolean>("gitOpsPaused", { required: true })
const cardLayout = defineModel<CardLayout>("cardLayout", { required: true })
const cardCompact = defineModel<boolean>("cardCompact", { required: true })

/** 卡片布局是否手风琴（ToggleButton 是布尔开关，字符串模型在此折叠） */
const accordionMode = computed({
  get: () => cardLayout.value === "accordion",
  set: (on: boolean) => {
    cardLayout.value = on ? "accordion" : "detailed"
  },
})

/**
 * TAB 栏滚轮横滑。
 * 垂直滚轮（deltaY）转发为横向滚动，使普通鼠标无需按 Shift 即可横向浏览分类；
 * 触控板/Shift+滚轮本身已产生 deltaX，此时不再重复叠加，避免滚动速度翻倍。
 * 仅在容器确实可横向滚动、且该方向仍有剩余行程时 preventDefault，
 * 否则把纵向滚动交还页面，避免"滚到尽头仍被吞掉"的死区。
 */
function onTabsWheel(e: WheelEvent) {
  const el = e.currentTarget as HTMLElement
  if (!el) return

  const maxScroll = el.scrollWidth - el.clientWidth
  // 无横向溢出：完全交给页面纵向滚动
  if (maxScroll <= 0) return

  // 有横向分量时（触控板横滑 / Shift+滚轮）用浏览器默认行为即可
  if (e.deltaX !== 0 && Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return

  const delta = e.deltaY
  if (delta === 0) return

  const atStart = el.scrollLeft <= 0 && delta < 0
  const atEnd = el.scrollLeft >= maxScroll && delta > 0
  // 已到尽头：不拦截，让页面继续滚动（避免滚动被吞）
  if (atStart || atEnd) return

  e.preventDefault()
  // 夹取到有效范围：deltaY 可能很大（鼠标滚轮一格 100+），直接相加会越界
  el.scrollLeft = Math.min(Math.max(el.scrollLeft + delta, 0), maxScroll)
}

const tabsRef = ref<HTMLElement | null>(null)

// 手动注册 wheel 监听：必须以 { passive: false } 注册才能 preventDefault（拦截纵向滚动）。
// 模板上的 @wheel 在部分运行时被当作 passive 处理，届时 preventDefault 会静默失效，
// 表现为"横滑的同时页面也一起纵向滚动"。此处显式声明避免该不确定性。
// TAB 容器为 v-if（随视图模式/分类数量创建销毁），故用 watch 跟随元素挂载变化绑定/解绑。
watch(tabsRef, (el, prevEl) => {
  if (prevEl) prevEl.removeEventListener("wheel", onTabsWheel)
  if (el) el.addEventListener("wheel", onTabsWheel, { passive: false })
})

onBeforeUnmount(() => {
  tabsRef.value?.removeEventListener("wheel", onTabsWheel)
})
</script>

<style lang="scss">
@use "../../styles/ListViewToolbar.scss";
</style>
