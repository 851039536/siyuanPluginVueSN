// 启动时恢复、变更后保存的单个偏好：恢复本身不触发回写，避免把读到的值再存一遍
import type { Ref } from "vue"
import type { TypedStorage } from "@/utils/typedStorage"
import { ref, watch } from "vue"

/**
 * 把持久化偏好收敛成「ref + 恢复函数」。
 *
 * `load` 写入的正是存储里读到的值，因此不能触发保存；只有恢复完成后的真实变化才回写。
 * 调用方仍需保证在恢复完成前不渲染可修改该偏好的控件（启动门控的职责）。
 */
export function usePersistedPreference<T>(
  storage: TypedStorage<T>,
  defaultValue: T,
): { value: Ref<T>, load: () => Promise<void> } {
  const value = ref(defaultValue) as Ref<T>
  let persisted = defaultValue
  let hydrated = false

  async function load(): Promise<void> {
    const loaded = await storage.loadOrDefault()
    persisted = loaded
    hydrated = true
    value.value = loaded
  }

  watch(value, (next, prev) => {
    if (!hydrated || Object.is(next, persisted)) return
    const previousPersisted = persisted
    persisted = next
    storage.save(next).catch((e) => {
      console.warn("[gitPush] 偏好保存失败，已回退到上次保存值", e)
      persisted = previousPersisted
      if (!Object.is(value.value, next)) return
      value.value = prev ?? previousPersisted
    })
  })

  return { value, load }
}
