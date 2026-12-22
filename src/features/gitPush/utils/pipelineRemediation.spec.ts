import { describe, expect, it } from "vitest"
import { GLOBAL_PIPELINE_SCOPE } from "../types/pipeline"
import { remediationForFailure } from "./pipelineRemediation"

describe("pipelineRemediation", () => {
  it("项目级失败回到对应项目", () => {
    expect(remediationForFailure({ entryId: "push", scope: "p1" }))
      .toEqual({ view: "list", projectId: "p1" })
    expect(remediationForFailure({ entryId: "commit", scope: "p1" }))
      .toEqual({ view: "list", projectId: "p1" })
  })

  it("全局失败映射到各自已有视图，行数入口保留行数子页签", () => {
    expect(remediationForFailure({ entryId: "stats", scope: GLOBAL_PIPELINE_SCOPE }))
      .toEqual({ view: "stats" })
    expect(remediationForFailure({ entryId: "analysis", scope: GLOBAL_PIPELINE_SCOPE }))
      .toEqual({ view: "analysis", analysisTab: "overview" })
    expect(remediationForFailure({ entryId: "lineStats", scope: GLOBAL_PIPELINE_SCOPE }))
      .toEqual({ view: "analysis", analysisTab: "linestats" })
    expect(remediationForFailure({ entryId: "report", scope: GLOBAL_PIPELINE_SCOPE }))
      .toEqual({ view: "report" })
    expect(remediationForFailure({ entryId: "repoScan", scope: GLOBAL_PIPELINE_SCOPE }))
      .toEqual({ view: "repoclean" })
  })

  it("缺少作用域、空项目或未知全局入口时不提供入口", () => {
    expect(remediationForFailure({ entryId: "push", scope: undefined })).toBeUndefined()
    expect(remediationForFailure({ entryId: "push", scope: "" })).toBeUndefined()
    expect(remediationForFailure({ entryId: "unknown", scope: GLOBAL_PIPELINE_SCOPE }))
      .toBeUndefined()
  })
})
