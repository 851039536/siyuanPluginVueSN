import { describe, expect, it, vi } from "vitest"
import { createAsyncSemaphore } from "./asyncSemaphore"

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe("createAsyncSemaphore", () => {
  it("同时在飞不超过上限，槽位释放后按到达顺序继续", async () => {
    const semaphore = createAsyncSemaphore(2)
    const gates = [deferred<void>(), deferred<void>(), deferred<void>()]
    let active = 0
    let peak = 0
    const started: number[] = []
    const tasks = gates.map((gate, i) => semaphore.run(async () => {
      active++
      peak = Math.max(peak, active)
      started.push(i)
      await gate.promise
      active--
    }))

    await Promise.resolve()
    expect(started).toEqual([0, 1])
    expect(peak).toBe(2)

    gates[0].resolve()
    for (let i = 0; i < 6; i++) await Promise.resolve()
    expect(started).toEqual([0, 1, 2])

    gates[1].resolve()
    gates[2].resolve()
    await Promise.all(tasks)
    expect(peak).toBe(2)
  })

  it("排队中取消：任务不执行，且不会泄漏槽位", async () => {
    const semaphore = createAsyncSemaphore(1)
    const gate = deferred<void>()
    const task = vi.fn(async () => {})
    const first = semaphore.run(() => gate.promise)

    const controller = new AbortController()
    const queued = semaphore.run(task, controller.signal)
    controller.abort()
    await expect(queued).rejects.toThrow("操作已取消")
    expect(task).not.toHaveBeenCalled()

    gate.resolve()
    await first
    // 槽位已归还：后续任务可以正常拿到
    await expect(semaphore.run(async () => "ok")).resolves.toBe("ok")
  })

  it("任务抛错也归还槽位", async () => {
    const semaphore = createAsyncSemaphore(1)
    await expect(semaphore.run(async () => { throw new Error("boom") })).rejects.toThrow("boom")
    await expect(semaphore.run(async () => 1)).resolves.toBe(1)
  })

  it("acquire 返回幂等释放函数，重复释放不会多放一个槽位", async () => {
    const semaphore = createAsyncSemaphore(1)
    const releaseFirst = await semaphore.acquire()
    let started = false
    const queued = semaphore.acquire().then((release) => {
      started = true
      return release
    })
    await Promise.resolve()
    expect(started).toBe(false)
    releaseFirst()
    releaseFirst()
    const releaseSecond = await queued
    expect(started).toBe(true)
    releaseSecond()
    await expect(semaphore.acquire()).resolves.toBeTypeOf("function")
  })

  it("acquire 排队中 abort 不占槽，后续请求仍可执行", async () => {
    const semaphore = createAsyncSemaphore(1)
    const release = await semaphore.acquire()
    const controller = new AbortController()
    const canceled = semaphore.acquire(controller.signal)
    controller.abort()
    await expect(canceled).rejects.toThrow("操作已取消")
    release()
    const again = await semaphore.acquire()
    expect(typeof again).toBe("function")
    again()
  })
})
