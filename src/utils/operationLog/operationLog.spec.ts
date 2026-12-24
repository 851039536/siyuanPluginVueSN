import { describe, expect, it } from "vitest"
import type {
  OperationLogEntry,
} from "./types"
import type { OperationLogFileSystem } from "./segmentStore"
import {
  NdjsonOperationLogStore,
} from "./segmentStore"
import { OperationLogService } from "./service"
import {
  buildOperationLogEntry,
  describeOperationError,
  redactSensitiveText,
} from "./sanitize"
import { queryOperationLog } from "./query"

class MemoryFs implements OperationLogFileSystem {
  files = new Map<string, string>()
  failAppend = false

  async mkdir(_path: string): Promise<void> {}

  async readDir(path: string): Promise<string[]> {
    const prefix = `${path}/`
    return [...this.files.keys()]
      .filter(key => key.startsWith(prefix))
      .map(key => key.slice(prefix.length))
  }

  async readText(path: string): Promise<string> {
    const value = this.files.get(path)
    if (value === undefined) throw new Error("ENOENT")
    return value
  }

  async appendText(path: string, text: string): Promise<void> {
    if (this.failAppend) throw new Error("disk full")
    this.files.set(path, (this.files.get(path) || "") + text)
  }

  async statSize(path: string): Promise<number | null> {
    const value = this.files.get(path)
    return value === undefined ? null : new TextEncoder().encode(value).length
  }

  async remove(path: string): Promise<void> {
    this.files.delete(path)
  }
}

function entry(id: string, overrides: Partial<OperationLogEntry> = {}): OperationLogEntry {
  return {
    v: 1,
    id,
    at: 1000,
    module: "resourceManager",
    action: "resource.delete",
    title: "删除资源",
    target: "cover.png",
    outcome: "success",
    trigger: "user",
    ...overrides,
  }
}

async function waitUntil(check: () => boolean, timeoutMs = 1500): Promise<void> {
  const started = Date.now()
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error("等待条件超时")
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

describe("operationLog query", () => {
  const entries = [
    entry("a", { at: 100, module: "resourceManager", outcome: "success" }),
    entry("b", { at: 200, module: "gitPush", outcome: "failed", error: "推送被拒绝", title: "推送项目", target: "demo" }),
    entry("c", { at: 200, module: "resourceManager", outcome: "partial", facts: [{ label: "失败", value: "2 项" }] }),
  ]

  it("按模块、结果、时间与关键词组合筛选", () => {
    const result = queryOperationLog(entries, {
      modules: ["resourceManager"],
      outcomes: ["partial"],
      from: 100,
      to: 300,
      keyword: "2 项",
    })
    expect(result.entries.map(item => item.id)).toEqual(["c"])
    expect(result.total).toBe(1)
  })

  it("模块计数不受模块筛选影响，但仍应用其他条件", () => {
    const withTwoFailures = [
      ...entries,
      entry("d", { at: 300, module: "resourceManager", outcome: "failed" }),
    ]
    const result = queryOperationLog(entries, {
      modules: ["resourceManager"],
      outcomes: ["failed"],
    })
    expect(result.entries).toEqual([])
    expect(result.moduleCounts).toEqual({ gitPush: 1 })
    const allFailed = queryOperationLog(withTwoFailures, { outcomes: ["failed"] })
    expect(allFailed.moduleCounts).toEqual({ gitPush: 1, resourceManager: 1 })
    const filtered = queryOperationLog(withTwoFailures, {
      modules: ["resourceManager"],
      outcomes: ["failed"],
    })
    expect(filtered.entries.map(item => item.id)).toEqual(["d"])
    expect(result.moduleCounts).toEqual({ gitPush: 1 })
  })

  it("时间倒序，同一时间后写入者在前", () => {
    const result = queryOperationLog(entries)
    expect(result.entries.map(item => item.id)).toEqual(["c", "b", "a"])
  })
})

describe("operationLog sanitize", () => {
  it("清理 URL 凭据、查询串以及常见令牌形态", () => {
    const text = redactSensitiveText("访问 https://user:secret@example.com/path?token=abc#x token=xyz")
    expect(text).not.toContain("secret")
    expect(text).not.toContain("abc")
    expect(text).not.toContain("xyz")
    expect(text).toContain("https://example.com/path")
  })

  it("去掉控制字符、丢弃敏感标签事实并限制字段长度", () => {
    const built = buildOperationLogEntry({
      module: "gitPush",
      action: "git.push",
      title: `推送\n\t${"长".repeat(200)}`,
      target: " demo ",
      facts: [
        { label: "密码", value: "should-not-store" },
        { label: "项目数", value: "3" },
      ],
    }, {
      id: "id",
      at: 100,
      outcome: "success",
    })
    expect(built.title).not.toContain("\n")
    expect(built.title.length).toBeLessThanOrEqual(120)
    expect(built.target).toBe("demo")
    expect(built.facts).toEqual([{ label: "项目数", value: "3" }])
  })

  it("未知异常只保留清洗后的单行摘要", () => {
    const message = describeOperationError(new Error("第一行\nToken: abcdef"))
    expect(message).toBe("Error: 第一行")
  })
})

describe("operationLog segment store", () => {
  it("切段并按段数清理，旧的 segment 被报告给服务", async () => {
    const fs = new MemoryFs()
    let now = 1000
    const store = new NdjsonOperationLogStore(fs, "/log", {
      limits: { maxSegmentBytes: 350, maxTotalBytes: 600, maxSegments: 2, maxAgeMs: 999999 },
      now: () => now,
      token: () => "abc",
    })
    await store.load()
    const removed: string[] = []
    for (let i = 0; i < 5; i += 1) {
      now += 10
      const result = await store.append({ ...entry(`id-${i}`), at: now, facts: [{ label: "序号", value: `${i}-${"x".repeat(30)}` }] })
      removed.push(...result.removed)
    }
    expect(fs.files.size).toBeLessThanOrEqual(2)
    expect(removed.length).toBeGreaterThan(0)
    const loaded = await store.load()
    const ids = loaded.segments.flatMap(segment => segment.entries.map(item => item.id))
    expect(ids[ids.length - 1]).toBe("id-4")
  })

  it("读取时跳过损坏行，末尾无换行时下次写入先补换行", async () => {
    const fs = new MemoryFs()
    const path = "/log/segment-1000-a.ndjson"
    fs.files.set(path, `${JSON.stringify(entry("old"))}\n{broken\n`)
    const store = new NdjsonOperationLogStore(fs, "/log", { now: () => 2000, token: () => "b" })
    const loaded = await store.load()
    expect(loaded.corruptLines).toBe(1)
    expect(loaded.segments.flatMap(segment => segment.entries).map(item => item.id)).toEqual(["old"])
    await store.append(entry("new"))
    expect(fs.files.get(path)).toContain("{broken\n")
    const reloaded = await new NdjsonOperationLogStore(fs, "/log", { now: () => 2000 }).load()
    expect(reloaded.corruptLines).toBe(1)
    expect(reloaded.segments.flatMap(segment => segment.entries).map(item => item.id)).toEqual(["old", "new"])
  })
})

describe("operationLog service", () => {
  it("记录立即进入查询源，随后成功落盘", async () => {
    const fs = new MemoryFs()
    const store = new NdjsonOperationLogStore(fs, "/log", { now: () => 1000 })
    const service = new OperationLogService({
      enabled: true,
      loadStore: async () => store,
      now: () => 1234,
      makeId: () => "entry-1",
    })
    service.record({ module: "quickNote", action: "quickNote.save", title: "保存速记", outcome: "success", target: "速记" })
    expect((await service.query()).entries.map(item => item.id)).toEqual(["entry-1"])
    await waitUntil(() => service.getHealth().unsaved === 0 && fs.files.size === 1)
    expect(service.getHealth().state).toBe("ready")
    expect([...fs.files.values()].join("")).toContain("\"title\":\"保存速记\"")
    service.destroy()
  })

  it("功能关闭时不记录也不使用存储", async () => {
    let loads = 0
    const service = new OperationLogService({
      enabled: false,
      loadStore: async () => {
        loads += 1
        return new NdjsonOperationLogStore(new MemoryFs(), "/log")
      },
    })
    service.record({ module: "quickNote", action: "quickNote.save", title: "保存", outcome: "success" })
    expect(loads).toBe(0)
    expect((await service.query()).total).toBe(0)
    expect(service.getHealth().state).toBe("disabled")
  })

  it("写盘失败保留记录与未保存状态，恢复后重试成功", async () => {
    const fs = new MemoryFs()
    fs.failAppend = true
    const store = new NdjsonOperationLogStore(fs, "/log", { now: () => 1000 })
    const service = new OperationLogService({
      enabled: true,
      loadStore: async () => store,
      retryBaseMs: 10,
    })
    service.record({ module: "quickNote", action: "quickNote.save", title: "保存", outcome: "failed", error: new Error("boom") })
    await waitUntil(() => service.getHealth().unsaved === 1 && service.getHealth().storageError !== null)
    expect((await service.query()).total).toBe(1)
    fs.failAppend = false
    await waitUntil(() => service.getHealth().unsaved === 0, 3000)
    expect(service.getHealth().storageError).toBeNull()
    expect(fs.files.size).toBe(1)
    service.destroy()
  })

  it("清空会删除旧记录、保留清理动作，且清理过程中的新记录不丢", async () => {
    const fs = new MemoryFs()
    const store = new NdjsonOperationLogStore(fs, "/log", { now: () => 1000 })
    const service = new OperationLogService({ enabled: true, loadStore: async () => store })
    service.record({ module: "quickNote", action: "quickNote.save", title: "旧记录", outcome: "success" })
    await waitUntil(() => service.getHealth().unsaved === 0 && fs.files.size === 1)
    const clearing = service.clear({
      module: "operationLog",
      action: "log.clear",
      title: "清空日志",
      facts: [{ label: "已删除", value: "1 条" }],
    })
    service.record({ module: "quickNote", action: "quickNote.save", title: "清理期间新记录", outcome: "success" })
    const result = await clearing
    expect(result.ok).toBe(true)
    await waitUntil(() => service.getHealth().unsaved === 0, 2000)
    const titles = (await service.query()).entries.map(item => item.title)
    expect(titles).toContain("清空日志")
    expect(titles).toContain("清理期间新记录")
    expect(titles).not.toContain("旧记录")
    const reloaded = await new NdjsonOperationLogStore(fs, "/log", { now: () => 1000 }).load()
    const diskTitles = reloaded.segments.flatMap(segment => segment.entries).map(item => item.title)
    expect(diskTitles).not.toContain("旧记录")
    expect(diskTitles).toContain("清理期间新记录")
    service.destroy()
  })
})
