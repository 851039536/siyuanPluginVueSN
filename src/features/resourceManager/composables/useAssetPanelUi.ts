// 资源面板交互 composable：预览、引用详情、删除历史、上传拖拽与弹窗状态。
//
// 从 index.vue 抽出的纯交互逻辑（不发业务请求），让主面板只保留模板与编排。

import type { Plugin } from "siyuan"
import type { Ref } from "vue"
import type { AssetItem, AssetReferenceView, DeletionBatch, ResourceManagerI18n } from "../types"
import { computed, ref } from "vue"
import { copyToClipboard, openBlock } from "@/utils/domUtils"
import { findAssetReferences } from "../services/assetReferences"
import { clearDeletionBatches, loadDeletionBatches } from "../services/deletionLog"

export interface UseAssetPanelUiDeps {
  i18n: ResourceManagerI18n
  plugin: Plugin
  showMsg: (msg: string) => void
  /** 当前移动目标（用于移动弹窗的只读路径） */
  movingAsset: Ref<string | null>
  /** 隐藏的原生文件选择器（由主面板模板持有） */
  fileInput: Ref<HTMLInputElement | null>
  /** 上传入口（由 useAssetUpload 提供） */
  uploadFiles: (files: File[]) => Promise<void>
  /** 打开删除确认弹窗（由 useAssetDelete 提供） */
  requestDelete: (items: AssetItem[]) => void
}

export function useAssetPanelUi(deps: UseAssetPanelUiDeps) {
  const {
    i18n,
    plugin,
    showMsg,
    movingAsset,
    fileInput,
    uploadFiles,
    requestDelete,
  } = deps

  const settingsOpen = ref(false)
  const dragActive = ref(false)
  const previewItem = ref<AssetItem | null>(null)

  const refsTarget = ref<AssetItem | null>(null)
  const refsList = ref<AssetReferenceView[]>([])
  const refsLoading = ref(false)
  const refsDegraded = ref(false)
  /** 是否已做过深度扫描（覆盖属性视图/PDF 标注，但会遍历全库 .sy） */
  const refsDeep = ref(false)
  const refsDeepScanning = ref(false)

  const historyOpen = ref(false)
  const historyBatches = ref<DeletionBatch[]>([])

  const activeMovePath = computed(() => movingAsset.value ?? "")

  // ── 预览 ──

  function openPreview(item: AssetItem) {
    previewItem.value = item
  }

  function closePreview() {
    previewItem.value = null
  }

  // ── 单条删除（复用批量删除弹窗）──

  function deleteOne(item: AssetItem) {
    requestDelete([item])
  }

  // ── 上传 ──

  function triggerFilePick() {
    fileInput.value?.click()
  }

  async function handleFilePick(event: Event) {
    const input = event.target as HTMLInputElement
    const files = input.files ? Array.from(input.files) : []
    // 清空 value，保证连续选择同名文件也能触发 change
    input.value = ""
    if (files.length > 0) await uploadFiles(files)
  }

  async function handleDrop(event: DragEvent) {
    dragActive.value = false
    const files = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : []
    if (files.length > 0) await uploadFiles(files)
  }

  /** 拖拽离开：仅在真正离开容器时收起提示（子元素间移动会连续触发 dragleave） */
  function handleDragLeave(event: DragEvent) {
    const next = event.relatedTarget as Node | null
    const current = event.currentTarget as HTMLElement | null
    if (next && current?.contains(next)) return
    dragActive.value = false
  }

  // ── 引用详情（默认索引快查；深度扫描由用户显式触发）──

  async function openReferences(item: AssetItem) {
    refsTarget.value = item
    refsList.value = []
    refsDegraded.value = false
    refsDeep.value = false
    refsLoading.value = true
    try {
      const result = await findAssetReferences(item.path)
      refsList.value = result.refs
      refsDegraded.value = result.degraded
    }
    finally {
      refsLoading.value = false
    }
  }

  /**
   * 深度扫描：调用内核 findAssetReferences 遍历全库（含 .sy 解析与 storage/av）。
   * 只允许用户显式点击，避免日常操作无感知触发全库扫描。
   */
  async function deepScanReferences() {
    const item = refsTarget.value
    if (!item || refsDeepScanning.value) return
    refsDeepScanning.value = true
    try {
      const result = await findAssetReferences(item.path, { deep: true })
      refsList.value = result.refs
      refsDegraded.value = result.degraded
      refsDeep.value = true
    }
    finally {
      refsDeepScanning.value = false
    }
  }

  function closeReferences() {
    refsTarget.value = null
    refsList.value = []
    refsDeep.value = false
  }

  function openReferenceBlock(blockId: string) {
    if (!blockId) return
    closeReferences()
    openBlock(blockId)
  }

  // ── 删除历史 ──

  async function openHistory() {
    historyBatches.value = await loadDeletionBatches(plugin)
    historyOpen.value = true
  }

  function closeHistory() {
    historyOpen.value = false
  }

  async function copyRestoreList(batch: DeletionBatch) {
    const text = batch.items.map((item) => item.path).join("\n")
    const ok = await copyToClipboard(text)
    showMsg(ok ? i18n.restoreListCopied : i18n.copyFailed)
  }

  async function clearHistory() {
    await clearDeletionBatches(plugin)
    historyBatches.value = []
  }

  return {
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
  }
}
