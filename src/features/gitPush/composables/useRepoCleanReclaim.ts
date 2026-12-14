// 仓库清理的「回收旧历史对象」状态（reflog 过期 + gc --prune=now）
//
// 为什么需要这个动作：体检的「打包体积」是整个对象库压缩后的体积，包含仅被 reflog
// （典型来源：强推/重写历史后 refs/remotes/* 的 reflog 旧值）或真悬空持有的旧历史；
// 而大文件列表只统计 refs 可达 blob。不回收就会一直看到「200MB 却没有大文件」。
//
// 不可逆：reflog 清空后旧提交无法找回，所以调用前必须二次确认；本 composable 只负责
// 执行、取消与提示，确认弹窗由组件层（RepoCleanSummary）持有。
import type { GitPushManager } from "../types"
import { onUnmounted, ref } from "vue"
import { getErrorMessage } from "@/utils/stringUtils"
import { formatBytes } from "@/utils/format"
import { showMessage } from "siyuan"
import { fmtTemplate } from "../utils/i18nFormat"

export function useRepoCleanReclaim(manager: GitPushManager, i18n: Record<string, any>) {
  const reclaiming = ref(false)
  const reclaimError = ref("")
  let token = 0
  let controller: AbortController | null = null

  /** 取消在飞回收：切项目/卸载时调用，避免旧项目结果串到新界面 */
  function cancel(): void {
    token++
    controller?.abort()
    controller = null
    reclaiming.value = false
    reclaimError.value = ""
  }

  /**
   * 执行回收；成功后调用 onDone（体积已变，调用方负责重扫刷新数字）。
   * 返回是否真正完成：被取消 / 切项目 / 失败都返回 false，调用方不应据此重扫。
   */
  async function run(repoPath: string, onDone: () => void): Promise<boolean> {
    if (reclaiming.value || !repoPath) return false
    const my = ++token
    const current = new AbortController()
    controller = current
    reclaiming.value = true
    reclaimError.value = ""
    try {
      const { packSizeBefore, packSizeAfter } = await manager.reclaimRepoObjects(repoPath, current.signal)
      if (my !== token) return false
      showMessage(
        fmtTemplate(i18n.repoCleanReclaimDone, formatBytes(packSizeBefore, 1), formatBytes(packSizeAfter, 1)),
        5000,
        "info",
      )
    } catch (e) {
      if (my !== token) return false
      // 与全站一致：错误经 getErrorMessage 归一后以错误条呈现（原生 alert 会阻塞渲染进程）
      reclaimError.value = getErrorMessage(e) || String(e)
      showMessage(reclaimError.value, 6000, "error")
      return false
    } finally {
      if (my === token) {
        reclaiming.value = false
        controller = null
      }
    }
    if (my !== token) return false
    onDone()
    return true
  }

  onUnmounted(cancel)

  return { reclaiming, reclaimError, run, cancel }
}
