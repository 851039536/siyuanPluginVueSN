import type {
  ActivityRecord,
  DocActivity,
} from "../types"
import type { DocSnapshotItem } from "./activity"
import {
  advanceDocSnapshot,
  assignActivityEventIds,
  buildChangedDocsSql,
  buildDocSnapshot,
  buildDocSnapshotPageSql,
  buildDocSnapshotProbeSql,
  countStructuralActivities,
  escapeSqlString,
  fetchChangedDocs,
  fetchDocSnapshot,
  fetchDocSnapshotProbe,
  formatActivityTime,
  isActivityDayKey,
  isBulkDocChange,
  localDayKey,
  maxUpdatedOfSnapshot,
  mergeActivityLog,
  mergeChangedDocs,
  normalizeActivityHistory,
  normalizeActivityLog,
  parseDocSnapshotProbe,
  parseSiyuanTime,
  planDocSnapshotRefresh,
  shouldRefreshActivityForMessage,
  toDocSnapshotItem,
  upsertActivityHistoryDay,
  verifyDocDeletions,
} from "./activity"
import {
  afterEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"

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

function record(
  docId: string,
  action: DocActivity["action"],
  at: number,
  extra: Partial<ActivityRecord> = {},
): ActivityRecord {
  return {
    eventId: `${docId}-${action}-${at}`,
    docId,
    action,
    title: `title-${docId}`,
    at,
    ...extra,
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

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

describe("快照探针与增量查询", () => {
  it("探针 SQL 只返回 count 与 maxUpdated，解析失败抛错", () => {
    const stmt = buildDocSnapshotProbeSql()
    expect(stmt).toContain("COUNT(*) AS count")
    expect(stmt).toContain("MAX(updated)")
    expect(stmt).toContain("type = 'd'")

    expect(parseDocSnapshotProbe([{ count: "12", maxUpdated: "20260101000000" }])).toEqual({
      count: 12,
      maxUpdated: "20260101000000",
    })
    expect(() => parseDocSnapshotProbe([])).toThrow(/没有返回/)
    expect(() => parseDocSnapshotProbe([{ count: -1 }])).toThrow(/非法/)
    expect(() => parseDocSnapshotProbe([{ count: "abc" }])).toThrow(/非法/)
  })

  it("探针被截断时抛错", async () => {
    await expect(fetchDocSnapshotProbe(async () => ({
      rows: [{ count: 1, maxUpdated: "" }],
      truncated: true,
    }))).rejects.toThrow(/截断/)
  })

  it("增量 SQL 显式 LIMIT、转义水位线，达到上限时标记 reachedLimit", async () => {
    const stmt = buildChangedDocsSql("a'b", 2)
    expect(stmt).toContain("updated > 'a''b'")
    expect(stmt).toContain("ORDER BY id LIMIT 2")

    const calls: string[] = []
    const fetched = await fetchChangedDocs(async (sql) => {
      calls.push(sql)
      return {
        rows: [item("a"), item("b")],
        truncated: false,
      }
    }, "a'b", 2)
    expect(calls[0]).toContain("LIMIT 2")
    expect(fetched.reachedLimit).toBe(true)
    expect(fetched.rows).toHaveLength(2)

    const truncated = await fetchChangedDocs(async () => ({
      rows: [item("a")],
      truncated: true,
    }), "20260101000000", 10)
    expect(truncated.reachedLimit).toBe(true)
  })

  it("增量结果只更新已有文档，未知 ID / 达到上限 / 坏行均退回全量", () => {
    const previous = snapshot([item("a"), item("b")])
    const merged = mergeChangedDocs(previous, [item("a", { content: "new", updated: "20260101000001" })], 10)
    expect(merged.fallback).toBe(false)
    expect(merged.snapshot.get("a")?.content).toBe("new")
    expect(merged.snapshot.get("b")?.content).toBe("title-b")
    // 不改动原快照
    expect(previous.get("a")?.content).toBe("title-a")

    expect(mergeChangedDocs(previous, [item("c")], 10).fallback).toBe(true)
    expect(mergeChangedDocs(previous, [item("a")], 1).fallback).toBe(true)
    expect(mergeChangedDocs(previous, [{ id: "" }], 10).fallback).toBe(true)
  })

  it("按快照求最大 updated 水位", () => {
    const current = snapshot([
      item("a", { updated: "20260101000000" }),
      item("b", { updated: "20260102000000" }),
      item("c", { updated: "20251231000000" }),
    ])
    expect(maxUpdatedOfSnapshot(current)).toBe("20260102000000")
    expect(maxUpdatedOfSnapshot(new Map())).toBe("")
  })

  it("轮询模式：强制/无基线/待删除/对账到期/数量变化/水位回退 → full；未变 → skip；仅水位前进 → incremental", () => {
    const previous = snapshot([
      item("a", { updated: "20260101000000" }),
      item("b", { updated: "20260101000001" }),
    ])
    const base = {
      forceFull: false,
      previous,
      probe: { count: 2, maxUpdated: "20260101000001" },
      pendingDeletions: 0,
      lastFullAt: 1000,
      now: 2000,
      reconcileIntervalMs: 300000,
    }

    expect(planDocSnapshotRefresh(base)).toBe("skip")
    expect(planDocSnapshotRefresh({ ...base, probe: { count: 2, maxUpdated: "20260101000002" } })).toBe("incremental")
    expect(planDocSnapshotRefresh({ ...base, forceFull: true })).toBe("full")
    expect(planDocSnapshotRefresh({ ...base, previous: null })).toBe("full")
    expect(planDocSnapshotRefresh({ ...base, pendingDeletions: 1 })).toBe("full")
    expect(planDocSnapshotRefresh({ ...base, now: 301000 })).toBe("full")
    expect(planDocSnapshotRefresh({ ...base, probe: { count: 3, maxUpdated: "20260101000001" } })).toBe("full")
    expect(planDocSnapshotRefresh({ ...base, probe: { count: 2, maxUpdated: "20251231000000" } })).toBe("full")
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
      hpath: "/title-created",
      at: 1234,
    })
    expect(byId.get("rename")).toEqual({
      docId: "rename",
      action: "renamed",
      title: "new",
      hpath: "/moved/new",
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
      hpath: "/edit",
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
      hpath: "/title-b",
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

describe("事件日志", () => {
  it("本地日期键按本地自然日", () => {
    expect(localDayKey(new Date(2026, 11, 16, 23, 59, 59).getTime())).toBe("2026-12-16")
    expect(localDayKey(new Date(2026, 0, 1, 0, 0, 0).getTime())).toBe("2026-01-01")
  })

  it("为事件分配唯一 eventId 并推进序号", () => {
    const assigned = assignActivityEventIds([
      activity("a", "created"),
      activity("b", "modified"),
    ], 4, 1234)
    expect(assigned.nextSeq).toBe(6)
    expect(assigned.records[0]?.eventId).toMatch(/^evt-/)
    expect(assigned.records[1]?.eventId).not.toBe(assigned.records[0]?.eventId)
  })

  it("合并日志按时间倒序，保留同文档不同动作，仅合并紧邻的同文档 modified", () => {
    const list = [record("a", "modified", 10), record("b", "created", 5)]
    const merged = mergeActivityLog(
      list,
      [record("a", "modified", 20), record("c", "renamed", 15)],
      50,
    )
    expect(merged.map(event => `${event.docId}:${event.action}:${event.at}`)).toEqual([
      "a:modified:20",
      "c:renamed:15",
      "a:modified:10",
      "b:created:5",
    ])

    const coalesced = mergeActivityLog(
      [record("a", "modified", 10), record("b", "created", 5)],
      [record("a", "modified", 20)],
      50,
    )
    expect(coalesced.map(event => `${event.docId}:${event.action}:${event.at}`)).toEqual([
      "a:modified:20",
      "b:created:5",
    ])

    const createdHead = mergeActivityLog(
      [record("a", "created", 5)],
      [record("a", "modified", 20)],
      50,
    )
    expect(createdHead.map(event => `${event.docId}:${event.action}:${event.at}`)).toEqual([
      "a:modified:20",
      "a:created:5",
    ])
  })

  it("合并日志按上限裁剪且事件 ID 去重", () => {
    const merged = mergeActivityLog(
      [record("a", "modified", 10)],
      [record("b", "created", 20), record("c", "created", 30)],
      2,
    )
    expect(merged).toHaveLength(2)
    expect(merged.map(event => event.docId)).toEqual(["c", "b"])

    const deduped = mergeActivityLog([], [record("b", "created", 20), record("b", "created", 20)], 50)
    expect(deduped).toHaveLength(1)
  })

  it("连续修改合并后保留新记录的稳定详情键，旧记录不再占位", () => {
    const merged = mergeActivityLog(
      [record("a", "modified", 10, { detailId: "stable-detail" })],
      [record("a", "modified", 20, { detailId: "stable-detail" })],
      50,
    )
    expect(merged).toHaveLength(1)
    expect(merged[0].at).toBe(20)
    expect(merged[0].detailId).toBe("stable-detail")
  })

  it("校验持久化日志：跨日/坏数据清空，过滤非法项并截断", () => {
    const today = "2026-12-16"
    expect(normalizeActivityLog(null, today)).toEqual({ day: today, events: [] })
    expect(normalizeActivityLog({ day: "2026-12-15", events: [record("a", "created", 1)] }, today))
      .toEqual({ day: today, events: [] })

    const normalized = normalizeActivityLog({
      day: today,
      events: [
        record("a", "created", 1),
        { nope: true },
        record("a", "created", 1),
        record("b", "modified", 2, { hpath: "/b" }),
      ],
    }, today, 2)
    expect(normalized.events).toHaveLength(2)
    expect(normalized.events[0]).toEqual({
      eventId: "b-modified-2",
      docId: "b",
      action: "modified",
      title: "title-b",
      hpath: "/b",
      at: 2,
    })
    expect(normalized.events[1]?.eventId).toBe("a-created-1")

    const limited = normalizeActivityLog({
      day: today,
      events: [
        record("old", "created", 1),
        record("middle", "modified", 2),
        record("newest", "created", 3),
      ],
    }, today, 2)
    expect(limited.events.map(event => event.docId)).toEqual(["newest", "middle"])
  })

  it("历史日志按日期倒序归一，合并重复日期并丢弃非法项", () => {
    expect(isActivityDayKey("2026-12-18")).toBe(true)
    expect(isActivityDayKey("2026-2-1")).toBe(false)
    const history = normalizeActivityHistory([
      { day: "2026-12-17", events: [record("a", "modified", 10)] },
      { day: "2026-12-18", events: [record("b", "created", 20), { nope: true }] },
      { day: "bad-day", events: [record("x", "created", 30)] },
      { day: "2026-12-17", events: [record("c", "created", 30)] },
      null,
    ])
    expect(history.map(item => item.day)).toEqual(["2026-12-18", "2026-12-17"])
    expect(history[1]?.events.map(event => event.docId)).toEqual(["c", "a"])

    const updated = upsertActivityHistoryDay(history, {
      day: "2026-12-17",
      events: [record("e", "created", 15)],
    })
    expect(updated.map(item => item.day)).toEqual(["2026-12-18", "2026-12-17"])
    expect(updated[1]?.events.map(event => event.docId)).toEqual(["c", "e", "a"])
    expect(history[1]?.events.map(event => event.docId)).toEqual(["c", "a"])
  })
})

describe("动态列表与 Toast 计数", () => {
  it("没有新事件时仍按时间倒序返回副本并裁剪", () => {
    const list = [record("a", "modified", 1), record("b", "modified", 2)]
    const merged = mergeActivityLog(list, [], 1)
    expect(merged).toEqual([list[1]])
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
