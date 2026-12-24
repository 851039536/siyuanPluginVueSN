// 资源删除 composable：删除前引用提示 → 移入系统回收站 → 写审计批次 → 同步列表。

import type { Plugin } from "siyuan"
import type {
  AssetItem,
  ResourceManagerI18n,
} from "../types"
import { ref } from "vue"
import { resolveAssetPath } from "@/api"
import { getNodeModules } from "@/utils/nodeModules"
import { reportOperation } from "@/utils/operationLog"
import { trashToRecycleBin } from "@/utils/shellChannels"
import { readWorkspaceDir } from "@/utils/workspaceDir"
import { appendDeletionBatch } from "../services/deletionLog"

export interface UseAssetDeleteDeps {
  i18n: ResourceManagerI18n
  showMsg: (msg: string) => void
  plugin: Plugin
  /** 删除成功：父层剔除列表条目与选中态 */
  onDeleted: (paths: string[]) => void
}

/**
 * 解析资源的操作系统绝对路径。
 * 内核 `resolveAssetPath` 失败时用工作区路径兜底（桌面端 fs 可用才生效）。
 */
async function resolveAbsolutePath(item: AssetItem): Promise<string | null> {
  try {
    const resolved = await resolveAssetPath(item.path)
    if (typeof resolved === "string" && resolved) return resolved
  }
  catch {
    // 落到工作区拼接兜底
  }

  const mods = getNodeModules()
  const workspace = await readWorkspaceDir()
  if (!mods || !workspace) return null
  return mods.path.join(workspace, "data", ...item.diskPath.split("/"))
}

export function useAssetDelete(deps: UseAssetDeleteDeps) {
  const {
    i18n,
    showMsg,
    plugin,
    onDeleted,
  } = deps

  /** 待删除条目（空数组 = 弹窗关闭） */
  const deleteTargets = ref<AssetItem[]>([])
  const deleting = ref(false)
  const deleteError = ref("")

  function requestDelete(items: AssetItem[]) {
    if (items.length === 0) return
    deleteTargets.value = items
    deleteError.value = ""
  }

  function cancelDelete() {
    if (deleting.value) return
    deleteTargets.value = []
    deleteError.value = ""
  }

  /**
   * 执行删除：逐个移入系统回收站，单个失败不中断；
   * 只要有成功项就写一条审计批次（失败项不记录，避免误导恢复清单）。
   */
  async function confirmDelete(): Promise<boolean> {
    const items = [...deleteTargets.value]
    if (items.length === 0) return false

    const startedAt = Date.now()
    deleting.value = true
    deleteError.value = ""
    const succeeded: AssetItem[] = []
    const failedItems: AssetItem[] = []

    for (const item of items) {
      try {
        const absolute = await resolveAbsolutePath(item)
        if (!absolute) throw new Error(i18n.fileNotFound)
        await trashToRecycleBin(absolute)
        succeeded.push(item)
      }
      catch (e: unknown) {
        failedItems.push(item)
        console.warn("[resourceManager] 移入回收站失败:", item.path, e)
      }
    }

    // 审计边界：逐项移入回收站 + 写删除批次结束后记一条；批量只记一条。
    const logSpec = {
      module: "resourceManager" as const,
      action: "resource.delete",
      title: i18n.deleteTitle,
      ...(items.length === 1 ? { target: items[0].path } : {}),
      facts: [{ label: i18n.logFactTotal, value: String(items.length) }],
    }
    const failedCount = items.length - succeeded.length
    const outcome = failedCount === 0 ? "success" : succeeded.length > 0 ? "partial" : "failed"

    try {
      if (succeeded.length > 0) {
        const freedBytes = succeeded.reduce((sum, item) => sum + item.size, 0)
        await appendDeletionBatch(plugin, {
          actionType: succeeded.length > 1 ? "batch-delete" : "single-delete",
          destination: "os-trash",
          items: succeeded.map((item) => ({
            path: item.path,
            size: item.size,
            refCount: item.refCount,
          })),
          freedBytes,
        })
        onDeleted(succeeded.map((item) => item.path))
      }
    }
    catch (e: unknown) {
      reportOperation(logSpec, {
        outcome: "failed",
        facts: [
          { label: i18n.logFactSuccess, value: String(succeeded.length) },
          { label: i18n.logFactFailed, value: String(failedCount) },
        ],
        error: i18n.deleteFailed,
        durationMs: Date.now() - startedAt,
      })
      throw e
    }
    reportOperation(logSpec, {
      outcome,
      facts: [
        { label: i18n.logFactSuccess, value: String(succeeded.length) },
        { label: i18n.logFactFailed, value: String(failedCount) },
      ],
      ...(outcome === "failed"
        ? { error: i18n.deleteFailed }
        : outcome === "partial"
          ? { error: i18n.deletePartlyFailed }
          : {}),
      durationMs: Date.now() - startedAt,
    })

    deleting.value = false
    // 失败项保留在弹窗中，用户可修复权限/占用后直接重试
    deleteTargets.value = failedItems

    if (failedItems.length > 0) {
      deleteError.value = `${i18n.deletePartlyFailed} (${failedItems.length})`
      showMsg(`${i18n.deleteSummary} ${succeeded.length}/${items.length}`)
    }
    else {
      showMsg(i18n.deleteSuccess)
    }
    return failedItems.length === 0
  }

  return {
    deleteTargets,
    deleting,
    deleteError,
    requestDelete,
    cancelDelete,
    confirmDelete,
  }
}
