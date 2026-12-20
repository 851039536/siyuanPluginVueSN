import type { Plugin } from "siyuan"
import type { StorageContext } from "./context"
import * as fs from "node:fs"
import * as path from "node:path"
import {
  describe,
  expect,
  it,
} from "vitest"
import { applyPayload } from "./moduleTransfer"

function createCtx(initial: Record<string, unknown>, failKeys: string[] = []) {
  const store = new Map<string, unknown>(Object.entries(initial))
  const plugin = {
    loadData: async (key: string) => {
      if (!store.has(key)) return ""
      return store.get(key)
    },
    saveData: async (key: string, value: unknown) => {
      if (failKeys.includes(key)) throw new Error("disk full")
      store.set(key, value)
    },
    removeData: async (key: string) => {
      store.delete(key)
    },
  } as unknown as Plugin
  const ctx = {
    plugin,
    dataDir: "/nonexistent",
    fs,
    path,
  } as StorageContext
  return {
    ctx,
    store,
  }
}

describe("applyPayload 失败回滚", () => {
  it("任一 JSON 槽写入失败时，本次已写入的槽位恢复为原值", async () => {
    const {
      ctx,
      store,
    } = createCtx(
      {
        "statistics-settings": {
          autoRefreshEnabled: false,
          refreshInterval: 30,
        },
        "statistics-history": { "2026-01-01": { totalWords: 1 } },
      },
      ["statistics-history"],
    )

    const report = await applyPayload(ctx, {
      version: 1,
      exportedAt: 0,
      owners: [],
      slots: {
        "statistics-settings": {
          autoRefreshEnabled: true,
          refreshInterval: 60,
        },
        "statistics-history": { "2026-02-02": { totalWords: 99 } },
      },
    })

    expect(report.failed.map((f) => f.error)).toContain("saveFailed")
    expect(report.applied).toEqual([])
    expect(store.get("statistics-settings")).toEqual({
      autoRefreshEnabled: false,
      refreshInterval: 30,
    })
    expect(store.get("statistics-history")).toEqual({ "2026-01-01": { totalWords: 1 } })
  })
})
