import type { App as VueApp } from "vue"
/**
 * 悬浮框功能模块
 * 在视口右侧居中显示一个可展开的悬浮框（fixed 浮层，不进入思源布局树）
 */
import { Plugin } from "siyuan"
import { createApp } from "vue"
import FloatingBox from "./index.vue"

export type { FloatingTool } from "./types"

interface FloatingBoxInstance {
  destroy: () => void
}

let vueApp: VueApp | null = null
let container: HTMLElement | null = null

export function registerFloatingBox(plugin: Plugin): void {
  container = document.createElement("div")
  container.id = "floating-box-container"
  // 根因：悬浮框是视口 fixed 浮层，不能插入思源 #layouts 布局树。
  // 之前套用 .vp-dock-root（width: 100%）且作为 #layouts 的普通 flex 子项，
  // 在独立窗口的横向布局里会占满宽度，把页签面板挤到 min-width: 8px。
  // 这里改为 body 直属的 0×0 fixed 容器，不参与布局测量。
  container.classList.add("vp-floating-box-root")
  document.body.appendChild(container)

  vueApp = createApp(FloatingBox, {
    plugin,
  })

  try {
    vueApp.mount(container)
  } catch (error) {
    console.error("悬浮框挂载失败:", error)
  }

  ;(plugin as Plugin & { __floatingBox: FloatingBoxInstance }).__floatingBox = {
    destroy: () => {
      if (vueApp && container) {
        vueApp.unmount()
        container.remove()
        vueApp = null
        container = null
      }
    },
  }
}
