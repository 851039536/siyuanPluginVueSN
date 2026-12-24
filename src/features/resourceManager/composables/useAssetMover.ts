// 资源移动 composable：移动表单状态、磁盘重命名、全库引用更新与成功后路径同步
import type { Ref } from "vue"
import type { ResourceManagerI18n } from "../types"
import { getAllEditor } from "siyuan"
import { ref } from "vue"
import {
  putFile,
  renameFile,
} from "@/api"
import { copyToClipboard } from "@/utils/domUtils"
import { runLoggedOperation } from "@/utils/operationLog"
import { relinkAssetReferences } from "../services/assetReferences"
import {
  fillTemplate,
  isValidAssetMovePath,
  normalizeCategoryKey,
  resolveDiskPath,
  safeDecodeURI,
} from "../utils"

/**
 * 资源移动逻辑（表单状态 + 磁盘操作 + 引用更新），供 useResourceManager 组合复用。
 *
 * 依赖全部经 deps 注入：`showMsg` 复用统一提示封装，`onMoved` 由父层同步目录/选中态，
 * `addCustomCategory` 供自定义分类移动成功后落盘。
 */
export function useAssetMover(deps: {
  i18n: ResourceManagerI18n
  /** 统一提示出口（由 useResourceManager 注入） */
  showMsg: (msg: string) => void
  /** 面板挂载状态：卸载后不再触碰编辑器与剪贴板 */
  isMounted: Ref<boolean>
  /** 移动成功：父层同步列表路径与缓存 */
  onMoved: (oldPath: string, newPath: string) => void
  /** 记录自定义分类（仅移动成功后调用） */
  addCustomCategory: (key: string) => Promise<void>
}) {
  const {
    i18n,
    showMsg,
    isMounted,
    onMoved,
    addCustomCategory,
  } = deps

  /** 正在移动的资源路径（null = 弹窗关闭） */
  const movingAsset = ref<string | null>(null)
  /** 移动表单中的新路径输入值 */
  const moveNewPath = ref("")
  /** 移动表单中的自定义分类输入值 */
  const customCategory = ref("")

  function startMoveAsset(path: string) {
    movingAsset.value = path
    moveNewPath.value = path
  }

  function cancelMove() {
    movingAsset.value = null
    moveNewPath.value = ""
    customCategory.value = ""
  }

  async function applyCategory(currentPath: string, category: string): Promise<boolean> {
    const fileName = currentPath.split("/").pop() || currentPath
    // 分类名统一小写，保证磁盘目录名与筛选前缀（同样小写化）一致
    moveNewPath.value = `assets/${normalizeCategoryKey(category)}/${fileName}`
    // 点击分类即直接执行移动，避免"填入路径后未点确认"的静默无操作陷阱
    return await handleMoveAsset(currentPath)
  }

  async function applyCustomCategory(currentPath: string) {
    const cat = normalizeCategoryKey(customCategory.value)
    if (!cat) return
    const moved = await applyCategory(currentPath, cat)

    // 仅移动成功时才记录自定义分类，避免移动失败仍新增分类
    if (moved) await addCustomCategory(cat)
    customCategory.value = ""
  }

  async function handleMoveAsset(oldPath: string): Promise<boolean> {
    const newPath = moveNewPath.value.trim()
    if (!newPath) {
      cancelMove()
      return false
    }
    if (newPath === oldPath) {
      // 路径未变化时明确提示，避免静默关闭被误认为移动成功
      showMsg(i18n.samePathHint)
      return false
    }
    if (!isValidAssetMovePath(newPath)) {
      showMsg(i18n.invalidPath)
      return false
    }
    try {
      // 审计边界：路径校验通过后，包住磁盘改名、引用更新与列表同步一次。
      await runLoggedOperation(
        {
          module: "resourceManager",
          action: "resource.move",
          title: i18n.moveAsset,
          target: oldPath,
          facts: [{ label: i18n.newPath, value: newPath }],
        },
        async () => {
          // 磁盘操作使用真实（解码）路径；markdown 引用更新仍按列表中的原形态
          const diskOldPath = await resolveDiskPath(oldPath)
          if (!diskOldPath) throw new Error(i18n.fileNotFound)
          const diskNewPath = safeDecodeURI(newPath)

          const dirPart = diskNewPath.substring(0, diskNewPath.lastIndexOf("/"))
          if (dirPart && dirPart !== "assets") {
            try { await putFile(`/data/${dirPart}`, true, new File([], "")) }
            catch { /* 目录可能已存在 */ }
          }

          await renameFile(`/data/${diskOldPath}`, `/data/${diskNewPath}`)
          // 引用改写：官方 relinkAsset 优先（覆盖块属性/数据库/PDF 标注），老内核回退正则
          const updated = await relinkAssetReferences(oldPath, newPath)
          if (updated === null) {
            showMsg(i18n.refUpdateFailed)
          }
          const updatedCount = updated ?? 0

          // 移动后不自动全量重建索引（思源按需维护资源索引，耗时操作留待「重建索引」页签手动触发）
          // 面板已卸载时不再触碰编辑器与剪贴板（避免对已销毁的 Dock 做无意义副作用）
          if (!isMounted.value) return { updatedCount, refsFailed: updated === null }

          // 引用已写入内核，但打开中的编辑器仍渲染旧路径缓存，需主动重载
          if (updatedCount > 0) {
            for (const editor of getAllEditor()) editor.reload(false)
          }

          // 移动成功后自动复制新路径，便于直接粘贴引用
          const copied = await copyToClipboard(newPath)

          const refMsg = updatedCount > 0 ? `（${fillTemplate(i18n.updatedRefs, { count: updatedCount })}）` : ""
          const copyMsg = copied ? `（${fillTemplate(i18n.pathCopied)}）` : ""
          showMsg(`${fillTemplate(i18n.moveSuccess)}${refMsg}（${fillTemplate(i18n.newPath)}: ${newPath}）${copyMsg}`)
          onMoved(oldPath, newPath)
          cancelMove()
          return { updatedCount, refsFailed: updated === null }
        },
        {
          classifyResult: (result) => {
            // 文件已移动但引用未同步：记部分成功，并在事实里带上安全说明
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
          classifyError: () => ({ error: i18n.moveFailed }),
        },
      )
      return true
    }
    catch (e: unknown) {
      if (isMounted.value) {
        const msg = e instanceof Error ? e.message : String(e)
        showMsg(`${fillTemplate(i18n.moveFailed)}: ${msg}`)
      }
      return false
    }
  }

  return {
    movingAsset,
    moveNewPath,
    customCategory,
    startMoveAsset,
    cancelMove,
    applyCategory,
    applyCustomCategory,
    handleMoveAsset,
  }
}
