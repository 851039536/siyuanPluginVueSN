// 仓库清理的「远端引用复核」状态（fetch --prune 全部远程）
//
// 大文件体检与单项目敏感扫描共用同一段联网前奏：远端删除分支不会回写本地
// refs/remotes/*，只有 prune 之后离线扫描的「远程残留 / 命中」结论才可靠。
// 语义：单个远程失败不阻断其余远程；复核失败也不阻断后续扫描（远程状态未知时离线结果仍有效），
// 只有取消（切项目/卸载）才丢弃后续动作。
import type { GitPushManager } from "../types"
import { onUnmounted, ref } from "vue"
import { getErrorMessage } from "@/utils/stringUtils"
import { showMessage } from "siyuan"
import { fmtTemplate } from "../utils/i18nFormat"

export interface RepoCleanPruneRunOptions {
  /** 自动体检不弹成功提示，避免每次扫描都冒一条 toast */
  silentSuccess?: boolean
}

export function useRepoCleanPrune(manager: GitPushManager, i18n: Record<string, any>) {
  const pruning = ref(false)
  const pruneError = ref("")
  let token = 0
  let controller: AbortController | null = null

  /** 取消在飞复核：切项目/卸载时调用，避免旧项目结果串到新界面 */
  function cancel(): void {
    token++
    controller?.abort()
    controller = null
    pruning.value = false
    pruneError.value = ""
  }

  /**
   * 复核远程引用，完成后执行 onDone（除非被取消）。
   * 返回是否真正执行了 onDone，便于调用方决定后续状态。
   */
  async function run(
    repoPath: string,
    onDone: () => void,
    options: RepoCleanPruneRunOptions = {},
  ): Promise<boolean> {
    if (pruning.value || !repoPath) return false
    const my = ++token
    const current = new AbortController()
    controller = current
    pruning.value = true
    pruneError.value = ""
    try {
      const { fetchErrors } = await manager.refreshRemoteTrackingRefs(repoPath, current.signal)
      if (my !== token) return false
      if (fetchErrors.length > 0) {
        pruneError.value = fmtTemplate(
          i18n.repoCleanPruneFailed,
          fetchErrors.map((e) => `${e.remote}: ${e.error}`).join("；"),
        )
        showMessage(pruneError.value, 6000, "error")
      } else if (!options.silentSuccess) {
        showMessage(i18n.repoCleanPruneDone, 3000, "info")
      }
    } catch (e) {
      if (my !== token) return false
      pruneError.value = getErrorMessage(e) || String(e)
      showMessage(pruneError.value, 6000, "error")
    } finally {
      if (my === token) {
        pruning.value = false
        controller = null
      }
    }
    if (my !== token) return false
    onDone()
    return true
  }

  onUnmounted(cancel)

  return { pruning, pruneError, run, cancel }
}
