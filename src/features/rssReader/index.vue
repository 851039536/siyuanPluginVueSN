<!--
  RSS 订阅主面板 — Dock 侧栏，管理订阅源分组/文章列表/详情阅读/OPML 导入导出
-->
<template>
  <div class="rss-reader-panel">
    <!-- 文章详情视图 -->
    <ArticleDetail
      v-if="showItemDetail && selectedItem"
      :i18n="i18n"
      :item="selectedItem"
      :settings="settings"
      @close="closeItemDetail"
      @change-font-size="changeDetailFontSize"
      @toggle-star="handleToggleStar"
      @open-in-browser="openInBrowser(selectedItem)"
    />

    <!-- 设置面板 -->
    <SettingsPanel
      v-else-if="showSettingsDialog"
      :i18n="i18n"
      :settings="settings"
      :import-opml="handleImportOpml"
      @close="showSettingsDialog = false"
      @setting-change="handleSettingChange"
      @export-opml="handleExportOpml"
    />

    <!-- 主视图 -->
    <template v-else>
      <!-- 顶部操作栏 -->
      <div class="rss-toolbar">
        <div class="rss-toolbar-title">
          <Icon
            icon="mdi:rss"
            class="rss-title-icon"
          />
          <!-- 面板标题："RSS订阅" -->
          {{ i18n.title }}
          <span
            v-if="unreadCount > 0"
            class="unread-badge"
          >{{ unreadCount > 99 ? '99+' : unreadCount }}</span>
        </div>
        <!-- 刷新全部按钮 -->
        <button
          class="rss-toolbar-btn"
          :title="i18n.refreshAll"
          @click="refreshAllFeeds()"
        >
          <Icon
            :icon="loadingStatus === 'loading' ? 'mdi:loading' : 'mdi:refresh'"
            :class="{ 'loading-icon': loadingStatus === 'loading' }"
          />
        </button>
        <!-- 添加订阅源按钮 -->
        <button
          class="rss-toolbar-btn"
          :title="i18n.addFeed"
          @click="showAddFeedDialog = true"
        >
          <Icon icon="mdi:plus" />
        </button>
        <!-- 导出 OPML 按钮 -->
        <button
          class="rss-toolbar-btn"
          :title="i18n.exportOpml"
          @click="handleExportOpml"
        >
          <Icon icon="mdi:export-variant" />
        </button>
        <!-- 设置按钮 -->
        <button
          class="rss-toolbar-btn"
          :title="i18n.settings"
          @click="showSettingsDialog = true"
        >
          <Icon icon="mdi:cog" />
        </button>
      </div>

      <!-- 搜索栏 -->
      <div class="rss-search-bar">
        <!-- 搜索输入框："搜索文章..." -->
        <input
          v-model="searchKeyword"
          :placeholder="i18n.searchPlaceholder"
        >
        <!-- 清空搜索按钮 -->
        <button
          v-if="searchKeyword"
          class="rss-search-clear"
          :title="i18n.clearSearch"
          @click="clearSearch"
        >
          <Icon icon="mdi:close" />
        </button>
      </div>

      <!-- 过滤标签 -->
      <div class="rss-filter-bar">
        <button
          class="filter-tag"
          :class="{ active: isOverviewMode }"
          @click="resetFilters"
        >
          <!-- 过滤标签："全部" -->
          {{ i18n.all }}
        </button>
        <button
          class="filter-tag"
          :class="{ active: showUnreadOnly }"
          @click="showUnreadOnly = !showUnreadOnly; showStarredOnly = false"
        >
          <!-- 过滤标签："未读" -->
          {{ i18n.unread }}
        </button>
        <button
          class="filter-tag"
          :class="{ active: showStarredOnly }"
          @click="showStarredOnly = !showStarredOnly; showUnreadOnly = false"
        >
          <!-- 过滤标签："收藏" -->
          {{ i18n.starred }}
        </button>
        <template
          v-for="group in groups"
          :key="group"
        >
          <button
            class="filter-tag"
            :class="{ active: currentGroupFilter === group }"
            @click="setGroupFilter(currentGroupFilter === group ? 'all' : group)"
          >
            {{ group }}
          </button>
        </template>
      </div>

      <!-- 主内容区域 -->
      <div class="rss-content">
        <!-- 有订阅源时 -->
        <template v-if="feeds.length > 0">
          <!-- 订阅源概览模式 - 按分组分类 -->
          <FeedList
            v-if="isOverviewMode"
            :i18n="i18n"
            :grouped-feeds="groupedFeeds"
            :collapsed-groups="collapsedGroups"
            :feed-unread-counts="feedUnreadCounts"
            :refreshing-feed-ids="refreshingFeedIds"
            :groups="groups"
            :renaming-group-key="renamingGroupKey"
            :renaming-group-value="renamingGroupValue"
            :move-menu-feed-id="moveMenuFeedId"
            :new-group-value="newGroupValue"
            @toggle-collapse="toggleGroupCollapse"
            @select-feed="setFeedFilter"
            @refresh-feed="refreshFeed"
            @delete-feed="handleRemoveFeed"
            @rename-group="renameGroup"
            @rename-start="startRenameGroup"
            @rename-cancel="cancelRenameGroup"
            @rename-value-change="renamingGroupValue = $event"
            @move-feed="handleMoveFeed"
            @toggle-move-menu="handleToggleMoveMenu"
            @new-group-value-change="newGroupValue = $event"
          />

          <!-- 文章列表模式 -->
          <ArticleList
            v-else
            :i18n="i18n"
            :items="filteredItems"
            :filter-title="getFilterTitle()"
            :show-description="settings.showDescription"
            @reset-filters="resetFilters"
            @mark-all-read="markAllAsRead(filteredItems)"
            @open-item="openItemDetail"
            @toggle-star="item => toggleStar(item.feedId, item.link)"
          />
        </template>

        <!-- 无订阅源时 -->
        <EmptyState
          v-else
          icon="mdi:rss"
          :title="i18n.noFeeds"
          :desc="i18n.noFeedsDesc"
          :action-text="i18n.addFeed"
          @action="showAddFeedDialog = true"
        />
      </div>
    </template>

    <!-- 添加订阅源对话框：共享 Dialog 自带遮罩并 Teleport 至 body，不再替换主视图 -->
    <AddFeedDialog
      v-if="showAddFeedDialog"
      :i18n="i18n"
      :adding="addingFeed"
      @close="showAddFeedDialog = false"
      @submit="handleAddFeed"
    />
  </div>
</template>

<script setup lang="ts">
import type { Plugin } from "siyuan"
import { Icon } from "@iconify/vue"
import { showMessage } from "siyuan"
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
} from "vue"
import ArticleDetail from "./components/article/ArticleDetail.vue"
import ArticleList from "./components/article/ArticleList.vue"
import EmptyState from "./components/common/EmptyState.vue"
import AddFeedDialog from "./components/feed/AddFeedDialog.vue"
import FeedList from "./components/feed/FeedList.vue"
import SettingsPanel from "./components/settings/SettingsPanel.vue"
import { useRssReader } from "./composables/useRssReader"
import { triggerBlobDownload } from "@/utils/domUtils"
import { runLoggedOperation } from "@/utils/operationLog"
import { getErrorMessage } from "@/utils/stringUtils"

interface Props {
  i18n: Record<string, string>
  plugin: Plugin
}

const props = defineProps<Props>()

const {
  settings,
  feeds,
  loadingStatus,
  currentFeedFilter,
  currentGroupFilter,
  searchKeyword,
  searchKeywordDebounced,
  showStarredOnly,
  showUnreadOnly,
  selectedItem,
  showItemDetail,
  showAddFeedDialog,
  showSettingsDialog,
  refreshingFeedIds,
  groups,
  groupedFeeds,
  filteredItems,
  unreadCount,
  feedUnreadCounts,
  collapsedGroups,
  init,
  addFeed,
  removeFeed,
  refreshFeed,
  refreshAllFeeds,
  markAllAsRead,
  toggleStar,
  openItemDetail,
  closeItemDetail,
  openInBrowser,
  updateSettings,
  setFeedFilter,
  setGroupFilter,
  toggleGroupCollapse,
  renameGroup,
  updateFeedGroup,
  exportOpml,
  importOpml,
  changeDetailFontSize,
  stopAutoRefresh,
} = useRssReader(props.plugin)

// ===== 添加订阅源 =====
const addingFeed = ref(false)

function handleToggleStar() {
  if (selectedItem.value) {
    toggleStar(selectedItem.value.feedId, selectedItem.value.link)
  }
}

function handleSettingChange(key: string, value: unknown) {
  updateSettings({ [key]: value })
}

async function handleAddFeed(url: string, group?: string) {
  addingFeed.value = true
  try {
    const success = await addFeed(url, group)
    if (success) {
      showAddFeedDialog.value = false
    }
  } finally {
    addingFeed.value = false
  }
}

// ===== 分组重命名 =====
const renamingGroupKey = ref("")
const renamingGroupValue = ref("")
const moveMenuFeedId = ref("")
const newGroupValue = ref("")

function startRenameGroup(groupKey: string, currentLabel: string) {
  renamingGroupKey.value = groupKey
  renamingGroupValue.value = currentLabel === props.i18n.ungrouped ? "" : currentLabel
}

function cancelRenameGroup() {
  renamingGroupKey.value = ""
  renamingGroupValue.value = ""
}

// ===== 移动订阅源到分组 =====
async function handleMoveFeed(feedId: string, group: string) {
  await updateFeedGroup(feedId, group)
  moveMenuFeedId.value = ""
}

function handleToggleMoveMenu(feedId: string) {
  moveMenuFeedId.value = moveMenuFeedId.value === feedId ? "" : feedId
  newGroupValue.value = ""
}

function handleGlobalClick() {
  if (moveMenuFeedId.value) {
    moveMenuFeedId.value = ""
    newGroupValue.value = ""
  }
}

// ===== OPML 导入导出 =====
async function handleExportOpml() {
  const xml = exportOpml()
  if (!xml) {
    showMessage(props.i18n.noFeedsToExport, 2000, "info")
    return
  }
  const fileName = `rss-subscriptions-${new Date().toISOString().slice(0, 10)}.opml`
  await runLoggedOperation({
    module: "rssReader",
    action: "feed.export",
    title: props.i18n.logFeedExport || "",
    target: fileName,
    facts: [{ label: props.i18n.logFeedCount || "", value: String(feeds.value.length) }],
  }, () => {
    triggerBlobDownload(new Blob([xml], { type: "application/xml" }), fileName)
  })
}

async function handleImportOpml(xml: string) {
  try {
    await importOpml(xml)
  } catch (err: unknown) {
    showMessage(`${props.i18n.opmlImportFailed}: ${getErrorMessage(err)}`, 5000, "error")
  }
}

// ===== 删除订阅源（带确认，误触会连带删除全部已缓存文章） =====
async function handleRemoveFeed(feedId: string) {
  const feed = feeds.value.find((f) => f.id === feedId)
  const name = feed?.title || feed?.url || ""
  const text = (props.i18n.deleteFeedConfirm || 'Delete feed "{name}"? Its cached articles will be removed as well.')
    .replace(/\{name\}/g, name)
  if (!window.confirm(text)) return
  await removeFeed(feedId)
}

// ===== 过滤与工具函数 =====
const isOverviewMode = computed(
  () =>
    currentFeedFilter.value === "all"
    && currentGroupFilter.value === "all"
    && !searchKeywordDebounced.value
    && !showStarredOnly.value
    && !showUnreadOnly.value,
)

function clearSearch() {
  searchKeyword.value = ""
  searchKeywordDebounced.value = ""
}

function resetFilters() {
  currentFeedFilter.value = "all"
  currentGroupFilter.value = "all"
  clearSearch()
  showStarredOnly.value = false
  showUnreadOnly.value = false
}

function getFilterTitle(): string {
  if (showStarredOnly.value) return props.i18n.starred
  if (showUnreadOnly.value) return props.i18n.unread
  if (currentGroupFilter.value !== "all") return currentGroupFilter.value
  if (currentFeedFilter.value !== "all") {
    const feed = feeds.value.find((f) => f.id === currentFeedFilter.value)
    return feed?.title || ""
  }
  return ""
}

onMounted(() => {
  init()
  document.addEventListener("click", handleGlobalClick)
})

onBeforeUnmount(() => {
  stopAutoRefresh()
  document.removeEventListener("click", handleGlobalClick)
})
</script>

<style lang="scss">
@use "./styles/index.scss";
</style>
