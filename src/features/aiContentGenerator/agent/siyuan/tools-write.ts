// 思源写工具（仅 write.enabled=true 时注册）：改块 / 追加块。
// 安全约束：
// - 不注册即不可调用；注册后仍必须经 guard 的确认门与写前快照；
// - update_block 必须带 read_block 得到的 baseUpdated，避免覆盖用户并发修改；
// - 工具结果只回小结果（不含原文），原文留在 journal 里供撤回。

import type { Context } from "../cordis"
import type { ToolDefinition, ToolResult } from "../tools"
import type { AgentWriteEvent } from "@/types/ai"
import * as api from "@/api"
import { extractInsertedBlockIds, type ResdoResultLike } from "./blockResult"
import type { AgentRunContext } from "./runContext"
import type { AgentWriteJournal } from "./writeJournal"
import { isValidBlockId } from "./tools"

export const name = "tool-siyuan-write"
export const inject = ["tools"]

export interface WriteToolsConfig {
  run: AgentRunContext
  journal: AgentWriteJournal
  /** 写入成功回调（面板显示「撤回 Agent 写入」） */
  onWrite?: (event: AgentWriteEvent) => void
}

function errorResult(message: string, state: ToolResult["state"] = "done"): ToolResult {
  return {
    content: message,
    isError: true,
    state,
  }
}

function readString(value: unknown): string {
  return typeof value === "string" ? value : ""
}

/** 确认弹窗只做展示：超长内容截断，避免 diff 计算卡住面板 */
const PREVIEW_MAX_CHARS = 20_000
function clampPreview(text: string): string {
  if (text.length <= PREVIEW_MAX_CHARS) return text
  return `${text.slice(0, PREVIEW_MAX_CHARS)}\n\n…（预览已截断，原长 ${text.length} 字符）`
}

export function apply(ctx: Context, config: WriteToolsConfig): void {
  // 只读模式：一个写工具都不注册（面板 UI 也随之没有可触发的副作用）
  if (config.run.write?.enabled !== true) return

  const register = (tool: ToolDefinition): void => {
    ctx.effect(() => ctx.tools.register(tool))
  }

  register({
    name: "update_block",
    description: "按块 id 替换块的 Markdown 内容。写入前必须先用 read_block 读取该块，并把返回的 updated 字段原样作为 baseUpdated 传入；块已被修改时会拒绝写入。",
    parameters: {
      type: "object",
      properties: {
        id: {
          type: "string",
          description: "要修改的块 id",
        },
        markdown: {
          type: "string",
          description: "新的 Markdown 内容（只包含这一个块）",
        },
        baseUpdated: {
          type: "string",
          description: "read_block 返回的 updated 字段，用于校验块未被并发修改",
        },
      },
      required: ["id", "markdown", "baseUpdated"],
    },
    meta: {
      title: "修改块内容",
      source: "native",
      effectScope: "local",
      effects: {
        localWrite: true,
      },
      preview: async (args) => {
        const id = readString(args?.id).trim()
        const next = readString(args?.markdown)
        if (!id) return undefined
        const info = await api.getBlockByID(id).catch(() => null)
        const original = await api.getBlockMarkdown(id).catch(() => null)
        return {
          kind: "replace",
          blockId: id,
          ...(info?.content ? { targetTitle: info.content } : {}),
          original: clampPreview(original ?? ""),
          next: clampPreview(next),
        }
      },
    },
    async execute(args, exec): Promise<ToolResult> {
      const id = readString(args?.id).trim()
      const markdown = readString(args?.markdown)
      const baseUpdated = readString(args?.baseUpdated).trim()

      if (!id) return errorResult("缺少参数 id。")
      if (!isValidBlockId(id)) return errorResult(`无效的块 id：${id}`)
      if (!markdown.trim()) return errorResult("参数 markdown 不能为空。")
      if (!baseUpdated) return errorResult("缺少参数 baseUpdated：请先调用 read_block 读取该块。")
      if (exec.signal?.aborted) return errorResult("已取消，未执行改动。", "skipped")

      const info = await api.getBlockByID(id).catch(() => null)
      if (!info) return errorResult(`无法读取块：${id}`)

      const currentUpdated = typeof info.updated === "string" ? info.updated : ""
      if (!currentUpdated) {
        return errorResult("无法校验块版本（接口未返回 updated），为避免覆盖修改已拒绝写入。")
      }
      if (currentUpdated !== baseUpdated) {
        return errorResult("块已被修改，请重新调用 read_block 获取最新内容后再写。")
      }

      const before = (await api.getBlockMarkdown(id).catch(() => null)) ?? ""
      await api.updateBlock("markdown", markdown, id)

      const docId = typeof info.root_id === "string" && info.root_id ? info.root_id : id
      const event = config.journal.record({
        kind: "update",
        blockId: id,
        docId,
        before,
        after: markdown,
        chars: markdown.length,
      })
      config.onWrite?.(event)

      return {
        content: `已更新块 ${id}（${markdown.length} 字符）。`,
        state: "done",
        meta: {
          blockIds: [id],
          docId,
          undoToken: String(config.journal.count),
        },
      }
    },
  })

  register({
    name: "append_block",
    description: "在指定块（或文档块）内部末尾追加 Markdown 内容。追加前应已读取目标文档，明确要追加的位置与格式。",
    parameters: {
      type: "object",
      properties: {
        parentId: {
          type: "string",
          description: "父块或文档块 id",
        },
        markdown: {
          type: "string",
          description: "要追加的 Markdown 内容",
        },
      },
      required: ["parentId", "markdown"],
    },
    meta: {
      title: "追加内容",
      source: "native",
      effectScope: "local",
      effects: {
        localWrite: true,
      },
      preview: async (args) => {
        const parentId = readString(args?.parentId).trim()
        const next = readString(args?.markdown)
        if (!parentId) return undefined
        const info = await api.getBlockByID(parentId).catch(() => null)
        return {
          kind: "append",
          blockId: parentId,
          ...(info?.content ? { targetTitle: info.content } : {}),
          next: clampPreview(next),
        }
      },
    },
    async execute(args, exec): Promise<ToolResult> {
      const parentId = readString(args?.parentId).trim()
      const markdown = readString(args?.markdown)

      if (!parentId) return errorResult("缺少参数 parentId。")
      if (!isValidBlockId(parentId)) return errorResult(`无效的父块 id：${parentId}`)
      if (!markdown.trim()) return errorResult("参数 markdown 不能为空。")
      if (exec.signal?.aborted) return errorResult("已取消，未执行改动。", "skipped")

      const result = await api.appendBlock("markdown", markdown, parentId)
      const insertedBlockIds = extractInsertedBlockIds(result as unknown as ResdoResultLike[])
      if (insertedBlockIds.length === 0) {
        return errorResult("追加请求已发出，但接口未返回新块 id；结果未知，请检查文档后再决定是否重试。", "unknown")
      }

      const info = await api.getBlockByID(parentId).catch(() => null)
      const docId = typeof info?.root_id === "string" && info.root_id ? info.root_id : parentId
      const event = config.journal.record({
        kind: "append",
        blockId: parentId,
        docId,
        ...(insertedBlockIds[0] ? { insertedBlockId: insertedBlockIds[0] } : {}),
        chars: markdown.length,
      })
      config.onWrite?.(event)

      return {
        content: `已追加 ${insertedBlockIds.length} 个块（${markdown.length} 字符）。`,
        state: "done",
        meta: {
          blockIds: insertedBlockIds,
          docId,
          undoToken: String(config.journal.count),
        },
      }
    },
  })
}

/** 供测试与文档引用：写工具列表（顺序即注册顺序） */
export const WRITE_TOOL_NAMES = ["update_block", "append_block"] as const
