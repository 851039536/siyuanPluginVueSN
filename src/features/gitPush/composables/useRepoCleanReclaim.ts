// 仓库清理的「回收旧历史对象」状态（reflog 过期 + gc --prune=now）
//
// 为什么需要这个动作：体检的「打包体积」是整个对象库压缩后的体积，包含仅被 reflog
// （典型来源：强推/重写历史后 refs/remotes/* 的 reflog 旧值）或真悬空持有的旧历史；
// 而大文件列表只统计 refs 可达 blob。不回收就会一直看到「200MB 却没有大文件」。
//
// 不可逆：reflog 清空后旧提交无法找回，所以调用前必须二次确认；本 composable 只负责
// 执行、取消与提示，确认弹窗由组件层（RepoCleanOrphanNote）持有。
// 可取消任务的令牌/中止语义由 utils/abortableTask 统一提供（与 useRepoCleanPrune 共用）。
import type { GitPushManager } from "../types"
import { onUnmounted, ref } from "vue"
import { getErrorMessage } from "@/utils/stringUtils"
import { formatBytes } from "@/utils/format"
import { showMessage } from "siyuan"
import { fmtTemplate } from "../utils/i18nFormat"
import { createAbortableTask } from "../utils/abortableTask"

export function useRepoCleanReclaim(manager: GitPushManager, i18n: Record<string, any>) {
  const reclaiming = ref(false)
  const reclaimError = ref("")
  /** 任务令牌：新任务作废旧任务，切项目/卸载时 cancel */
  const task = createAbortableTask()

  /** 取消在飞回收：切项目/卸载时调用，避免旧项目结果串到新界面 */
  function cancel(): void {
    task.cancel()
    reclaiming.value = false
    reclaimError.value = ""
  }

  /**
   * 执行回收；成功后调用 onDone（体积已变，调用方负责重扫刷新数字）。
   * 返回是否真正执行了 onDone：被取消 / 切项目 / 失败 / 路径不可用都返回 false
   * （调用方无需分支时可直接 `void`，与 useRepoCleanPrune.run 同一约定）。
   */
  async function run(repoPath: string, onDone: () => void): Promise<boolean> {
    if (reclaiming.value) return false
    // 路径不可用（项目被移动/删除）：给可见错误，而不是静默 return —— 后者表现为「点了没反应」
    if (!repoPath) {
      reclaimError.value = String(i18n.errNoValidPath ?? "")
      showMessage(reclaimError.value, 6000, "error")
      return false
    }
    const { token, signal } = task.begin()
    reclaiming.value = true
    reclaimError.value = ""
    try {
      const { packSizeBefore, packSizeAfter } = await manager.reclaimRepoObjects(repoPath, signal)
      if (!task.isCurrent(token)) return false
      showMessage(
        fmtTemplate(i18n.repoCleanReclaimDone, formatBytes(packSizeBefore, 1), formatBytes(packSizeAfter, 1)),
        5000,
        "info",
      )
    } catch (e) {
      if (!task.isCurrent(token)) return false
      // 与全站一致：错误经 getErrorMessage 归一后以错误条呈现（原生 alert 会阻塞渲染进程）
      reclaimError.value = getErrorMessage(e) || String(e)
      showMessage(reclaimError.value, 6000, "error")
      return false
    } finally {
      if (task.isCurrent(token)) reclaiming.value = false
      task.settle(token)
    }
    if (!task.isCurrent(token)) return false
    onDone()
    return true
  }

  onUnmounted(cancel)

  return { reclaiming, reclaimError, run, cancel }
}
