import {
  afterEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import type { AgentApprovalRequest } from "@/types/ai"
import { Context } from "../cordis"
import ApprovalService, { AGENT_APPROVAL_TIMEOUT_MS } from "./index"

function request(id = "s::c1", tool = "update_block"): AgentApprovalRequest {
  return {
    id,
    tool,
    effects: { localWrite: true },
    args: {},
  }
}

async function createApp(config: ConstructorParameters<typeof ApprovalService>[1] = {}): Promise<Context> {
  const app = new Context()
  await app.plugin(ApprovalService, config)
  return app
}

afterEach(() => {
  vi.useRealTimers()
})

describe("ApprovalService", () => {
  it("没有宿主处理器时按拒绝返回", async () => {
    const app = await createApp()
    const decision = await app.approval.request(request())
    expect(decision.approved).toBe(false)
    expect(app.approval.pendingCount).toBe(0)
  })

  it("宿主批准后返回决定，并广播 decided 事件", async () => {
    const app = await createApp({
      request: async () => ({ approved: true, remember: false }),
    })
    const decided: unknown[] = []
    app.on("approval/decided", (id: string, decision: unknown) => decided.push([id, decision]))

    const decision = await app.approval.request(request())
    expect(decision).toEqual({ approved: true, remember: false })
    expect(decided).toEqual([["s::c1", { approved: true, remember: false }]])
  })

  it("remember=session 记入会话白名单，且只对该工具生效", async () => {
    const app = await createApp({
      request: async () => ({ approved: true, remember: "session" }),
    })
    await app.approval.request(request("s::c1", "update_block"))
    expect(app.approval.isSessionAllowed("update_block")).toBe(true)
    expect(app.approval.isSessionAllowed("append_block")).toBe(false)

    app.approval.resetSessionPermissions()
    expect(app.approval.isSessionAllowed("update_block")).toBe(false)
  })

  it("超时按拒绝返回", async () => {
    vi.useFakeTimers()
    const app = await createApp({
      request: () => new Promise(() => {}),
    })
    const pending = app.approval.request(request())
    expect(app.approval.pendingCount).toBe(1)

    await vi.advanceTimersByTimeAsync(AGENT_APPROVAL_TIMEOUT_MS)
    await expect(pending).resolves.toEqual({ approved: false, remember: false })
    expect(app.approval.pendingCount).toBe(0)
  })

  it("信号已取消时直接拒绝", async () => {
    const app = await createApp({ request: async () => ({ approved: true }) })
    const controller = new AbortController()
    controller.abort()
    const decision = await app.approval.request(request(), controller.signal)
    expect(decision.approved).toBe(false)
  })

  it("挂起期间取消信号按拒绝收尾", async () => {
    const app = await createApp({ request: () => new Promise(() => {}) })
    const controller = new AbortController()
    const pending = app.approval.request(request(), controller.signal)
    controller.abort()
    await expect(pending).resolves.toEqual({ approved: false, remember: false })
    expect(app.approval.pendingCount).toBe(0)
  })

  it("disposePending 拒绝所有挂起确认", async () => {
    const app = await createApp({ request: () => new Promise(() => {}) })
    const first = app.approval.request(request("s::c1"))
    const second = app.approval.request(request("s::c2"))
    expect(app.approval.pendingCount).toBe(2)

    app.approval.disposePending("stop")
    await expect(first).resolves.toEqual({ approved: false, remember: false })
    await expect(second).resolves.toEqual({ approved: false, remember: false })
    expect(app.approval.pendingCount).toBe(0)
  })

  it("宿主回调抛错按拒绝处理", async () => {
    const app = await createApp({
      request: async () => {
        throw new Error("boom")
      },
    })
    await expect(app.approval.request(request())).resolves.toEqual({ approved: false, remember: false })
  })
})
