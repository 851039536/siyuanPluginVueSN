import { afterEach, describe, expect, it, vi } from "vitest"
import { effectScope, ref } from "vue"
import { useSuccessAutoClose } from "./useSuccessAutoClose"

describe("useSuccessAutoClose", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  function mount(initial: { eligible?: boolean, seconds?: number, key?: number } = {}) {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-12-21T10:00:00Z"))
    const eligible = ref(initial.eligible ?? true)
    const seconds = ref(initial.seconds ?? 5)
    const key = ref(initial.key ?? 1)
    const onClose = vi.fn()
    const scope = effectScope()
    const state = scope.run(() => useSuccessAutoClose({
      eligible: () => eligible.value,
      seconds: () => seconds.value,
      resetKey: () => key.value,
      onClose,
    }))
    if (!state) throw new Error("effect scope did not run")
    return { scope, eligible, seconds, key, onClose, remaining: state.remainingSeconds }
  }

  it("成功结果按真实时间做 5 秒倒计时，到点只关闭一次并清零", () => {
    const { scope, remaining, onClose } = mount()
    expect(remaining.value).toBe(5)
    vi.advanceTimersByTime(1000)
    expect(remaining.value).toBe(4)
    vi.advanceTimersByTime(2500)
    expect(remaining.value).toBe(2)
    vi.advanceTimersByTime(1400)
    expect(remaining.value).toBe(1)
    vi.advanceTimersByTime(100)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(remaining.value).toBe(0)
    vi.advanceTimersByTime(5000)
    expect(onClose).toHaveBeenCalledTimes(1)
    scope.stop()
  })

  it("错误结果（eligible=false）不显示倒计时；成功后出错会立即撤销", () => {
    const { eligible, remaining, onClose, scope } = mount({ eligible: false })
    expect(remaining.value).toBe(0)
    vi.advanceTimersByTime(6000)
    expect(onClose).not.toHaveBeenCalled()

    eligible.value = true
    return Promise.resolve().then(async () => {
      expect(remaining.value).toBe(5)
      vi.advanceTimersByTime(1000)
      eligible.value = false
      await Promise.resolve()
      expect(remaining.value).toBe(0)
      vi.advanceTimersByTime(10000)
      expect(onClose).not.toHaveBeenCalled()
      scope.stop()
    })
  })

  it("设置 0 表示关闭自动收起；设置变更/新结果令牌会重置倒计时", async () => {
    const { seconds, key, remaining, onClose, scope } = mount()
    seconds.value = 0
    await Promise.resolve()
    expect(remaining.value).toBe(0)
    vi.advanceTimersByTime(10000)
    expect(onClose).not.toHaveBeenCalled()

    seconds.value = 3
    await Promise.resolve()
    expect(remaining.value).toBe(3)
    vi.advanceTimersByTime(2000)
    expect(remaining.value).toBe(1)
    key.value = 2
    await Promise.resolve()
    expect(remaining.value).toBe(3)
    vi.advanceTimersByTime(3000)
    expect(onClose).toHaveBeenCalledTimes(1)
    scope.stop()
  })
})
