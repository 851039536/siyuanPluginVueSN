// 轻量并发信号量门面（纯逻辑）：用于把 N 个按需 diff 请求压到固定并发，
// 避免变更集失败后逐文件回退时一次性 spawn 大量 git 进程挤占其他操作。
// 与 asyncSemaphore 共用同一套 FIFO/槽位转交内核，这里只保留手动 acquire 的旧接口。
import { createAsyncSemaphore } from "./asyncSemaphore"

export interface Semaphore {
  /** 取得一个槽位，返回幂等的释放函数（务必在 finally 中调用） */
  acquire: () => Promise<() => void>
}

/**
 * @param limit 同时持有的最大槽位数（<1 时按 1 处理）
 */
export function createSemaphore(limit: number): Semaphore {
  const core = createAsyncSemaphore(limit)
  return {
    acquire: () => core.acquire(),
  }
}
