// 失败处理去向：把一条失败记录映射到已有的项目 / 全局操作入口，不在这里触发重试
import type { OpFailureInfo } from "../types/pipeline"
import { GLOBAL_PIPELINE_SCOPE } from "../types/pipeline"
import type { AnalysisSubTabId } from "./statisticsTabs"

/** 流水线失败可回到的处理位置；只涉及现有面板与子页签 */
export type PipelineRemediation =
  | { readonly view: "list"; readonly projectId: string }
  | { readonly view: "stats" }
  | { readonly view: "analysis"; readonly analysisTab: AnalysisSubTabId }
  | { readonly view: "report" }
  | { readonly view: "repoclean" }

/**
 * 解析失败记录对应的处理入口。
 * @param failure - 失败所属入口与项目作用域。
 * @returns 可导航的目标；项目已删或入口未知时不提供假入口。
 */
export function remediationForFailure(
  failure: Pick<OpFailureInfo, "entryId" | "scope">,
): PipelineRemediation | undefined {
  const { entryId, scope } = failure
  if (scope === undefined) return undefined
  if (scope !== GLOBAL_PIPELINE_SCOPE) {
    return scope.length > 0 ? { view: "list", projectId: scope } : undefined
  }
  switch (entryId) {
    case "stats":
      return { view: "stats" }
    case "analysis":
      return { view: "analysis", analysisTab: "overview" }
    case "lineStats":
      return { view: "analysis", analysisTab: "linestats" }
    case "report":
      return { view: "report" }
    case "repoScan":
      return { view: "repoclean" }
    default:
      return undefined
  }
}
