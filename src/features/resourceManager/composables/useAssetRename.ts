// 资源重命名 composable：名称校验、内核 renameAsset 优先、老内核回退到 renameFile + 引用改写。

import type { Ref } from "vue"
import type {
  AssetItem,
  ResourceManagerI18n,
} from "../types"
import { getAllEditor } from "siyuan"
import { ref } from "vue"
import {
  renameAsset,
  renameFile,
} from "@/api"
import { runLoggedOperation } from "@/utils/operationLog"
import { invalidateAssetCatalog } from "../services/assetCatalog"
import { relinkAssetReferences } from "../services/assetReferences"
import { safeDecodeURI } from "../utils"
import { checkAssetFileName } from "../utils/assetList"

export interface UseAssetRenameDeps {
  i18n: ResourceManagerI18n
  showMsg: (msg: string) => void
  isMounted: Ref<boolean>
  /** 目标路径是否已存在（同名冲突拦截） */
  exists: (path: string) => boolean
  /** 重命名成功：父层同步目录列表与选中态 */
  onRenamed: (oldPath: string, newPath: string) => void
}

export function useAssetRename(deps: UseAssetRenameDeps) {
  const {
    i18n,
    showMsg,
    isMounted,
    exists,
    onRenamed,
  } = deps

  /** 当前重命名目标（null = 弹窗关闭） */
  const renameTarget = ref<AssetItem | null>(null)
  /** 弹窗内错误提示（空串 = 无错误） */
  const renameError = ref("")

  function startRename(item: AssetItem) {
    renameTarget.value = item
    renameError.value = ""
  }

  function cancelRename() {
    renameTarget.value = null
    renameError.value = ""
  }

  /** 同目录内改名的目标路径 */
  function buildSiblingPath(path: string, name: string): string {
    const slash = path.lastIndexOf("/")
    return slash >= 0 ? `${path.slice(0, slash)}/${name}` : `assets/${name}`
  }

  /**
   * 执行重命名。
   *
   * 内核 `renameAsset` 会同步更新所有引用（含块属性/数据库/PDF 标注）；
   * 老内核或跨目录场景失败时回退「文件重命名 + 引用改写」。
   */
  async function confirmRename(input: string): Promise<boolean> {
    const item = renameTarget.value
    if (!item) return false

    const check = checkAssetFileName(input, item.path)
    if (!check.ok) {
      renameError.value = check.reason === "empty" ? i18n.renameEmpty : i18n.renameInvalidChars
      return false
    }
    if (!check.changed) {
      cancelRename()
      return false
    }

    const newPath = buildSiblingPath(item.path, check.name)
    if (exists(newPath)) {
      renameError.value = i18n.renameExists
      return false
    }
    if (check.extChanged && !window.confirm(i18n.renameExtChange)) return false

    try {
      // 审计边界：校验与扩展名确认通过后，包住真正改名的整段流程一次。
      await runLoggedOperation(
        {
          module: "resourceManager",
          action: "resource.rename",
          title: i18n.rename,
          target: item.path,
          facts: [{ label: i18n.newPath, value: newPath }],
        },
        async () => {
          let usedKernel = true
          let updatedCount = 0
          let refsFailed = false
          try {
            await renameAsset(item.path, newPath)
          }
          catch (e: unknown) {
            usedKernel = false
            console.warn("[resourceManager] 内核 renameAsset 失败，回退文件重命名:", e)
            await renameFile(`/data/${item.diskPath}`, `/data/${safeDecodeURI(newPath)}`)
            const count = await relinkAssetReferences(item.path, newPath)
            if (count === null) {
              // 文件已改名但引用未同步：必须明确告警，不能当成成功
              refsFailed = true
              showMsg(i18n.refUpdateFailed)
            }
            else {
              updatedCount = count
            }
          }

          invalidateAssetCatalog()
          if (!isMounted.value) return { updatedCount, refsFailed }

          if (!usedKernel && updatedCount > 0) {
            for (const editor of getAllEditor()) editor.reload(false)
          }

          showMsg(i18n.renameSuccess)
          onRenamed(item.path, newPath)
          cancelRename()
          return { updatedCount, refsFailed }
        },
        {
          classifyResult: (result) => {
            // 文件已改名但引用未同步：记部分成功，并在事实里带上安全说明
            if (result.refsFailed) {
              return {
                outcome: "partial",
                facts: [{ label: i18n.logFactUpdatedRefs, value: i18n.refUpdateFailed }],
              }
            }
            if (result.updatedCount > 0) {
              return { facts: [{ label: i18n.logFactUpdatedRefs, value: String(result.updatedCount) }] }
            }
            return undefined
          },
          classifyError: () => ({ error: i18n.renameFailed }),
        },
      )
      return true
    }
    catch (e: unknown) {
      if (isMounted.value) {
        renameError.value = `${i18n.renameFailed}: ${e instanceof Error ? e.message : String(e)}`
      }
      return false
    }
  }

  return {
    renameTarget,
    renameError,
    startRename,
    cancelRename,
    confirmRename,
  }
}
