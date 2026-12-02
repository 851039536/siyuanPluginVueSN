import { describe, expect, it, vi } from "vitest"
import { useGenericConfirm } from "./useGenericConfirm"

describe("useGenericConfirm", () => {
  it("初始为关闭状态", () => {
    const { genericConfirm } = useGenericConfirm()
    expect(genericConfirm.value.visible).toBe(false)
    expect(genericConfirm.value.title).toBe("")
  })

  it("showConfirm 写入标题 / 正文 / 自定义按钮文案", () => {
    const { genericConfirm, showConfirm } = useGenericConfirm()
    const fn = vi.fn()
    showConfirm("删除项目", "确定删除？", fn, "确认删除")
    expect(genericConfirm.value).toMatchObject({
      visible: true,
      title: "删除项目",
      message: "确定删除？",
      confirmText: "确认删除",
    })
  })

  it("确认执行回调并关闭；取消只关闭且不执行回调", () => {
    const { genericConfirm, showConfirm, doGenericConfirm, cancelGenericConfirm } = useGenericConfirm()
    const fn = vi.fn()
    showConfirm("t", "m", fn)
    doGenericConfirm()
    expect(fn).toHaveBeenCalledTimes(1)
    expect(genericConfirm.value.visible).toBe(false)

    showConfirm("t", "m", fn)
    cancelGenericConfirm()
    expect(fn).toHaveBeenCalledTimes(1)
    expect(genericConfirm.value.visible).toBe(false)
  })
})
