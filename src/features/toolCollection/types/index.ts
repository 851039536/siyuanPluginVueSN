/**
 * 工具合集 - 类型定义 + 独立窗口 Manager 类
 *
 * 承载方案（纯官方 API，双形态）：
 * 1. 底部面板：index.ts 挂载到 document.body，模块级 ref 控制显隐。
 * 2. 独立窗口：plugin.addTab 注册自定义 Tab 模型 → openTab 创建页签 → openWindow 移入浮动窗口。
 */
import type { Plugin } from "siyuan"
import type { Component } from "vue"
import {
  createVueTabApp,
  type TabAppHandle,
} from "@/utils/vueAppHelper"
import ToolCollectionPanel from "../index.vue"

/** 工具 Tab 元数据 */
export interface ToolMeta {
  /** 工具唯一标识 */
  id: string
  /** 显示标签（回退文本） */
  label: string
  /** 工具组件（可选，用于动态渲染） */
  component?: Component
}

/** 工具合集自定义页签类型 */
export const TOOL_COLLECTION_TAB_TYPE = "tool-collection-tab"

/** 面板可调维度 */
export type PanelDimension = "width" | "height"

/**
 * 面板尺寸边界与样式常量
 * 共用于三处：index.vue 头部调整按钮组、usePanelResize 持久化校验、useDragResize 拖拽钳制
 */
export const PANEL_WIDTH_MIN = 500
export const PANEL_WIDTH_MAX = 1600
/** 单位 vh */
export const PANEL_HEIGHT_MIN = 30
/** 单位 vh */
export const PANEL_HEIGHT_MAX = 100
/** overlay 模式面板最大高度（避让状态栏与底部留白）；styles/index.scss 中同值需保持一致 */
export const PANEL_MAX_HEIGHT = "calc(88vh - 36px)"

/**
 * Manager：管理工具合集自定义页签与独立窗口生命周期。
 * 打开独立窗口：先创建/聚焦主窗口页签（openTab），再移入浮动窗口（openWindow），
 * 关闭浮动窗口时思源会自动把页签移回主窗口，无需反向操作。
 */
export class ToolCollectionManager {
  private tab: TabAppHandle

  constructor(plugin: Plugin) {
    this.tab = createVueTabApp(plugin, ToolCollectionPanel, {
      type: TOOL_COLLECTION_TAB_TYPE,
      icon: "iconToolCollection",
      title: plugin => (plugin.i18n as any)?.toolCollection || "工具合集",
      props: plugin => ({
        plugin,
        mode: "tab",
      }),
      floatingWidth: 1280,
      floatingHeight: 800,
      onOpenTabError: (error) => {
        console.error("[ToolCollection] openTab failed:", error)
      },
      onOpenWindowError: (error) => {
        console.error("[ToolCollection] openWindow failed, tab stays in main window:", error)
      },
    })
  }

  /** 打开工具合集（独立浮动窗口）：先创建/聚焦主窗口页签，再移入浮动窗口 */
  public async openFloating() {
    await this.tab.openFloating()
  }

  public destroy() {
    this.tab.unmount()
  }
}
