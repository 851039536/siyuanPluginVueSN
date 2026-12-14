// 可取消任务的令牌机制（纯逻辑，无 Vue 依赖，可在 Node 单测直接加载）
//
// 为什么抽出来：仓库清理的「远端复核」（useRepoCleanPrune）与「旧历史回收」（useRepoCleanReclaim）
// 需要同一套语义 —— 新任务作废旧任务、切项目/卸载时中止在飞子进程、只有最新任务能收尾。
// 原先两处各手写一份 token++ / AbortController 切换 / finally 复位，任何一边改语义都会分叉。
//
// 只负责「这一次任务是不是还作数」，不碰 loading/error 状态：那是各 composable 自己的 ref。

export interface AbortableTicket {
  /** 本次任务的令牌：settle / isCurrent 用它判定是否仍是最新任务 */
  token: number
  /** 本次任务的信号：cancel 或被新任务顶替时会 abort */
  signal: AbortSignal
}

export interface AbortableTask {
  /** 开始一次任务：作废并中止上一次 */
  begin(): AbortableTicket
  /** 是否仍是最新任务（被 cancel 或新任务顶替后为 false） */
  isCurrent(token: number): boolean
  /** 收尾：仅最新任务能释放 controller（避免旧任务的 finally 把新任务的中止能力清掉） */
  settle(token: number): void
  /** 取消：作废令牌并中止在飞任务 */
  cancel(): void
}

export function createAbortableTask(): AbortableTask {
  let token = 0
  let controller: AbortController | null = null

  return {
    begin(): AbortableTicket {
      token++
      controller?.abort()
      controller = new AbortController()
      return { token, signal: controller.signal }
    },
    isCurrent(t: number): boolean {
      return t === token
    },
    settle(t: number): void {
      if (t === token) controller = null
    },
    cancel(): void {
      token++
      controller?.abort()
      controller = null
    },
  }
}
