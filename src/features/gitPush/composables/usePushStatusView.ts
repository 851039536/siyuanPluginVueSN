// 推送状态派生视图 composable：由 pushStatuses 派生徽章文案/状态分类/推送判定等模板辅助函数
import type { Ref } from "vue"
// 直连纯模块：桶会转出依赖运行时 "siyuan" 的模块，纯派生逻辑不应被其拖累
import type { PushStatusInfo, RemotePushStatus, RemoteSyncKind, RemoteSyncView } from "../types/storage"
import { classifyRemoteSync, mayAttemptPush } from "../utils/platform"

export function usePushStatusView(pushStatuses: Ref<Record<string, PushStatusInfo>>) {
  /** 获取指定项目指定远程的推送状态 */
  function getRemoteStatus(projectId: string, remoteKey: string): RemotePushStatus | undefined {
    return pushStatuses.value[projectId]?.remotes[remoteKey]
  }

  /**
   * 一次派生远程同步视图（分类 + 徽章文案）。
   * 卡片每个远程只应调用一次，避免 kind/label 各自重复查找同一状态。
   */
  function remoteView(projectId: string, remoteKey: string): RemoteSyncView {
    const rs = getRemoteStatus(projectId, remoteKey)
    if (!rs) return { kind: "", label: "" }

    const kind: RemoteSyncKind = classifyRemoteSync(rs)
    // 检查失败：没有可信的 ahead/behind，徽章只表达「未知」，详情走 tooltip。
    // 绝不能继续往下拼成空文案 + synced，否则卡片看起来与已同步完全一样。
    if (kind === "error") return { kind, label: "!", message: rs.error }

    let label: string
    if (rs.noUpstream) {
      // 远程分支尚未建立且有本地提交：用 ↑N 表示「首次推送将建立的提交数」（与 ahead 同一符号口径）；
      // 空仓库（ahead=0）没有可推送内容，不显示徽章
      label = rs.ahead > 0 ? `↑${rs.ahead}` : ""
    } else {
      // 分叉（既领先又落后）时同时展示上传与下拉数量
      const parts: string[] = []
      if (rs.ahead > 0) parts.push(`↑${rs.ahead}`)
      if (rs.behind > 0) parts.push(`↓${rs.behind}`)
      label = parts.join(" ")
    }

    return { kind, label }
  }

  /** 判断某个远程是否需要推送（本地超前或从未推送；空仓库仍允许尝试） */
  function needsPushFor(projectId: string, remoteKey: string): boolean {
    const rs = getRemoteStatus(projectId, remoteKey)
    if (!rs) return true // 尚未检测，允许点击
    if (mayAttemptPush(rs)) return true
    // all 模式：其它本地分支可能还有待推送提交（`git push --all` 会一并推上去）。
    // 落后端仍需先拉取，故排除 behind —— 放行只会换来一次 non-fast-forward。
    if (pushStatuses.value[projectId]?.needsPushAny && !rs.error && rs.behind === 0) return true
    return false
  }

  /**
   * 当前分支本身是否有待推送提交。
   *
   * 与 `needsPush` 的区别：后者可能来自「其它分支待推送」（all 模式）。强制推送只作用于
   * 当前分支，必须用本判据决定入口是否出现，否则会出现「当前分支已同步却冒出强制推送」。
   */
  function currentBranchNeedsPush(projectId: string): boolean {
    const remotes = pushStatuses.value[projectId]?.remotes
    if (!remotes) return false
    return Object.values(remotes).some((rs) => !rs.error && mayAttemptPush(rs))
  }

  return {
    remoteView,
    needsPushFor,
    currentBranchNeedsPush,
  }
}
