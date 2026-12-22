// Gitea 站点地址 composable：加载、归一化保存、留空恢复默认、非法拒绝与落盘失败回滚
import type { TypedStorage } from "@/utils/typedStorage"
import { describe, expect, it, vi } from "vitest"
import { useGiteaSiteUrl } from "./useGiteaSiteUrl"

function makeStorage(initial = "", saveImpl: (value: string) => Promise<boolean> = async () => true) {
  const loadOrDefault = vi.fn(async () => initial)
  const save = vi.fn(saveImpl)
  return {
    storage: { loadOrDefault, save } as unknown as TypedStorage<string>,
    loadOrDefault,
    save,
  }
}

describe("useGiteaSiteUrl", () => {
  it("默认使用原站点地址；加载已存值会归一化，坏值回退默认", async () => {
    const first = useGiteaSiteUrl(makeStorage().storage)
    expect(first.giteaSiteUrl.value).toBe("http://kaigitea.s.3q.hair")

    const second = useGiteaSiteUrl(makeStorage("https://Git.Example.com/gitea/").storage)
    await second.loadGiteaSiteUrl()
    expect(second.giteaSiteUrl.value).toBe("https://git.example.com/gitea")

    const broken = useGiteaSiteUrl(makeStorage("javascript:alert(1)").storage)
    await broken.loadGiteaSiteUrl()
    expect(broken.giteaSiteUrl.value).toBe("http://kaigitea.s.3q.hair")
  })

  it("合法输入保存归一化值并立即生效；留空写空串并恢复默认", async () => {
    const { storage, save } = makeStorage()
    const { giteaSiteUrl, setGiteaSiteUrl } = useGiteaSiteUrl(storage)

    expect(await setGiteaSiteUrl("  https://Git.Example.com/gitea/// ")).toBe(true)
    expect(giteaSiteUrl.value).toBe("https://git.example.com/gitea")
    expect(save).toHaveBeenLastCalledWith("https://git.example.com/gitea")

    expect(await setGiteaSiteUrl("")).toBe(true)
    expect(giteaSiteUrl.value).toBe("http://kaigitea.s.3q.hair")
    expect(save).toHaveBeenLastCalledWith("")
  })

  it("非法输入返回 false，不改当前生效值也不写存储", async () => {
    const { storage, save } = makeStorage()
    const { giteaSiteUrl, setGiteaSiteUrl } = useGiteaSiteUrl(storage)
    const previous = giteaSiteUrl.value

    expect(await setGiteaSiteUrl("ftp://git.example.com")).toBe(false)
    expect(await setGiteaSiteUrl("https://user:pass@git.example.com")).toBe(false)
    expect(giteaSiteUrl.value).toBe(previous)
    expect(save).not.toHaveBeenCalled()
  })

  it("保存失败时回退内存值并告警，避免界面与实际生效值静默分叉", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const { storage } = makeStorage("", async () => false)
    const { giteaSiteUrl, setGiteaSiteUrl } = useGiteaSiteUrl(storage)
    const previous = giteaSiteUrl.value

    expect(await setGiteaSiteUrl("https://git.example.com")).toBe(false)
    expect(giteaSiteUrl.value).toBe(previous)

    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
