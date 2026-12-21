// 单轮运行的租约：开始/取消/收尾/等待收敛（纯 Promise，无 Vue 依赖）。
//
// 与 abortableTask 的区别：批量界面需要「当前轮真正跑完 finally 才算空闲」。
// 这里 cancel 只 abort 信号，不作废令牌；由本次 run 的 settle 负责结束 active 并唤醒 whenIdle。
// 新一轮 begin 会作废旧令牌并中止旧 signal，旧任务迟到的 settle 不得清掉新任务。
import type { AbortableTicket } from "./abortableTask"

export interface RunLease {
  /** 当前是否有已 begin 且尚未由对应令牌 settle 的运行 */
  readonly active: boolean
  begin(): AbortableTicket
  isCurrent(token: number): boolean
  cancel(): void
  settle(token: number): void
  whenIdle(): Promise<void>
}

/** 创建一份运行租约；同一实例只允许一个当前令牌，旧令牌的迟到 settle 会被忽略。 */
export function createRunLease(): RunLease {
  let token = 0
  let controller: AbortController | null = null
  let active = false
  const idleWaiters = new Set<() => void>()

  function flushIdle(): void {
    for (const resolve of idleWaiters) resolve()
    idleWaiters.clear()
  }

  return {
    get active(): boolean {
      return active
    },
    begin(): AbortableTicket {
      token++
      controller?.abort()
      controller = new AbortController()
      active = true
      return { token, signal: controller.signal }
    },
    isCurrent(tokenToCheck: number): boolean {
      return tokenToCheck === token
    },
    cancel(): void {
      controller?.abort()
    },
    settle(tokenToSettle: number): void {
      if (tokenToSettle !== token) return
      controller = null
      active = false
      flushIdle()
    },
    whenIdle(): Promise<void> {
      if (!active) return Promise.resolve()
      return new Promise((resolve) => idleWaiters.add(resolve))
    },
  }
}
