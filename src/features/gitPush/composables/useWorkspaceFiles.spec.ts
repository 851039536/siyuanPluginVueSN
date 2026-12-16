// 工作区文件列表加载：缓存、并发刷新与过期请求丢弃
import { ref } from "vue"
import { describe, expect, it, vi } from "vitest"
import { useWorkspaceFiles } from "./useWorkspaceFiles"

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

let dirSeq = 0
function uniqueDir(): string {
  return `/virtual/project-${++dirSeq}`
}

describe("useWorkspaceFiles", () => {
  it("同目录缓存先出内容，后台刷新结果相同则保留原数组引用", async () => {
    const dir = uniqueDir()
    const first = useWorkspaceFiles(() => dir, async () => ["b.ts", "a.ts"])
    await vi.waitFor(() => expect(first.files.value).toEqual(["a.ts", "b.ts"]))

    const pending = deferred<string[]>()
    const second = useWorkspaceFiles(() => dir, () => pending.promise)
    // 缓存命中：不等后台请求，列表立刻可见
    expect(second.files.value).toEqual(["a.ts", "b.ts"])
    const cachedRef = second.files.value

    pending.resolve(["a.ts", "b.ts"])
    await vi.waitFor(() => expect(second.loading.value).toBe(false))
    expect(second.files.value).toBe(cachedRef)
  })

  it("连续刷新复用同一个在飞请求，不同时启动多个加载", async () => {
    const dir = uniqueDir()
    const pending = deferred<string[]>()
    const loadFiles = vi.fn(() => pending.promise)
    const { refresh } = useWorkspaceFiles(() => dir, loadFiles)
    expect(loadFiles).toHaveBeenCalledTimes(1)

    const first = refresh()
    const second = refresh()
    expect(first).toBe(second)
    expect(loadFiles).toHaveBeenCalledTimes(1)

    pending.resolve(["x.ts"])
    await expect(first).resolves.toEqual({ ok: true, changed: true })
  })

  it("列表内容没变时刷新不改 files 引用", async () => {
    const dir = uniqueDir()
    const loadFiles = vi.fn(async (): Promise<string[]> => [])
    loadFiles.mockResolvedValueOnce(["b.ts", "a.ts"]).mockResolvedValueOnce(["a.ts", "b.ts"])
    const { files, refresh } = useWorkspaceFiles(() => dir, loadFiles)
    await vi.waitFor(() => expect(files.value).toEqual(["a.ts", "b.ts"]))
    const before = files.value

    await expect(refresh()).resolves.toEqual({ ok: true, changed: false })
    expect(files.value).toBe(before)
  })

  it("路径失效立即清空并作废在飞请求", async () => {
    const dir = uniqueDir()
    const pending = deferred<string[]>()
    const path = ref(dir)
    const { files, loading, error } = useWorkspaceFiles(() => path.value, () => pending.promise)
    expect(loading.value).toBe(true)

    path.value = ""
    expect(files.value).toEqual([])
    expect(loading.value).toBe(false)
    expect(error.value).toBe("")

    pending.resolve(["stale.ts"])
    await Promise.resolve()
    expect(files.value).toEqual([])
  })

  it("切换路径后旧目录的慢请求不能覆盖新目录列表", async () => {
    const oldDir = uniqueDir()
    const newDir = uniqueDir()
    const oldPending = deferred<string[]>()
    const path = ref(oldDir)
    const { files } = useWorkspaceFiles(
      () => path.value,
      (dir) => dir === oldDir ? oldPending.promise : Promise.resolve(["new.ts"]),
    )

    path.value = newDir
    await vi.waitFor(() => expect(files.value).toEqual(["new.ts"]))

    oldPending.resolve(["old.ts"])
    await Promise.resolve()
    expect(files.value).toEqual(["new.ts"])
  })

  it("刷新失败保留已展示列表并记录错误", async () => {
    const dir = uniqueDir()
    const loadFiles = vi.fn(async (): Promise<string[]> => [])
    loadFiles.mockResolvedValueOnce(["keep.ts"]).mockRejectedValueOnce(new Error("boom"))
    const { files, error, loading, refresh } = useWorkspaceFiles(() => dir, loadFiles)
    await vi.waitFor(() => expect(files.value).toEqual(["keep.ts"]))

    await expect(refresh()).resolves.toEqual({ ok: false, changed: false })
    expect(files.value).toEqual(["keep.ts"])
    expect(error.value).toBe("boom")
    expect(loading.value).toBe(false)
  })
})
