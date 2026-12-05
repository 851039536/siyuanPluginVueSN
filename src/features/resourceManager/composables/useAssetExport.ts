// 资源导出 composable：选中项打包为 zip 下载，含体积上限与失败项反馈。

import type {
  AssetItem,
  ResourceManagerI18n,
} from "../types"
import { ref } from "vue"
import { exportAssetsZip } from "../services/assetExport"
import { fillTemplate } from "../utils"

export interface UseAssetExportDeps {
  i18n: ResourceManagerI18n
  showMsg: (msg: string) => void
}

/** 生成带时间戳的压缩包名（避免多次导出互相覆盖） */
function buildArchiveName(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, "0")
  return `assets-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`
}

export function useAssetExport(deps: UseAssetExportDeps) {
  const {
    i18n,
    showMsg,
  } = deps
  const exporting = ref(false)

  async function exportItems(items: AssetItem[]): Promise<void> {
    if (items.length === 0) {
      showMsg(i18n.selectHint)
      return
    }
    if (exporting.value) return

    exporting.value = true
    try {
      const result = await exportAssetsZip(items, buildArchiveName())
      showMsg(fillTemplate(i18n.exportSuccess, { count: result.exported }))
      if (result.failed > 0) showMsg(`${i18n.exportFailed} (${result.failed})`)
    }
    catch (e: unknown) {
      console.error("[resourceManager] 导出资源失败:", e)
      const message = e instanceof Error ? e.message : String(e)
      showMsg(message === "too-large" ? i18n.exportTooLarge : i18n.exportFailed)
    }
    finally {
      exporting.value = false
    }
  }

  return {
    exporting,
    exportItems,
  }
}
