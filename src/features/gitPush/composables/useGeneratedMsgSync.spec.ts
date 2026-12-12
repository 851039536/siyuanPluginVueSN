// src/features/gitPush/composables/useGeneratedMsgSync.spec.ts — 生成结果同步语义
//
// 这里锁的是两个真实踩过的坑：
// 1. 面板重挂载（切页签 / 折卡片）时不得用旧结果覆盖用户已编辑的草稿；
// 2. 文本相同的重复生成仍要写回输入框（否则按钮看起来「点了没反应」）。
import { nextTick, ref } from "vue"
import {
  describe,
  expect,
  it,
} from "vitest"
import { useGeneratedMsgSync } from "./useGeneratedMsgSync"

describe("useGeneratedMsgSync", () => {
  it("挂载时不立即写入（避免旧结果覆盖草稿）", async () => {
    const msg = ref("旧生成结果")
    const seq = ref(3)
    const target = ref("用户手写的内容")

    useGeneratedMsgSync(msg, target, seq)
    await nextTick()

    expect(target.value).toBe("用户手写的内容")
  })

  it("文本变化时写入", async () => {
    const msg = ref("")
    const target = ref("")
    useGeneratedMsgSync(msg, target)

    msg.value = "feat: 新增导出功能支持"
    await nextTick()

    expect(target.value).toBe("feat: 新增导出功能支持")
  })

  it("文本相同但序号递增时仍然写入（重复生成要可见）", async () => {
    const msg = ref("feat: 新增导出功能支持")
    const seq = ref(1)
    const target = ref("")
    useGeneratedMsgSync(msg, target, seq)

    msg.value = "feat: 新增导出功能支持"
    seq.value = 2
    await nextTick()

    expect(target.value).toBe("feat: 新增导出功能支持")
  })

  it("空文本不写入、也不清空已有输入", async () => {
    const msg = ref("feat: 新增导出功能支持")
    const seq = ref(1)
    const target = ref("用户输入")
    useGeneratedMsgSync(msg, target, seq)

    // 生成开始：清空 text 并递增序号
    msg.value = ""
    seq.value = 2
    await nextTick()

    expect(target.value).toBe("用户输入")
  })
})
