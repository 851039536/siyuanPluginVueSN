/**
 * 极简浏览器 — 类型定义 + BrowserManager 类 + 公开 API
 *
 * 承载方案（纯官方 API，双形态）：
 * 1. 主窗口 tab：plugin.addTab 注册自定义 Tab 模型 → openTab({custom}) 创建页签。
 * 2. 独立窗口：openWindow({tab}) 把同一页签移入浮动窗口，可随时移回（关闭浮动窗口）。
 */
import type { Plugin } from "siyuan"
import {
  createVueTabApp,
  type TabAppHandle,
} from "@/utils/vueAppHelper"
import { closeSharedWebsiteStorage } from "@/utils/sharedStorage/websiteStorage"
import MinimalBrowserPanel from "../index.vue"

export interface I18n {
  title?: string
  back?: string
  forward?: string
  refresh?: string
  home?: string
  addressPlaceholder?: string
  favorite?: string
  unfavorite?: string
  favoritesTitle?: string
  noFavorites?: string
  resizeSidebar?: string
  collapseSidebar?: string
  expandSidebar?: string
  saveFavoriteTitle?: string
  favoriteName?: string
  favoriteNamePlaceholder?: string
  save?: string
  cancel?: string
  editName?: string
  delete?: string
  confirmDelete?: string
  openExternal?: string
  openFloatingWindow?: string
  settings?: string
  settingsTitle?: string
  homeUrl?: string
  homeUrlPlaceholder?: string
  homeUrlDesc?: string
  invalidUrl?: string
  saveSuccess?: string
  saveFailed?: string
  favoriteAdded?: string
  favoriteRemoved?: string
  noHomeConfigured?: string
  /** 操作日志：动作标题与安全失败说明 */
  logFavoriteAdd?: string
  logFavoriteRename?: string
  logFavoriteRemove?: string
  logNavigate?: string
  logOpenExternal?: string
  logOpenExternalFailed?: string
  logSaveSettings?: string
}

export const TAB_TYPE = "minimal-browser-tab"

/**
 * Manager：管理自定义 Tab 模型与独立窗口生命周期。
 * 数据/导航状态由 index.vue 内 composable 统一负责。
 */
export class BrowserManager {
  private tab: TabAppHandle
  private readonly boundOpenHandler: () => void

  constructor(plugin: Plugin) {
    this.boundOpenHandler = () => {
      void this.open()
    }
    this.tab = createVueTabApp(plugin, MinimalBrowserPanel, {
      type: TAB_TYPE,
      icon: "iconEarth",
      title: plugin => (plugin.i18n as any)?.minimalBrowser?.title || "极简浏览器",
      props: plugin => ({
        plugin,
        i18n: (plugin.i18n as any)?.minimalBrowser || {},
      }),
      floatingWidth: 1100,
      floatingHeight: 760,
      onOpenTabError: (error) => {
        console.error("[MinimalBrowser] openTab failed:", error)
      },
      onOpenWindowError: (error) => {
        console.error("[MinimalBrowser] openWindow failed, tab stays in main window:", error)
      },
    })
    // 监听全局打开事件（来自超级面板/状态栏的跨功能联动），destroy 时移除
    window.addEventListener("openMinimalBrowser", this.boundOpenHandler)
  }

  /**
   * 打开极简浏览器（主窗口 tab）：openTab 创建/聚焦自定义页签（文档化 API，
   * custom.id = 插件名 + tab.type）。页签已打开时思源会直接聚焦它。
   * 若当前已在独立窗口中，会先把页签移回主窗口再聚焦。
   */
  public async open() {
    await this.tab.open()
  }

  /** 打开极简浏览器（独立浮动窗口）：先创建/聚焦主窗口页签，再移入浮动窗口 */
  public async openFloating() {
    await this.tab.openFloating()
  }

  public destroy() {
    window.removeEventListener("openMinimalBrowser", this.boundOpenHandler)
    this.tab.unmount()
    // 释放共享书签存储单例（与 websiteNavigation 共用，close 幂等）
    closeSharedWebsiteStorage()
  }
}

let _instance: BrowserManager | null = null

/** 公共 API：打开极简浏览器窗口 */
export function showMinimalBrowser(plugin?: Plugin) {
  const mounted = plugin
    ? (plugin as any).__minimalBrowser as BrowserManager | undefined
    : undefined
  if (mounted) {
    void mounted.open()
    return
  }
  if (!_instance && plugin) {
    _instance = new BrowserManager(plugin)
  }
  void _instance?.open()
}
