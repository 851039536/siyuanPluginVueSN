// 资源上传 composable：文件选择/拖拽统一入口，调用内核 /api/asset/upload。
//
// 优先传入当前分类目录（`/assets/<category>/`）；若内核不接受子目录导致全部失败，
// 自动回退到根目录 `/assets/` 再传一次，避免用户因为分类筛选而传不上去。

import type { Ref } from "vue"
import type { ResourceManagerI18n } from "../types"
import { ref } from "vue"
import { upload } from "@/api"
import { fillTemplate } from "../utils"

export interface UseAssetUploadDeps {
  i18n: ResourceManagerI18n
  showMsg: (msg: string) => void
  /** 当前分类筛选值（空串 = 待分类/根目录） */
  categoryFilter: Ref<string>
  /** 上传成功后刷新目录 */
  onUploaded: () => void
}

export function useAssetUpload(deps: UseAssetUploadDeps) {
  const {
    i18n,
    showMsg,
    categoryFilter,
    onUploaded,
  } = deps

  const uploading = ref(false)
  const uploadProgressText = ref("")

  /** 调用一次上传，返回成功数量 */
  async function uploadOnce(dir: string, files: File[]): Promise<number> {
    const result = await upload(dir, files)
    if (!result || !result.succMap) return 0
    return Object.keys(result.succMap).length
  }

  async function uploadFiles(files: File[]): Promise<void> {
    const valid = files.filter((file) => file instanceof File && file.size >= 0)
    if (valid.length === 0 || uploading.value) return

    uploading.value = true
    uploadProgressText.value = `${i18n.uploading} 0/${valid.length}`
    try {
      const category = categoryFilter.value.trim()
      const preferredDir = category ? `/assets/${category}/` : "/assets/"

      let succeeded = await uploadOnce(preferredDir, valid)
      if (succeeded === 0 && preferredDir !== "/assets/") {
        // 内核可能不接受自定义子目录：退回根目录再试一次
        succeeded = await uploadOnce("/assets/", valid)
      }

      uploadProgressText.value = `${i18n.uploading} ${succeeded}/${valid.length}`
      const failed = valid.length - succeeded

      if (succeeded > 0) {
        showMsg(fillTemplate(i18n.uploadSuccess, { count: succeeded }))
        onUploaded()
      }
      if (failed > 0) {
        showMsg(`${i18n.uploadFailed} (${failed}/${valid.length})`)
      }
    }
    catch (e: unknown) {
      console.error("[resourceManager] 上传资源失败:", e)
      showMsg(i18n.uploadFailed)
    }
    finally {
      uploading.value = false
      uploadProgressText.value = ""
    }
  }

  return {
    uploading,
    uploadProgressText,
    uploadFiles,
  }
}
