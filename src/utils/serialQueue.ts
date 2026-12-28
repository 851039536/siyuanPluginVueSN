// 单通道串行队列（纯 Promise，无 Vue/Node 依赖）。
//
// 用于把「读 → 改 → 写」等异步步骤成组串行执行：同一时刻只运行一个任务，
// 前驱失败不阻断后继；runExclusive 把本任务的原始结果/错误交还调用方。
// 业务语义（失败回滚、错误文案、关闭标记等）由调用方自行保留。

export interface SerialQueue {
  /**
   * 按提交顺序串行执行异步任务。
   * 返回本任务的原始结果/错误；前驱失败不会阻断后续任务。
   */
  runExclusive<T>(task: () => Promise<T>): Promise<T>
  /**
   * 等待队列清空：解析时所有已提交任务（含等待期间新入队的任务）均已结算。
   * 任务失败不会让 whenIdle reject；不要在任务内部 await 自身队列的 whenIdle（会自锁）。
   */
  whenIdle(): Promise<void>
}

/** 创建一个空的串行队列 */
export function createSerialQueue(): SerialQueue {
  // 队列尾始终是已吞错的 Promise，保证前驱失败不会阻断后继任务
  let tail: Promise<void> = Promise.resolve()

  return {
    runExclusive<T>(task: () => Promise<T>): Promise<T> {
      const run = tail.then(task)
      tail = run.then(() => undefined, () => undefined)
      return run
    },
    async whenIdle(): Promise<void> {
      // 循环直到队尾稳定：等待期间若有新任务入队，一并等待其结算
      let observed = tail
      while (true) {
        await observed
        const current = tail
        if (current === observed) return
        observed = current
      }
    },
  }
}
