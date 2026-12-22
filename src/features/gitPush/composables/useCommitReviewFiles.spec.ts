import { describe, expect, it, vi } from "vitest"
import type { GitProject } from "../types"
import type { GitPushManager } from "../types"
import { useCommitReviewFiles } from "./useCommitReviewFiles"

function deferred<T>() {
  let resolve!: (value: T) => void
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

const project = {
  id: "p1",
  path: process.cwd(),
} as unknown as GitProject

describe("useCommitReviewFiles", () => {
  it("切换提交后旧清单晚到不覆盖新提交", async () => {
    const a = deferred<ReturnType<GitPushManager["getCommitFiles"]>>()
    const b = deferred<ReturnType<GitPushManager["getCommitFiles"]>>()
    const getCommitFiles = vi.fn((_path: string, hash: string) => hash === "A" ? a.promise : b.promise)
    const manager = { getCommitFiles } as unknown as Pick<GitPushManager, "getCommitFiles">
    let hash = "A"
    const review = useCommitReviewFiles(manager, () => project, () => hash)

    const first = review.ensure()
    await Promise.resolve()
    expect(getCommitFiles).toHaveBeenCalledTimes(1)
    hash = "B"
    const second = review.ensure()
    await Promise.resolve()
    expect(getCommitFiles).toHaveBeenCalledTimes(2)

    const filesB = [{ path: "b.ts" }] as never
    b.resolve(filesB)
    await second
    expect(review.files.value).toEqual(filesB)
    expect(review.loading.value).toBe(false)

    a.resolve([{ path: "a.ts" }] as never)
    await first
    expect(review.files.value).toEqual(filesB)
    expect(review.error.value).toBe("")
  })

  it("目标切换立即清掉上一提交的清单与错误", async () => {
    const a = deferred<ReturnType<GitPushManager["getCommitFiles"]>>()
    const b = deferred<ReturnType<GitPushManager["getCommitFiles"]>>()
    const manager = {
      getCommitFiles: vi.fn((_path: string, hash: string) => hash === "A" ? a.promise : b.promise),
    } as unknown as Pick<GitPushManager, "getCommitFiles">
    let hash = "A"
    const review = useCommitReviewFiles(manager, () => project, () => hash)

    const first = review.ensure()
    a.resolve([{ path: "a.ts" }] as never)
    await first
    expect(review.files.value).toHaveLength(1)

    hash = "B"
    const second = review.ensure()
    expect(review.files.value).toEqual([])
    expect(review.loading.value).toBe(true)
    expect(review.error.value).toBe("")
    b.resolve([{ path: "b.ts" }] as never)
    await second
    expect(review.files.value).toEqual([{ path: "b.ts" }])
  })

  it("同一目标重复触发只发一次请求；旧请求失败也不污染新目标", async () => {
    const a = deferred<ReturnType<GitPushManager["getCommitFiles"]>>()
    const b = deferred<ReturnType<GitPushManager["getCommitFiles"]>>()
    const getCommitFiles = vi.fn((_path: string, hash: string) => hash === "A" ? a.promise : b.promise)
    const manager = { getCommitFiles } as unknown as Pick<GitPushManager, "getCommitFiles">
    let hash = "A"
    const review = useCommitReviewFiles(manager, () => project, () => hash)

    const first = review.ensure()
    void review.ensure()
    expect(getCommitFiles).toHaveBeenCalledTimes(1)

    hash = "B"
    const second = review.ensure()
    a.reject(new Error("old failed"))
    await first
    expect(review.error.value).toBe("")

    b.resolve([{ path: "b.ts" }] as never)
    await second
    expect(review.files.value).toEqual([{ path: "b.ts" }])
    expect(review.loading.value).toBe(false)
  })
})
