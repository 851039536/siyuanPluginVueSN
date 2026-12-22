import { afterEach, describe, expect, it, vi } from "vitest"
import type { Ref } from "vue"
import { effectScope, ref } from "vue"
import { usePipelineNow } from "./usePipelineClock"

describe("usePipelineClock", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it("空闲订阅不创建定时器；多个运行中订阅共用同一个时钟", () => {
    vi.useFakeTimers()
    vi.setSystemTime(1000)
    const idle = effectScope()
    idle.run(() => usePipelineNow(() => false))
    expect(vi.getTimerCount()).toBe(0)

    const active = ref(true)
    const scope = effectScope()
    let first: Readonly<Ref<number>> | undefined
    let second: Readonly<Ref<number>> | undefined
    scope.run(() => {
      first = usePipelineNow(() => active.value)
      second = usePipelineNow(() => active.value)
    })
    expect(vi.getTimerCount()).toBe(1)
    expect(first?.value).toBe(1000)
    expect(second?.value).toBe(1000)

    vi.advanceTimersByTime(1000)
    expect(first?.value).toBe(2000)
    expect(second?.value).toBe(2000)
    scope.stop()
    idle.stop()
    expect(vi.getTimerCount()).toBe(0)
  })

  it("最后一个运行中订阅离开才停表，重新启动先校准时间", () => {
    vi.useFakeTimers()
    vi.setSystemTime(1000)
    const active = ref(true)
    const first = effectScope()
    const second = effectScope()
    let secondNow: Readonly<Ref<number>> | undefined
    first.run(() => { usePipelineNow(() => active.value) })
    second.run(() => { secondNow = usePipelineNow(() => active.value) })
    expect(vi.getTimerCount()).toBe(1)

    first.stop()
    expect(vi.getTimerCount()).toBe(1)
    second.stop()
    expect(vi.getTimerCount()).toBe(0)

    vi.setSystemTime(5000)
    const restarted = effectScope()
    restarted.run(() => { secondNow = usePipelineNow(() => active.value) })
    expect(secondNow?.value).toBe(5000)
    expect(vi.getTimerCount()).toBe(1)
    restarted.stop()
    expect(vi.getTimerCount()).toBe(0)
  })

  it("运行中状态消失就停表，再次开始时先校准当前时间", () => {
    vi.useFakeTimers()
    vi.setSystemTime(1000)
    const active = ref(true)
    const scope = effectScope()
    let now: Readonly<Ref<number>> | undefined
    scope.run(() => { now = usePipelineNow(() => active.value) })
    expect(vi.getTimerCount()).toBe(1)

    active.value = false
    expect(vi.getTimerCount()).toBe(0)
    vi.setSystemTime(4000)
    active.value = true
    expect(now?.value).toBe(4000)
    expect(vi.getTimerCount()).toBe(1)
    scope.stop()
    expect(vi.getTimerCount()).toBe(0)
  })
})
