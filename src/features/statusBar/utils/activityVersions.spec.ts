import type {
  ActivityChangeDetail,
  ActivityTextVersion,
  StatusBarActivityVersionStore,
} from "../types"
import { describe, expect, it } from "vitest"
import { stripKramdownIal } from "./activityContent"
import { extractMarkdownFromHistory } from "./activityHistory"
import {
  carryForwardActivityDetail,
  createPendingActivityDetail,
  deriveActivityDetailState,
  emptyActivityVersionStore,
  findObservedActivityBefore,
  fitActivityVersionText,
  makeActivityTextVersion,
  normalizeActivityVersionHistory,
  normalizeActivityVersionStore,
  pruneActivityVersionStore,
  upsertActivityDetail,
  upsertActivityVersion,
  upsertActivityVersionHistoryDay,
  utf8ByteLength,
} from "./activityVersions"

function version(id: string, text: string, capturedAt: number, revision = "r1"): ActivityTextVersion {
  return {
    id,
    docId: "doc",
    text,
    capturedAt,
    source: "observed",
    complete: true,
    revision,
  }
}

function detail(id: string, before: string, after: string, at: number): ActivityChangeDetail {
  return {
    detailId: id,
    day: "2026-12-18",
    docId: "doc",
    action: "modified",
    state: "ready",
    before: { kind: "version", versionId: before },
    after: { kind: "version", versionId: after },
    windowFrom: at,
  }
}

describe("正文版本裁剪", () => {
  it("按 UTF-8 字节保留完整前缀，不拆中文字符或 emoji", () => {
    expect(fitActivityVersionText("ab中文😀", 4)).toEqual({ text: "ab", complete: false })
    expect(fitActivityVersionText("中😀", 4)).toEqual({ text: "中", complete: false })
    expect(fitActivityVersionText("中文", 6)).toEqual({ text: "中文", complete: true })
    expect(fitActivityVersionText("abc", 0)).toEqual({ text: "", complete: false })
  })

  it("utf8ByteLength 与实际编码一致", () => {
    expect(utf8ByteLength("中a😀")).toBe(3 + 1 + 4)
  })
})

describe("空文档与缺失正文", () => {
  it("新建后的空正文是空，不是缺失", () => {
    expect(deriveActivityDetailState({
      action: "modified",
      before: { kind: "version", versionId: "v1" },
      after: { kind: "version", versionId: "v2" },
    })).toBe("ready")
    const blank = makeActivityTextVersion({ docId: "doc", text: "", capturedAt: 1, source: "observed" })
    expect(blank.text).toBe("")
    expect(blank.complete).toBe(true)
  })

  it("新建必须有 after，删除必须有 before，修改只有一边是部分结果", () => {
    expect(deriveActivityDetailState({
      action: "created",
      before: { kind: "empty" },
      after: { kind: "version", versionId: "v" },
    })).toBe("ready")
    expect(deriveActivityDetailState({
      action: "created",
      before: { kind: "empty" },
      after: { kind: "missing", reason: "fetch-failed" },
    })).toBe("unavailable")
    expect(deriveActivityDetailState({
      action: "deleted",
      before: { kind: "version", versionId: "v" },
      after: { kind: "empty" },
    })).toBe("ready")
    expect(deriveActivityDetailState({
      action: "modified",
      before: { kind: "missing", reason: "history-unavailable" },
      after: { kind: "version", versionId: "v" },
    })).toBe("partial")
  })

  it("重载时引用了损坏正文的详情降级，不变成空白文档", () => {
    const raw: StatusBarActivityVersionStore = {
      day: "2026-12-18",
      versions: [],
      details: [{
        detailId: "d",
        day: "2026-12-18",
        docId: "doc",
        action: "modified",
        state: "ready",
        before: { kind: "version", versionId: "gone" },
        after: { kind: "empty" },
      }],
    }
    const normalized = normalizeActivityVersionStore(raw, "2026-12-18")
    expect(normalized.details[0].before).toEqual({ kind: "missing", reason: "expired" })
    expect(normalized.details[0].state).toBe("unavailable")
  })

  it("重载时卡住的 pending 变为可重试的明确失败", () => {
    const pending = createPendingActivityDetail({
      detailId: "d",
      day: "2026-12-18",
      docId: "doc",
      action: "modified",
    })
    const normalized = normalizeActivityVersionStore({
      day: "2026-12-18",
      versions: [],
      details: [pending],
    }, "2026-12-18")
    expect(normalized.details[0].state).toBe("unavailable")
    expect(normalized.details[0].before.reason).toBe("fetch-failed")
  })

  it("其他日期的正文与详情不恢复", () => {
    const store = emptyActivityVersionStore("2026-12-18")
    expect(normalizeActivityVersionStore(store, "2026-12-19").details).toEqual([])
  })

  it("历史正文归档按日期倒序归一，空日与坏项被丢弃", () => {
    const day17: StatusBarActivityVersionStore = {
      day: "2026-12-17",
      versions: [
        version("v1", "old", 10, "r1"),
        version("v2", "new", 20, "r2"),
      ],
      details: [{ ...detail("d1", "v1", "v2", 10), day: "2026-12-17" }],
    }
    const day18: StatusBarActivityVersionStore = {
      day: "2026-12-18",
      versions: [
        version("v3", "old", 30, "r3"),
        version("v4", "new", 40, "r4"),
      ],
      details: [{ ...detail("d2", "v3", "v4", 30), day: "2026-12-18" }],
    }
    const history = normalizeActivityVersionHistory([
      day17,
      { day: "bad-day", versions: [], details: [] },
      { day: "2026-12-16", versions: [], details: [] },
      day18,
    ])
    expect(history.map(item => item.day)).toEqual(["2026-12-18", "2026-12-17"])
    expect(history[1]?.details[0]?.detailId).toBe("d1")

    const updated = upsertActivityVersionHistoryDay(history, {
      ...day17,
      details: [{ ...detail("d3", "v1", "v2", 50), day: "2026-12-17" }],
    })
    expect(updated.map(item => item.day)).toEqual(["2026-12-18", "2026-12-17"])
    expect(updated[1]?.details[0]?.detailId).toBe("d3")
  })
})

describe("版本关联与连续修改", () => {
  it("只按同一文档、同一 updated 匹配旧版本", () => {
    const store = upsertActivityVersion(emptyActivityVersionStore("2026-12-18"), version("v1", "old", 10, "r1"))
    expect(findObservedActivityBefore(store, "doc", "r1")?.text).toBe("old")
    expect(findObservedActivityBefore(store, "doc", "r2")).toBeUndefined()
    expect(findObservedActivityBefore({ ...store, versions: [{ ...store.versions[0], docId: "other" }] }, "doc", "r1")).toBeUndefined()
  })

  it("连续修改沿用最早基线与详情键", () => {
    const first: ActivityChangeDetail = {
      ...detail("stable", "v1", "v2", 10),
      detailId: "stable",
    }
    const next = createPendingActivityDetail({
      detailId: "stable",
      day: "2026-12-18",
      docId: "doc",
      action: "modified",
      beforeRevision: "r2",
    })
    const carried = carryForwardActivityDetail(first, next)
    expect(carried.before).toEqual({ kind: "version", versionId: "v1" })
    expect(carried.windowFrom).toBe(10)
    expect(carried.after).toEqual({ kind: "missing", reason: "pending" })
  })
})

describe("正文容量清理", () => {
  it("超出总量先清最旧条目，保留新条目和活动元数据", () => {
    let store = emptyActivityVersionStore("2026-12-18")
    store = upsertActivityVersion(store, version("old", "12345678", 10))
    store = upsertActivityVersion(store, version("new", "abcdefgh", 20))
    store = upsertActivityDetail(store, detail("old-detail", "old", "old", 10))
    store = upsertActivityDetail(store, detail("new-detail", "new", "new", 20))
    const pruned = pruneActivityVersionStore(store, 8, "new-detail")
    expect(pruned.details.find(item => item.detailId === "old-detail")?.state).toBe("expired")
    expect(pruned.details.find(item => item.detailId === "new-detail")?.state).toBe("ready")
    expect(pruned.versions.map(item => item.id)).toEqual(["new"])
  })

  it("同一正文被旧新条目引用时不会因旧的仍需要它而被误删", () => {
    let store = emptyActivityVersionStore("2026-12-18")
    store = upsertActivityVersion(store, version("shared", "x", 10))
    store = upsertActivityVersion(store, version("new", "y", 20))
    store = upsertActivityVersion(store, version("extra", "z", 10))
    store = upsertActivityDetail(store, detail("old", "shared", "extra", 10))
    store = upsertActivityDetail(store, detail("new", "shared", "new", 20))
    const pruned = pruneActivityVersionStore(store, 2, "new")
    expect(pruned.details.find(item => item.detailId === "old")?.state).toBe("expired")
    expect(pruned.details.find(item => item.detailId === "new")?.state).toBe("ready")
    expect(pruned.versions.map(item => item.id).sort()).toEqual(["new", "shared"])
  })

  it("没有详情引用的残留版本不会占用保留额度", () => {
    let store = emptyActivityVersionStore("2026-12-18")
    store = upsertActivityVersion(store, version("orphan", "never referenced", 10))
    store = upsertActivityVersion(store, version("kept", "ok", 20))
    store = upsertActivityDetail(store, detail("current", "kept", "kept", 20))
    const pruned = pruneActivityVersionStore(store, 2, "current")
    expect(pruned.versions.map(item => item.id)).toEqual(["kept"])
    expect(pruned.details[0].state).toBe("ready")
  })
})

describe("正文格式", () => {
  it("只移除 Kramdown 的自动 IAL，不改用户 Markdown", () => {
    const kramdown = "**粗体** 和 `代码`\n{: id=\"20260101-abc\" updated=\"20260101120000\"}\n\n第二段"
    expect(stripKramdownIal(kramdown)).toBe("**粗体** 和 `代码`\n\n第二段")
  })

  it("历史内容只接受 Markdown，不把 .sy/DOM JSON 当正文", () => {
    expect(extractMarkdownFromHistory({ content: "# 标题\n正文" })).toBe("# 标题\n正文")
    expect(extractMarkdownFromHistory({ content: "{\"ID\":\"doc\"}" })).toBeNull()
    expect(extractMarkdownFromHistory({ content: [{ Data: "x" }] })).toBeNull()
    expect(extractMarkdownFromHistory(null)).toBeNull()
  })
})
