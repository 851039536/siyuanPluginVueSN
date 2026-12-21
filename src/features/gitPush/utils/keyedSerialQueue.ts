// 按任意字符串键串行执行异步任务（纯 Promise，无 Vue/Node 依赖）。
// 同一键的读改写串行，前驱失败不阻断后继；任务结算后只回收本任务仍是链尾的条目。
// 键的归一化、销毁后的拒绝策略由调用方保留：项目写锁用归一化路径，提交索引用项目 id。

export interface KeyedSerialQueue {
  /** 同一 key 的任务按提交顺序执行；返回本任务的原始结果/错误 */
  runExclusive<T>(key: string, task: () => Promise<T>): Promise<T>
  /** 清空链尾记录（进行中的任务仍会自然结束；只影响后续新任务的排队起点） */
  clear(): void
  /** 当前尚未回收的键数（回收逻辑的诊断与测试用，不参与调度） */
  readonly size: number
}

/** 创建一个空的键控串行队列；不同键各自独立，调用方自行决定何时 clear。 */
export function createKeyedSerialQueue(): KeyedSerialQueue {
  const tails = new Map<string, Promise<unknown>>()

  return {
    get size(): number {
      return tails.size
    },
    runExclusive<T>(key: string, task: () => Promise<T>): Promise<T> {
      const previous = tails.get(key) ?? Promise.resolve()
      // 前一笔失败只影响它自己的调用方；队列尾必须先吞错，后继才能继续。
      const current = previous.catch(() => {}).then(task)
      const tail = current.catch(() => {})
      tails.set(key, tail)
      void tail.then(() => {
        // 仅当队尾仍是本笔时回收；如果期间又排了新任务，删掉会破坏串行。
        if (tails.get(key) === tail) tails.delete(key)
      })
      return current
    },
    clear(): void {
      tails.clear()
    },
  }
}
