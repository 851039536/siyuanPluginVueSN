// 写入日志：记录本轮/本会话内 Agent 已落库的写操作，用于「撤回 Agent 写入」。
// 与思源的 rollback 语义一致：逆序撤销——先删追加块，再恢复被覆盖的原文。
// API 通过构造参数注入，便于纯 Node 单测。

import * as api from "@/api"
import type { AgentWriteEvent } from "@/types/ai"

export interface AgentWriteEntry {
  kind: "update" | "append"
  /** 被修改/追加的块 id（update 的目标块，append 的父块） */
  blockId: string
  /** 文档根块 id（用于展示/定位） */
  docId: string
  /** update：写入前原文（撤回时恢复） */
  before?: string
  /** update：写入后内容（仅展示/审计，不参与撤回） */
  after?: string
  /** append：新增块的 id（撤回时删除） */
  insertedBlockId?: string
  chars: number
  ts: number
}

export interface UndoWritesResult {
  /** 是否全部撤销成功 */
  ok: boolean
  /** 撤销失败条数（失败条目保留在日志中，便于重试） */
  failed: number
  /** 本次尝试撤销的条数 */
  total: number
}

export interface WriteJournalApi {
  deleteBlock(id: string): Promise<unknown>
  updateBlock(dataType: "markdown", data: string, id: string): Promise<unknown>
}

const defaultApi: WriteJournalApi = {
  deleteBlock: api.deleteBlock,
  updateBlock: api.updateBlock,
}

export class AgentWriteJournal {
  private entries: AgentWriteEntry[] = []
  private readonly api: WriteJournalApi

  constructor(writeApi: WriteJournalApi = defaultApi) {
    this.api = writeApi
  }

  get count(): number {
    return this.entries.length
  }

  list(): readonly AgentWriteEntry[] {
    return this.entries
  }

  /** 记录一次成功写入，返回给宿主的投影（undoToken = 写入序号，从 1 起） */
  record(entry: Omit<AgentWriteEntry, "ts">): AgentWriteEvent {
    this.entries.push({
      ...entry,
      ts: Date.now(),
    })
    return {
      kind: entry.kind,
      blockId: entry.blockId,
      docId: entry.docId,
      ...(entry.insertedBlockId ? { insertedBlockId: entry.insertedBlockId } : {}),
      chars: entry.chars,
    }
  }

  /** 撤销全部写入（逆序；失败条目保留） */
  async undoAll(): Promise<UndoWritesResult> {
    const total = this.entries.length
    if (total === 0) return { ok: true, failed: 0, total: 0 }

    const kept: AgentWriteEntry[] = []
    let failed = 0
    for (const entry of [...this.entries].reverse()) {
      const ok = await this.undoEntry(entry)
      if (!ok) {
        failed++
        kept.push(entry)
      }
    }
    // 保持原始正序，便于再次撤销
    this.entries = kept.reverse()
    return { ok: failed === 0, failed, total }
  }

  /** 清空日志（清空会话/卸载） */
  clear(): void {
    this.entries = []
  }

  private async undoEntry(entry: AgentWriteEntry): Promise<boolean> {
    try {
      if (entry.kind === "append") {
        if (!entry.insertedBlockId) return false
        await this.api.deleteBlock(entry.insertedBlockId)
        return true
      }
      if (typeof entry.before !== "string") return false
      await this.api.updateBlock("markdown", entry.before, entry.blockId)
      return true
    } catch (error) {
      console.warn("[AI Agent] 撤回写入失败:", entry.kind, entry.blockId, error)
      return false
    }
  }
}
