/**
 * 组件预览 — 类型定义 + PreviewManager 类 + 公开 API
 *
 * 承载方案（纯官方 API，双形态）：
 * 1. 主窗口 tab：plugin.addTab 注册自定义 Tab 模型 → openTab({custom}) 创建页签。
 * 2. 独立窗口：openWindow({tab}) 把同一页签移入浮动窗口，可随时移回（关闭浮动窗口）。
 */
import type { Plugin } from "siyuan"
import type { Component, VNode } from "vue"
import { reportOperation } from "@/utils/operationLog"
import {
  createVueTabApp,
  type TabAppHandle,
  type TabOpenFloatingResult,
} from "@/utils/vueAppHelper"
import ComponentPreviewPanel from "../index.vue"

// 组件尺寸档位类型与常量独立成文件（无 vue/plugin 依赖），此处统一转出保持对外入口一致
export type {
  ComponentSize,
  SizeOption,
} from "./size"
export {
  COMPONENT_SIZES,
  DEFAULT_COMPONENT_SIZE,
  isComponentSize,
} from "./size"

/** 组件预览功能面板用到的 i18n 键（值来自 plugin.i18n.componentPreview） */
export interface I18n {
  title?: string
  subtitle?: string
  searchPlaceholder?: string
  noMatch?: string
  copyCode?: string
  copied?: string
  viewCode?: string
  hideCode?: string
  openFloatingWindow?: string
  sizeXsmall?: string
  sizeSmall?: string
  sizeMedium?: string
  sizeLarge?: string
  /** 档位切换分组的无障碍名称（role="group" 的 aria-label） */
  sizeLabel?: string
  /** 操作日志文案（只含动作/模式/长度，不含代码正文） */
  logPreviewTitle?: string
  logOpenFailed?: string
  logFactWindowMode?: string
  logWindowMain?: string
  logWindowFloating?: string
  logFactChars?: string
  logCopyFailed?: string
}

/** 单个用法示例（props 组合 + 默认插槽文本 + 对应可复制代码） */
export interface PreviewExample {
  /** 示例标题（数据文件内中文文案） */
  title: string
  /** 透传给组件的 props 组合 */
  props?: Record<string, any>
  /** 默认插槽文本（无插槽需求的组件省略） */
  slotText?: string
  /**
   * 复合示例的自定义插槽渲染（入参为注入全局档位后的实际渲染 props）。
   * 存在时优先于 slotText，用于 InputGroup 这类默认插槽需放多个子组件的示例。
   */
  render?: (props: Record<string, any>) => VNode | VNode[]
  /**
   * 具名 / 作用域插槽渲染：键为插槽名，值为接收该插槽作用域参数的 VNode 工厂。
   * 工厂可能被多次调用（如列表类组件每个事件一次），因此必须在工厂内部新建 VNode，不可复用同一实例。
   * 第二个入参是**注入全局档位后的实际渲染 props** —— 插槽里放了共享控件（Button / Input 等）时，
   * 用它把同档 `size` 透传给这些控件，避免容器档位与内部控件脱节（Toolbar 即此用法）。
   */
  slots?: Record<string, (
    slotProps: Record<string, any>,
    exampleProps: Record<string, any>,
  ) => VNode | VNode[]>
  /** 与该示例等价的可复制 Vue 模板代码 */
  code: string
}

/** 组件预览分组：一个共享组件一个分组 */
export interface PreviewGroup {
  /** 分组 id（锚点用，如 "button"） */
  id: string
  /** 组件引用 */
  component: Component
  /** 组件显示名（如 "Button"） */
  name: string
  /** 中文说明（数据文件内文案） */
  summary: string
  /** 该组件的 import 代码（分区头部展示，可复制） */
  importCode: string
  /** 该组件是否支持 size 档位（支持时，未显式指定 size 的示例会注入全局尺寸档位） */
  sizeable?: boolean
  /** 用法示例列表 */
  examples: PreviewExample[]
}

export const TAB_TYPE = "component-preview-tab"

/** 只读预览动作的最小记录间隔（毫秒）：显式执行才记，并限制频率 */
const PREVIEW_LOG_MIN_INTERVAL_MS = 10_000

/** Manager：管理自定义 Tab 模型与独立窗口生命周期 */
export class PreviewManager {
  private plugin: Plugin
  private tab: TabAppHandle
  private readonly boundOpenHandler: () => void
  private lastPreviewLoggedAt = 0
  /** 最近一次 openFloating 的结果（宿主回调写入，供操作日志区分成功/部分失败/失败） */
  private lastFloatingResult: TabOpenFloatingResult | null = null

  constructor(plugin: Plugin) {
    this.plugin = plugin
    this.boundOpenHandler = () => {
      void this.open()
    }
    this.tab = createVueTabApp(plugin, ComponentPreviewPanel, {
      type: TAB_TYPE,
      icon: "iconComponentPreview",
      // 标题在每次打开时按当前 i18n 解析；缺失时回退中文
      title: plugin => (plugin.i18n as any)?.componentPreview?.title || "组件预览",
      props: plugin => ({
        plugin,
        i18n: (plugin.i18n as any)?.componentPreview || {},
      }),
      floatingWidth: 1160,
      floatingHeight: 780,
      onOpenTabError: (error) => {
        console.error("[ComponentPreview] openTab failed:", error)
      },
      onOpenWindowError: (error) => {
        console.error("[ComponentPreview] openWindow failed, tab stays in main window:", error)
      },
      onOpenFloatingResult: (result) => {
        this.lastFloatingResult = result
      },
    })
    // 监听超级面板 action 派发的全局打开事件，destroy 时移除
    window.addEventListener("openComponentPreview", this.boundOpenHandler)
  }

  /** 读取 componentPreview 分片中的日志文案（缺失时回退中文常量） */
  private previewLogText(key: string, fallback: string): string {
    return (this.plugin.i18n as any)?.componentPreview?.[key] || fallback
  }

  /**
   * 记录一次显式预览动作（显式打开/预览属只读主要动作）。
   * 以最小记录间隔限制频率，避免重复打开 / 快速切换刷屏。
   */
  private reportPreview(
    outcome: "success" | "partial" | "failed",
    startedAt: number,
    windowMode: "main" | "floating",
    error?: string,
  ) {
    const now = Date.now()
    if (now - this.lastPreviewLoggedAt < PREVIEW_LOG_MIN_INTERVAL_MS) return
    this.lastPreviewLoggedAt = now
    reportOperation({
      module: "componentPreview",
      action: "componentPreview.preview",
      title: this.previewLogText("logPreviewTitle", "预览组件库"),
    }, {
      outcome,
      facts: [
        {
          label: this.previewLogText("logFactWindowMode", "打开方式"),
          value: windowMode === "main"
            ? this.previewLogText("logWindowMain", "主窗口")
            : this.previewLogText("logWindowFloating", "独立窗口"),
        },
      ],
      error,
      durationMs: Math.max(0, now - startedAt),
    })
  }

  /**
   * 打开组件预览（主窗口 tab）：openTab 创建/聚焦自定义页签（文档化 API，
   * custom.id = 插件名 + tab.type）。页签已打开时思源会直接聚焦它。
   */
  public async open() {
    const startedAt = Date.now()
    const tab = await this.tab.open()
    if (tab) {
      this.reportPreview("success", startedAt, "main")
    } else {
      this.reportPreview("failed", startedAt, "main", this.previewLogText("logOpenFailed", "打开组件预览失败"))
    }
  }

  /** 打开组件预览（独立浮动窗口）：先创建/聚焦主窗口页签，再移入浮动窗口 */
  public async openFloating() {
    const startedAt = Date.now()
    this.lastFloatingResult = null
    await this.tab.openFloating()
    if (this.lastFloatingResult === "window-failed") {
      // 页签已创建但移入浮动窗口失败：保留主窗口页签，记为部分成功
      this.reportPreview("partial", startedAt, "floating", this.previewLogText("logOpenFailed", "打开组件预览失败"))
      return
    }
    if (this.lastFloatingResult !== "opened") {
      this.reportPreview("failed", startedAt, "floating", this.previewLogText("logOpenFailed", "打开组件预览失败"))
      return
    }
    this.reportPreview("success", startedAt, "floating")
  }

  public destroy() {
    window.removeEventListener("openComponentPreview", this.boundOpenHandler)
    this.tab.unmount()
  }
}

let _instance: PreviewManager | null = null

/** 公共 API：打开组件预览窗口 */
export function showComponentPreview(plugin?: Plugin) {
  const mounted = plugin
    ? (plugin as any).__componentPreview as PreviewManager | undefined
    : undefined
  if (mounted) {
    void mounted.open()
    return
  }
  if (!_instance && plugin) {
    _instance = new PreviewManager(plugin)
  }
  void _instance?.open()
}
