// 资源维护 composable：丢失/未使用列表加载、回收站删除入口、资源索引重建。

import type { Ref } from "vue"
import type { AssetItem, ResourceManagerI18n } from "../types"
import { ref } from "vue"
import {
  fullReindexAssetContent,
  getMissingAssets,
  getUnusedAssets,
} from "@/api"
import { reportOperation } from "@/utils/operationLog"
import { invalidateAssetCatalog } from "../services/assetCatalog"
import { fillTemplate } from "../utils"
import {
  assetExt,
  assetFileName,
  resolveAssetKind,
} from "../utils/assetList"

export interface UseAssetMaintenanceDeps {
  i18n: ResourceManagerI18n
  showMsg: (msg: string) => void
  /** 面板挂载状态：卸载后不再写入响应式状态 */
  isMounted: Ref<boolean>
  /** 目录内已加载资源（把裸路径补全为完整条目，复用同一套删除链路） */
  getAssets: () => AssetItem[]
  /** 打开删除确认弹窗（回收站 + 审计） */
  requestDelete: (items: AssetItem[]) => void
  /** 重建索引成功后清缓存并刷新目录 */
  onRebuilt: () => void
}

export function useAssetMaintenance(deps: UseAssetMaintenanceDeps) {
  const {
    i18n,
    showMsg,
    isMounted,
    getAssets,
    requestDelete,
    onRebuilt,
  } = deps

  const missingAssets = ref<string[]>([])
  const unusedAssets = ref<string[]>([])
  const listLoading = ref(false)
  const rebuildingIndex = ref(false)
  const rebuildResult = ref("")

  /** 加载任意字符串列表（丢失 / 未使用），失败提示并保留旧值 */
  async function loadAssetList(
    fetcher: () => Promise<string[]>,
    target: typeof missingAssets,
    logLabel: string,
  ) {
    listLoading.value = true
    try {
      target.value = (await fetcher()) || []
    }
    catch (e: unknown) {
      console.error(logLabel, e)
      showMsg(fillTemplate(i18n.loadFailed))
    }
    finally {
      if (isMounted.value) listLoading.value = false
    }
  }

  function loadMissingList(): Promise<void> {
    return loadAssetList(getMissingAssets, missingAssets, "加载丢失资源失败:")
  }

  function loadUnusedList(): Promise<void> {
    return loadAssetList(getUnusedAssets, unusedAssets, "加载未使用资源失败:")
  }

  /** 把路径构造成最小资源条目（目录里能查到就复用，避免丢体积/引用数） */
  function toAssetItem(path: string): AssetItem {
    const found = getAssets().find((item) => item.path === path)
    if (found) return found
    const name = assetFileName(path)
    return {
      path,
      diskPath: path,
      name,
      ext: assetExt(path),
      kind: resolveAssetKind(path),
      size: 0,
      mtime: 0,
      refCount: 0,
      docCount: 0,
      unreferenced: true,
    }
  }

  function handleDeleteUnused(path: string) {
    requestDelete([toAssetItem(path)])
  }

  /** 未使用页签的「全部删除」同样走回收站链路（保留审计与可恢复性） */
  function handleDeleteAllUnused() {
    requestDelete(unusedAssets.value.map(toAssetItem))
  }

  /** 从列表移除已删除路径（删除回调里调用） */
  function forgetPaths(paths: string[]) {
    const removed = new Set(paths)
    unusedAssets.value = unusedAssets.value.filter((path) => !removed.has(path))
    missingAssets.value = missingAssets.value.filter((path) => !removed.has(path))
  }

  /** 移动后同步旧路径（丢失列表里可能还存在旧条目） */
  function replacePath(oldPath: string, newPath: string) {
    missingAssets.value = missingAssets.value.map((path) => (path === oldPath ? newPath : path))
    unusedAssets.value = unusedAssets.value.filter((path) => path !== oldPath)
  }

  async function handleRebuildIndex(): Promise<void> {
    if (rebuildingIndex.value) return
    rebuildingIndex.value = true
    rebuildResult.value = fillTemplate(i18n.rebuildIndexStart)
    const startedAt = Date.now()
    try {
      await fullReindexAssetContent()
      invalidateAssetCatalog()
      // 审计边界：确认后全量重建资源索引结束记一条（较重写操作；只记结果与耗时）
      reportOperation(
        {
          module: "resourceManager",
          action: "resource.rebuildIndex",
          title: i18n.rebuildIndex,
        },
        { outcome: "success", durationMs: Date.now() - startedAt },
      )
      if (isMounted.value) {
        rebuildResult.value = fillTemplate(i18n.rebuildIndexSuccess)
        showMsg(fillTemplate(i18n.rebuildIndexSuccess))
        onRebuilt()
      }
    }
    catch (e: unknown) {
      if (isMounted.value) {
        const msg = e instanceof Error ? e.message : String(e)
        rebuildResult.value = `${fillTemplate(i18n.rebuildIndexFailed)}: ${msg}`
        showMsg(fillTemplate(i18n.rebuildIndexFailed))
      }
      reportOperation(
        {
          module: "resourceManager",
          action: "resource.rebuildIndex",
          title: i18n.rebuildIndex,
        },
        {
          outcome: "failed",
          error: i18n.rebuildIndexFailed,
          durationMs: Date.now() - startedAt,
        },
      )
    }
    finally {
      if (isMounted.value) rebuildingIndex.value = false
    }
  }

  return {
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
    replacePath,
  }
}
