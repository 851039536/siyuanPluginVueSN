// 写前快照：对齐思源「首次本地写入前 IndexRepo 自动快照」。
// 插件侧等价物是官方 /api/repo/createSnapshot：每会话只创建一次；
// 创建失败时不带病写入（由确认门抛 AgentSnapshotError 结束本轮）。

import { createSnapshot } from "@/api"

/** 快照备注（写入思源快照列表，属数据而非 UI 文案） */
export const AGENT_SNAPSHOT_MEMO = "AI 信息生成：写入前自动快照"

export type SnapshotMode = "auto" | "off"

export interface SnapshotStatusInfo {
  status: "creating" | "created" | "failed"
  snapshotId?: string
  error?: string
}

/** 快照失败：写入必须中止（不允许在无恢复点的情况下改数据） */
export class AgentSnapshotError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "AgentSnapshotError"
  }
}

export interface SnapshotHost {
  createSnapshot(memo: string): Promise<string>
}

const defaultHost: SnapshotHost = {
  createSnapshot,
}

export class SnapshotGate {
  private created = false
  private snapshotId: string | null = null
  private readonly host: SnapshotHost

  constructor(host: SnapshotHost = defaultHost) {
    this.host = host
  }

  get id(): string | null {
    return this.snapshotId
  }

  get hasSnapshot(): boolean {
    return this.created
  }

  /**
   * 确保本会话已有写前快照。
   * - off：跳过（用户明确接受无快照写入）；
   * - auto：会话内首次调用时创建，后续直接复用；
   * - 创建失败抛 AgentSnapshotError（调用方必须中止写入）。
   */
  async ensure(
    mode: SnapshotMode,
    onStatus?: (info: SnapshotStatusInfo) => void,
    memo: string = AGENT_SNAPSHOT_MEMO,
  ): Promise<string | null> {
    if (mode === "off") return null
    if (this.created) return this.snapshotId

    onStatus?.({ status: "creating" })
    try {
      const id = await this.host.createSnapshot(memo)
      if (typeof id !== "string" || !id) {
        throw new Error("快照接口未返回有效 ID")
      }
      this.created = true
      this.snapshotId = id
      onStatus?.({
        status: "created",
        ...(this.snapshotId ? { snapshotId: this.snapshotId } : {}),
      })
      return this.snapshotId
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      onStatus?.({ status: "failed", error: message })
      throw new AgentSnapshotError(`创建写前快照失败：${message}`)
    }
  }

  /** 清空会话（下次写入重新创建快照） */
  reset(): void {
    this.created = false
    this.snapshotId = null
  }
}
