/**
 * 灵感生成器 — 类型定义 + 预设分类常量 + IdeaGeneratorManager 类
 * 双形态承载（addTab 自定义页签 + openWindow 浮动窗口），生成逻辑由 composable 负责
 */
import type { Plugin } from "siyuan"
import {
  createVueTabApp,
  type TabAppHandle,
} from "@/utils/vueAppHelper"
import type { IconKey } from "@/config/icons"
import IdeaGeneratorPanel from "../index.vue"

/** 预设灵感分类（共享常量：供分类选择器 UI 与 prompt 构建复用） */
export interface IdeaCategory {
  id: string
  /** 分类标签 i18n 键（如 ideaGenerator.category.desktopTool） */
  labelKey: string
  /** 已注册图标键（icons.ts COMMON_ICONS） */
  icon: IconKey
}

export const IDEA_CATEGORIES: IdeaCategory[] = [
  { id: "desktop-tool", labelKey: "ideaGenerator.category.desktopTool", icon: "ideaCatDesktop" },
  { id: "cli-script", labelKey: "ideaGenerator.category.cliScript", icon: "ideaCatCli" },
  { id: "siyuan-plugin", labelKey: "ideaGenerator.category.siyuanPlugin", icon: "ideaCatSiyuan" },
  { id: "web-app", labelKey: "ideaGenerator.category.webApp", icon: "ideaCatWeb" },
  { id: "productivity", labelKey: "ideaGenerator.category.productivity", icon: "ideaCatProductivity" },
  { id: "automation", labelKey: "ideaGenerator.category.automation", icon: "ideaCatAutomation" },
]

/** 单条灵感 */
export interface IdeaItem {
  id: string
  title: string
  description: string
}

/** 引导发散阶段 */
export type GuideStage = "input" | "guiding" | "ideas"

/** 引导发散中的单个方向选项 */
export interface GuideDirection {
  id: string
  label: string
  description: string
}

/** 灵感生成器 i18n 键接口 */
export interface IdeaGeneratorI18n {
  title?: string
  keywordPlaceholder?: string
  categoryLabel?: string
  generate?: string
  generating?: string
  regenerate?: string
  cancel?: string
  empty?: string
  emptyHint?: string
  copy?: string
  copied?: string
  expand?: string
  collapse?: string
  refine?: string
  refineLoading?: string
  refineCancel?: string
  detailTitle?: string
  detailDescription?: string
  detailPlan?: string
  detailPlanEmpty?: string
  copyDetail?: string
  statusDone?: string
  generateError?: string
  refineError?: string
  // 引导发散相关
  quickTab?: string
  guideTab?: string
  guideTopicPlaceholder?: string
  guideTopicHint?: string
  guideStart?: string
  guideChooseHint?: string
  guideRegenerate?: string
  guideStepBack?: string
  guideDiverge?: string
  guideRestart?: string
  guideEmptyTopic?: string
  guideDirectionsLoading?: string
  logDirections?: string
  logResultCount?: string
}

export const TAB_TYPE = "idea-generator-tab"

/**
 * Manager：管理自定义 Tab 模型与独立窗口生命周期。
 * 数据/生成状态由 index.vue 内 composable 统一负责。
 */
export class IdeaGeneratorManager {
  private tab: TabAppHandle
  private readonly boundOpenHandler: () => void

  constructor(plugin: Plugin) {
    this.boundOpenHandler = () => {
      void this.open()
    }
    this.tab = createVueTabApp(plugin, IdeaGeneratorPanel, {
      type: TAB_TYPE,
      icon: "iconLightbulb",
      title: plugin => (plugin.i18n as any)?.ideaGenerator?.title || "灵感生成器",
      props: plugin => ({
        plugin,
        i18n: (plugin.i18n as any)?.ideaGenerator || {},
      }),
      floatingWidth: 1000,
      floatingHeight: 700,
      onOpenTabError: (error) => {
        console.error("[IdeaGenerator] openTab failed:", error)
      },
      onOpenWindowError: (error) => {
        console.error("[IdeaGenerator] openWindow failed, tab stays in main window:", error)
      },
    })
    // 监听全局打开事件（来自超级面板/快捷键的跨功能联动），destroy 时移除
    window.addEventListener("openIdeaGenerator", this.boundOpenHandler)
  }

  /**
   * 打开灵感生成器（主窗口 tab）：openTab 创建/聚焦自定义页签。
   * 页签已打开时思源会直接聚焦它。
   */
  public async open() {
    await this.tab.open()
  }

  /** 打开灵感生成器（独立浮动窗口）：先创建/聚焦主窗口页签，再移入浮动窗口 */
  public async openFloating() {
    await this.tab.openFloating()
  }

  public destroy() {
    window.removeEventListener("openIdeaGenerator", this.boundOpenHandler)
    this.tab.unmount()
  }
}

let _instance: IdeaGeneratorManager | null = null

/** 公共 API：打开灵感生成器窗口 */
export function showIdeaGenerator(plugin?: Plugin) {
  const mounted = plugin
    ? (plugin as any).__ideaGenerator as IdeaGeneratorManager | undefined
    : undefined
  if (mounted) {
    void mounted.open()
    return
  }
  if (!_instance && plugin) {
    _instance = new IdeaGeneratorManager(plugin)
  }
  void _instance?.open()
}
