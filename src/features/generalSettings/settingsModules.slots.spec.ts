import type { GeneralSettingsStorage } from "./types/storage"
import { describe, expect, it, vi } from "vitest"
import { GENERAL_SETTING_MODULE_IDS, getGeneralSettingSlots } from "./settingsModules"

describe("getGeneralSettingSlots", () => {
  it("每个模块 id 只绑定到自己的读写槽位", async () => {
    const calls = Object.fromEntries(
      GENERAL_SETTING_MODULE_IDS.map(id => [id, {
        load: vi.fn(async () => id),
        save: vi.fn(async () => true),
      }]),
    )
    const storage = calls as unknown as GeneralSettingsStorage
    const slots = getGeneralSettingSlots(storage)

    expect(Object.keys(slots).sort()).toEqual([...GENERAL_SETTING_MODULE_IDS].sort())
    for (const id of GENERAL_SETTING_MODULE_IDS) {
      await expect(slots[id].load()).resolves.toBe(id)
      await expect(slots[id].save({ id })).resolves.toBe(true)
      expect(calls[id].load).toHaveBeenCalledOnce()
      expect(calls[id].save).toHaveBeenCalledWith({ id })
    }
  })
})
