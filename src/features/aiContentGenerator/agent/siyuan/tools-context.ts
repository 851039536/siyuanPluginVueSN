// 思源上下文与检索工具（只读 / 受控外发）：
// siyuan_context（定位信息）、get_document_outline（大纲）、search_blocks（块级检索）、
// get_backlinks（反链）、get_block_attrs（块属性）、web_fetch（联网抓取，始终确认）。
// 与 tools.ts 的基础读工具分开挂载，避免单文件持续膨胀。

import type { Context } from "../cordis"
import type { ToolDefinition } from "../tools"
import * as api from "@/api"
import { AGENT_DOC_MAX_CHARS } from "../../types"
import {
  escapeSqlLike,
  isValidBlockId,
  truncateToolResult,
} from "./tools"
import { htmlToText, isSafeFetchUrl } from "./webFetch"
import type { AgentRunContext } from "./runContext"

export const name = "tool-siyuan-context"
export const inject = ["tools"]

const WEB_FETCH_TIMEOUT_MS = 15_000

/** 属性读取时过滤敏感键（凭据类一律不返回给模型） */
const SENSITIVE_ATTR_KEY = /(pass(word)?|token|secret|api[-_]?key|credential|authorization|cookie)/i

function readString(value: unknown): string {
  return typeof value === "string" ? value : ""
}

function clampLimit(value: unknown, fallback: number, max = 20): number {
  const parsed = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(1, Math.floor(parsed)))
}

async function resolveDocId(run: AgentRunContext, explicit?: string): Promise<string> {
  const id = (explicit ?? "").trim()
  if (id) return id

  const target = run.target
  if (!target) return ""
  if (!target.isBlock) return target.id
  const info = await api.getBlockByID(target.id).catch(() => null)
  return info?.root_id || target.id
}

export function apply(ctx: Context, config: AgentRunContext): void {
  const register = (tool: ToolDefinition): void => {
    ctx.effect(() => ctx.tools.register(tool))
  }

  register({
    name: "siyuan_context",
    description: "获取当前目标的定位信息（文档/块 id、类型、标题、hpath、笔记本名、更新时间）。不返回正文与选区；需要正文时用 get_current_document 或 read_block。",
    parameters: {
      type: "object",
      properties: {},
    },
    meta: {
      title: "当前上下文",
      source: "native",
      effects: {
        localRead: true,
      },
    },
    async execute(): Promise<string> {
      const target = config.target
      if (!target) {
        return "当前没有选中的目标文档。请让用户先选择文档或块。"
      }

      const info = await api.getBlockByID(target.id).catch(() => null)
      if (!info) return `无法读取当前目标：${target.id}`

      const docId = target.isBlock ? info.root_id : target.id
      const docInfo = docId === info.id
        ? info
        : await api.getBlockByID(docId).catch(() => null)
      const hpath = await api.getHPathByID(docId).catch(() => "")
      const notebook = info.box
        ? await api.getNotebookConf(info.box).catch(() => null)
        : null

      return truncateToolResult(JSON.stringify({
        docId,
        blockId: target.id,
        blockType: info.type ?? "",
        docTitle: docInfo?.content || target.title,
        hpath: hpath || "",
        notebookId: info.box || "",
        notebookName: notebook?.name || "",
        updated: info.updated || "",
      }))
    },
  })

  register({
    name: "get_document_outline",
    description: "读取文档的标题大纲（标题文本 + 块 id + 层级）。需要先了解长文档结构时使用；缺省使用当前目标文档。",
    parameters: {
      type: "object",
      properties: {
        id: {
          type: "string",
          description: "文档块 id；缺省用当前目标文档",
        },
      },
    },
    meta: {
      title: "文档大纲",
      source: "native",
      effects: {
        localRead: true,
      },
    },
    async execute(args): Promise<string> {
      const docId = await resolveDocId(config, readString(args?.id))
      if (!docId) return "当前没有选中的目标文档。请传入文档 id 或先选择文档。"
      if (!isValidBlockId(docId)) return `无效的文档 id：${docId}`

      const rows = await api.sql(
        `SELECT id, content, subtype FROM blocks WHERE root_id = '${docId}' AND type = 'h' ORDER BY sort, id LIMIT 100`,
      ).catch(() => null)
      if (!Array.isArray(rows) || rows.length === 0) {
        return `文档 ${docId} 没有标题（可能为空文档或未使用标题）。`
      }

      const lines = rows.map((row) => {
        const levelText = String(row.subtype ?? "")
        const level = /^h[1-6]$/.test(levelText) ? Number(levelText.slice(1)) : 1
        const indent = "  ".repeat(Math.max(0, level - 1))
        return `${indent}${String(row.content ?? "").trim() || "(空标题)"} | ${String(row.id ?? "")}`
      })
      return truncateToolResult(lines.join("\n"))
    },
  })

  register({
    name: "search_blocks",
    description: "按关键词检索块内容（非标题检索），返回块 id、所属文档 id、类型与摘要。需要正文时再用 read_block。",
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
    meta: {
      title: "检索块",
      source: "native",
      effects: {
        localRead: true,
      },
    },
    async execute(args): Promise<string> {
      const query = readString(args?.query).trim()
      if (!query) return "缺少检索关键词。"
      const limit = clampLimit(args?.limit, 8)
      const escaped = escapeSqlLike(query)

      const rows = await api.sql(
        `SELECT id, root_id, type, content FROM blocks WHERE type != 'd' AND content LIKE '%${escaped}%' ORDER BY updated DESC LIMIT ${limit}`,
      ).catch(() => null)
      if (!Array.isArray(rows) || rows.length === 0) {
        return `没有找到包含「${query}」的块。`
      }

      const lines = rows.map((row) => {
        const preview = String(row.content ?? "").replace(/\s+/g, " ").trim().slice(0, 120)
        return `${String(row.id ?? "")} | doc=${String(row.root_id ?? "")} | ${String(row.type ?? "")} | ${preview}`
      })
      return truncateToolResult(lines.join("\n"))
    },
  })

  register({
    name: "get_backlinks",
    description: "读取引用/提及目标块的文档列表（反链），返回文档名、hpath 与文档 id。缺省目标为当前目标块或当前文档。",
    parameters: {
      type: "object",
      properties: {
        id: {
          type: "string",
          description: "块或文档 id；缺省用当前目标",
        },
      },
    },
    meta: {
      title: "反链",
      source: "native",
      effects: {
        localRead: true,
      },
    },
    async execute(args): Promise<string> {
      const id = readString(args?.id).trim() || config.target?.id || ""
      if (!id) return "缺少块 id，且当前没有选中目标。"
      if (!isValidBlockId(id)) return `无效的块 id：${id}`

      const res = await api.getBacklink(id)
      if (!res) return `读取反链失败：${id}`
      const docs = api.mergeBacklinkDocs(res, 20)
      if (docs.length === 0) return `没有找到引用/提及 ${id} 的文档。`

      return truncateToolResult(docs
        .map((doc) => `${doc.name || "(无标题)"} | ${doc.hPath || ""} | ${doc.id}`)
        .join("\n"))
    },
  })

  register({
    name: "get_block_attrs",
    description: "读取块的属性（含 custom-* 自定义属性）。凭据类敏感键会被过滤，不返回给模型。",
    parameters: {
      type: "object",
      properties: {
        id: {
          type: "string",
          description: "块 id",
        },
      },
      required: ["id"],
    },
    meta: {
      title: "块属性",
      source: "native",
      effects: {
        localRead: true,
      },
    },
    async execute(args): Promise<string> {
      const id = readString(args?.id).trim()
      if (!id) return "缺少参数 id。"
      if (!isValidBlockId(id)) return `无效的块 id：${id}`

      const attrs = await api.getBlockAttrs(id)
      if (!attrs) return `无法读取块属性：${id}`

      const filtered: Record<string, string> = {}
      for (const [key, value] of Object.entries(attrs)) {
        if (SENSITIVE_ATTR_KEY.test(key)) continue
        filtered[key] = value
      }
      return truncateToolResult(JSON.stringify(filtered))
    },
  })

  if (config.webSearch) {
    register({
      name: "web_fetch",
      description: "抓取指定网页并转成纯文本。只允许公网 http/https 地址；本机与内网地址会被拒绝。",
      parameters: {
        type: "object",
        properties: {
          url: {
            type: "string",
            description: "要抓取的网页地址（http/https）",
          },
        },
        required: ["url"],
      },
      meta: {
        title: "抓取网页",
        source: "native",
        effectScope: "external",
        effects: {
          dataEgress: true,
        },
        // 外发能力始终确认（不受「允许写入」开关影响）
        alwaysConfirm: true,
      },
      async execute(args): Promise<string> {
        const rawUrl = readString(args?.url)
        const checked = isSafeFetchUrl(rawUrl)
        if (!checked.ok) return checked.reason

        const res = await api.forwardProxy(
          checked.url.toString(),
          "GET",
          {},
          [],
          WEB_FETCH_TIMEOUT_MS,
          "text/html",
        ).catch(() => null)
        if (!res) return `抓取失败：${checked.url.toString()}`

        const body = typeof res.body === "string" ? res.body : ""
        const contentType = typeof res.contentType === "string" ? res.contentType : ""
        const text = contentType.includes("html") || body.trimStart().startsWith("<")
          ? htmlToText(body)
          : body
        if (!text.trim()) return `网页没有可读文本：${checked.url.toString()}`

        return truncateToolResult(
          `HTTP ${res.status} · ${checked.url.toString()}\n\n${text}`,
          AGENT_DOC_MAX_CHARS,
        )
      },
    })
  }
}

/** 供测试与文档引用：上下文/检索工具名（顺序即注册顺序） */
export const CONTEXT_TOOL_NAMES = [
  "siyuan_context",
  "get_document_outline",
  "search_blocks",
  "get_backlinks",
  "get_block_attrs",
  "web_fetch",
] as const
