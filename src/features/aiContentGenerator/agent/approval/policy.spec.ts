import {
  describe,
  expect,
  it,
} from "vitest"
import type { ToolEffects } from "@/types/ai"
import type { ConfirmContext } from "./policy"
import {
  APPROVAL_EFFECT_KEYS,
  hasApprovalEffect,
  needsConfirm,
} from "./policy"

function context(overrides: Partial<ConfirmContext> = {}): ConfirmContext {
  return {
    tool: "update_block",
    declared: true,
    effects: { localWrite: true },
    permissionMode: "ask",
    isSessionAllowed: () => false,
    confirmMode: "risk",
    ...overrides,
  }
}

describe("hasApprovalEffect", () => {
  it("只认本地写入 / 数据外发 / 外部计费三类", () => {
    expect(APPROVAL_EFFECT_KEYS).toEqual(["localWrite", "dataEgress", "externalCost"])
    expect(hasApprovalEffect({ localRead: true })).toBe(false)
    expect(hasApprovalEffect({ localRead: true, localWrite: true })).toBe(true)
    expect(hasApprovalEffect({ dataEgress: true })).toBe(true)
    expect(hasApprovalEffect({ externalCost: true })).toBe(true)
    expect(hasApprovalEffect({})).toBe(false)
  })
})

describe("needsConfirm", () => {
  it("只读工具直接放行", () => {
    expect(needsConfirm(context({ effects: { localRead: true } }))).toBe(false)
  })

  it("本地写入 / 数据外发 / 外部计费均需确认", () => {
    const effectsList: ToolEffects[] = [
      { localWrite: true },
      { dataEgress: true },
      { externalCost: true },
      { dataEgress: true, externalCost: true },
    ]
    for (const effects of effectsList) {
      expect(needsConfirm(context({ effects }))).toBe(true)
    }
  })

  it("未声明副作用按「可能写入」处理", () => {
    expect(needsConfirm(context({ declared: false, effects: {} }))).toBe(true)
  })

  it("会话白名单只放行同名工具", () => {
    const isSessionAllowed = (tool: string) => tool === "update_block"
    expect(needsConfirm(context({ permissionMode: "allow-session", isSessionAllowed }))).toBe(false)
    expect(needsConfirm(context({
      tool: "append_block",
      permissionMode: "allow-session",
      isSessionAllowed,
    }))).toBe(true)
  })

  it("ask 模式下已记录白名单也不放行", () => {
    expect(needsConfirm(context({
      permissionMode: "ask",
      isSessionAllowed: () => true,
    }))).toBe(true)
  })

  it("always 模式连只读也确认", () => {
    expect(needsConfirm(context({
      confirmMode: "always",
      effects: { localRead: true },
    }))).toBe(true)
  })
})
