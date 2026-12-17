// 仓库清理的「远端引用复核」状态（fetch --prune 全部远程）
//
// 大文件体检与单项目敏感扫描共用同一段联网前奏：远端删除分支不会回写本地
// refs/remotes/*，只有 prune 之后离线扫描的「远程残留 / 命中」结论才可靠。
// 语义：单个远程失败不阻断其余远程；复核失败也不阻断后续扫描（远程状态未知时离线结果仍有效），
// 只有取消（切项目/卸载）才丢弃后续动作。
//
// 手动刷新时额外读一次覆盖度：刷新远程会让 --force-with-lease 的期望值等于远端当前值，
// 若本地落后，后续清理/强推就会覆盖远端新提交。这里把「本地是否包含远端最新」提前告诉用户。
// 可取消任务的令牌/中止语义由 utils/abortableTask 统一提供（与 useRepoCleanReclaim 共用）。
import type { GitPushManager, RemoteRefreshDetail } from "../types"
import { onUnmounted, ref } from "vue"
import { getErrorMessage } from "@/utils/stringUtils"
import { showMessage } from "siyuan"
import { fmtTemplate } from "../utils/i18nFormat"
import { remoteFreshness } from "../utils/repoClean"
import { createAbortableTask } from "../utils/abortableTask"

export interface RepoCleanPruneRunOptions {
  /** 自动体检不弹成功提示，避免每次扫描都冒一条 toast */
  silentSuccess?: boolean
}

export interface RepoCleanPruneDeps {
  /**
   * 必须委托给项目查询调度器，而不是另起 fetch：
   * 这样远程引用的单飞、串行、prune 明细和跨页面失效都只有一条路径。
   */
  refreshRemote: (projectId: string, signal?: AbortSignal) => Promise<RemoteRefreshDetail | null>
}

export function useRepoCleanPrune(
  manager: GitPushManager,
  i18n: Record<string, any>,
  deps: RepoCleanPruneDeps,
) {
  const pruning = ref(false)
  const pruneError = ref("")
  /** 任务令牌：新任务作废旧任务，切项目/卸载时 cancel */
  const task = createAbortableTask()

  /** 取消在飞复核：切项目/卸载时调用，避免旧项目结果串到新界面 */
  function cancel(): void {
    task.cancel()
    pruning.value = false
    pruneError.value = ""
  }

  /**
   * 手动刷新成功后提示「本地是否包含远端最新提交」。
   * 自动扫描前奏（silentSuccess）不调用：每次扫描都弹一条 toast 会淹没其它提示。
   */
  async function notifyFreshness(repoPath: string, token: number): Promise<void> {
    const coverage = await manager.getBfgRemoteCoverage(repoPath).catch(() => null)
    // 读覆盖度期间可能已切项目/卸载：提示属于旧项目，不能再弹
    if (!task.isCurrent(token)) return
    // 读不到覆盖度时不能谎报「已同步」：只说明刷新本身成功了，与本地是否一致仍未知
    if (!coverage) {
      showMessage(i18n.repoCleanRefreshUnverified, 4000, "info")
      return
    }
    if (coverage.refs.length === 0) {
      showMessage(i18n.repoCleanRefreshRemoteNoTracking, 4000, "info")
      return
    }
    const { ahead } = remoteFreshness(coverage)
    if (ahead.length > 0) {
      // 最多列 5 个：提示条不是清单，完整分支名在向导检查页里给
      const names = ahead.slice(0, 5).map((ref) => `${ref.remote}/${ref.branch}`).join("、")
      showMessage(
        fmtTemplate(i18n.repoCleanRefreshRemoteAhead, ahead.length, names),
        6000,
        "info",
      )
      return
    }
    showMessage(i18n.repoCleanPruneDone, 3000, "info")
  }

  /**
   * 复核远程引用，完成后执行 onDone（除非被取消）。
   * 返回是否真正执行了 onDone，便于调用方决定后续状态。
   */
  async function run(
    projectId: string,
    repoPath: string,
    onDone: () => void,
    options: RepoCleanPruneRunOptions = {},
  ): Promise<boolean> {
    if (pruning.value || !repoPath) return false
    const { token, signal } = task.begin()
    pruning.value = true
    pruneError.value = ""
    try {
      const outcome = await deps.refreshRemote(projectId, signal)
      if (!task.isCurrent(token)) return false
      if (outcome && (outcome.failures > 0 || outcome.errors.length > 0)) {
        // 调度器把多远程 fetch 的失败集中放在 errors；部分成功时其余远程仍已 prune，
        // 所以这里只影响提示，不阻断后续扫描（与旧语义一致）。
        pruneError.value = fmtTemplate(
          i18n.repoCleanPruneFailed,
          outcome.errors.join("；") || String(outcome.failures),
        )
        showMessage(pruneError.value, 6000, "error")
      } else if (!options.silentSuccess) {
        // 刷新会写 refs/remotes，这里顺带给出「本地是否落后」的结论（见 notifyFreshness）
        await notifyFreshness(repoPath, token)
      }
    } catch (e) {
      if (!task.isCurrent(token)) return false
      pruneError.value = getErrorMessage(e) || String(e)
      showMessage(pruneError.value, 6000, "error")
    } finally {
      if (task.isCurrent(token)) pruning.value = false
      task.settle(token)
    }
    if (!task.isCurrent(token)) return false
    onDone()
    return true
  }

  onUnmounted(cancel)

  return { pruning, pruneError, run, cancel }
}
