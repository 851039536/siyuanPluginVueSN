// 资源管理业务逻辑聚合入口：目录浏览、分类、移动/重命名/删除、上传导出、压缩与索引维护。
//
// 各领域逻辑拆在独立 composable 中，本文件只做编排与对外暴露，
// 并保留既有返回键名以减少主面板改动面。

import type { Plugin } from "siyuan"
import type { ResourceManagerI18n } from "../types"
import { showMessage } from "siyuan"
import {
  computed,
  onMounted,
  onUnmounted,
  ref,
  watch,
  watchEffect,
} from "vue"
import { copyToClipboard } from "@/utils/domUtils"
import {
  categoryDirPrefix,
  fillTemplate,
} from "../utils"
import { canonicalAssetPath } from "../utils/assetList"
import { useAssetActions } from "./useAssetActions"
import { useAssetCatalog } from "./useAssetCatalog"
import { useAssetDelete } from "./useAssetDelete"
import { useAssetExport } from "./useAssetExport"
import { useAssetLocator } from "./useAssetLocator"
import { useAssetMaintenance } from "./useAssetMaintenance"
import { useAssetMover } from "./useAssetMover"
import { useAssetRename } from "./useAssetRename"
import { useAssetUpload } from "./useAssetUpload"
import { useCategoryManager } from "./useCategoryManager"
import { useImageCompress } from "./useImageCompress"

/** 轻提示展示时长（毫秒） */
const MESSAGE_TIMEOUT_MS = 3000

export function useResourceManager(plugin: Plugin, i18n: ResourceManagerI18n) {
  const isMounted = ref(false)
  const activeTab = ref("imageAssets")

  // 分类目录前缀由分类管理器产出；用独立 ref 中转，避免 catalog ←→ categoryManager 的初始化循环
  const categoryPrefixes = ref<string[]>([])

  const catalog = useAssetCatalog({
    i18n,
    showMsg,
    isMounted,
    getCategoryPrefixes: () => categoryPrefixes.value,
  })

  // ── Helpers ──

  function showMsg(msg: string) {
    try {
      showMessage(msg, MESSAGE_TIMEOUT_MS, "info")
    }
    catch { /* ignore */ }
  }

  async function copyPathToClipboard(path: string) {
    const ok = await copyToClipboard(path)
    showMsg(ok ? fillTemplate(i18n.pathCopied) : fillTemplate(i18n.copyFailed))
  }

  // ── 分类管理（依赖目录列表判定空分类）──

  const {
    quickCategories,
    hiddenBuiltInCategories,
    isCategoryEmpty,
    deleteCategory,
    restoreBuiltIn,
    addCustomCategory,
  } = useCategoryManager({
    plugin,
    i18n,
    getAssetPaths: () => catalog.assets.value.map((item) => item.path),
  })

  watchEffect(() => {
    categoryPrefixes.value = quickCategories.value.map((item) => categoryDirPrefix(item.key))
  })

  // ── 行内快捷操作与引用定位 ──

  const { handleLocateAsset } = useAssetLocator({ i18n, showMsg })
  const { copyMarkdownRef, openAssetInExplorer } = useAssetActions({ i18n, showMsg })

  // ── 移动/删除后的列表同步（维护 composable 稍后创建，先用占位函数）──

  let syncMovedPath: (oldPath: string, newPath: string) => void = () => {}
  let syncDeletedPaths: (paths: string[]) => void = () => {}

  // ── 移动 / 重命名 ──

  const {
    movingAsset,
    moveNewPath,
    customCategory,
    startMoveAsset,
    cancelMove,
    applyCategory,
    applyCustomCategory,
    handleMoveAsset,
  } = useAssetMover({
    i18n,
    showMsg,
    isMounted,
    onMoved: (oldPath, newPath) => {
      catalog.replacePath(oldPath, newPath)
      syncMovedPath(oldPath, newPath)
    },
    addCustomCategory,
  })

  const {
    renameTarget,
    renameError,
    startRename,
    cancelRename,
    confirmRename,
  } = useAssetRename({
    i18n,
    showMsg,
    isMounted,
    exists: (path) => catalog.assets.value.some(
      (item) => canonicalAssetPath(item.path) === canonicalAssetPath(path),
    ),
    onRenamed: (oldPath, newPath) => catalog.replacePath(oldPath, newPath),
  })

  // ── 删除（回收站 + 审计）──

  const {
    deleteTargets,
    deleting,
    deleteError,
    requestDelete,
    cancelDelete,
    confirmDelete,
  } = useAssetDelete({
    i18n,
    showMsg,
    plugin,
    onDeleted: (paths) => {
      catalog.removePaths(paths)
      syncDeletedPaths(paths)
    },
  })

  // ── 丢失 / 未使用 / 重建索引 ──

  const {
    missingAssets,
    unusedAssets,
    listLoading,
    rebuildingIndex,
    rebuildResult,
    loadMissingList,
    loadUnusedList,
    handleDeleteUnused,
    handleDeleteAllUnused,
    handleRebuildIndex,
    forgetPaths,
    replacePath: replaceMaintenancePath,
  } = useAssetMaintenance({
    i18n,
    showMsg,
    isMounted,
    getAssets: () => catalog.assets.value,
    requestDelete,
    onRebuilt: () => {
      void catalog.reload(true)
    },
  })

  syncMovedPath = replaceMaintenancePath
  syncDeletedPaths = forgetPaths

  // ── 上传 / 导出 ──

  const {
    uploading,
    uploadProgressText,
    uploadFiles,
  } = useAssetUpload({
    i18n,
    showMsg,
    categoryFilter: catalog.categoryFilter,
    onUploaded: () => {
      catalog.invalidate()
      void catalog.reload(true)
    },
  })

  const { exporting, exportItems } = useAssetExport({ i18n, showMsg })

  // ── 图片压缩（与删除/导出共用同一份多选）──

  const imagePaths = computed(() =>
    catalog.assets.value.filter((item) => item.kind === "image").map((item) => item.path),
  )

  const {
    compressing,
    replacing,
    compressDialogOpen,
    compressProgressText,
    hasResult: hasCompressResult,
    stats: compressStats,
    srcVersions: compressSrcVersions,
    selectAll: selectAllForCompress,
    runCompress,
    replaceOriginals,
    clearResults: clearCompressResults,
  } = useImageCompress({
    imagePaths,
    i18n,
    showMsg,
    selection: catalog.selection,
  })

  /** 选中项中的图片数量（压缩按钮只关心图片） */
  const selectedCompressCount = computed(() =>
    catalog.selectedAssets.value.filter((item) => item.kind === "image").length,
  )

  /** 全选当前**可见**图片（已按搜索/分类筛选） */
  function selectAllVisibleForCompress() {
    selectAllForCompress(catalog.visibleImagePaths.value)
  }

  function openCompressDialog() {
    if (selectedCompressCount.value === 0) {
      showMsg(fillTemplate(i18n.selectHint))
      return
    }
    compressDialogOpen.value = true
  }

  async function handleReplaceOriginals() {
    if (!window.confirm(fillTemplate(i18n.replaceConfirmMessage))) return
    await replaceOriginals()
    catalog.invalidate()
    // 写回后体积已变，重新扫描一次让统计与排序反映真实大小（走缓存失效，不阻塞本次渲染）
    void catalog.reload(false)
  }

  // ── 分类删除 / 恢复 ──

  async function handleDeleteCategory(key: string, label: string) {
    const empty = await isCategoryEmpty(key)
    if (!isMounted.value) return
    if (!empty) {
      showMsg(fillTemplate(i18n.categoryNotEmpty))
      return
    }
    const tip = fillTemplate(i18n.deleteCategoryConfirm, { cat: label })
    if (!window.confirm(tip || fillTemplate(i18n.deleteCategory))) return
    const result = await deleteCategory(key)
    if (!isMounted.value) return
    if (result === "notEmpty") {
      showMsg(fillTemplate(i18n.categoryNotEmpty))
      return
    }
    if (result === "failed") {
      showMsg(fillTemplate(i18n.deleteFailed))
      return
    }
    if (catalog.categoryFilter.value === key) catalog.categoryFilter.value = ""
    showMsg(fillTemplate(i18n.deleteCategorySuccess))
  }

  async function handleRestoreBuiltIn(key: string) {
    await restoreBuiltIn(key)
    if (isMounted.value) showMsg(fillTemplate(i18n.restoreSuccess))
  }

  // ── 刷新 ──

  async function refresh() {
    if (activeTab.value === "imageAssets" || activeTab.value === "fileAssets") {
      await catalog.reload(true)
    }
    else if (activeTab.value === "missingAssets") {
      await loadMissingList()
    }
    else if (activeTab.value === "unusedAssets") {
      await loadUnusedList()
    }
  }

  // ── 生命周期 ──

  onMounted(() => {
    isMounted.value = true
  })

  onUnmounted(() => {
    isMounted.value = false
  })

  watch(activeTab, (tab) => {
    catalog.categoryFilter.value = ""
    catalog.clearSelection()
    if (tab === "imageAssets" || tab === "fileAssets") {
      void catalog.reload(false)
      return
    }
    if (tab === "missingAssets") {
      void loadMissingList()
      return
    }
    if (tab === "unusedAssets") {
      void loadUnusedList()
    }
  }, { immediate: true })

  const loading = computed(() => catalog.loading.value || listLoading.value)

  // ── Public API ──

  return {
    // 提示
    showMsg,
    // 页签与加载
    activeTab,
    loading,
    listLoading,
    degraded: catalog.degraded,
    catalogSource: catalog.source,
    rebuildingIndex,
    missingAssets,
    unusedAssets,
    rebuildResult,
    // 目录
    assets: catalog.assets,
    visibleAssets: catalog.visibleAssets,
    totalAssetCount: catalog.totalAssetCount,
    totalBytes: catalog.totalBytes,
    filteredBytes: catalog.filteredBytes,
    stats: catalog.stats,
    categoryFilter: catalog.categoryFilter,
    // 浏览状态
    query: catalog.query,
    kindFilter: catalog.kindFilter,
    onlyUnreferenced: catalog.onlyUnreferenced,
    onlyLarge: catalog.onlyLarge,
    sortBy: catalog.sortBy,
    sortDir: catalog.sortDir,
    clearFilters: catalog.clearFilters,
    // 多选
    selection: catalog.selection,
    selectedPaths: catalog.selectedPaths,
    selectedAssets: catalog.selectedAssets,
    selectedCount: catalog.selectedCount,
    selectedBytes: catalog.selectedBytes,
    allVisibleSelected: catalog.allVisibleSelected,
    toggleSelect: catalog.toggleSelect,
    selectAllVisible: catalog.selectAllVisible,
    clearSelection: catalog.clearSelection,
    // 刷新与基础操作
    refresh,
    reloadCatalog: catalog.reload,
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
    // 移动
    movingAsset,
    moveNewPath,
    customCategory,
    startMoveAsset,
    cancelMove,
    applyCategory,
    applyCustomCategory,
    handleMoveAsset,
    // 重命名
    renameTarget,
    renameError,
    startRename,
    cancelRename,
    confirmRename,
    // 删除
    deleteTargets,
    deleting,
    deleteError,
    requestDelete,
    cancelDelete,
    confirmDelete,
    // 上传 / 导出
    uploading,
    uploadProgressText,
    uploadFiles,
    exporting,
    exportItems,
    // 压缩
    selectedCompressCount,
    compressing,
    replacing,
    compressDialogOpen,
    compressProgressText,
    hasCompressResult,
    compressStats,
    compressSrcVersions,
    selectAllVisibleForCompress,
    openCompressDialog,
    runCompress,
    handleReplaceOriginals,
    clearCompressResults,
  }
}
