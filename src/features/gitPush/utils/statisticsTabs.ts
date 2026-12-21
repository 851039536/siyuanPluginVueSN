/**
 * 统计中心分区的纯逻辑
 *
 * 从 index.vue 抽出：视图判定与 Tab 项映射不依赖组件实例，便于在 Node 环境单测。
 */
import type { SectionTabItem } from "../components/common/sectionTabs"
import type { IconKey } from "@/components/kit/icons"
import type { PanelView } from "../types"

/** 统计中心顶部一级分区：提交概览、规则检查、行数排行各自占一个入口 */
export type StatisticsTabId = "stats" | "analysis" | "rulecheck" | "linestats" | "report"

/** 「提交分析」物理视图内部的视角；与顶部一级分区共用同一份状态 */
export type AnalysisSubTabId = "overview" | "rulecheck" | "linestats"

/** 统计中心覆盖的三个物理视图（规则检查/行数排行复用 analysis 面板） */
export const STATISTICS_VIEWS: readonly StatisticsTabId[] = ["stats", "analysis", "report"]

/** 当前视图是否属于统计中心（决定是否渲染内部分区 Tab 条） */
export function isStatisticsView(view: PanelView): boolean {
  return (STATISTICS_VIEWS as readonly PanelView[]).includes(view)
}

/** 分区配置（label 取自中文文案表；缺键回落空串，不把 undefined 泄漏进模板） */
export function buildStatisticsTabItems(
  i18n: Record<string, unknown>,
): SectionTabItem<StatisticsTabId>[] {
  return [
    { id: "stats", label: String(i18n.statsStatusTab ?? ""), icon: "chartLine" as IconKey },
    { id: "analysis", label: String(i18n.analysisView ?? ""), icon: "chartTimelineVariant" as IconKey },
    {
      id: "rulecheck",
      label: String(i18n.analysisTabRuleCheck ?? ""),
      hint: String(i18n.ruleCheckView ?? ""),
      icon: "clipboardCheckOutline" as IconKey,
    },
    {
      id: "linestats",
      label: String(i18n.analysisTabLineStats ?? ""),
      hint: String(i18n.lineStatsView ?? ""),
      icon: "codeTags" as IconKey,
    },
    { id: "report", label: String(i18n.reportView ?? ""), icon: "chartCandlestick" as IconKey },
  ]
}

/**
 * 分区 v-model 的读值：analysis 物理视图按内部视角投影到顶部对应入口；
 * 非统计视图回落项目状态。
 */
export function readStatisticsTab(
  view: PanelView,
  analysisTab: AnalysisSubTabId = "overview",
): StatisticsTabId {
  if (!isStatisticsView(view)) return "stats"
  if (view === "analysis") return analysisTab === "overview" ? "analysis" : analysisTab
  return view as StatisticsTabId
}
