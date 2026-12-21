// 可取消的共享异步信号量（纯 Promise，无 Node 依赖）
//
// 用于把多个项目发出的远程 fetch 收进同一个全局上限：项目内远程可以并行排队，
// 但真正同时在飞的网络进程数不超过 limit。取消时：排队任务立即失败且不占槽，
// 已拿到槽位的任务由调用方传入的 signal 自行中止；release 永远只执行一次。
import { CANCELED_MESSAGE } from "./errors"

/** 取消时使用的统一错误消息（调用方按 signal.aborted 区分取消与失败） */
export const SEMAPHORE_ABORTED_MESSAGE = CANCELED_MESSAGE

export interface AsyncSemaphore {
  /**
   * 取得槽位并返回幂等释放函数；等待中 signal 中止时拒绝且不占槽。
   * 面向需要手动持有槽位的调用方：务必用 try/finally 释放。
   */
  acquire: (signal?: AbortSignal) => Promise<() => void>
  /** 在槽位内执行 task；signal 中止时排队中的任务不执行 task，直接拒绝 */
  run: <T>(task: () => Promise<T>, signal?: AbortSignal) => Promise<T>
}

/** 创建 FIFO 异步信号量；limit 小于 1 时按 1 处理，释放的槽位直接转交给队首等待者。 */
export function createAsyncSemaphore(limit: number): AsyncSemaphore {
  const max = Math.max(1, Math.floor(limit))
  let active = 0
  /** 等待者按到达顺序排队；grant 表示「把槽位直接移交给它」，此刻 active 不减少也不增加 */
  const waiters: (() => void)[] = []

  function releaseSlot(): void {
    const next = waiters.shift()
    if (next) {
      // 槽位直接移交给下一个等待者：active 保持原值
      next()
      return
    }
    active--
  }

  function makeReleaseOnce(): () => void {
    let released = false
    return () => {
      if (released) return
      released = true
      releaseSlot()
    }
  }

  function acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(new Error(SEMAPHORE_ABORTED_MESSAGE))
    if (active < max && waiters.length === 0) {
      active++
      return Promise.resolve(makeReleaseOnce())
    }
    return new Promise<() => void>((resolve, reject) => {
      const grant = (): void => {
        signal?.removeEventListener("abort", onAbort)
        resolve(makeReleaseOnce())
      }
      const onAbort = (): void => {
        const index = waiters.indexOf(grant)
        if (index >= 0) waiters.splice(index, 1)
        reject(new Error(SEMAPHORE_ABORTED_MESSAGE))
      }
      waiters.push(grant)
      signal?.addEventListener("abort", onAbort, { once: true })
    })
  }

  return {
    acquire,
    async run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
      const release = await acquire(signal)
      try {
        return await task()
      } finally {
        release()
      }
    },
  }
}
