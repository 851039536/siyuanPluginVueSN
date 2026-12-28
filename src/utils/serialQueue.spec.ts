// src/utils/serialQueue.spec.ts — 单通道串行队列行为断言
import {
  describe,
  expect,
  it,
} from "vitest"
import { createSerialQueue } from "./serialQueue"

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return {
    promise,
    resolve,
    reject,
  }
}

describe("createSerialQueue", () => {
  it("runExclusive 按提交顺序串行执行，不交错", async () => {
    const queue = createSerialQueue()
    const events: string[] = []
    const firstGate = deferred()

    const first = queue.runExclusive(async () => {
      events.push("1:start")
      await firstGate.promise
      events.push("1:end")
      return 1
    })
    const second = queue.runExclusive(async () => {
      events.push("2:start")
      events.push("2:end")
      return 2
    })

    // 等待首个任务开始并卡在 gate 上，确认第二个任务尚未启动
    await Promise.resolve()
    expect(events).toEqual(["1:start"])

    firstGate.resolve()
    await expect(Promise.all([first, second])).resolves.toEqual([1, 2])
    expect(events).toEqual(["1:start", "1:end", "2:start", "2:end"])
  })

  it("返回各任务原始结果与错误，前驱失败不阻断后继任务", async () => {
    const queue = createSerialQueue()
    const failed = queue.runExclusive(async () => {
      throw new Error("boom")
    })
    const succeeded = queue.runExclusive(async () => "ok")
    const third = queue.runExclusive(async () => 3)

    await expect(failed).rejects.toThrow("boom")
    await expect(succeeded).resolves.toBe("ok")
    await expect(third).resolves.toBe(3)
  })

  it("whenIdle 在队列未清空前保持等待，任务失败也能收敛", async () => {
    const queue = createSerialQueue()
    const gate = deferred()
    const order: string[] = []
    let idle = false

    const failing = queue.runExclusive(async () => {
      order.push("a")
      await gate.promise
      throw new Error("boom")
    })
    const succeeding = queue.runExclusive(async () => {
      order.push("b")
      return "done"
    })
    const idlePromise = queue.whenIdle().then(() => {
      idle = true
    })

    await Promise.resolve()
    expect(idle).toBe(false)

    gate.resolve()
    await expect(failing).rejects.toThrow("boom")
    await expect(succeeding).resolves.toBe("done")
    await idlePromise

    expect(idle).toBe(true)
    expect(order).toEqual(["a", "b"])
  })

  it("空队列立即空闲；whenIdle 等待期间新入队的任务也会被等待", async () => {
    const queue = createSerialQueue()
    await expect(queue.whenIdle()).resolves.toBeUndefined()

    const order: string[] = []
    const gate = deferred()
    const first = queue.runExclusive(async () => {
      order.push("first")
      await gate.promise
      order.push("first:end")
    })
    let idle = false
    const idlePromise = queue.whenIdle().then(() => {
      idle = true
    })
    const second = queue.runExclusive(async () => {
      order.push("second")
    })

    await Promise.resolve()
    expect(idle).toBe(false)

    gate.resolve()
    await Promise.all([first, second])
    await idlePromise

    expect(idle).toBe(true)
    expect(order).toEqual(["first", "first:end", "second"])
  })
})
