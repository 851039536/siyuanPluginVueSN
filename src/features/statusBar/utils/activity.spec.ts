import { describe, expect, it } from "vitest"
import type { DocActivity } from "../types"
import type { DocSnapshotItem } from "./activity"
import {
  advanceDocSnapshot,
  buildDocSnapshot,
  buildDocSnapshotPageSql,
  countStructuralActivities,
  escapeSqlString,
  fetchDocSnapshot,
  formatActivityTime,
  isBulkDocChange,
  mergeDocActivities,
  parseSiyuanTime,
  shouldRefreshActivityForMessage,
  toDocSnapshotItem,
  verifyDocDeletions,
} from "./activity"

function item(id: string, overrides: Partial<DocSnapshotItem> = {}): DocSnapshotItem {
  return {
    id,
    content: `title-${id}`,
    path: `/${id}.sy`,
    hpath: `/title-${id}`,
    updated: "",
    ...overrides,
  }
}

function snapshot(items: DocSnapshotItem[]): Map<string, DocSnapshotItem> {
  return buildDocSnapshot(items)
}

function activity(
  docId: string,
  action: DocActivity["action"],
  extra: Partial<DocActivity> = {},
): DocActivity {
  return {
    docId,
    action,
    title: `title-${docId}`,
    at: 100,
    ...extra,
  }
}

describe("文档快照解析", () => {
  it("忽略空 ID 并规范化字段类型", () => {
    const parsed = toDocSnapshotItem({ id: " a ", content: 1, path: null, hpath: undefined, updated: 123 })
    expect(parsed).toEqual({
      id: "a",
      content: "1",
      path: "",
      hpath: "",
      updated: "123",
    })
    expect(toDocSnapshotItem({ id: "" })).toBeNull()
    expect(toDocSnapshotItem(null)).toBeNull()
  })

  it("以文档 ID 为键构建快照", () => {
    const built = snapshot([item("a"), item("b")])
    expect([...built.keys()]).toEqual(["a", "b"])
    expect(built.get("a")?.content).toBe("title-a")
  })
})

describe("文档快照 SQL 分页", () => {
  it("每页显式 LIMIT 并按 id 升序 keyset 分页，转义单引号", () => {
    const stmt = buildDocSnapshotPageSql("a'b", 20)
    expect(stmt).toContain("type = 'd'")
    expect(stmt).toContain("id > 'a''b'")
    expect(stmt).toContain("ORDER BY id LIMIT 20")
    expect(escapeSqlString("x'y")).toBe("x''y")
  })

  it("即使服务端每页返回行数小于请求的 LIMIT，也能按游标取完整快照", async () => {
    const data = ["a", "b", "c", "d", "e"].map(id => item(id))
    const calls: string[] = []
    const query = async (stmt: string) => {
      calls.push(stmt)
      const limit = Number(/LIMIT (\d+)/.exec(stmt)?.[1] ?? "0")
      const rawLastId = /id > '((?:[^']|'')*)'/.exec(stmt)?.[1] ?? ""
      const lastId = rawLastId.replace(/''/g, "'")
      const rows = data
        .filter(row => row.id > lastId)
        .slice(0, Math.min(limit, 2))
      return { rows, truncated: false }
    }

    const fetched = await fetchDocSnapshot(query, 5)
    expect([...fetched.keys()]).toEqual(["a", "b", "c", "d", "e"])
    // 2 + 2 + 1，再取一次空页确认结束
    expect(calls).toHaveLength(4)
    expect(calls.every(stmt => stmt.includes("LIMIT 5"))).toBe(true)
  })

  it("服务端标记 truncated 时直接失败，不返回不完整快照", async () => {
    await expect(fetchDocSnapshot(async () => ({
      rows: [item("a")],
      truncated: true,
    }), 5)).rejects.toThrow(/截断/)
  })

  it("游标未前进时失败，避免无限循环", async () => {
    await expect(fetchDocSnapshot(async () => ({
      rows: [item("a")],
      truncated: false,
    }), 1)).rejects.toThrow(/游标/)
  })
})

describe("文档动态 diff", () => {
  it("首次快照只建立基线，不产出事件", () => {
    const first = advanceDocSnapshot(null, new Map(), snapshot([item("a")]), 1000)
    expect(first.events).toEqual([])
    expect(first.previous.size).toBe(1)
    expect(first.pendingDeletions.size).toBe(0)
  })

  it("识别新增 / 重命名 / 移动 / 修改，且重命名优先于同轮移动", () => {
    const previous = snapshot([
      item("new-doc", { content: "kept", path: "/kept.sy", hpath: "/kept" }),
      item("rename", { content: "old", path: "/rename.sy", hpath: "/old" }),
      item("move", { content: "move", path: "/move.sy", hpath: "/before" }),
      item("edit", { content: "edit", path: "/edit.sy", hpath: "/edit" }),
      item("same"),
    ])
    const next = snapshot([
      item("new-doc", { content: "kept", path: "/kept.sy", hpath: "/kept" }),
      item("rename", { content: "new", path: "/moved/rename.sy", hpath: "/moved/new", updated: "2" }),
      item("move", { content: "move", path: "/moved/move.sy", hpath: "/after" }),
      item("edit", { content: "edit", path: "/edit.sy", hpath: "/edit", updated: "2" }),
      item("same"),
      item("created", { content: "fresh" }),
    ])

    const { events } = advanceDocSnapshot(previous, new Map(), next, 1234)
    const byId = new Map(events.map(event => [event.docId, event]))

    expect(byId.get("created")).toEqual({
      docId: "created",
      action: "created",
      title: "fresh",
      at: 1234,
    })
    expect(byId.get("rename")).toEqual({
      docId: "rename",
      action: "renamed",
      title: "new",
      fromTitle: "old",
      at: 1234,
    })
    expect(byId.get("move")).toEqual({
      docId: "move",
      action: "moved",
      title: "move",
      fromPath: "/before",
      toPath: "/after",
      at: 1234,
    })
    expect(byId.get("edit")).toEqual({
      docId: "edit",
      action: "modified",
      title: "edit",
      at: 1234,
    })
    expect(byId.has("same")).toBe(false)
    expect(byId.has("new-doc")).toBe(false)
  })

  it("文档消失要连续缺席两份完整快照才确认删除，只提示一次", () => {
    const base = snapshot([item("a"), item("b")])

    const first = advanceDocSnapshot(base, new Map(), snapshot([item("a")]), 100)
    expect(first.events).toEqual([])
    expect(first.pendingDeletions.has("b")).toBe(true)

    const second = advanceDocSnapshot(first.previous, first.pendingDeletions, snapshot([item("a")]), 200)
    expect(second.events).toEqual([{
      docId: "b",
      action: "deleted",
      title: "title-b",
      at: 200,
    }])
    expect(second.pendingDeletions.size).toBe(0)

    const third = advanceDocSnapshot(second.previous, second.pendingDeletions, snapshot([item("a")]), 300)
    expect(third.events).toEqual([])
  })

  it("短暂消失后恢复的文档不产生删除也不产生新增", () => {
    const base = snapshot([item("a"), item("b")])
    const first = advanceDocSnapshot(base, new Map(), snapshot([item("a")]), 100)
    const restored = advanceDocSnapshot(
      first.previous,
      first.pendingDeletions,
      snapshot([item("a"), item("b")]),
      200,
    )
    expect(restored.events).toEqual([])
    expect(restored.pendingDeletions.size).toBe(0)
  })

  it("批量变化静默重置基线并清空待确认删除", () => {
    const previousItems = Array.from({ length: 100 }, (_, index) => item(`old-${index}`))
    const nextItems = Array.from({ length: 130 }, (_, index) => item(`new-${index}`))
    const previous = snapshot(previousItems)
    const pending = new Map([["old-0", previous.get("old-0")!]])

    const result = advanceDocSnapshot(previous, pending, snapshot(nextItems), 500)
    expect(result.events).toEqual([])
    expect(result.previous.size).toBe(130)
    expect(result.pendingDeletions.size).toBe(0)
  })

  it("批量修改（如同步/索引重建刷新 updated）也受批量阈值保护", () => {
    const previous = snapshot(Array.from({ length: 100 }, (_, index) => item(`doc-${index}`)))
    const next = snapshot(Array.from(
      { length: 100 },
      (_, index) => item(`doc-${index}`, { updated: "20260101000001" }),
    ))

    const result = advanceDocSnapshot(previous, new Map(), next, 500)
    expect(result.events).toEqual([])
    expect(result.previous.size).toBe(100)
  })

  it("批量阈值：总变更超过 max(20, 快照量 20%) 才视为批量", () => {
    expect(isBulkDocChange(6377, 6378, 1)).toBe(false)
    expect(isBulkDocChange(100, 130, 30)).toBe(true)
    expect(isBulkDocChange(50, 50, 20)).toBe(false)
    expect(isBulkDocChange(50, 50, 30)).toBe(true)
  })
})

describe("动态列表与 Toast 计数", () => {
  it("按 docId 去重、最新事件在前并裁剪到上限", () => {
    const list = [
      activity("a", "modified", { at: 1 }),
      activity("b", "modified", { at: 2 }),
    ]
    const merged = mergeDocActivities(list, [
      activity("a", "renamed", { at: 3, fromTitle: "old" }),
      activity("c", "created", { at: 4 }),
    ], 2)
    expect(merged.map(event => event.docId)).toEqual(["c", "a"])
    expect(merged[1]?.action).toBe("renamed")
  })

  it("没有新事件时返回原列表副本", () => {
    const list = [activity("a", "modified")]
    const merged = mergeDocActivities(list, [], 10)
    expect(merged).toEqual(list)
    expect(merged).not.toBe(list)
  })

  it("只统计结构性动作，普通修改不进入 Toast 计数", () => {
    const counts = countStructuralActivities([
      activity("a", "created"),
      activity("b", "created"),
      activity("c", "deleted"),
      activity("d", "modified"),
      activity("e", "moved"),
    ])
    expect(counts).toEqual({
      created: 2,
      deleted: 1,
      moved: 1,
      renamed: 0,
    })
  })
})

describe("事件时间", () => {
  it("解析思源本地时间串，非法值返回 null", () => {
    expect(parseSiyuanTime("20260101020304")).toBe(new Date(2026, 0, 1, 2, 3, 4).getTime())
    expect(parseSiyuanTime("20261301000000")).toBeNull()
    expect(parseSiyuanTime("2")).toBeNull()
    expect(parseSiyuanTime("")).toBeNull()
  })

  it("新增/修改用文档 updated 时间；重命名/移动在 updated 未变时回落到检测时刻", () => {
    const previous = snapshot([
      item("edit", { updated: "20260101000000" }),
      item("rename", { updated: "20260101000000" }),
      item("move", { content: "move", updated: "20260101000000" }),
    ])
    const next = snapshot([
      item("edit", { updated: "20260101020304" }),
      item("rename", { content: "new", updated: "20260101000000" }),
      item("move", { content: "move", path: "/moved.sy", updated: "20260101000000" }),
      item("created", { updated: "20260101050607" }),
    ])
    const { events } = advanceDocSnapshot(previous, new Map(), next, 1234)
    const byId = new Map(events.map(event => [event.docId, event]))

    expect(byId.get("edit")?.at).toBe(new Date(2026, 0, 1, 2, 3, 4).getTime())
    expect(byId.get("created")?.at).toBe(new Date(2026, 0, 1, 5, 6, 7).getTime())
    expect(byId.get("rename")?.at).toBe(1234)
    expect(byId.get("move")?.at).toBe(1234)
  })

  it("列表时间当日只显示时分，跨日带月日，跨年带年份", () => {
    const now = new Date(2026, 11, 16, 12, 0, 0).getTime()
    expect(formatActivityTime(new Date(2026, 11, 16, 10, 5, 0).getTime(), now)).toBe("10:05")
    expect(formatActivityTime(new Date(2026, 11, 15, 10, 5, 0).getTime(), now)).toBe("12-15 10:05")
    expect(formatActivityTime(new Date(2025, 11, 15, 10, 5, 0).getTime(), now)).toBe("2025-12-15 10:05")
  })
})

describe("删除二次复核", () => {
  it("文件树仍存在或无法确认时抑制删除并放回待确认队列", async () => {
    const pendingBefore = new Map([
      ["exists", item("exists")],
      ["error", item("error")],
      ["gone", item("gone")],
    ])
    const events: DocActivity[] = [
      activity("exists", "deleted"),
      activity("error", "deleted"),
      activity("gone", "deleted"),
      activity("keep", "created"),
    ]
    const errors: string[] = []
    const result = await verifyDocDeletions(
      events,
      pendingBefore,
      async (id) => {
        if (id === "error") throw new Error("api failed")
        return id === "exists"
      },
      id => errors.push(id),
    )

    expect(result.events.map(event => event.docId)).toEqual(["gone", "keep"])
    expect([...result.restored.keys()].sort()).toEqual(["error", "exists"])
    expect(errors).toEqual(["error"])
  })

  it("没有删除事件时原样返回", async () => {
    const events: DocActivity[] = [activity("a", "modified")]
    const result = await verifyDocDeletions(events, new Map(), async () => false)
    expect(result.events).toEqual(events)
    expect(result.restored.size).toBe(0)
  })
})

describe("ws-main 刷新触发", () => {
  it("只识别文档结构相关命令，错误数据不触发", () => {
    expect(shouldRefreshActivityForMessage({ cmd: "rename" })).toBe(true)
    expect(shouldRefreshActivityForMessage({ cmd: "removeDoc" })).toBe(true)
    expect(shouldRefreshActivityForMessage({ cmd: "transactions" })).toBe(false)
    expect(shouldRefreshActivityForMessage({ cmd: "progress" })).toBe(false)
    expect(shouldRefreshActivityForMessage(null)).toBe(false)
    expect(shouldRefreshActivityForMessage({ cmd: 1 })).toBe(false)
  })
})
