import {
  describe,
  expect,
  it,
  vi,
} from "vitest"
import type { AgentApprovalDecision } from "@/types/ai"
import { Context } from "../cordis"
import ToolRuntime from "../tools"
import ApprovalService from "../approval"
import type { AgentRunContext } from "./runContext"
import { SnapshotGate } from "./snapshot"
import {
  apply as applyGuard,
  needsLocalSnapshot,
  resolveToolEffects,
} from "./guard"

function runContext(overrides: Partial<AgentRunContext> = {}): AgentRunContext {
  return {
    webSearch: false,
    searchConfig: null,
    write: {
      enabled: true,
      snapshot: "off",
    },
    ...overrides,
  }
}

describe("resolveToolEffects", () => {
  it("动态声明优先于静态声明", () => {
    const resolved = resolveToolEffects({
      effects: { localRead: true },
      effectsFor: () => ({ dataEgress: true }),
    }, {})
    expect(resolved).toEqual({
      effects: {
        localRead: true,
        dataEgress: true,
      },
      declared: true,
    })
  })

  it("无声明时标记 declared=false（按可能写入处理）", () => {
    expect(resolveToolEffects(undefined, {})).toEqual({
      effects: {},
      declared: false,
    })
  })
})

describe("needsLocalSnapshot", () => {
  it("只有本地写入才需要快照", () => {
    expect(needsLocalSnapshot({ localWrite: true }, "local")).toBe(true)
    expect(needsLocalSnapshot({ localWrite: true }, undefined)).toBe(true)
    expect(needsLocalSnapshot({ localWrite: true }, "mixed")).toBe(true)
    expect(needsLocalSnapshot({ localWrite: true }, "external")).toBe(false)
    expect(needsLocalSnapshot({ localRead: true }, "local")).toBe(false)
    expect(needsLocalSnapshot({ dataEgress: true }, "external")).toBe(false)
  })
})

async function createGuardApp(options: {
  run?: AgentRunContext
  approve?: boolean
  createSnapshot?: () => Promise<string>
} = {}) {
  const app = new Context()
  await app.plugin(ToolRuntime)
  await app.plugin(ApprovalService, {
    request: async () => ({ approved: options.approve ?? true, remember: false }),
  })
  await app.plugin({
    name: "test-tools",
    inject: ["tools"],
    apply(ctx: Context) {
      ctx.tools.register({
        name: "read_only",
        description: "read",
        parameters: { type: "object", properties: {} },
        meta: { effects: { localRead: true } },
        execute: () => "read-ok",
      })
      ctx.tools.register({
        name: "write_block",
        description: "write",
        parameters: { type: "object", properties: {} },
        meta: { effects: { localWrite: true }, effectScope: "local" },
        execute: () => "write-ok",
      })
      ctx.tools.register({
        name: "undeclared_tool",
        description: "no effects declared",
        parameters: { type: "object", properties: {} },
        execute: () => "undeclared-ok",
      })
    },
  })

  const snapshot = new SnapshotGate({
    createSnapshot: options.createSnapshot ?? (async () => "snap-1"),
  })
  applyGuard(app, {
    run: options.run ?? runContext(),
    snapshot,
  })
  return {
    app,
    snapshot,
  }
}

describe("tool guard", () => {
  it("只读模式下不改变既有行为（不问确认、不建快照）", async () => {
    const requestSpy = vi.fn(async (): Promise<AgentApprovalDecision> => ({
      approved: true,
      remember: false,
    }))
    const { app } = await createGuardApp({
      run: runContext({ write: { enabled: false, snapshot: "off" } }),
      createSnapshot: async () => {
        throw new Error("should not snapshot")
      },
    })
    app.approval.configure({ request: requestSpy })

    const result = await app.tools.execute({ name: "read_only", args: {}, sessionId: "s", callId: "c1" })
    expect(result.content).toBe("read-ok")
    expect(requestSpy).not.toHaveBeenCalled()

    // 防御：只读模式下任何声称本地写入的工具都不执行
    const denied = await app.tools.execute({
      name: "write_block",
      args: {},
      sessionId: "s",
      callId: "c2",
    })
    expect(denied.isError).toBe(true)
    expect(denied.content).toContain("写入能力未开启")
  })

  it("开启写入后只读工具不确认、写工具确认并建快照", async () => {
    const requestSpy = vi.fn(async () => ({ approved: true, remember: false as const }))
    const createSnapshot = vi.fn(async () => "snap-1")
    const { app } = await createGuardApp({
      run: runContext({ write: { enabled: true, snapshot: "auto" } }),
      createSnapshot,
    })
    app.approval.configure({ request: requestSpy })

    await app.tools.execute({ name: "read_only", args: {}, sessionId: "s", callId: "c1" })
    await app.tools.execute({ name: "write_block", args: {}, sessionId: "s", callId: "c2" })
    await app.tools.execute({ name: "write_block", args: {}, sessionId: "s", callId: "c3" })

    expect(requestSpy).toHaveBeenCalledTimes(2)
    // 每会话只建一次快照
    expect(createSnapshot).toHaveBeenCalledTimes(1)
  })

  it("用户拒绝时不执行工具，结果标记 skipped", async () => {
    const { app } = await createGuardApp({
      run: runContext({ write: { enabled: true, snapshot: "off" } }),
      approve: false,
    })
    const result = await app.tools.execute({ name: "write_block", args: {}, sessionId: "s", callId: "c1" })
    expect(result.isError).toBe(true)
    expect(result.state).toBe("skipped")
    expect(result.content).toContain("拒绝")
  })

  it("未声明副作用的工具按「可能写入」请求确认", async () => {
    const requestSpy = vi.fn(async (): Promise<AgentApprovalDecision> => ({
      approved: true,
      remember: false,
    }))
    const { app } = await createGuardApp({
      run: runContext({ write: { enabled: true, snapshot: "off" } }),
    })
    app.approval.configure({ request: requestSpy })

    const result = await app.tools.execute({
      name: "undeclared_tool",
      args: {},
      sessionId: "s",
      callId: "c1",
    })
    expect(result.content).toBe("undeclared-ok")
    expect(requestSpy).toHaveBeenCalledTimes(1)
  })

  it("快照失败抛 AgentSnapshotError（不带病写入）", async () => {
    const { app } = await createGuardApp({
      run: runContext({ write: { enabled: true, snapshot: "auto" } }),
      createSnapshot: async () => {
        throw new Error("repo unavailable")
      },
    })
    await expect(app.tools.execute({
      name: "write_block",
      args: {},
      sessionId: "s",
      callId: "c1",
    })).rejects.toMatchObject({ name: "AgentSnapshotError" })
  })
})
