import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import * as api from "@/api"
import { Context } from "../cordis"
import ToolRuntime from "../tools"
import * as siyuanTools from "./tools"
import type { AgentRunContext } from "./runContext"
import { AGENT_DOC_MAX_CHARS } from "../../types"

vi.mock("@/api", () => ({
  sql: vi.fn(),
  exportMdContent: vi.fn(),
  getBlockByID: vi.fn(),
  getBlockMarkdown: vi.fn(),
}))

const RUN: AgentRunContext = {
  target: {
    id: "doc-1",
    title: "测试文档",
    isBlock: false,
    content: "# 标题\n\n正文内容",
  },
  webSearch: false,
  searchConfig: null,
}

async function createApp(config: AgentRunContext = RUN) {
  const app = new Context()
  await app.plugin(ToolRuntime)
  await app.plugin(siyuanTools, config)
  return app
}

beforeEach(() => {
  vi.mocked(api.sql).mockReset()
  vi.mocked(api.exportMdContent).mockReset()
  vi.mocked(api.getBlockByID).mockReset()
  vi.mocked(api.getBlockMarkdown).mockReset()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("思源只读工具", () => {
  it("默认只注册只读工具，联网关闭时不注册 web_search", async () => {
    const app = await createApp()
    const names = app.tools.list().map((tool) => tool.name)

    expect(names.sort()).toEqual([
      "get_current_document",
      "get_time",
      "list_blocks",
      "read_block",
      "read_document",
      "search_documents",
    ])
  })

  it("get_current_document 优先读取思源最新正文", async () => {
    vi.mocked(api.exportMdContent).mockResolvedValueOnce({ content: "最新正文" } as any)
    const app = await createApp()
    const result = await app.tools.execute({
      name: "get_current_document",
      args: {},
    })

    expect(result.isError).toBeUndefined()
    expect(result.content).toContain("# 测试文档")
    expect(result.content).toContain("最新正文")
    expect(result.content).not.toContain("正文内容")
  })

  it("get_current_document 在 API 失败时回退面板快照", async () => {
    vi.mocked(api.exportMdContent).mockRejectedValueOnce(new Error("kernel busy"))
    const app = await createApp()
    const result = await app.tools.execute({
      name: "get_current_document",
      args: {},
    })

    expect(result.isError).toBeUndefined()
    expect(result.content).toContain("# 测试文档")
    expect(result.content).toContain("正文内容")
  })

  it("未选择目标文档时返回明确提示", async () => {
    const app = await createApp({
      webSearch: false,
      searchConfig: null,
    })
    const result = await app.tools.execute({
      name: "get_current_document",
      args: {},
    })

    expect(result.content).toContain("没有选中的目标文档")
  })

  it("超长正文按上限截断并标记", async () => {
    const longContent = "a".repeat(AGENT_DOC_MAX_CHARS + 1000)
    vi.mocked(api.exportMdContent).mockResolvedValueOnce({ content: longContent } as any)
    const app = await createApp({
      ...RUN,
      target: {
        ...RUN.target!,
        content: longContent,
      },
    })
    const result = await app.tools.execute({
      name: "get_current_document",
      args: {},
    })

    expect(result.content).toContain("已截断")
    expect(result.content.length).toBeLessThan(AGENT_DOC_MAX_CHARS + 200)
  })

  it("search_documents 对单引号做 SQL 字面量转义", async () => {
    vi.mocked(api.sql).mockResolvedValueOnce([{
      id: "doc-1",
      content: "命中",
      hpath: "/命中",
    }])
    const app = await createApp()

    const result = await app.tools.execute({
      name: "search_documents",
      args: { query: "it's" },
    })

    const statement = String(vi.mocked(api.sql).mock.calls[0]?.[0] ?? "")
    expect(statement).toContain("it''s")
    expect(result.content).toContain("命中")
    expect(result.content).toContain("id=doc-1")
  })

  it("search_documents 在 hpath 查询失败时降级为基础列", async () => {
    vi.mocked(api.sql)
      .mockRejectedValueOnce(new Error("no such column: hpath"))
      .mockResolvedValueOnce([{
        id: "doc-1",
        content: "降级命中",
      }])
    const app = await createApp()

    const result = await app.tools.execute({
      name: "search_documents",
      args: { query: "降级" },
    })

    expect(vi.mocked(api.sql)).toHaveBeenCalledTimes(2)
    expect(result.content).toContain("降级命中")
  })

  it("search_documents 无结果时返回提示", async () => {
    vi.mocked(api.sql).mockResolvedValueOnce([])
    const app = await createApp()

    const result = await app.tools.execute({
      name: "search_documents",
      args: { query: "不存在" },
    })
    expect(result.content).toContain("没有找到")
  })

  it("read_document 走思源 API 并带标题", async () => {
    vi.mocked(api.getBlockByID).mockResolvedValueOnce({ content: "外部文档" } as any)
    vi.mocked(api.exportMdContent).mockResolvedValueOnce({ content: "---\nx: 1\n---\n\n正文" } as any)
    const app = await createApp()

    const result = await app.tools.execute({
      name: "read_document",
      args: { id: "20240101120000-abc1234" },
    })

    expect(result.content).toContain("# 外部文档")
    expect(result.content).toContain("正文")
    expect(result.content).not.toContain("x: 1")
  })

  it("read_document 拒绝非法 id（api.getBlockByID 内部拼 SQL）", async () => {
    const app = await createApp()
    const result = await app.tools.execute({
      name: "read_document",
      args: { id: "x' OR 1=1 --" },
    })

    expect(result.content).toContain("无效的文档 id")
    expect(api.getBlockByID).not.toHaveBeenCalled()
  })

  it("read_document 缺少 id 时直接返回提示", async () => {
    const app = await createApp()
    const result = await app.tools.execute({
      name: "read_document",
      args: {},
    })
    expect(result.content).toContain("缺少参数 id")
  })

  it("未注册工具返回明确错误（确认门不再维护只读白名单）", async () => {
    const app = await createApp()
    const result = await app.tools.execute({
      name: "delete_block",
      args: { id: "x" },
    })

    expect(result.isError).toBe(true)
    expect(result.content).toContain("没有这个工具")
  })

  it("read_block 返回 markdown 与 updated（写工具的前置读取凭证）", async () => {
    vi.mocked(api.getBlockByID).mockResolvedValueOnce({
      id: "20240101120000-abc1234",
      root_id: "20240101120000-doc0001",
      content: "段落",
      type: "p",
      updated: "20240101120500",
    } as any)
    vi.mocked(api.getBlockMarkdown).mockResolvedValueOnce("段落内容")

    const app = await createApp()
    const result = await app.tools.execute({
      name: "read_block",
      args: { id: "20240101120000-abc1234" },
    })

    expect(result.isError).toBeUndefined()
    const payload = JSON.parse(result.content)
    expect(payload).toMatchObject({
      id: "20240101120000-abc1234",
      updated: "20240101120500",
      markdown: "段落内容",
    })
  })

  it("list_blocks 返回块 id、类型与内容摘要", async () => {
    vi.mocked(api.sql).mockResolvedValueOnce([
      {
        id: "20240101120000-abc1234",
        type: "p",
        content: "第一段内容",
      },
      {
        id: "20240101120000-h000001",
        type: "h",
        content: "小标题",
      },
    ])

    const app = await createApp()
    const result = await app.tools.execute({
      name: "list_blocks",
      args: { id: "20240101120000-doc0001" },
    })

    expect(result.isError).toBeUndefined()
    expect(result.content).toContain("20240101120000-abc1234 | p | 第一段内容")
    expect(result.content).toContain("20240101120000-h000001 | h | 小标题")
    expect(vi.mocked(api.sql).mock.calls[0][0]).toContain("root_id = '20240101120000-doc0001'")
  })

  it("联网开关 + Key 均具备时才注册 web_search", async () => {
    const app = await createApp({
      ...RUN,
      webSearch: true,
      searchConfig: {
        searchProvider: "deepseek",
        deepseekApiKey: "sk-test",
      },
    })

    expect(app.tools.list().map((tool) => tool.name)).toContain("web_search")
  })
})

describe("truncateToolResult / escapeSqlLike", () => {
  it("未超限原样返回", () => {
    expect(siyuanTools.truncateToolResult("abc", 10)).toBe("abc")
  })

  it("超限截断并附原长", () => {
    const result = siyuanTools.truncateToolResult("abcdef", 3)
    expect(result).toContain("abc")
    expect(result).toContain("已截断")
    expect(result).toContain("原长 6")
  })

  it("转义反斜杠、单引号与控制字符", () => {
    expect(siyuanTools.escapeSqlLike("a\\b'c\nd\t")).toBe("a\\\\b''c d ")
  })
})
