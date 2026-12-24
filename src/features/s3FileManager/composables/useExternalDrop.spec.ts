import { describe, expect, it } from "vitest"
import { useExternalDrop } from "./useExternalDrop"

function dragEvent(types: string[]): DragEvent {
  return {
    clientX: 20,
    clientY: 20,
    dataTransfer: { types, dropEffect: "none" },
    preventDefault: () => {},
  } as unknown as DragEvent
}

describe("useExternalDrop", () => {
  it("多余的 dragleave 不会把进入计数减成负数，后续拖入仍能正常收起浮层", () => {
    const drop = useExternalDrop(() => {})
    const files = dragEvent(["Files"])

    drop.onDragEnter(files)
    expect(drop.isDragOver.value).toBe(true)
    drop.onDragLeave(files)
    expect(drop.isDragOver.value).toBe(false)
    // 模拟 drop 后浏览器又补发一次 dragleave
    drop.onDragLeave(files)
    expect(drop.isDragOver.value).toBe(false)

    drop.onDragEnter(files)
    expect(drop.isDragOver.value).toBe(true)
    drop.onDragLeave(files)
    expect(drop.isDragOver.value).toBe(false)
  })
})
