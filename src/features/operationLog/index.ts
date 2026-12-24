/**
 * 操作日志功能入口
 *
 * Dock 页面只是共享记录服务的观察窗；记录服务先于功能注册创建，并独立持有
 * 生命周期。本入口仅挂载 / 卸载页面，关闭功能后历史文件保留，重新启用可读。
 */
import type { Plugin } from "siyuan"
import type { DockAppHandle } from "@/utils/vueAppHelper"
import { getOperationLogService } from "@/utils/operationLog"
import { createVueDockApp } from "@/utils/vueAppHelper"
import OperationLogPanel from "./index.vue"

const DOCK_TYPE = "operation-log-dock"
const DOCK_ICON = "iconOperationLog"

interface OperationLogI18n {
  [key: string]: any
}

function operationLogI18n(plugin: Plugin): OperationLogI18n {
  return ((plugin.i18n as any)?.operationLog ?? {}) as OperationLogI18n
}

class OperationLogFeature {
  private readonly dock: DockAppHandle

  constructor(plugin: Plugin) {
    const i18n = operationLogI18n(plugin)
    this.dock = createVueDockApp(plugin, OperationLogPanel, {
      icon: DOCK_ICON,
      title: i18n.title || "操作日志",
      type: DOCK_TYPE,
      width: 520,
      i18n,
    })
  }

  destroy(): void {
    this.dock.unmount()
  }
}

/** 注册操作日志（Dock 侧边栏页面；记录服务由插件入口单独持有）。 */
export function registerOperationLog(plugin: Plugin): void {
  plugin.addIcons(
    `<symbol id="${DOCK_ICON}" viewBox="0 0 24 24">`
    + `<path fill="currentColor" d="M13.5,8H12V13L16.28,15.54L17,14.33L13.5,12.25V8M13,3A9,9 0 0,0 4,12H1L4.96,16.03L9,12H6A7,7 0 0,1 13,5A7,7 0 0,1 20,12A7,7 0 0,1 13,19C11.07,19 9.32,18.21 8.06,16.94L6.64,18.36C8.27,20 10.5,21 13,21A9,9 0 0,0 22,12A9,9 0 0,0 13,3Z"/>`
    + `</symbol>`,
  )

  const existing = (plugin as any).__operationLogFeature as { destroy?: () => void } | undefined
  existing?.destroy?.()
  if (!getOperationLogService()?.getHealth().enabled) return

  const instance = new OperationLogFeature(plugin)
  ;(plugin as any).__operationLogFeature = instance
}
