/**
 * 思源内核同步事件（WebSocket 广播）解析
 *
 * 内核在同步计划变化与同步开始/结束时向主窗口广播：
 * - `{ cmd: "syncPending", code: 0, msg: "", data: boolean }`
 * - `{ cmd: "syncing", code: 0|1|2, msg: string }`（0=进行中，1=成功，2=失败）
 * 见 kernel/model/sync.go 的 notifySyncPending / publishSyncResult。
 *
 * 这里只做「把消息变成稳定结构」与「安全订阅」，不碰业务状态，
 * 供 S3Backup 实例在状态栏上做实时刷新；事件缺失/不可用时调用方退回定时刷新。
 */
import type { SyncRealtimeEvent } from "../types"

/** 可订阅的 WebSocket 形态（addEventListener 缺失时视为不支持） */
export interface SyncEventTargetLike {
  addEventListener?: (type: string, listener: (event: unknown) => void) => void
  removeEventListener?: (type: string, listener: (event: unknown) => void) => void
}

/** 把字符串 / 事件对象统一成普通对象；无法解析返回 null */
function toMessageObject(raw: unknown): Record<string, unknown> | null {
  let value = raw
  // MessageEvent / CustomEvent 形态：真正载荷在 data 上
  if (value !== null && typeof value === "object" && "data" in (value as Record<string, unknown>)) {
    value = (value as Record<string, unknown>).data
  }
  if (typeof value === "string") {
    try {
      value = JSON.parse(value)
    } catch {
      return null
    }
  }
  return value !== null && typeof value === "object" ? value as Record<string, unknown> : null
}

/**
 * 解析一条内核广播；非同步事件或字段不合法时返回 null。
 * 不抛错：WebSocket 里还会混有大量其他业务消息。
 */
export function parseSyncRealtimeMessage(raw: unknown): SyncRealtimeEvent | null {
  const message = toMessageObject(raw)
  if (!message) {
    return null
  }

  if (message.cmd === "syncPending") {
    return typeof message.data === "boolean"
      ? {
          kind: "pending",
          pending: message.data,
        }
      : null
  }

  if (message.cmd === "syncing") {
    const code = message.code
    const phase = code === 0 ? "start" : code === 1 ? "success" : code === 2 ? "failed" : null
    if (!phase) {
      return null
    }
    return {
      kind: "syncing",
      phase,
      message: typeof message.msg === "string" ? message.msg : "",
    }
  }

  return null
}

/**
 * 订阅内核同步事件。
 * 返回取消订阅函数；目标不支持 addEventListener 时返回 null（调用方保持原有定时刷新）。
 */
export function attachSyncRealtimeListener(
  target: unknown,
  onEvent: (event: SyncRealtimeEvent) => void,
): (() => void) | null {
  const ws = target as SyncEventTargetLike | null | undefined
  if (!ws || typeof ws.addEventListener !== "function") {
    return null
  }
  const listener = (event: unknown): void => {
    const parsed = parseSyncRealtimeMessage(event)
    if (parsed) {
      onEvent(parsed)
    }
  }
  ws.addEventListener("message", listener)
  return () => {
    ws.removeEventListener?.("message", listener)
  }
}
