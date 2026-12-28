/**
 * 文档分析 — 独立窗口 Manager 类
 *
 * 承载方案（纯官方 API，双形态）：
 * 1. Dock 侧边栏：index.ts 经 createVueDockApp 挂载。
 * 2. 独立窗口：plugin.addTab 注册自定义 Tab 模型 → openTab 创建页签 → openWindow 移入浮动窗口。
 *    自定义页签注册/挂载/open/openFloating 由 createVueTabApp 统一承载。
 */
import type { Plugin } from "siyuan"
import {
  createVueTabApp,
  type TabAppHandle,
} from "@/utils/vueAppHelper"
import DocAnalysisPanel from "../index.vue"
import { getDocAnalysisI18n } from "./i18n"

/** 文档分析自定义页签类型 */
export const DOC_ANALYSIS_TAB_TYPE = "doc-analysis-tab"

/**
 * Manager：管理文档分析自定义页签与独立窗口生命周期。
 * 打开独立窗口：先创建/聚焦主窗口页签（openTab），再移入浮动窗口（openWindow），
 * 关闭浮动窗口时思源会自动把页签移回主窗口，无需反向操作。
 */
export class DocAnalysisManager {
  private tab: TabAppHandle

  constructor(plugin: Plugin) {
    this.tab = createVueTabApp(plugin, DocAnalysisPanel, {
      type: DOC_ANALYSIS_TAB_TYPE,
      icon: "iconDocAnalysis",
      title: plugin => (plugin.i18n as any)?.docAnalysis?.title || "文档分析",
      props: plugin => ({
        plugin,
        i18n: getDocAnalysisI18n(plugin),
      }),
      floatingWidth: 1280,
      floatingHeight: 800,
      onOpenTabError: (error) => {
        console.error("[文档分析] 打开页签失败:", error)
      },
      onOpenWindowError: (error) => {
        console.error("[文档分析] 打开独立窗口失败，页签保留在主窗口:", error)
      },
    })
  }

  /** 打开文档分析（独立浮动窗口）：先创建/聚焦主窗口页签，再移入浮动窗口 */
  public async openFloating() {
    await this.tab.openFloating()
  }

  public destroy() {
    this.tab.unmount()
  }
}
