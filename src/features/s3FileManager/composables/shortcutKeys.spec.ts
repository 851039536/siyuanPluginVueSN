/**
 * 文件快捷键纯函数测试：平台修饰键、文本输入让位、弹层/忙碌与可用动作门槛。
 */
import { describe, expect, it } from "vitest"
import type { S3FmShortcutInput } from "./shortcutKeys"
import { resolveS3FmShortcut } from "./shortcutKeys"

function key(overrides: Partial<S3FmShortcutInput> = {}): S3FmShortcutInput {
  return {
    key: "c",
    ctrlKey: true,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    isComposing: false,
    editableTarget: false,
    uiBlocked: false,
    busy: false,
    hasSelection: true,
    hasClipboard: true,
    ...overrides,
  }
}

describe("resolveS3FmShortcut", () => {
  it("Ctrl/Cmd+C 复制、Ctrl/Cmd+V 粘贴（大小写不敏感）", () => {
    expect(resolveS3FmShortcut(key())).toBe("copy")
    expect(resolveS3FmShortcut(key({ ctrlKey: false, metaKey: true }))).toBe("copy")
    expect(resolveS3FmShortcut(key({ key: "V" }))).toBe("paste")
    expect(resolveS3FmShortcut(key({ key: "v", metaKey: true }))).toBe("paste")
  })

  it("无修饰键、Alt/Shift 组合与其他按键均不处理", () => {
    expect(resolveS3FmShortcut(key({ ctrlKey: false }))).toBeNull()
    expect(resolveS3FmShortcut(key({ altKey: true }))).toBeNull()
    expect(resolveS3FmShortcut(key({ shiftKey: true }))).toBeNull()
    expect(resolveS3FmShortcut(key({ key: "x" }))).toBeNull()
  })

  it("输入框、弹层、忙碌、长按重复与输入法组合一律让位", () => {
    expect(resolveS3FmShortcut(key({ editableTarget: true }))).toBeNull()
    expect(resolveS3FmShortcut(key({ uiBlocked: true }))).toBeNull()
    expect(resolveS3FmShortcut(key({ busy: true }))).toBeNull()
    expect(resolveS3FmShortcut(key({ repeat: true }))).toBeNull()
    expect(resolveS3FmShortcut(key({ isComposing: true }))).toBeNull()
  })

  it("无选中不复制，空缓冲区不粘贴", () => {
    expect(resolveS3FmShortcut(key({ hasSelection: false }))).toBeNull()
    expect(resolveS3FmShortcut(key({ key: "v", hasClipboard: false }))).toBeNull()
  })
})
