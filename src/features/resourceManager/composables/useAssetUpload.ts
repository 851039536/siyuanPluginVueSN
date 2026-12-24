// 资源上传 composable：文件选择/拖拽统一入口，调用内核 /api/asset/upload。
//
// 优先传入当前分类目录（`/assets/<category>/`）；若内核不接受子目录导致全部失败，
// 自动回退到根目录 `/assets/` 再传一次，避免用户因为分类筛选而传不上去。

import type { Ref } from "vue"
import type { ResourceManagerI18n } from "../types"
import { ref } from "vue"
import { upload } from "@/api"
import { reportOperation } from "@/utils/operationLog"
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

    const startedAt = Date.now()
    const category = categoryFilter.value.trim()
    const preferredDir = category ? `/assets/${category}/` : "/assets/"
    // 实际落盘目录：内核不接受分类子目录时回退根目录，日志记录真正使用的目录
    let uploadDir = preferredDir
    uploading.value = true
    uploadProgressText.value = `${i18n.uploading} 0/${valid.length}`
    try {
      let succeeded = await uploadOnce(preferredDir, valid)
      if (succeeded === 0 && preferredDir !== "/assets/") {
        // 内核可能不接受自定义子目录：退回根目录再试一次
        uploadDir = "/assets/"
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
      // 审计边界：一次选择/拖拽的整批上传结束后记一条（含重试回退），批量不逐文件记。
      const outcome = failed === 0 ? "success" : succeeded > 0 ? "partial" : "failed"
      reportOperation(
        {
          module: "resourceManager",
          action: "resource.upload",
          title: i18n.upload,
          target: uploadDir,
          facts: [{ label: i18n.logFactTotal, value: String(valid.length) }],
        },
        {
          outcome,
          facts: [
            { label: i18n.logFactSuccess, value: String(succeeded) },
            { label: i18n.logFactFailed, value: String(failed) },
          ],
          ...(outcome === "failed" ? { error: i18n.uploadFailed } : {}),
          durationMs: Date.now() - startedAt,
        },
      )
    }
    catch (e: unknown) {
      console.error("[resourceManager] 上传资源失败:", e)
      showMsg(i18n.uploadFailed)
      reportOperation(
        {
          module: "resourceManager",
          action: "resource.upload",
          title: i18n.upload,
          target: uploadDir,
          facts: [{ label: i18n.logFactTotal, value: String(valid.length) }],
        },
        {
          outcome: "failed",
          facts: [
            { label: i18n.logFactSuccess, value: "0" },
            { label: i18n.logFactFailed, value: String(valid.length) },
          ],
          error: i18n.uploadFailed,
          durationMs: Date.now() - startedAt,
        },
      )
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
