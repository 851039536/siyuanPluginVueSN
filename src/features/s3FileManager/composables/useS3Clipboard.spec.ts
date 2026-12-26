/**
 * 文件剪贴板测试：只保存条目快照、可手动清空，不持有列表引用。
 */
import { describe, expect, it } from "vitest"
import type { S3Entry } from "../types"
import { useS3Clipboard } from "./useS3Clipboard"

function entry(key: string, overrides: Partial<S3Entry> = {}): S3Entry {
  return {
    name: key,
    key,
    isFolder: false,
    size: 0,
    lastModified: "",
    ...overrides,
  }
}

describe("useS3Clipboard", () => {
  it("capture 保存不可变元数据快照，后续修改源条目不污染缓冲区", () => {
    const source = entry("p/a.txt", { size: 12 })
    const clip = useS3Clipboard()
    clip.capture([source])

    source.name = "changed.txt"
    source.key = "p/changed.txt"

    expect(clip.clipboardCount.value).toBe(1)
    expect(clip.hasClipboard.value).toBe(true)
    expect(clip.clipboardEntries.value[0]).toMatchObject({
      name: "p/a.txt",
      key: "p/a.txt",
      size: 12,
      isFolder: false,
    })
    expect(Object.isFrozen(clip.clipboardEntries.value)).toBe(true)
    expect(Object.isFrozen(clip.clipboardEntries.value[0])).toBe(true)
  })

  it("capture 覆盖旧快照，clear 后回到空缓冲区", () => {
    const clip = useS3Clipboard()
    clip.capture([entry("p/a.txt"), entry("p/sub/", { isFolder: true, name: "sub" })])
    expect(clip.clipboardCount.value).toBe(2)

    clip.capture([entry("p/b.txt")])
    expect(clip.clipboardEntries.value.map((item) => item.key)).toEqual(["p/b.txt"])

    clip.clear()
    expect(clip.clipboardCount.value).toBe(0)
    expect(clip.hasClipboard.value).toBe(false)
    expect(clip.clipboardEntries.value).toEqual([])
  })
})
