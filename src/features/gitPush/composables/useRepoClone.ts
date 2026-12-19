// 仓库克隆的共享 UI 状态：实时日志、运行态、取消信号与卸载守卫（编辑/新增弹窗共用）
import { onUnmounted, ref } from "vue"
import { useCloneLog } from "./useCloneLog"

export interface CloneRunContext {
  signal: AbortSignal
  onOutput: (chunk: string) => void
}

/** git 被取消时可能报普通错误；调用方按 signal 归一化后再判断 */
export function isCloneAbort(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError"
}

export function useRepoClone() {
  const log = useCloneLog()
  const running = ref(false)
  let controller: AbortController | null = null
  let disposed = false

  /**
   * 执行一次克隆任务。日志起始行由调用方传入脱敏后的命令；
   * 成功、失败或取消后调用 `finish` 写最后一行（面板保留供查看）。
   */
  async function run<T>(command: string, task: (ctx: CloneRunContext) => Promise<T>): Promise<T> {
    if (running.value) throw new Error("克隆正在进行")
    const ac = new AbortController()
    controller = ac
    running.value = true
    log.start(command)
    try {
      const result = await task({
        signal: ac.signal,
        onOutput: chunk => {
          if (!disposed) log.append(chunk)
        },
      })
      // 任务已经落库成功就按成功处理：取消只覆盖克隆阶段，进入落库后不再回头撤销。
      return result
    } catch (error: unknown) {
      if (ac.signal.aborted && !isCloneAbort(error)) {
        const aborted = new Error("已取消克隆")
        aborted.name = "AbortError"
        throw aborted
      }
      throw error
    } finally {
      if (controller === ac) controller = null
      running.value = false
    }
  }

  /** 追加最终结果行并结束日志运行态（卸载后静默忽略） */
  function finish(message: string): void {
    if (!disposed) log.finish(message)
  }

  /** 中止当前克隆；没有在途任务时无操作 */
  function cancel(): void {
    controller?.abort()
  }

  /** 清空日志；运行中不允许清掉当前进度 */
  function clear(): void {
    if (!running.value) log.clear()
  }

  onUnmounted(() => {
    disposed = true
    running.value = false
  })

  return {
    lines: log.lines,
    running: log.running,
    active: running,
    run,
    finish,
    cancel,
    clear,
  }
}
