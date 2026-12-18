import { describe, expect, it } from "vitest"
import { planRemoteCheck, resolveEnabledCheckRemotes } from "./remoteCheckPolicy"

const configured = [
  { key: "github" as const, name: "gh" },
  { key: "gitee" as const, name: "ge" },
  { key: "cnb" as const, name: "cnb" },
]

describe("remoteCheckPolicy", () => {
  it("平台白名单：只保留勾选平台，缺省/空按全部", () => {
    expect(resolveEnabledCheckRemotes(configured, ["gitee"]).map((r) => r.name)).toEqual(["ge"])
    expect(resolveEnabledCheckRemotes(configured, []).map((r) => r.name)).toEqual(["gh", "ge", "cnb"])
    expect(resolveEnabledCheckRemotes(configured, undefined)).toHaveLength(3)
  })

  it("只配置未勾选平台：hasEnabledRemotes=false，整项目跳过", () => {
    const plan = planRemoteCheck({
      configured: [{ key: "github", name: "gh" }],
      enabledPlatforms: ["gitee"],
      isFresh: () => false,
      isCoolingDown: () => false,
    })
    expect(plan).toEqual({ hasEnabledRemotes: false, requestRemotes: [], coolingCount: 0, allFresh: true })
  })

  it("勾选内混合：已新鲜排除、冷却中计数但不请求、其余按原顺序请求", () => {
    const plan = planRemoteCheck({
      configured,
      enabledPlatforms: ["github", "gitee", "cnb"],
      isFresh: (name) => name === "gh",
      isCoolingDown: (name) => name === "cnb",
    })
    expect(plan).toMatchObject({ hasEnabledRemotes: true, requestRemotes: ["ge"], coolingCount: 1, allFresh: false })
  })

  it("全部启用远程新鲜：allFresh=true、不发请求；force 忽略新鲜度且不受冷却阻挡", () => {
    const freshPlan = planRemoteCheck({
      configured,
      enabledPlatforms: ["gitee"],
      isFresh: () => true,
      isCoolingDown: () => true,
    })
    expect(freshPlan).toMatchObject({ requestRemotes: [], allFresh: true, coolingCount: 0 })

    const forcePlan = planRemoteCheck({
      configured,
      enabledPlatforms: ["gitee", "cnb"],
      force: true,
      isFresh: () => true,
      isCoolingDown: () => true,
    })
    expect(forcePlan).toMatchObject({ requestRemotes: ["ge", "cnb"], coolingCount: 0, allFresh: false })
  })
})
