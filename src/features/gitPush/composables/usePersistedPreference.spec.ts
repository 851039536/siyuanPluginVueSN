import type { TypedStorage } from "@/utils/typedStorage"
import { effectScope, nextTick } from "vue"
import { describe, expect, it } from "vitest"
import { usePersistedPreference } from "./usePersistedPreference"

function makeStorage<T>(loaded: T, options?: { failSave?: boolean }) {
  const saves: T[] = []
  const storage = {
    loadOrDefault: async () => loaded,
    save: async (value: T) => {
      if (options?.failSave) throw new Error("disk full")
      saves.push(value)
    },
  } as unknown as TypedStorage<T>
  return { storage, saves }
}

describe("usePersistedPreference", () => {
  it("恢复偏好时写入 ref，但不把刚读到的值原样保存回去", async () => {
    const scope = effectScope()
    const { storage, saves } = makeStorage("accordion")
    const pref = scope.run(() => usePersistedPreference(storage, "detailed"))!
    expect(pref.value.value).toBe("detailed")

    await pref.load()
    await nextTick()

    expect(pref.value.value).toBe("accordion")
    expect(saves).toEqual([])
    scope.stop()
  })

  it("恢复完成后的真实切换才保存，来回切换各保存一次", async () => {
    const scope = effectScope()
    const { storage, saves } = makeStorage(false)
    const pref = scope.run(() => usePersistedPreference(storage, false))!
    await pref.load()
    await nextTick()

    pref.value.value = true
    await nextTick()
    pref.value.value = false
    await nextTick()

    expect(saves).toEqual([true, false])
    scope.stop()
  })

  it("保存失败时回退到上次已保存值，不静默分叉", async () => {
    const scope = effectScope()
    const { storage, saves } = makeStorage(false, { failSave: true })
    const pref = scope.run(() => usePersistedPreference(storage, false))!
    await pref.load()
    await nextTick()

    pref.value.value = true
    await nextTick()
    // 失败的异步保存尚未回退前先等一拍（catch 在微任务里完成）
    await Promise.resolve()
    await nextTick()

    expect(pref.value.value).toBe(false)
    expect(saves).toEqual([])
    scope.stop()
  })
})
