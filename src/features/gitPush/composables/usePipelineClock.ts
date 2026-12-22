// 流水线耗时时钟：全应用共用一个按需启动的秒级 ticker，只在确有运行中 lane 时走时
import type { Ref } from "vue"
import { getCurrentScope, onScopeDispose, readonly, ref, watch } from "vue"
import type { TimerHandle } from "@/utils/timerRegistry"
import { TimerRegistry } from "@/utils/timerRegistry"

/** 所有订阅者共享的当前时间；没有运行中 lane 时不再每秒改写 */
const now = ref(Date.now())
const timers = new TimerRegistry()
let interval: TimerHandle | undefined
let subscribers = 0

/** 启动共享 ticker；重启时先校准时间，避免拿到上次停机时的旧值 */
function acquire() {
  subscribers += 1
  if (subscribers > 1) return
  now.value = Date.now()
  interval = timers.setInterval(() => { now.value = Date.now() }, 1000)
}

/** 最后一个订阅者离开时停表 */
function release() {
  if (subscribers === 0) return
  subscribers -= 1
  if (subscribers > 0) return
  if (interval !== undefined) timers.clear(interval)
  interval = undefined
}

const sharedNow = readonly(now) as Readonly<Ref<number>>

/**
 * 订阅流水线耗时时钟。
 * @param active - 本组件是否存在需要走时的运行中 lane；false 时不占定时器。
 * @returns 秒级刷新的当前时间（只读）。
 */
export function usePipelineNow(active: () => boolean): Readonly<Ref<number>> {
  let subscribed = false
  const update = (wanted: boolean) => {
    if (wanted === subscribed) return
    subscribed = wanted
    if (wanted) acquire()
    else release()
  }

  const stopWatch = watch(active, update, { immediate: true, flush: "sync" })
  if (getCurrentScope() !== undefined) {
    onScopeDispose(() => {
      stopWatch()
      update(false)
    })
  }
  return sharedNow
}
