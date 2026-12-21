import { describe, expect, it } from "vitest"
import { createRunLease } from "./runLease"

describe("createRunLease", () => {
  it("whenIdle 等当前令牌 settle 后才释放，cancel 只中止信号", async () => {
    const lease = createRunLease()
    const ticket = lease.begin()
    let idle = false
    const waiting = lease.whenIdle().then(() => { idle = true })
    lease.cancel()
    await Promise.resolve()
    expect(ticket.signal.aborted).toBe(true)
    expect(idle).toBe(false)
    expect(lease.active).toBe(true)
    lease.settle(ticket.token)
    await waiting
    expect(idle).toBe(true)
    expect(lease.active).toBe(false)
  })

  it("新一轮 begin 后旧令牌的 settle 不影响新轮，新轮 settle 才唤醒等待者", async () => {
    const lease = createRunLease()
    const old = lease.begin()
    const fresh = lease.begin()
    expect(old.signal.aborted).toBe(true)
    expect(lease.isCurrent(old.token)).toBe(false)
    let idle = false
    const waiting = lease.whenIdle().then(() => { idle = true })
    lease.settle(old.token)
    await Promise.resolve()
    expect(lease.active).toBe(true)
    expect(idle).toBe(false)
    lease.settle(fresh.token)
    await waiting
    expect(lease.active).toBe(false)
  })
})
