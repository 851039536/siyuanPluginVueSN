import {
  afterEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import {
  createFlashcardSyncBridge,
  FLASHCARD_SYNC_CHANNEL,
} from "./sync"

const cleanups: Array<() => void> = []

function uniqueChannel(): string {
  return `${FLASHCARD_SYNC_CHANNEL}-${Math.random().toString(36).slice(2)}`
}

function waitForCall(spy: ReturnType<typeof vi.fn>, timeout = 500): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const timer = setInterval(() => {
      if (spy.mock.calls.length > 0) {
        clearInterval(timer)
        resolve()
      } else if (Date.now() - started > timeout) {
        clearInterval(timer)
        reject(new Error("timed out waiting for sync message"))
      }
    }, 5)
  })
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

describe("createFlashcardSyncBridge", () => {
  it("只向其它窗口广播变更，不触发本窗口回调", async () => {
    const channel = uniqueChannel()
    const localSpy = vi.fn()
    const remoteSpy = vi.fn()
    const local = createFlashcardSyncBridge(localSpy, channel)
    const remote = createFlashcardSyncBridge(remoteSpy, channel)
    cleanups.push(local.close, remote.close)

    local.notifyChange()
    await waitForCall(remoteSpy)

    expect(remoteSpy).toHaveBeenCalledTimes(1)
    expect(localSpy).not.toHaveBeenCalled()
  })

  it("关闭后不再接收或发送通知", async () => {
    const channel = uniqueChannel()
    const remoteSpy = vi.fn()
    const local = createFlashcardSyncBridge(() => {}, channel)
    const remote = createFlashcardSyncBridge(remoteSpy, channel)
    cleanups.push(remote.close)

    local.close()
    local.notifyChange()
    await new Promise((resolve) => setTimeout(resolve, 30))

    expect(remoteSpy).not.toHaveBeenCalled()
  })

  it("忽略非本协议的广播消息", async () => {
    const channel = uniqueChannel()
    const remoteSpy = vi.fn()
    const sender = new BroadcastChannel(channel)
    const remote = createFlashcardSyncBridge(remoteSpy, channel)
    cleanups.push(() => sender.close(), remote.close)

    sender.postMessage({ type: "something-else", sourceId: "x" })
    await new Promise((resolve) => setTimeout(resolve, 30))

    expect(remoteSpy).not.toHaveBeenCalled()
  })

  it("跨窗口多方都能收到同一变更", async () => {
    const channel = uniqueChannel()
    const sender = createFlashcardSyncBridge(() => {}, channel)
    const receiverA = vi.fn()
    const receiverB = vi.fn()
    const bridgeA = createFlashcardSyncBridge(receiverA, channel)
    const bridgeB = createFlashcardSyncBridge(receiverB, channel)
    cleanups.push(sender.close, bridgeA.close, bridgeB.close)

    sender.notifyChange()
    await Promise.all([waitForCall(receiverA), waitForCall(receiverB)])

    expect(receiverA).toHaveBeenCalledTimes(1)
    expect(receiverB).toHaveBeenCalledTimes(1)
  })
})
