import { describe, expect, it } from "vitest"
import {
  getEditorDocId,
  getEditorTitle,
  pickActiveEditor,
  type EditorLike,
} from "./siyuanEditor"

function makeEditor(options: {
  rootID?: string
  blockId?: string
  title?: string
  active?: boolean
} = {}): EditorLike {
  const element = {
    closest: (selector: string) =>
      options.active && selector === ".layout__wnd--active" ? {} : null,
  }

  return {
    protyle: {
      block: {
        rootID: options.rootID,
        id: options.blockId,
      },
      title: {
        editElement: { textContent: options.title ?? "" },
      },
      element,
    } as any,
  }
}

describe("pickActiveEditor", () => {
  it("优先返回活动窗口内的编辑器", () => {
    const inactive = makeEditor({ rootID: "doc-1" })
    const active = makeEditor({ rootID: "doc-2", active: true })

    expect(pickActiveEditor([inactive, active])).toBe(active)
  })

  it("没有活动窗口标记时回退首个编辑器", () => {
    const first = makeEditor({ rootID: "doc-1" })
    const second = makeEditor({ rootID: "doc-2" })

    expect(pickActiveEditor([first, second])).toBe(first)
  })

  it("空数组返回 null", () => {
    expect(pickActiveEditor([])).toBeNull()
  })
})

describe("getEditorDocId", () => {
  it("优先使用 rootID", () => {
    expect(getEditorDocId(makeEditor({ rootID: "root-1", blockId: "block-1" }))).toBe("root-1")
  })

  it("rootID 缺失时回退 block.id", () => {
    expect(getEditorDocId(makeEditor({ blockId: "block-1" }))).toBe("block-1")
  })

  it("无文档 id 返回 null", () => {
    expect(getEditorDocId(makeEditor())).toBeNull()
    expect(getEditorDocId(null)).toBeNull()
    expect(getEditorDocId({})).toBeNull()
  })
})

describe("getEditorTitle", () => {
  it("返回去空格后的标题栏文本", () => {
    expect(getEditorTitle(makeEditor({ title: "  测试文档  " }))).toBe("测试文档")
  })

  it("标题缺失时返回空串", () => {
    expect(getEditorTitle(makeEditor())).toBe("")
    expect(getEditorTitle(undefined)).toBe("")
  })
})
