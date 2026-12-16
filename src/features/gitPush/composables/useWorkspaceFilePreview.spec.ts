// 工作区文件预览加载：首读/换文件/同文件重读的显示状态与过期结果丢弃
import { ref } from "vue"
import { describe, expect, it, vi } from "vitest"
import type { WorkspaceFilePreview } from "../utils"
import { useWorkspaceFilePreview } from "./useWorkspaceFilePreview"

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function textPreview(content: string): WorkspaceFilePreview {
  return { kind: "text", size: content.length, content }
}

function setup() {
  const projectPath = ref("/repo")
  const filePath = ref("a.ts")
  const reloadKey = ref(0)
  const calls: Array<{ path: string, pending: ReturnType<typeof deferred<WorkspaceFilePreview>> }> = []
  const read = vi.fn((_root: string, path: string) => {
    const pending = deferred<WorkspaceFilePreview>()
    calls.push({ path, pending })
    return pending.promise
  })
  const state = useWorkspaceFilePreview({
    projectPath: () => projectPath.value,
    filePath: () => filePath.value,
    reloadKey: () => reloadKey.value,
    read,
  })
  return { projectPath, filePath, reloadKey, calls, read, ...state }
}

async function flush(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

describe("useWorkspaceFilePreview", () => {
  it("首读进入加载态，完成后展示内容", async () => {
    const { preview, loading, calls } = setup()
    expect(loading.value).toBe(true)
    expect(preview.value).toBeNull()

    calls[0].pending.resolve(textPreview("A"))
    await flush()
    expect(loading.value).toBe(false)
    expect(preview.value?.content).toBe("A")
  })

  it("换文件立即清掉旧内容，旧文件的慢请求不能覆盖新文件", async () => {
    const { preview, loading, filePath, calls } = setup()
    calls[0].pending.resolve(textPreview("A"))
    await flush()

    filePath.value = "b.ts"
    expect(preview.value).toBeNull()
    expect(loading.value).toBe(true)

    calls[1].pending.resolve(textPreview("B"))
    await flush()
    expect(preview.value?.content).toBe("B")

    calls[0].pending.resolve(textPreview("stale"))
    await flush()
    expect(preview.value?.content).toBe("B")
  })

  it("同一文件重读保留旧内容，完成后再替换", async () => {
    const { preview, loading, reloadKey, calls } = setup()
    calls[0].pending.resolve(textPreview("A"))
    await flush()

    reloadKey.value++
    expect(loading.value).toBe(true)
    expect(preview.value?.content).toBe("A")

    calls[1].pending.resolve(textPreview("A2"))
    await flush()
    expect(loading.value).toBe(false)
    expect(preview.value?.content).toBe("A2")
  })

  it("路径失效时清空并作废在飞请求", async () => {
    const { preview, loading, filePath, calls } = setup()
    filePath.value = ""
    expect(preview.value).toBeNull()
    expect(loading.value).toBe(false)

    calls[0].pending.resolve(textPreview("stale"))
    await flush()
    expect(preview.value).toBeNull()
  })

  it("读取意外抛错时退出加载态并给出失败结果", async () => {
    const { preview, loading, calls } = setup()
    calls[0].pending.reject(new Error("boom"))
    await flush()
    expect(loading.value).toBe(false)
    expect(preview.value?.kind).toBe("error")
  })
})
