import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import * as api from "@/api"
import { Context } from "../cordis"
import ToolRuntime from "../tools"
import type { AgentRunContext } from "./runContext"
import { AgentWriteJournal } from "./writeJournal"
import * as writeTools from "./tools-write"

vi.mock("@/api", () => ({
  createSnapshot: vi.fn(),
  deleteBlock: vi.fn(),
  updateBlock: vi.fn(),
  appendBlock: vi.fn(),
  exportMdContent: vi.fn(),
  getBlockByID: vi.fn(),
  getBlockMarkdown: vi.fn(),
  sql: vi.fn(),
}))

const BLOCK_ID = "20240101120000-abc1234"
const DOC_ID = "20240101120000-doc0001"

function runContext(enabled: boolean): AgentRunContext {
  return {
    webSearch: false,
    searchConfig: null,
    write: {
      enabled,
      snapshot: "off",
    },
  }
}

function createJournal(): AgentWriteJournal {
  return new AgentWriteJournal({
    deleteBlock: async () => undefined,
    updateBlock: async () => undefined,
  })
}

async function createApp(enabled = true) {
  const app = new Context()
  await app.plugin(ToolRuntime)
  const journal = createJournal()
  await app.plugin(writeTools, {
    run: runContext(enabled),
    journal,
  })
  return {
    app,
    journal,
  }
}

beforeEach(() => {
  vi.mocked(api.updateBlock).mockReset()
  vi.mocked(api.appendBlock).mockReset()
  vi.mocked(api.getBlockByID).mockReset()
  vi.mocked(api.getBlockMarkdown).mockReset()
})

describe("思源写工具", () => {
  it("写入关闭时不注册任何写工具", async () => {
    const { app } = await createApp(false)
    expect(app.tools.list().map((tool) => tool.name)).toEqual([])
  })

  it("写入开启时注册 update_block / append_block", async () => {
    const { app } = await createApp(true)
    expect(app.tools.list().map((tool) => tool.name).sort())
      .toEqual(["append_block", "update_block"])
  })

  it("update_block 的 updated 不一致时拒绝写入", async () => {
    vi.mocked(api.getBlockByID).mockResolvedValueOnce({
      id: BLOCK_ID,
      root_id: DOC_ID,
      content: "段落",
      type: "p",
      updated: "20240101120500",
    } as any)

    const { app, journal } = await createApp()
    const result = await app.tools.execute({
      name: "update_block",
      args: {
        id: BLOCK_ID,
        markdown: "新内容",
        baseUpdated: "20240101120000",
      },
    })

    expect(result.isError).toBe(true)
    expect(result.content).toContain("已被修改")
    expect(api.updateBlock).not.toHaveBeenCalled()
    expect(journal.count).toBe(0)
  })

  it("update_block 成功时记录写入日志，结果不包含原文", async () => {
    vi.mocked(api.getBlockByID).mockResolvedValueOnce({
      id: BLOCK_ID,
      root_id: DOC_ID,
      content: "段落",
      type: "p",
      updated: "20240101120500",
    } as any)
    vi.mocked(api.getBlockMarkdown).mockResolvedValueOnce("旧内容")
    vi.mocked(api.updateBlock).mockResolvedValueOnce([])

    const { app, journal } = await createApp()
    const result = await app.tools.execute({
      name: "update_block",
      args: {
        id: BLOCK_ID,
        markdown: "新内容",
        baseUpdated: "20240101120500",
      },
    })

    expect(result.isError).toBeUndefined()
    expect(result.content).toContain("已更新块")
    expect(result.content).not.toContain("旧内容")
    expect(result.meta?.blockIds).toEqual([BLOCK_ID])
    expect(api.updateBlock).toHaveBeenCalledWith("markdown", "新内容", BLOCK_ID)
    expect(journal.count).toBe(1)
    expect(journal.list()[0]).toMatchObject({
      kind: "update",
      blockId: BLOCK_ID,
      before: "旧内容",
      after: "新内容",
    })
  })

  it("append_block 未返回新块 id 时标记结果未知", async () => {
    vi.mocked(api.appendBlock).mockResolvedValueOnce([])

    const { app, journal } = await createApp()
    const result = await app.tools.execute({
      name: "append_block",
      args: {
        parentId: BLOCK_ID,
        markdown: "追加内容",
      },
    })

    expect(result.isError).toBe(true)
    expect(result.state).toBe("unknown")
    expect(journal.count).toBe(0)
  })

  it("append_block 成功时记录插入块 id", async () => {
    vi.mocked(api.appendBlock).mockResolvedValueOnce([{
      doOperations: [{
        action: "insert",
        id: "20240101120600-new0001",
      }],
    }] as any)
    vi.mocked(api.getBlockByID).mockResolvedValueOnce({
      id: BLOCK_ID,
      root_id: DOC_ID,
      content: "文档",
      type: "d",
      updated: "20240101120500",
    } as any)

    const { app, journal } = await createApp()
    const result = await app.tools.execute({
      name: "append_block",
      args: {
        parentId: BLOCK_ID,
        markdown: "追加内容",
      },
    })

    expect(result.isError).toBeUndefined()
    expect(journal.list()[0]).toMatchObject({
      kind: "append",
      insertedBlockId: "20240101120600-new0001",
    })
  })

  it("取消后不再执行写入", async () => {
    const { app } = await createApp()
    const controller = new AbortController()
    controller.abort()
    const result = await app.tools.execute({
      name: "update_block",
      args: {
        id: BLOCK_ID,
        markdown: "新内容",
        baseUpdated: "20240101120500",
      },
      signal: controller.signal,
    })

    expect(result.state).toBe("skipped")
    expect(api.updateBlock).not.toHaveBeenCalled()
  })
})
