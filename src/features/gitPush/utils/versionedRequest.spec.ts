import { describe, expect, it } from "vitest"
import { loadLatestAtVersion } from "./versionedRequest"

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => { resolve = res })
  return { promise, resolve }
}

describe("loadLatestAtVersion", () => {
  it("版本在取数期间前进时重取，只返回最终版本的结果", async () => {
    let version = 1
    const first = deferred<string>()
    const second = deferred<string>()
    const calls: number[] = []
    const pending = loadLatestAtVersion({
      getVersion: () => version,
      load: (v) => {
        calls.push(v)
        return v === 1 ? first.promise : second.promise
      },
    })
    expect(calls).toEqual([1])
    version = 2
    first.resolve("old")
    await Promise.resolve()
    expect(calls).toEqual([1, 2])
    second.resolve("new")
    await expect(pending).resolves.toEqual({
      value: "new",
      version: 2,
    })
  })

  it("被新代次取代后不再继续取数，也不返回旧结果", async () => {
    let version = 1
    let current = true
    const gate = deferred<string>()
    const calls: number[] = []
    const pending = loadLatestAtVersion({
      getVersion: () => version,
      load: (v) => {
        calls.push(v)
        return gate.promise
      },
      isCurrent: () => current,
    })
    current = false
    version = 2
    gate.resolve("old")
    await expect(pending).resolves.toBeNull()
    expect(calls).toEqual([1])
  })

  it("版本不变时只发一次请求", async () => {
    const calls: number[] = []
    const result = await loadLatestAtVersion({
      getVersion: () => 7,
      load: async (v) => {
        calls.push(v)
        return "x"
      },
    })
    expect(result).toEqual({
      value: "x",
      version: 7,
    })
    expect(calls).toEqual([7])
  })
})
