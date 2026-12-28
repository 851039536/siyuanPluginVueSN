/**
 * Vue 应用辅助工具
 *
 * 封装重复的 Vue 应用创建模式，包括：
 * - Dock 侧边栏面板挂载
 * - 自定义页签 / 独立浮动窗口承载
 * - Modal 遮罩弹窗挂载
 */
import type {
  Plugin,
  Tab,
} from "siyuan"
import {
  openTab,
  openWindow,
} from "siyuan"
import type {
  Component,
  App as VueApp,
} from "vue"
import {
  createApp,
  h,
} from "vue"

/** Modal 遮罩层 z-index（高于思源内置弹窗） */
const MODAL_MASK_Z_INDEX = 10000

// ============================================================
// Dock 侧边栏面板
// ============================================================

/** Dock 配置选项 */
export interface DockAppOptions {
  /** 侧边栏位置 */
  position?: "RightTop" | "RightBottom" | "LeftTop" | "LeftBottom"
  /** 宽度 */
  width?: number
  /** 图标名称 */
  icon: string
  /** 标题 */
  title: string
  /** Dock 类型标识 */
  type: string
  /** 传递给组件的 i18n 对象 */
  i18n?: Record<string, any>
  /** 额外传递给组件的 props */
  extraProps?: Record<string, any>
}

/** Dock 面板实例句柄（供 manager 在插件卸载时主动卸载；思源 destroy 之外的第二条保险） */
export interface DockAppHandle {
  /** 卸载 Vue app 并移除容器（幂等） */
  unmount: () => void
}

/**
 * 创建并注册一个基于 Vue 组件的 Dock 侧边栏面板
 *
 * 消除 resourceManager / rssReader / wordQuery / unitConverter / statistics
 * 中重复的 container + createApp + mount + appendChild 模式。
 *
 * ⚠️ 生命周期必须显式卸载（勿回退为「交给 GC」）：
 *   - 思源 `addDock` 的 `destroy` 回调是 Custom 被移除时唯一的通知点，Dock 隐藏不会触发；
 *   - Vue 的 `onUnmounted` 不会被「DOM 从文档树移除」自动触发，而探测器/定时器/
 *     document 监听会钉住整棵组件树，DOM 移除后不会回收（详见 docs/gitPush-memory-cpu-review.md）。
 *   故这里：init 幂等（重建先卸载旧实例）+ 注册 destroy + 返回卸载句柄。
 */
export function createVueDockApp(
  plugin: Plugin,
  component: Component,
  options: DockAppOptions,
): DockAppHandle {
  const {
    position = "RightTop",
    width = 380,
    icon,
    title,
    type,
    i18n,
    extraProps = {},
  } = options

  let app: VueApp | null = null
  let container: HTMLElement | null = null

  /**
   * 卸载旧实例（幂等）：先 unmount 触发组件 onUnmounted 清理副作用，再移除容器。
   * ⚠️ 先把引用置空再 unmount：组件的清理钩子若抛错（异步卸载/第三方 cleanup 异常），
   * 状态也必须已复位，否则下一次 Dock 重建会因 app 非空而重复 unmount 或直接中断 init。
   */
  const unmount = () => {
    const currentApp = app
    const currentContainer = container
    app = null
    container = null
    if (currentApp) {
      try {
        currentApp.unmount()
      } catch (e) {
        console.error("[vueAppHelper] Dock 组件卸载失败（已忽略，继续重建）:", e)
      }
    }
    currentContainer?.remove()
  }

  plugin.addDock({
    config: {
      position,
      size: {
        width,
        height: 0,
      },
      icon,
      title,
      show: false,
    },
    data: {},
    type,
    init: function (this: { element?: Element }) {
      // 布局重建/重复 init 时先卸载旧实例，避免定时器、fs.watch、window 监听叠加
      unmount()
      const nextContainer = document.createElement("div")
      // 全局基准字号类：index.scss 中 .vp-dock-root 统一设为 $font-size-xs(12px)
      // vp-dock-panel 仅标记 Dock 面板（移动端安全区只应作用于此，不能波及全局宿主与页签容器）
      nextContainer.classList.add("vp-dock-root", "vp-dock-panel")
      nextContainer.style.height = "100%"
      nextContainer.style.overflow = "hidden"

      const nextApp = createApp({
        setup() {
          return () => h(component as any, {
            // i18n 未传时不传该 prop，避免空对象以 attr 形式落到组件根元素
            ...(i18n ? { i18n } : {}),
            plugin,
            ...extraProps,
          })
        },
      })

      try {
        nextApp.mount(nextContainer)
        // addDock 的 init 回调通过 this 指向 Dock 模型，this.element 为 Dock 容器 DOM
        this.element?.appendChild(nextContainer)
      } catch (e) {
        // 组件 setup 抛错时 app/container 尚未登记，这里必须自行回收，
        // 否则已挂载的 Vue 树（定时器/监听器）永远无人 unmount
        try { nextApp.unmount() } catch { /* 忽略二次异常 */ }
        nextContainer.remove()
        console.error("[vueAppHelper] Dock 面板挂载失败:", e)
        return
      }
      app = nextApp
      container = nextContainer
    },
    destroy: unmount,
  })

  return { unmount }
}

// ============================================================
// 自定义页签（主窗口页签 / 独立浮动窗口）
// ============================================================

/** 浮动窗口打开流程结果 */
export type TabOpenFloatingResult =
  /** 页签创建成功且已移入浮动窗口 */
  | "opened"
  /** 主窗口页签创建失败（openTab 抛错或未返回 Tab） */
  | "tab-failed"
  /** 页签已创建，但移入浮动窗口失败（页签留在主窗口） */
  | "window-failed"

/** 自定义页签宿主选项 */
export interface TabAppOptions {
  /** 自定义页签类型（plugin.addTab 的 type；openTab 的 custom.id 为 `${plugin.name}${type}`） */
  type: string
  /** 页签图标 symbol id（需已通过 plugin.addIcons 注册） */
  icon: string
  /**
   * 页签标题。传函数时在每次 open/openFloating 打开时解析，
   * 以便按当前 i18n 取标题；缺省文案由调用方在解析函数内兜底。
   */
  title: string | ((plugin: Plugin) => string)
  /** 面板组件 props 工厂（挂载时调用，便于注入 plugin / i18n / mode 等） */
  props?: (plugin: Plugin) => Record<string, any>
  /** 浮动窗口宽度（px） */
  floatingWidth: number
  /** 浮动窗口高度（px） */
  floatingHeight: number
  /** openTab 失败时的错误处理（默认 console.error；各功能可保留原有日志前缀/文案） */
  onOpenTabError?: (error: unknown) => void
  /** openWindow 失败（页签留在主窗口）时的错误处理（默认 console.error） */
  onOpenWindowError?: (error: unknown) => void
  /**
   * 浮动窗口打开流程的结果回调（供需要记录操作日志的调用方使用）。
   * 在 openFloating 的 Promise 结束前同步触发，openFloating 本身仍返回 void。
   */
  onOpenFloatingResult?: (result: TabOpenFloatingResult) => void
}

/** 自定义页签宿主句柄（供 manager 在插件卸载时主动卸载；思源 destroy 之外的第二条保险） */
export interface TabAppHandle {
  /** 创建/聚焦主窗口页签；失败返回 null（不抛出） */
  open: () => Promise<Tab | null>
  /** 先创建/聚焦主窗口页签，再移入浮动窗口；失败时页签留在主窗口 */
  openFloating: () => Promise<void>
  /**
   * 卸载本宿主已挂载的 Vue 实例并移除容器（幂等；不注销页签模型）。
   * 重复创建后，旧句柄调用它只影响旧实例，不会影响新宿主绑定或新宿主实例。
   */
  unmount: () => void
}

/** init 回调的 this / 入参的最小结构（宿主注入 Custom 实例，element 为页签容器） */
interface TabCustom {
  element?: Element
}

/**
 * 单个页签宿主（每次 createVueTabApp 一个）。
 * 注册到思源的 addTab 回调只转发到此结构，因此重复创建后 init/destroy
 * 由最新宿主处理，不会继续闭包旧实例。
 */
interface TabAppHost {
  /** 挂载 Vue 面板到页签容器（先卸载本宿主已有实例） */
  mount: (element: HTMLElement) => void
  /** 卸载本宿主的 Vue 实例与容器（幂等，不影响其他宿主） */
  unmount: () => void
  /** 当前已挂载的页签容器（用于重复创建时由新宿主接管） */
  getMountedElement: () => HTMLElement | null
}

/**
 * 每个 plugin 已注册的自定义页签宿主：plugin → (type → 最新宿主)。
 * WeakMap 跟随 plugin 生命周期，不阻止 plugin 被回收；使用 Map 而非模块级
 * boolean 标志，保证「同一 (plugin, type) 只 addTab 一次」且不同 plugin/type 互不影响。
 */
const tabAppHosts = new WeakMap<object, Map<string, TabAppHost>>()

/**
 * 创建并注册一个自定义页签宿主（主窗口页签 ⇄ 独立浮动窗口）
 *
 * 封装 plugin.addTab + openTab + openWindow 的重复模式：
 * - 构造期同步注册页签模型（addTab 必须同步注册）；init 时把 Vue 面板挂到 this.element；
 * - 同一 (plugin, type) 重复调用不会重复 addTab：注册回调转发到最新宿主，
 *   已挂载的页签由新宿主接管，旧句柄 unmount 只卸载自己的实例；
 * - open() 创建/聚焦主窗口页签；openFloating() 先建页签再移入浮动窗口，
 *   openWindow 失败时页签留在主窗口（与思源官方行为一致）。
 */
export function createVueTabApp(
  plugin: Plugin,
  component: Component,
  options: TabAppOptions,
): TabAppHandle {
  const {
    type,
    icon,
    title,
    props,
    floatingWidth,
    floatingHeight,
  } = options

  let app: VueApp | null = null
  let container: HTMLElement | null = null
  let mountedElement: HTMLElement | null = null

  /**
   * 卸载本宿主实例（幂等）：先 unmount 触发组件 onUnmounted 清理副作用，再移除容器。
   * 与 Dock 宿主一致：先置空引用再 unmount，确保组件清理钩子抛错时状态已复位。
   * 只处理本宿主自己的 app/container，绝不清理由新宿主接管的状态。
   */
  const unmount = () => {
    const currentApp = app
    const currentContainer = container
    app = null
    container = null
    mountedElement = null
    if (currentApp) {
      try {
        currentApp.unmount()
      } catch (e) {
        console.error("[vueAppHelper] 页签组件卸载失败（已忽略，继续重建）:", e)
      }
    }
    currentContainer?.remove()
  }

  /** 挂载 Vue 面板到页签容器（容器补全局基准字号类 + 全高，与 createVueDockApp 一致） */
  const mount = (element: HTMLElement) => {
    // 布局重建/重复 init 时先卸载旧实例，避免定时器、window 监听叠加
    unmount()
    const nextContainer = document.createElement("div")
    // 全局基准字号类：index.scss 中 .vp-dock-root 统一设为 $font-size-xs(12px)
    // vp-dock-panel 仅标记 Dock 面板（移动端安全区只应作用于此，不能波及全局宿主与页签容器）
    nextContainer.classList.add("vp-dock-root")
    nextContainer.style.height = "100%"
    nextContainer.style.overflow = "hidden"
    element.appendChild(nextContainer)
    container = nextContainer
    mountedElement = element

    let nextApp: VueApp
    try {
      const panelProps = props ? props(plugin) : {}
      nextApp = createApp({
        setup: () => () => h(component as any, panelProps),
      })
    } catch (e) {
      // props 工厂或 createApp 抛错时回收已插入的容器，避免半挂载状态残留
      container = null
      mountedElement = null
      nextContainer.remove()
      console.error("[vueAppHelper] 页签面板创建失败:", e)
      return
    }

    try {
      nextApp.mount(nextContainer)
    } catch (e) {
      // 组件 setup 抛错时 app/container 尚未登记，这里必须自行回收，
      // 否则已挂载的 Vue 树（定时器/监听器）永远无人 unmount
      try { nextApp.unmount() } catch { /* 忽略二次异常 */ }
      if (container === nextContainer) container = null
      if (mountedElement === element) mountedElement = null
      nextContainer.remove()
      console.error("[vueAppHelper] 页签面板挂载失败:", e)
      return
    }
    app = nextApp
  }

  const host: TabAppHost = {
    mount,
    unmount,
    getMountedElement: () => mountedElement,
  }

  let existingHosts = tabAppHosts.get(plugin)
  if (!existingHosts) {
    existingHosts = new Map()
    tabAppHosts.set(plugin, existingHosts)
  }
  const hostsByType = existingHosts
  const previousHost = hostsByType.get(type)

  if (!previousHost) {
    // 首次注册：addTab 需在注册期同步调用。init 的 this 指向 Custom 实例
    // （this.element 为页签容器）；同时兼容以入参传入 Custom 的宿主实现。
    const init = function (this: TabCustom | undefined, custom?: TabCustom) {
      const element = this?.element ?? custom?.element
      if (element) {
        hostsByType.get(type)?.mount(element as HTMLElement)
      }
    }
    const destroy = () => {
      hostsByType.get(type)?.unmount()
    }
    hostsByType.set(type, host)
    try {
      plugin.addTab({
        type,
        init: init as () => void,
        destroy,
      })
    } catch (error) {
      // addTab 注册失败时回滚绑定，避免下次重试被误判为「已注册过」而跳过 addTab
      hostsByType.delete(type)
      throw error
    }
  } else {
    // 重复创建（如插件重新注册）：只重绑到最新宿主，不重复 addTab。
    // 已挂载的页签由新宿主接管，避免旧管理器实例的 Vue 树继续渲染。
    const element = previousHost.getMountedElement()
    previousHost.unmount()
    hostsByType.set(type, host)
    if (element) host.mount(element)
  }

  const resolveTitle = (): string => (typeof title === "function" ? title(plugin) : title)

  /** 创建/聚焦主窗口页签，返回 Tab（供移入浮动窗口）；失败返回 null */
  const open = async (): Promise<Tab | null> => {
    try {
      return await openTab({
        app: plugin.app,
        custom: {
          id: `${plugin.name}${type}`,
          icon,
          title: resolveTitle(),
        },
        position: "right",
      })
    } catch (error) {
      if (options.onOpenTabError) {
        options.onOpenTabError(error)
      } else {
        console.error("[vueAppHelper] openTab failed:", error)
      }
      return null
    }
  }

  /** 打开独立浮动窗口：先创建/聚焦主窗口页签，再移入浮动窗口 */
  const openFloating = async (): Promise<void> => {
    const tab = await open()
    if (!tab) {
      options.onOpenFloatingResult?.("tab-failed")
      return
    }
    try {
      openWindow({
        width: floatingWidth,
        height: floatingHeight,
        tab,
      })
    } catch (error) {
      if (options.onOpenWindowError) {
        options.onOpenWindowError(error)
      } else {
        console.error("[vueAppHelper] openWindow failed, tab stays in main window:", error)
      }
      options.onOpenFloatingResult?.("window-failed")
      return
    }
    options.onOpenFloatingResult?.("opened")
  }

  return { open, openFloating, unmount }
}

// ============================================================
// Modal 遮罩弹窗
// ============================================================

/** Modal 弹窗配置选项 */
export interface ModalAppOptions {
  /** 遮罩层 DOM ID（便于调试与外部样式定位） */
  maskId: string
  /** 弹窗宽度 */
  width?: string
  /** 弹窗高度 */
  height?: string
  /**
   * 遮罩背景色，默认 "rgba(0, 0, 0, 0.5)"。
   * 嵌套弹窗（从已有 Modal 之上再弹出的二级弹窗）应传透明/淡背景，
   * 避免多层全屏遮罩叠加压暗视觉。
   */
  maskBackground?: string
  /**
   * 持久模式：关闭时仅隐藏 DOM，不销毁 Vue 实例。
   * 适用于需要保留组件内部状态（如进行中的任务、表单内容）的场景。
   * 默认 false（关闭即销毁）。
   */
  persistent?: boolean
}

/** Modal 弹窗实例（用于外部控制开关闭） */
export interface ModalAppInstance {
  app: VueApp | null
  container: HTMLElement | null
  /** 当前是否可见（仅 persistent 模式有意义） */
  visible: boolean
  open: () => void
  close: () => void
  /** 彻底销毁（persistent 模式下用于插件卸载时清理） */
  destroy: () => void
}

/**
 * 创建一个基于 Vue 组件的遮罩弹窗
 *
 * 消除 formatAssistant / textDiff 中重复的 mask + container + createApp 模式。
 * 返回 ModalAppInstance 以便外部控制开关闭。
 */
export function createModalVueApp(
  component: Component,
  options: ModalAppOptions & {
    /** 关闭回调（由调用方传入 close 方法引用） */
    getCloseHandler: () => () => void
    /** Vue 组件 props 构建函数 */
    buildProps: () => Record<string, any>
  },
): ModalAppInstance {
  const {
    maskId,
    width = "90vw",
    height = "85vh",
    maskBackground = "rgba(0, 0, 0, 0.5)",
    persistent = false,
  } = options

  let app: VueApp | null = null
  let container: HTMLElement | null = null
  let mask: HTMLElement | null = null
  let _visible = false

  // 彻底销毁：unmount Vue + 移除 DOM
  const destroy = () => {
    if (app) {
      app.unmount()
      app = null
    }
    if (mask) {
      mask.remove()
      mask = null
    }
    container = null
    _visible = false
  }

  const close = () => {
    if (persistent && mask) {
      // 持久模式：仅隐藏，保留 Vue 实例
      mask.style.display = "none"
      _visible = false
    } else {
      // 默认模式：彻底销毁
      destroy()
    }
  }

  const open = () => {
    if (persistent && mask) {
      // 持久模式：已存在则仅显示
      mask.style.display = "flex"
      _visible = true
      return
    }

    // 如果已打开则先销毁重建（非持久模式）
    if (app && container) {
      destroy()
    }

    // 创建遮罩层（基准字号 12px 对齐 $font-size-xs，防止内部继承思源全局字号）
    mask = document.createElement("div")
    mask.style.cssText = `
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      background: ${maskBackground};
      z-index: ${MODAL_MASK_Z_INDEX};
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 12px;
    `
    mask.id = maskId

    // 创建容器（Codex 风格：边框代替 box-shadow，圆角 6px 对齐 $vp-radius）
    container = document.createElement("div")
    container.style.cssText = `
      width: ${width};
      height: ${height};
      background: var(--b3-theme-background);
      border: 1px solid var(--b3-border-color);
      border-radius: 6px;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      position: relative;
    `

    mask.appendChild(container)
    document.body.appendChild(mask)

    // 点击遮罩层关闭
    mask.onclick = (e) => {
      if (e.target === mask) {
        options.getCloseHandler()()
      }
    }

    // 创建 Vue 应用
    app = createApp({
      setup: () => {
        return () => h(component as any, options.buildProps())
      },
    })

    app.mount(container)
    _visible = true
  }

  return {
    get app() { return app },
    get container() { return container },
    get visible() { return _visible },
    open,
    close,
    destroy,
  }
}
