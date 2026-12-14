import {
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { AgentSnapshotError, SnapshotGate } from "./snapshot"

describe("SnapshotGate", () => {
  it("auto：每会话只创建一次，并回放状态", async () => {
    const createSnapshot = vi.fn(async () => "snap-1")
    const gate = new SnapshotGate({ createSnapshot })
    const statuses: string[] = []

    const first = await gate.ensure("auto", (info) => statuses.push(info.status))
    const second = await gate.ensure("auto", (info) => statuses.push(info.status))

    expect(first).toBe("snap-1")
    expect(second).toBe("snap-1")
    expect(createSnapshot).toHaveBeenCalledTimes(1)
    expect(statuses).toEqual(["creating", "created"])
    expect(gate.hasSnapshot).toBe(true)
  })

  it("off：不创建快照", async () => {
    const createSnapshot = vi.fn(async () => "snap-1")
    const gate = new SnapshotGate({ createSnapshot })
    expect(await gate.ensure("off")).toBeNull()
    expect(createSnapshot).not.toHaveBeenCalled()
  })

  it("创建失败抛 AgentSnapshotError 并回放 failed", async () => {
    const gate = new SnapshotGate({
      createSnapshot: async () => {
        throw new Error("repo unavailable")
      },
    })
    const statuses: string[] = []
    await expect(gate.ensure("auto", (info) => statuses.push(info.status)))
      .rejects.toBeInstanceOf(AgentSnapshotError)
    expect(statuses).toEqual(["creating", "failed"])
    expect(gate.hasSnapshot).toBe(false)
  })

  it("失败后允许下一次重试", async () => {
    let calls = 0
    const gate = new SnapshotGate({
      createSnapshot: async () => {
        calls++
        if (calls === 1) throw new Error("boom")
        return "snap-2"
      },
    })
    await expect(gate.ensure("auto")).rejects.toBeInstanceOf(AgentSnapshotError)
    await expect(gate.ensure("auto")).resolves.toBe("snap-2")
  })

  it("接口未返回有效 ID 视为失败（不带病写入）", async () => {
    const gate = new SnapshotGate({
      createSnapshot: async () => "",
    })
    await expect(gate.ensure("auto")).rejects.toBeInstanceOf(AgentSnapshotError)
    expect(gate.hasSnapshot).toBe(false)
  })

  it("reset 后下一次重新创建", async () => {
    const createSnapshot = vi.fn(async () => "snap-1")
    const gate = new SnapshotGate({ createSnapshot })
    await gate.ensure("auto")
    gate.reset()
    await gate.ensure("auto")
    expect(createSnapshot).toHaveBeenCalledTimes(2)
  })
})
