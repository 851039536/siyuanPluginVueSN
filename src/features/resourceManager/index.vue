<!-- 资源管理 Dock 面板：资源浏览/搜索/筛选/重命名/回收站删除/上传导出 + 丢失与未使用资源 + 重建索引 -->
<template>
  <div class="resource-manager-panel">
    <!-- 头部标题栏 -->
    <div class="rm-header">
      <span class="rm-header__title">{{ i18n.panelTitle }}</span>
      <div class="rm-header__actions">
        <!-- 上传：选择本地文件导入 assets -->
        <button
          class="rm-icon-btn"
          :title="i18n.upload"
          :disabled="uploading"
          @click="triggerFilePick"
        >
          <IconWrapper
            name="upload"
            :size="14"
          />
        </button>
        <!-- 删除历史：回收站删除审计 -->
        <button
          class="rm-icon-btn"
          :title="i18n.deletionHistory"
          @click="openHistory"
        >
          <IconWrapper
            name="history"
            :size="14"
          />
        </button>
        <button
          class="rm-btn"
          @click="refresh"
        >
          <IconWrapper
            name="refresh"
            :size="14"
          />
          {{ i18n.refresh }}
        </button>
      </div>
      <input
        ref="fileInput"
        class="rm-hidden-input"
        type="file"
        multiple
        @change="handleFilePick"
      >
    </div>

    <!-- 页签栏 -->
    <div class="rm-tabs">
      <div
        v-for="tab in tabs"
        :key="tab.key"
        class="rm-tabs__item"
        :class="{ active: activeTab === tab.key }"
        @click="activeTab = tab.key"
      >
        {{ tab.label }}
      </div>
    </div>

    <!-- 浏览页签：统计 + 工具栏 + 多选条 + 虚拟网格 -->
    <template v-if="isBrowseTab">
      <AssetStatsHeader
        :i18n="i18n"
        :stats="stats"
        :active-kind="kindFilter"
        @selectKind="kindFilter = $event"
      />
      <AssetToolbar
        :i18n="i18n"
        :query="query"
        :kind="kindFilter"
        :sort-by="sortBy"
        :sort-dir="sortDir"
        :only-unreferenced="onlyUnreferenced"
        :only-large="onlyLarge"
        :total="totalAssetCount"
        :all-total="assets.length"
        @update:query="query = $event"
        @update:kind="kindFilter = $event"
        @update:sortBy="sortBy = $event"
        @update:sortDir="sortDir = $event"
        @update:onlyUnreferenced="onlyUnreferenced = $event"
        @update:onlyLarge="onlyLarge = $event"
        @clearFilters="clearFilters"
      />
      <!-- 分类筛选（移动目标是 assets/<分类>/ 子目录） -->
      <CategoryFilterBar
        :i18n="i18n"
        :categories="quickCategories"
        :active-key="categoryFilter"
        @select="categoryFilter = $event"
        @manage="settingsOpen = true"
      />
      <AssetSelectionBar
        :i18n="i18n"
        :count="selectedCount"
        :bytes="selectedBytes"
        :image-count="selectedImageCount"
        :all-visible-selected="allVisibleSelected"
        :exporting="exporting"
        :compressing="compressing"
        :deleting="deleting"
        @selectAll="selectAllVisible"
        @clear="clearSelection"
        @compress="openCompressDialog"
        @export="exportItems(selectedAssets)"
        @delete="requestDelete(selectedAssets)"
      />

      <!-- 压缩进度与结果（保留原有「压缩 → 统计 → 写回原图」两步流程） -->
      <div
        v-if="compressProgressText"
        class="rm-compress-progress"
      >
        {{ compressProgressText }}
      </div>
      <div
        v-if="hasCompressResult"
        class="rm-compress-result"
      >
        <div class="rm-compress-result__header">
          <span class="rm-compress-result__title">{{ i18n.compressStats }}</span>
          <button
            class="rm-btn small"
            @click="clearCompressResults"
          >
            {{ i18n.clearCompressResult }}
          </button>
        </div>
        <div class="rm-compress-result__stats">
          <span>{{ i18n.compressTotal }}: {{ compressStats.total }}</span>
          <span class="success">{{ i18n.compressSuccess }}: {{ compressStats.success }}</span>
          <span class="failed">{{ i18n.compressFailed }}: {{ compressStats.failed }}</span>
          <span>{{ i18n.compressRatio }}: {{ compressStats.averageRatio }}%</span>
          <span>{{ i18n.compressTotalSaved }}: {{ compressStats.totalSavedMB }} MB</span>
        </div>
        <button
          class="rm-btn small danger"
          :disabled="replacing || compressStats.success === 0"
          @click="handleReplaceOriginals"
        >
          {{ replacing ? i18n.replacing : i18n.replaceOriginals }}
        </button>
      </div>

      <div
        v-if="degraded"
        class="rm-degraded"
      >
        {{ i18n.catalogDegraded }}
      </div>

      <!-- 网格区：拖拽上传 + 虚拟滚动 -->
      <div
        class="rm-browse"
        :class="{ 'is-dragging': dragActive }"
        @dragover.prevent="dragActive = true"
        @dragenter.prevent="dragActive = true"
        @dragleave="handleDragLeave"
        @drop.prevent="handleDrop"
      >
        <EmptyState
          v-if="showInitialLoading"
          icon="refresh"
          :text="i18n.loading"
          spin
        />
        <EmptyState
          v-else-if="visibleAssets.length === 0"
          icon="inbox"
          :text="hasActiveFilters ? i18n.noMatchAssets : i18n.noAssets"
        />
        <VirtualAssetGrid
          v-else
          :i18n="i18n"
          :items="visibleAssets"
          :selected="selectedPaths"
          :src-versions="compressSrcVersions"
          :build-src="buildAssetSrc"
          :on-copy-path="copyPathToClipboard"
          :on-copy-md-ref="copyMarkdownRef"
          :on-open-folder="openAssetInExplorer"
          :on-locate="handleLocateAsset"
          :on-move="startMoveAsset"
          :on-preview="openPreview"
          :on-toggle-select="toggleSelect"
          :on-rename="startRename"
          :on-delete="deleteOne"
          :on-references="openReferences"
        />
        <div
          v-if="uploading"
          class="rm-upload-hint"
        >
          {{ uploadProgressText || i18n.uploading }}
        </div>
        <div
          v-if="dragActive"
          class="rm-drop-hint"
        >
          {{ i18n.uploadDropHint }}
        </div>
      </div>
    </template>

    <!-- 维护类页签（文档资源 / 丢失 / 未使用 / 重建索引） -->
    <AssetMaintenanceTabs
      v-else
      :i18n="i18n"
      :active-tab="activeTab"
      :loading="loading"
      :missing-assets="missingAssets"
      :unused-assets="unusedAssets"
      :rebuilding-index="rebuildingIndex"
      :rebuild-result="rebuildResult"
      :on-locate="handleLocateAsset"
      :on-copy-path="copyPathToClipboard"
      :on-copy-md-ref="copyMarkdownRef"
      :on-delete-unused="handleDeleteUnused"
      :on-delete-all-unused="handleDeleteAllUnused"
      :on-rebuild="handleRebuildIndex"
    />

    <!-- 弹窗与浮层 -->
    <MoveAssetDialog
      v-if="movingAsset"
      :i18n="i18n"
      :categories="quickCategories"
      :current-path="activeMovePath"
      :new-path="moveNewPath"
      :custom="customCategory"
      @update:newPath="moveNewPath = $event"
      @update:custom="customCategory = $event"
      @confirm="handleMoveAsset(activeMovePath)"
      @cancel="cancelMove"
      @applyCategory="applyCategory(activeMovePath, $event)"
      @applyCustom="applyCustomCategory(activeMovePath)"
    />

    <RenameAssetDialog
      v-if="renameTarget"
      :i18n="i18n"
      :item="renameTarget"
      :error="renameError"
      @confirm="confirmRename"
      @cancel="cancelRename"
    />

    <DeleteAssetDialog
      v-if="deleteTargets.length > 0"
      :i18n="i18n"
      :items="deleteTargets"
      :deleting="deleting"
      :error="deleteError"
      @confirm="confirmDelete"
      @cancel="cancelDelete"
    />

    <AssetReferencesDialog
      v-if="refsTarget"
      :i18n="i18n"
      :path="refsTarget.path"
      :refs="refsList"
      :loading="refsLoading"
      :degraded="refsDegraded"
      :deep="refsDeep"
      :deep-scanning="refsDeepScanning"
      :on-close="closeReferences"
      :on-open-block="openReferenceBlock"
      :on-deep-scan="deepScanReferences"
    />

    <DeletionHistoryDialog
      v-if="historyOpen"
      :i18n="i18n"
      :batches="historyBatches"
      :on-close="closeHistory"
      :on-copy="copyRestoreList"
      :on-clear="clearHistory"
    />

    <AssetPreviewOverlay
      :i18n="i18n"
      :item="previewItem"
      :build-src="buildAssetSrc"
      :on-close="closePreview"
      :on-open-folder="openAssetInExplorer"
    />

    <CategorySettingsDialog
      v-if="settingsOpen"
      :i18n="i18n"
      :categories="quickCategories"
      :hidden-built-ins="hiddenBuiltInCategories"
      @close="settingsOpen = false"
      @delete="handleDeleteCategory($event.key, $event.label)"
      @restore="handleRestoreBuiltIn"
    />

    <CompressDialog
      v-if="compressDialogOpen"
      :i18n="i18n"
      :selected-count="selectedImageCount"
      @confirm="runCompress"
      @cancel="compressDialogOpen = false"
    />
  </div>
</template>

<script setup lang="ts">
import type { Plugin } from "siyuan"
import type { ResourceManagerI18n } from "./types"
import { computed, ref } from "vue"
import IconWrapper from "@/components/IconWrapper.vue"
import AssetMaintenanceTabs from "./components/AssetMaintenanceTabs.vue"
import AssetPreviewOverlay from "./components/AssetPreviewOverlay.vue"
import AssetReferencesDialog from "./components/AssetReferencesDialog.vue"
import AssetSelectionBar from "./components/AssetSelectionBar.vue"
import AssetStatsHeader from "./components/AssetStatsHeader.vue"
import AssetToolbar from "./components/AssetToolbar.vue"
import CategoryFilterBar from "./components/CategoryFilterBar.vue"
import CategorySettingsDialog from "./components/CategorySettingsDialog.vue"
import CompressDialog from "./components/CompressDialog.vue"
import DeleteAssetDialog from "./components/DeleteAssetDialog.vue"
import DeletionHistoryDialog from "./components/DeletionHistoryDialog.vue"
import EmptyState from "./components/EmptyState.vue"
import MoveAssetDialog from "./components/MoveAssetDialog.vue"
import RenameAssetDialog from "./components/RenameAssetDialog.vue"
import VirtualAssetGrid from "./components/VirtualAssetGrid.vue"
import { useAssetPanelUi } from "./composables/useAssetPanelUi"
import { useResourceManager } from "./composables/useResourceManager"
import { buildAssetSrc } from "./utils"

interface Props {
  i18n: ResourceManagerI18n
  plugin: Plugin
}

const props = defineProps<Props>()

const {
  showMsg,
  activeTab,
  loading,
  degraded,
  rebuildingIndex,
  missingAssets,
  unusedAssets,
  rebuildResult,
  assets,
  visibleAssets,
  totalAssetCount,
  stats,
  categoryFilter,
  query,
  kindFilter,
  onlyUnreferenced,
  onlyLarge,
  sortBy,
  sortDir,
  clearFilters,
  selectedPaths,
  selectedAssets,
  selectedCount,
  selectedBytes,
  allVisibleSelected,
  toggleSelect,
  selectAllVisible,
  clearSelection,
  refresh,
  copyPathToClipboard,
  copyMarkdownRef,
  openAssetInExplorer,
  handleLocateAsset,
  handleDeleteUnused,
  handleDeleteAllUnused,
  handleDeleteCategory,
  handleRestoreBuiltIn,
  quickCategories,
  hiddenBuiltInCategories,
  handleRebuildIndex,
  movingAsset,
  moveNewPath,
  customCategory,
  startMoveAsset,
  cancelMove,
  applyCategory,
  applyCustomCategory,
  handleMoveAsset,
  renameTarget,
  renameError,
  startRename,
  cancelRename,
  confirmRename,
  deleteTargets,
  deleting,
  deleteError,
  requestDelete,
  cancelDelete,
  confirmDelete,
  uploading,
  uploadProgressText,
  uploadFiles,
  exporting,
  exportItems,
  compressing,
  replacing,
  compressDialogOpen,
  compressProgressText,
  hasCompressResult,
  compressStats,
  compressSrcVersions,
  openCompressDialog,
  runCompress,
  handleReplaceOriginals,
  clearCompressResults,
} = useResourceManager(props.plugin, props.i18n)

const fileInput = ref<HTMLInputElement | null>(null)

const {
  settingsOpen,
  dragActive,
  previewItem,
  refsTarget,
  refsList,
  refsLoading,
  refsDegraded,
  refsDeep,
  refsDeepScanning,
  historyOpen,
  historyBatches,
  activeMovePath,
  openPreview,
  closePreview,
  deleteOne,
  triggerFilePick,
  handleFilePick,
  handleDrop,
  handleDragLeave,
  openReferences,
  deepScanReferences,
  closeReferences,
  openReferenceBlock,
  openHistory,
  closeHistory,
  copyRestoreList,
  clearHistory,
} = useAssetPanelUi({
  i18n: props.i18n,
  plugin: props.plugin,
  showMsg,
  movingAsset,
  fileInput,
  uploadFiles,
  requestDelete,
})

const isBrowseTab = computed(() => activeTab.value === "imageAssets" || activeTab.value === "fileAssets")
const showInitialLoading = computed(() => loading.value && assets.value.length === 0)
const hasActiveFilters = computed(() =>
  Boolean(query.value.trim()) || kindFilter.value !== "all" || onlyUnreferenced.value || onlyLarge.value,
)
const selectedImageCount = computed(() => selectedAssets.value.filter((item) => item.kind === "image").length)

const tabs = computed(() => [
  {
    key: "imageAssets",
    label: props.i18n.imageAssets,
  },
  {
    key: "fileAssets",
    label: props.i18n.fileAssets,
  },
  {
    key: "docAssets",
    label: props.i18n.docAssets,
  },
  {
    key: "missingAssets",
    label: props.i18n.missingAssets,
  },
  {
    key: "unusedAssets",
    label: props.i18n.unusedAssets,
  },
  {
    key: "rebuildIndex",
    label: props.i18n.rebuildIndex,
  },
])

// ── 预览 / 引用详情 / 删除历史 / 上传交互由 useAssetPanelUi 提供 ──

</script>

<style scoped lang="scss">
@use "./styles/index.scss" as *;
</style>
