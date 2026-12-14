import {
  describe,
  expect,
  it,
} from "vitest"
import type { WriteJournalApi } from "./writeJournal"
import { AgentWriteJournal } from "./writeJournal"

function fakeApi(options: { failDelete?: boolean, failUpdate?: boolean } = {}): {
  api: WriteJournalApi
  calls: string[]
} {
  const calls: string[] = []
  const api: WriteJournalApi = {
    async deleteBlock(id) {
      calls.push(`delete:${id}`)
      if (options.failDelete) throw new Error("delete failed")
    },
    async updateBlock(_dataType, data, id) {
      calls.push(`update:${id}:${data}`)
      if (options.failUpdate) throw new Error("update failed")
    },
  }
  return {
    api,
    calls,
  }
}

describe("AgentWriteJournal", () => {
  it("record 返回给宿主的投影，且不暴露原文", () => {
    const { api } = fakeApi()
    const journal = new AgentWriteJournal(api)

    const event = journal.record({
      kind: "update",
      blockId: "b1",
      docId: "d1",
      before: "old",
      after: "new",
      chars: 3,
    })

    expect(event).toEqual({
      kind: "update",
      blockId: "b1",
      docId: "d1",
      chars: 3,
    })
    expect(journal.count).toBe(1)
  })

  it("undoAll 逆序撤销：先删追加块，再恢复原文", async () => {
    const { api, calls } = fakeApi()
    const journal = new AgentWriteJournal(api)
    journal.record({
      kind: "update",
      blockId: "b1",
      docId: "d1",
      before: "old",
      after: "new",
      chars: 3,
    })
    journal.record({
      kind: "append",
      blockId: "b1",
      docId: "d1",
      insertedBlockId: "b2",
      chars: 4,
    })

    const result = await journal.undoAll()

    expect(result).toEqual({
      ok: true,
      failed: 0,
      total: 2,
    })
    expect(calls).toEqual(["delete:b2", "update:b1:old"])
    expect(journal.count).toBe(0)
  })

  it("部分失败时保留失败条目，便于重试", async () => {
    const { api } = fakeApi({ failDelete: true })
    const journal = new AgentWriteJournal(api)
    journal.record({
      kind: "append",
      blockId: "b1",
      docId: "d1",
      insertedBlockId: "b2",
      chars: 4,
    })

    const result = await journal.undoAll()

    expect(result).toEqual({
      ok: false,
      failed: 1,
      total: 1,
    })
    expect(journal.count).toBe(1)
  })

  it("空日志撤销是幂等的", async () => {
    const { api, calls } = fakeApi()
    const journal = new AgentWriteJournal(api)
    expect(await journal.undoAll()).toEqual({
      ok: true,
      failed: 0,
      total: 0,
    })
    expect(calls).toEqual([])
  })

  it("append 缺少新块 id 时视为无法撤销", async () => {
    const { api } = fakeApi()
    const journal = new AgentWriteJournal(api)
    journal.record({
      kind: "append",
      blockId: "b1",
      docId: "d1",
      chars: 4,
    })
    const result = await journal.undoAll()
    expect(result.ok).toBe(false)
    expect(journal.count).toBe(1)
  })
})
