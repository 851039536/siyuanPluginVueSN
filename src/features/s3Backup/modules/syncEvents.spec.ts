// src/features/s3Backup/modules/syncEvents.spec.ts — 内核同步事件解析与订阅
import {
  describe,
  expect,
  it,
  vi,
} from "vitest"
import {
  attachSyncRealtimeListener,
  parseSyncRealtimeMessage,
} from "./syncEvents"

describe("parseSyncRealtimeMessage", () => {
  it("解析 syncPending 的布尔载荷", () => {
    expect(parseSyncRealtimeMessage('{"cmd":"syncPending","code":0,"msg":"","data":true}')).toEqual({
      kind: "pending",
      pending: true,
    })
    expect(parseSyncRealtimeMessage({
      data: '{"cmd":"syncPending","code":0,"msg":"","data":false}',
    })).toEqual({
      kind: "pending",
      pending: false,
    })
  })

  it("解析 syncing 的进行中 / 成功 / 失败三种 code", () => {
    expect(parseSyncRealtimeMessage('{"cmd":"syncing","code":0,"msg":"正在同步"}')).toEqual({
      kind: "syncing",
      phase: "start",
      message: "正在同步",
    })
    expect(parseSyncRealtimeMessage('{"cmd":"syncing","code":1,"msg":""}')).toEqual({
      kind: "syncing",
      phase: "success",
      message: "",
    })
    expect(parseSyncRealtimeMessage('{"cmd":"syncing","code":2,"msg":"网络错误"}')).toEqual({
      kind: "syncing",
      phase: "failed",
      message: "网络错误",
    })
  })

  it("忽略非同步命令、非法载荷与非 JSON 消息", () => {
    expect(parseSyncRealtimeMessage('{"cmd":"reloadFiletree"}')).toBeNull()
    expect(parseSyncRealtimeMessage('{"cmd":"syncPending","data":"true"}')).toBeNull()
    expect(parseSyncRealtimeMessage('{"cmd":"syncing","code":9}')).toBeNull()
    expect(parseSyncRealtimeMessage("not json")).toBeNull()
    expect(parseSyncRealtimeMessage(null)).toBeNull()
    expect(parseSyncRealtimeMessage(123)).toBeNull()
  })
})

describe("attachSyncRealtimeListener", () => {
  /** 最小 WebSocket 替身：记录监听器并允许手动派发 message 事件 */
  function makeTarget() {
    const listeners = new Set<(event: unknown) => void>()
    return {
      listeners,
      addEventListener: vi.fn((type: string, listener: (event: unknown) => void) => {
        if (type === "message") {
          listeners.add(listener)
        }
      }),
      removeEventListener: vi.fn((type: string, listener: (event: unknown) => void) => {
        if (type === "message") {
          listeners.delete(listener)
        }
      }),
      emit(payload: string) {
        for (const listener of [...listeners]) {
          listener({
            data: payload,
          })
        }
      },
    }
  }

  it("绑定 message 监听并只转发同步事件；取消订阅移除同一监听器", () => {
    const target = makeTarget()
    const received: unknown[] = []
    const detach = attachSyncRealtimeListener(target, (event) => received.push(event))
    expect(detach).toBeTypeOf("function")

    target.emit('{"cmd":"syncPending","data":true}')
    target.emit('{"cmd":"other"}')
    expect(received).toEqual([{
      kind: "pending",
      pending: true,
    }])

    detach?.()
    expect(target.listeners.size).toBe(0)
    target.emit('{"cmd":"syncPending","data":false}')
    expect(received).toHaveLength(1)
  })

  it("目标不支持 addEventListener 时返回 null（调用方保持定时刷新）", () => {
    expect(attachSyncRealtimeListener(null, () => {})).toBeNull()
    expect(attachSyncRealtimeListener({}, () => {})).toBeNull()
    expect(attachSyncRealtimeListener(undefined, () => {})).toBeNull()
  })
})
