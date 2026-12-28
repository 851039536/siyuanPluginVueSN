// src/utils/typedStorage.spec.ts — TypedStorage 严格写盘（saveOrThrow）行为断言
import type { PluginStorage } from "./pluginStorage"
import {
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { TypedStorage } from "./typedStorage"

interface FakeStorage {
  save: (key: string, data: unknown) => Promise<boolean>
  load: (key: string) => Promise<unknown>
  loadSafe: (key: string) => Promise<unknown>
  remove: (key: string) => Promise<boolean>
  exists: (key: string) => Promise<boolean>
}

function createFakeStorage(overrides: Partial<FakeStorage> = {}): FakeStorage {
  return {
    save: async () => true,
    load: async () => null,
    loadSafe: async () => ({
      ok: true,
      value: null,
    }),
    remove: async () => true,
    exists: async () => false,
    ...overrides,
  }
}

function createSlot<T>(storage: FakeStorage, defaultValue?: T): TypedStorage<T> {
  return new TypedStorage<T>(storage as unknown as PluginStorage, "test-key", defaultValue)
}

describe("TypedStorage.saveOrThrow", () => {
  it("普通 save 仍按布尔契约返回 false，不抛错", async () => {
    const slot = createSlot<number>(createFakeStorage({ save: async () => false }), 0)

    await expect(slot.save(1)).resolves.toBe(false)
  })

  it("save 返回 true 时不抛错，并按原 key 写入数据", async () => {
    const save = vi.fn(async () => true)
    const slot = createSlot<number>(createFakeStorage({ save }), 0)

    await expect(slot.saveOrThrow(42)).resolves.toBeUndefined()
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith("test-key", 42)
  })

  it("save 返回 false 时抛出带 key 的默认错误，且只写一次", async () => {
    const save = vi.fn(async () => false)
    const slot = createSlot<number>(createFakeStorage({ save }), 0)

    await expect(slot.saveOrThrow(42)).rejects.toThrow(/\[TypedStorage\].*test-key/)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it("传入 message 时使用调用方文案（保留 prompts / docAnalysis 现有报错）", async () => {
    const storage = createFakeStorage({ save: async () => false })
    const slot = createSlot<number>(storage, 0)

    await expect(slot.saveOrThrow(1, "[prompts] 数据写入失败"))
      .rejects.toThrow(/^\[prompts\] 数据写入失败$/)
    await expect(slot.saveOrThrow(1, "storage.save returned false"))
      .rejects.toThrow(/^storage\.save returned false$/)
  })

  it("底层 save 自身抛错时原样透传，不替换成自定义文案", async () => {
    const boom = new Error("network down")
    const storage = createFakeStorage({
      save: async () => {
        throw boom
      },
    })
    const slot = createSlot<number>(storage, 0)

    await expect(slot.saveOrThrow(1, "should-not-appear")).rejects.toBe(boom)
  })
})
