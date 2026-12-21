import { describe, expect, it } from "vitest"
import { createKeyedSerialQueue } from "./keyedSerialQueue"

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe("createKeyedSerialQueue", () => {
  it("同键串行、异键并行，前驱失败不阻断后继", async () => {
    const queue = createKeyedSerialQueue()
    const first = deferred<string>()
    const second = deferred<string>()
    const third = deferred<string>()
    const calls: string[] = []

    const a = queue.runExclusive("a", async () => {
      calls.push("a1")
      return first.promise
    })
    const b = queue.runExclusive("b", async () => {
      calls.push("b")
      return "b"
    })
    const a2 = queue.runExclusive("a", async () => {
      calls.push("a2")
      return second.promise
    })
    await expect(b).resolves.toBe("b")
    expect(calls).toEqual(["a1", "b"])
    first.reject(new Error("boom"))
    await expect(a).rejects.toThrow("boom")
    await Promise.resolve()
    expect(calls).toContain("a2")
    second.resolve("ok")
    await expect(a2).resolves.toBe("ok")

    const a3 = queue.runExclusive("a", async () => {
      calls.push("a3")
      return third.promise
    })
    third.resolve("last")
    await expect(a3).resolves.toBe("last")
    expect(calls.slice(-2)).toEqual(["a2", "a3"])
    await Promise.resolve()
    expect(queue.size).toBe(0)
  })

  it("clear 后新任务不再等待旧链；旧任务仍正常结算", async () => {
    const queue = createKeyedSerialQueue()
    const oldGate = deferred<void>()
    const old = queue.runExclusive("a", async () => {
      await oldGate.promise
      return "old"
    })
    queue.clear()
    const fresh = queue.runExclusive("a", async () => "fresh")
    await expect(fresh).resolves.toBe("fresh")
    oldGate.resolve()
    await expect(old).resolves.toBe("old")
    await Promise.resolve()
    expect(queue.size).toBe(0)
  })
})
