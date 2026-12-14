// 可取消任务令牌机制单测：新任务作废旧任务、settle 只收尾最新任务、cancel 中止在飞信号
import { describe, expect, it } from "vitest"
import { createAbortableTask } from "./abortableTask"

describe("createAbortableTask", () => {
  it("begin 递增令牌；新任务会 abort 上一次的信号并让旧令牌失效", () => {
    const task = createAbortableTask()
    const first = task.begin()
    expect(first.signal.aborted).toBe(false)

    const second = task.begin()
    expect(second.token).toBeGreaterThan(first.token)
    expect(first.signal.aborted).toBe(true)
    expect(second.signal.aborted).toBe(false)
    expect(task.isCurrent(first.token)).toBe(false)
    expect(task.isCurrent(second.token)).toBe(true)
  })

  it("cancel 作废令牌并中止当前信号", () => {
    const task = createAbortableTask()
    const { token, signal } = task.begin()
    task.cancel()
    expect(signal.aborted).toBe(true)
    expect(task.isCurrent(token)).toBe(false)
    // cancel 之后再 begin 仍是全新任务
    const next = task.begin()
    expect(next.signal.aborted).toBe(false)
    expect(task.isCurrent(next.token)).toBe(true)
  })

  it("settle 只允许最新任务收尾：旧任务 settle 不能解除新任务的中止能力", () => {
    const task = createAbortableTask()
    const stale = task.begin()
    const current = task.begin()

    // 旧任务的 finally 先跑：不能把 current 的 controller 清掉
    task.settle(stale.token)
    task.cancel()
    expect(current.signal.aborted).toBe(true)
  })

  it("settle 最新任务后 cancel 不再有在飞信号（幂等，不抛错）", () => {
    const task = createAbortableTask()
    const { token } = task.begin()
    task.settle(token)
    expect(() => task.cancel()).not.toThrow()
    expect(task.isCurrent(token)).toBe(false)
  })
})
