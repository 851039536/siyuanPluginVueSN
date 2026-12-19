import type { TypedStorage } from "@/utils/typedStorage"
import { effectScope, nextTick } from "vue"
import { describe, expect, it } from "vitest"
import { usePersistedPreference } from "./usePersistedPreference"

function makeStorage<T>(loaded: T) {
  const saves: T[] = []
  const storage = {
    loadOrDefault: async () => loaded,
    save: async (value: T) => {
      saves.push(value)
      return true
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
})
