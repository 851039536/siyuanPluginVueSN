import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"

const { fetchSyncPost } = vi.hoisted(() => ({
  fetchSyncPost: vi.fn(),
}))

vi.mock("siyuan", () => ({ fetchSyncPost }))

import {
  sql,
  sqlOrThrow,
  sqlWithMeta,
} from "./api"

const TRUNCATED = {
  code: 0,
  msg: "",
  data: [{ id: "a" }],
  limit: 64,
  truncated: true,
}

const COMPLETE = {
  code: 0,
  msg: "",
  data: [{ id: "a" }, { id: "b" }],
  limit: 0,
  truncated: false,
}

describe("SQL 截断元数据处理", () => {
  let warn: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    fetchSyncPost.mockReset()
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("sqlWithMeta 保留 limit / truncated", async () => {
    fetchSyncPost.mockResolvedValueOnce(TRUNCATED)
    await expect(sqlWithMeta("SELECT id FROM blocks")).resolves.toEqual({
      rows: [{ id: "a" }],
      limit: 64,
      truncated: true,
    })
    expect(fetchSyncPost).toHaveBeenCalledWith("/api/query/sql", { stmt: "SELECT id FROM blocks" })
  })

  it("sqlOrThrow 遇到截断抛错，完整结果正常返回", async () => {
    fetchSyncPost.mockResolvedValueOnce(TRUNCATED)
    await expect(sqlOrThrow("SELECT id FROM blocks")).rejects.toThrow(/truncated/i)

    fetchSyncPost.mockResolvedValueOnce(COMPLETE)
    await expect(sqlOrThrow("SELECT id FROM blocks LIMIT 100")).resolves.toEqual([{ id: "a" }, { id: "b" }])
    expect(warn).not.toHaveBeenCalled()
  })

  it("sql() 遇到截断告警并返回已有行，不静默丢行", async () => {
    fetchSyncPost.mockResolvedValueOnce(TRUNCATED)
    await expect(sql("SELECT id FROM blocks")).resolves.toEqual([{ id: "a" }])
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toMatch(/截断/)
  })

  it("sql() 遇到接口错误返回 null", async () => {
    fetchSyncPost.mockResolvedValueOnce({ code: -1, msg: "bad sql", data: null })
    await expect(sql("SELECT bad")).resolves.toBeNull()
    expect(warn).not.toHaveBeenCalled()
  })

  it("sqlOrThrow 遇到接口错误抛出内核 msg", async () => {
    fetchSyncPost.mockRejectedValueOnce(new Error("network down"))
    await expect(sqlOrThrow("SELECT 1")).rejects.toThrow(/network down/)
  })
})
