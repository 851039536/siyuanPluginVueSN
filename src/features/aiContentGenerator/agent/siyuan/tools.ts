// 思源只读工具插件（首版只注册读操作；pre-execute 白名单是写工具上线前的最后一道闸）
// 工具通过 config 拿到本轮目标文档与搜索配置，不依赖全局单例

import type { SearchApiConfig } from "@/types/ai"
import * as api from "@/api"
import { stripFrontmatter } from "@/utils/stringUtils"
import { formatSearchResults, searchWeb } from "@/utils/webSearch"
import type { Context } from "../cordis"
import type { ToolDefinition, ToolExecution } from "../tools"
import { AGENT_DOC_MAX_CHARS, AGENT_TOOL_RESULT_MAX_CHARS } from "../../types"
import type { AgentRunContext } from "./runContext"

export const name = "tool-siyuan"
export const inject = ["tools"]

/** 只读白名单：新增工具必须同步这里，否则 pre-execute 会拦截 */
const ALLOWED_TOOL_NAMES = new Set([
  "get_current_document",
  "read_document",
  "search_documents",
  "web_search",
  "get_time",
])

/** 结果截断：所有工具输出都不得超过预算，避免一次工具调用撑爆下一步上下文 */
export function truncateToolResult(text: string, maxChars: number = AGENT_TOOL_RESULT_MAX_CHARS): string {
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars)}\n\n…（内容过长，已截断；原长 ${text.length} 字符）`
}

/**
 * SQL LIKE 字面量转义：单引号加倍、反斜杠加倍、换行制表符压成空格。
 * 思源 /api/query/sql 不支持参数绑定，这里只能做字面量转义。
 */
export function escapeSqlLike(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "''")
    .replace(/[\r\n\t]/g, " ")
}

/**
 * 思源块 id 形如 `20240101120000-abc1234`。
 * `api.getBlockByID` 内部是字符串拼接 SQL，模型给的 id 必须先过格式校验，避免注入/无效查询。
 */
export function isValidBlockId(value: string): boolean {
  return /^\d{14}-[a-z0-9]{7}$/i.test(value)
}

/**
 * 读取目标文档/块正文：优先思源 API 的最新内容，失败才回退面板快照。
 * 生成前面板会刷新 target.content，因此快照是这一轮的最近正文；
 * 但仍以 API 为准，避免运行期间用户继续编辑导致读到旧内容。
 */
async function loadTargetContent(target: NonNullable<AgentRunContext["target"]>): Promise<string> {
  try {
    const fresh = target.isBlock
      ? await api.getBlockMarkdown(target.id)
      : (await api.exportMdContent(target.id) as { content?: string } | null)?.content
    if (typeof fresh === "string" && fresh.trim()) return fresh
  } catch (error) {
    console.warn("[AI Agent] 读取最新正文失败，回退面板快照:", error)
  }

  return target.content ?? ""
}

function clampLimit(value: unknown, fallback: number): number {
  const parsed = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(20, Math.max(1, Math.floor(parsed)))
}

/** 检索文档：优先带 hpath，失败/字段不存在时降级为基础列 */
async function queryDocuments(query: string, limit: number): Promise<Array<Record<string, any>>> {
  const escaped = escapeSqlLike(query)
  const base = `SELECT id, content, hpath FROM blocks WHERE type = 'd' AND content LIKE '%${escaped}%' ORDER BY updated DESC LIMIT ${limit}`

  const primary = await api.sql(base).catch(() => null)
  if (Array.isArray(primary)) return primary

  const fallback = await api.sql(
    `SELECT id, content FROM blocks WHERE type = 'd' AND content LIKE '%${escaped}%' ORDER BY updated DESC LIMIT ${limit}`,
  ).catch(() => null)
  return Array.isArray(fallback) ? fallback : []
}

function formatDocRow(row: Record<string, any>, index: number): string {
  const title = typeof row.content === "string" && row.content.trim() ? row.content.trim() : "(无标题)"
  const path = typeof row.hpath === "string" && row.hpath ? `（${row.hpath}）` : ""
  return `${index + 1}. ${title}${path} — id=${String(row.id ?? "")}`
}

export function apply(ctx: Context, config: AgentRunContext): void {
  const register = (tool: ToolDefinition): void => {
    ctx.effect(() => ctx.tools.register(tool))
  }

  register({
    name: "get_current_document",
    description: "读取当前选中的目标文档（或块）的完整 Markdown 正文。编辑/润色/扩写前应先调用它。",
    parameters: {
      type: "object",
      properties: {},
    },
    async execute(): Promise<string> {
      const target = config.target
      if (!target) {
        return "当前没有选中的目标文档。请直接根据用户指令生成内容；如需基于文档工作，请提示用户先在面板中选择文档或块。"
      }
      const content = await loadTargetContent(target)
      if (!content.trim()) {
        return `无法读取目标${target.isBlock ? "块" : "文档"}「${target.title}」，请提示用户重新选择。`
      }
      return truncateToolResult(`# ${target.title}\n\n${stripFrontmatter(content)}`, AGENT_DOC_MAX_CHARS)
    },
  })

  register({
    name: "read_document",
    description: "按文档 id 读取思源文档的 Markdown 正文。id 可通过 search_documents 的结果获得。",
    parameters: {
      type: "object",
      properties: {
        id: {
          type: "string",
          description: "文档块 id",
        },
      },
      required: ["id"],
    },
    async execute(args): Promise<string> {
      const id = typeof args?.id === "string" ? args.id.trim() : ""
      if (!id) return "缺少参数 id。"
      if (!isValidBlockId(id)) return `无效的文档 id：${id}`

      const info = await api.getBlockByID(id)
      const exported = await api.exportMdContent(id) as { content?: string } | null
      const content = exported?.content ?? ""
      if (!content.trim()) return `无法读取文档：${id}`

      const title = info?.content || id
      return truncateToolResult(`# ${title}\n\n${stripFrontmatter(content)}`, AGENT_DOC_MAX_CHARS)
    },
  })

  register({
    name: "search_documents",
    description: "按关键词检索思源文档标题，返回 id 与路径。需要读取正文时再用 read_document。",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "检索关键词",
        },
        limit: {
          type: "number",
          description: "返回条数，默认 8，最大 20",
        },
      },
      required: ["query"],
    },
    async execute(args): Promise<string> {
      const query = typeof args?.query === "string" ? args.query.trim() : ""
      if (!query) return "缺少检索关键词。"

      const rows = await queryDocuments(query, clampLimit(args?.limit, 8))
      if (!rows.length) return `没有找到与「${query}」匹配的文档。`

      return truncateToolResult(rows.map(formatDocRow).join("\n"))
    },
  })

  register({
    name: "get_time",
    description: "获取当前的日期和时间",
    parameters: {
      type: "object",
      properties: {},
    },
    execute: () => new Date().toLocaleString("zh-CN", { hour12: false }),
  })

  if (config.webSearch && config.searchConfig?.deepseekApiKey) {
    const searchConfig: SearchApiConfig = config.searchConfig
    register({
      name: "web_search",
      description: "联网搜索最新信息，返回标题、链接与摘要。需要时效性事实时使用。",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "搜索关键词，尽量简短",
          },
        },
        required: ["query"],
      },
      async execute(args, exec): Promise<string> {
        const query = typeof args?.query === "string" ? args.query.trim() : ""
        if (!query) return "缺少搜索关键词。"

        const results = await searchWeb(query, searchConfig, exec.signal)
        if (!results.length) return `没有搜索到与「${query}」相关的结果。`
        return truncateToolResult(formatSearchResults(results))
      },
    })
  }

  // 读白名单：未来接入写工具前，任何未登记的工具都不得执行
  ctx.effect(() => ctx.on("tools/pre-execute", (exec: ToolExecution, next: () => any) => {
    if (!ALLOWED_TOOL_NAMES.has(exec.name)) {
      return {
        allow: false,
        reason: "只读模式不允许该工具",
      }
    }
    return next()
  }))
}
