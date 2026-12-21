// 成功结果自动关闭：同一套倒计时供推送输出与提交输出使用，错误结果不进入计时。
import type { Ref } from "vue"
import { onScopeDispose, readonly, ref, watch } from "vue"
import { TimerRegistry } from "@/utils/timerRegistry"
import { clampSuccessAutoCloseSeconds } from "../types/feedbackPrefs"

export interface SuccessAutoCloseOptions {
  /** 当前展示的是不是「没有错误、也没有待处理告警」的成功结果 */
  eligible: () => boolean
  /** 当前设置秒数；0 = 不自动关闭 */
  seconds: () => number
  /** 同一成功状态被新结果替换时递增，确保倒计时重新从整秒开始 */
  resetKey?: () => unknown
  /** 到点收起结果；调用方负责清输出，组件不直接改父状态 */
  onClose: () => void
}

/**
 * 显示可见倒计时并在到点后调用 onClose。
 *
 * 使用绝对截止时间而不是「每秒减一」：定时器被系统节流/延后时仍按真实经过时间
 * 计算剩余秒数，不会把 5 秒拖成更久。设置归零、出现错误或组件卸载会立即撤销计时。
 */
export function useSuccessAutoClose(options: SuccessAutoCloseOptions): {
  remainingSeconds: Readonly<Ref<number>>
} {
  const timers = new TimerRegistry()
  const remainingSeconds = ref(0)
  let deadline = 0

  function stop(): void {
    timers.clearAll()
    deadline = 0
    remainingSeconds.value = 0
  }

  function start(): void {
    stop()
    const seconds = clampSuccessAutoCloseSeconds(options.seconds())
    if (!options.eligible() || seconds <= 0) return
    deadline = Date.now() + seconds * 1000
    remainingSeconds.value = seconds
    timers.setInterval(() => {
      const left = deadline - Date.now()
      if (left <= 0) {
        stop()
        options.onClose()
        return
      }
      remainingSeconds.value = Math.ceil(left / 1000)
    }, 200)
  }

  watch(
    [options.eligible, options.seconds, () => options.resetKey?.() ?? 0],
    start,
    { immediate: true },
  )
  onScopeDispose(stop)
  return { remainingSeconds: readonly(remainingSeconds) }
}
