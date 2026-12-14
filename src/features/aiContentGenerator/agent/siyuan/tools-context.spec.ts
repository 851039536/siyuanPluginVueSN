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
import * as contextTools from "./tools-context"

vi.mock("@/api", () => ({
  sql: vi.fn(),
  getBlockByID: vi.fn(),
  getHPathByID: vi.fn(),
  getNotebookConf: vi.fn(),
  getBacklink: vi.fn(),
  mergeBacklinkDocs: vi.fn((res: any, limit?: number) => (res?.docs ?? []).slice(0, limit)),
  getBlockAttrs: vi.fn(),
  forwardProxy: vi.fn(),
  exportMdContent: vi.fn(),
  getBlockMarkdown: vi.fn(),
}))

const DOC_ID = "20240101120000-doc0001"
const BLOCK_ID = "20240101120000-abc1234"

function runContext(overrides: Partial<AgentRunContext> = {}): AgentRunContext {
  return {
    target: {
      id: DOC_ID,
      title: "测试文档",
      isBlock: false,
    },
    webSearch: false,
    searchConfig: null,
    ...overrides,
  }
}

async function createApp(run: AgentRunContext = runContext()) {
  const app = new Context()
  await app.plugin(ToolRuntime)
  await app.plugin(contextTools, run)
  return app
}

beforeEach(() => {
  for (const fn of [
    api.sql,
    api.getBlockByID,
    api.getHPathByID,
    api.getNotebookConf,
    api.getBacklink,
    api.getBlockAttrs,
    api.forwardProxy,
  ]) {
    vi.mocked(fn).mockReset()
  }
  vi.mocked(api.mergeBacklinkDocs).mockReset()
  vi.mocked(api.mergeBacklinkDocs).mockImplementation((res: any, limit?: number) => (res?.docs ?? []).slice(0, limit))
})

describe("思源上下文/检索工具", () => {
  it("默认注册 5 个只读工具，联网开关打开才注册 web_fetch", async () => {
    const plain = await createApp()
    expect(plain.tools.list().map((tool) => tool.name).sort()).toEqual([
      "get_backlinks",
      "get_block_attrs",
      "get_document_outline",
      "search_blocks",
      "siyuan_context",
    ])

    const online = await createApp(runContext({ webSearch: true }))
    expect(online.tools.list().map((tool) => tool.name)).toContain("web_fetch")
  })

  it("siyuan_context 返回定位信息，不含正文", async () => {
    vi.mocked(api.getBlockByID).mockResolvedValueOnce({
      id: DOC_ID,
      root_id: DOC_ID,
      box: "box-1",
      type: "d",
      content: "测试文档",
      updated: "20240101120500",
    } as any)
    vi.mocked(api.getHPathByID).mockResolvedValueOnce("/笔记本/测试文档")
    vi.mocked(api.getNotebookConf).mockResolvedValueOnce({ name: "笔记本A" } as any)

    const app = await createApp()
    const result = await app.tools.execute({
      name: "siyuan_context",
      args: {},
    })

    const payload = JSON.parse(result.content)
    expect(payload).toMatchObject({
      docId: DOC_ID,
      blockId: DOC_ID,
      docTitle: "测试文档",
      hpath: "/笔记本/测试文档",
      notebookName: "笔记本A",
    })
    expect(payload.markdown).toBeUndefined()
  })

  it("get_document_outline 按层级输出标题与块 id", async () => {
    vi.mocked(api.sql).mockResolvedValueOnce([
      {
        id: "20240101120000-h10001",
        content: "第一章",
        subtype: "h1",
      },
      {
        id: "20240101120000-h20001",
        content: "1.1 小节",
        subtype: "h2",
      },
    ])

    const app = await createApp()
    const result = await app.tools.execute({
      name: "get_document_outline",
      args: { id: DOC_ID },
    })

    expect(result.content).toContain("第一章 | 20240101120000-h10001")
    expect(result.content).toContain("  1.1 小节 | 20240101120000-h20001")
  })

  it("search_blocks 转义 SQL 字面量并返回引用 id", async () => {
    vi.mocked(api.sql).mockResolvedValueOnce([
      {
        id: BLOCK_ID,
        root_id: DOC_ID,
        type: "p",
        content: "包含 a'b 的段落",
      },
    ])

    const app = await createApp()
    const result = await app.tools.execute({
      name: "search_blocks",
      args: { query: "a'b" },
    })

    const sqlText = vi.mocked(api.sql).mock.calls[0][0]
    expect(sqlText).toContain("a''b")
    expect(result.content).toContain(`${BLOCK_ID} | doc=${DOC_ID}`)
  })

  it("get_backlinks 返回文档名/hpath/id", async () => {
    vi.mocked(api.getBacklink).mockResolvedValueOnce({
      docs: [
        {
          id: "20240101120000-ref0001",
          name: "引用文档",
          hPath: "/引用文档",
        },
      ],
    } as any)

    const app = await createApp()
    const result = await app.tools.execute({
      name: "get_backlinks",
      args: {},
    })

    expect(result.content).toContain("引用文档 | /引用文档 | 20240101120000-ref0001")
  })

  it("get_block_attrs 过滤凭据类敏感键", async () => {
    vi.mocked(api.getBlockAttrs).mockResolvedValueOnce({
      "custom-status": "doing",
      "custom-api-key": "secret",
      "password": "x",
    })

    const app = await createApp()
    const result = await app.tools.execute({
      name: "get_block_attrs",
      args: { id: BLOCK_ID },
    })

    const payload = JSON.parse(result.content)
    expect(payload).toEqual({ "custom-status": "doing" })
  })

  it("web_fetch 抓取公网页面并转成纯文本", async () => {
    vi.mocked(api.forwardProxy).mockResolvedValueOnce({
      status: 200,
      contentType: "text/html",
      body: "<h1>标题</h1><p>正文</p><script>alert(1)</script>",
      url: "https://example.com/",
      elapsed: 10,
      headers: {},
    } as any)

    const app = await createApp(runContext({ webSearch: true }))
    const result = await app.tools.execute({
      name: "web_fetch",
      args: { url: "https://example.com/" },
    })

    expect(result.content).toContain("标题")
    expect(result.content).toContain("正文")
    expect(result.content).not.toContain("alert")
    expect(api.forwardProxy).toHaveBeenCalledTimes(1)
  })

  it("web_fetch 拒绝本机/内网地址且不发请求", async () => {
    const app = await createApp(runContext({ webSearch: true }))
    const result = await app.tools.execute({
      name: "web_fetch",
      args: { url: "http://127.0.0.1:6806/api/system/version" },
    })

    expect(result.content).toContain("不允许抓取本机/内网地址")
    expect(api.forwardProxy).not.toHaveBeenCalled()
  })
})
