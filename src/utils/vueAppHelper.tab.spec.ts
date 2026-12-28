// createVueTabApp 行为回归：去重注册 / 重绑到最新宿主 / open 与 openFloating / unmount 幂等
//
// 该 helper 依赖 DOM 与 Vue 运行时；Node 单测用假 DOM + mock vue/siyuan，
// 只验证宿主编排语义（组件本身不渲染）。
import type { Plugin } from "siyuan"
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import {
  createVueTabApp,
  type TabAppOptions,
  type TabOpenFloatingResult,
} from "./vueAppHelper"

const mocks = vi.hoisted(() => {
  const apps: Array<{
    root: any
    mount: ReturnType<typeof vi.fn>
    unmount: ReturnType<typeof vi.fn>
  }> = []
  return {
    apps,
    openTab: vi.fn(),
    openWindow: vi.fn(),
    createApp: (root: any) => {
      const app = {
        root,
        mount: vi.fn(),
        unmount: vi.fn(),
      }
      apps.push(app)
      return app
    },
    h: (component: any, props: any) => ({ component, props }),
  }
})

vi.mock("vue", () => ({
  createApp: mocks.createApp,
  h: mocks.h,
}))

vi.mock("siyuan", () => ({
  openTab: mocks.openTab,
  openWindow: mocks.openWindow,
}))

/** 假 DOM 元素：只实现 helper 用到的 appendChild / remove / classList / style */
interface FakeElement {
  classList: { add: ReturnType<typeof vi.fn> }
  style: Record<string, string>
  children: FakeElement[]
  parentElement: FakeElement | null
  appendChild: (child: FakeElement) => FakeElement
  remove: () => void
}

function makeElement(): FakeElement {
  const element: FakeElement = {
    classList: { add: vi.fn() },
    style: {},
    children: [],
    parentElement: null,
    appendChild(child) {
      child.parentElement = element
      element.children.push(child)
      return child
    },
    remove() {
      const parent = element.parentElement
      if (!parent) return
      const index = parent.children.indexOf(element)
      if (index >= 0) parent.children.splice(index, 1)
      element.parentElement = null
    },
  }
  return element
}

/** 假插件：name / app / i18n 可读，addTab 为可断言 mock */
interface FakePlugin {
  name: string
  app: unknown
  i18n: Record<string, any>
  addTab: ReturnType<typeof vi.fn>
}

function makePlugin(overrides: Partial<FakePlugin> = {}): FakePlugin {
  return {
    name: "demo",
    app: { id: "demo-app" },
    i18n: {},
    addTab: vi.fn(),
    ...overrides,
  }
}

const PanelA = { name: "PanelA" }
const PanelB = { name: "PanelB" }

function makeOptions(overrides: Partial<TabAppOptions> = {}): TabAppOptions {
  return {
    type: "demo-tab",
    icon: "iconDemo",
    title: plugin => (plugin.i18n as any)?.demo?.title || "默认标题",
    props: plugin => ({ plugin, mode: "tab" }),
    floatingWidth: 800,
    floatingHeight: 600,
    ...overrides,
  }
}

function createTab(plugin: FakePlugin, component: unknown, overrides: Partial<TabAppOptions> = {}) {
  return createVueTabApp(
    plugin as unknown as Plugin,
    component as any,
    makeOptions(overrides),
  )
}

/** 取最近一次挂载的根 render 产物（mock h 返回 { component, props }） */
function renderOf(app: (typeof mocks.apps)[number]) {
  return app.root.setup()()
}

/** 触发 addTab 注册回调的 init（思源以 this 传入 Custom 实例） */
function initTab(model: any, element: FakeElement) {
  const custom = { element }
  model.init.call(custom, custom)
}

describe("createVueTabApp", () => {
  beforeEach(() => {
    mocks.apps.length = 0
    mocks.openTab.mockReset()
    mocks.openWindow.mockReset()
    vi.stubGlobal("document", {
      createElement: () => makeElement(),
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("首次创建同步注册 addTab，init 时以 vp-dock-root 容器挂载组件并注入 props", () => {
    const plugin = makePlugin()
    const handle = createTab(plugin, PanelA)

    expect(plugin.addTab).toHaveBeenCalledTimes(1)
    const model = plugin.addTab.mock.calls[0][0]
    expect(model.type).toBe("demo-tab")
    expect(typeof model.init).toBe("function")
    expect(typeof model.destroy).toBe("function")

    const hostElement = makeElement()
    initTab(model, hostElement)

    expect(mocks.apps).toHaveLength(1)
    const app = mocks.apps[0]
    expect(hostElement.children).toHaveLength(1)
    const container = hostElement.children[0]
    expect(container.classList.add).toHaveBeenCalledWith("vp-dock-root")
    expect(container.style).toEqual({ height: "100%", overflow: "hidden" })
    expect(app.mount).toHaveBeenCalledWith(container)

    const vnode = renderOf(app)
    expect(vnode.component).toBe(PanelA)
    expect(vnode.props.plugin).toBe(plugin)
    expect(vnode.props.mode).toBe("tab")

    handle.unmount()
    expect(app.unmount).toHaveBeenCalledTimes(1)
    expect(hostElement.children).toHaveLength(0)
  })

  it("init 无 element 时不挂载，并兼容通过入参 custom.element 取容器", () => {
    const plugin = makePlugin()
    const handle = createTab(plugin, PanelA)
    const model = plugin.addTab.mock.calls[0][0]

    initTab(model, undefined as unknown as FakeElement)
    expect(mocks.apps).toHaveLength(0)

    const hostElement = makeElement()
    // 兼容 init(custom) 直接传参（this 为 undefined）的调用形态
    const init = model.init
    init({ element: hostElement })

    expect(hostElement.children).toHaveLength(1)
    expect(mocks.apps).toHaveLength(1)
    handle.unmount()
  })

  it("同一 (plugin,type) 重复创建不重复 addTab，init/destroy 重绑到最新宿主", () => {
    const plugin = makePlugin()
    const first = createTab(plugin, PanelA, { props: () => ({ from: "a" }) })

    expect(plugin.addTab).toHaveBeenCalledTimes(1)
    const model = plugin.addTab.mock.calls[0][0]
    const hostElement = makeElement()
    initTab(model, hostElement)
    expect(hostElement.children).toHaveLength(1)
    expect(mocks.apps).toHaveLength(1)
    expect(renderOf(mocks.apps[0]).component).toBe(PanelA)

    const second = createTab(plugin, PanelB, { props: () => ({ from: "b" }) })

    // 重复创建不重复注册页签模型
    expect(plugin.addTab).toHaveBeenCalledTimes(1)
    // 已挂载的页签由新宿主接管：旧实例卸载、新实例挂到同一页签容器
    expect(mocks.apps[0].unmount).toHaveBeenCalledTimes(1)
    expect(mocks.apps).toHaveLength(2)
    expect(renderOf(mocks.apps[1]).component).toBe(PanelB)
    expect(renderOf(mocks.apps[1]).props).toEqual({ from: "b" })
    expect(hostElement.children).toHaveLength(1)
    expect(mocks.apps[1].mount).toHaveBeenCalledWith(hostElement.children[0])

    // 旧句柄 unmount 只卸载自己的实例，不得影响新宿主绑定或新宿主实例
    first.unmount()
    expect(mocks.apps[0].unmount).toHaveBeenCalledTimes(1)
    expect(mocks.apps[1].unmount).not.toHaveBeenCalled()
    expect(hostElement.children).toHaveLength(1)

    // 重绑后再次 init（如页签重建）由新宿主挂载，而非旧组件
    const secondHost = makeElement()
    initTab(model, secondHost)
    expect(hostElement.children).toHaveLength(0)
    expect(secondHost.children).toHaveLength(1)
    expect(mocks.apps).toHaveLength(3)
    expect(renderOf(mocks.apps[2]).component).toBe(PanelB)

    // 思源 destroy 回调同样转发到最新宿主
    model.destroy.call({ element: secondHost })
    expect(mocks.apps[2].unmount).toHaveBeenCalledTimes(1)
    expect(secondHost.children).toHaveLength(0)

    // 新句柄 unmount 幂等
    second.unmount()
    expect(mocks.apps[2].unmount).toHaveBeenCalledTimes(1)
  })

  it("去重粒度为 (plugin,type)：不同 plugin 或不同 type 各自注册", () => {
    const pluginA = makePlugin({ name: "plugin-a" })
    const pluginB = makePlugin({ name: "plugin-b" })

    createTab(pluginA, PanelA, { type: "tab-one" })
    createTab(pluginA, PanelA, { type: "tab-one" })
    createTab(pluginA, PanelA, { type: "tab-two" })
    createTab(pluginB, PanelA, { type: "tab-one" })

    expect(pluginA.addTab).toHaveBeenCalledTimes(2)
    expect(pluginA.addTab.mock.calls.map(call => call[0].type)).toEqual(["tab-one", "tab-two"])
    expect(pluginB.addTab).toHaveBeenCalledTimes(1)
  })

  it("open() 用 plugin.name+type 生成 custom.id，标题在打开时按 i18n 解析并返回 Tab", async () => {
    const plugin = makePlugin()
    const handle = createTab(plugin, PanelA)
    const tab = { id: "tab-1" }
    mocks.openTab.mockResolvedValue(tab)

    const first = await handle.open()
    expect(first).toBe(tab)
    expect(mocks.openTab).toHaveBeenCalledWith({
      app: plugin.app,
      custom: {
        id: "demodemo-tab",
        icon: "iconDemo",
        title: "默认标题",
      },
      position: "right",
    })

    // 标题在每次打开时解析：构造后更新 i18n 立即生效
    plugin.i18n = { demo: { title: "新标题" } }
    await handle.open()
    const secondCall = mocks.openTab.mock.calls[1][0]
    expect(secondCall.custom.title).toBe("新标题")
    expect(secondCall.custom.id).toBe("demodemo-tab")
  })

  it("open() 失败不抛出：调用 onOpenTabError 并返回 null；未配置回调时走默认 console.error", async () => {
    const plugin = makePlugin()
    const onOpenTabError = vi.fn()
    const handle = createTab(plugin, PanelA, { onOpenTabError })
    const error = new Error("openTab boom")
    mocks.openTab.mockRejectedValueOnce(error)

    await expect(handle.open()).resolves.toBeNull()
    expect(onOpenTabError).toHaveBeenCalledWith(error)

    // 默认错误处理保留 console.error 通道
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})
    const defaultHandle = createTab(plugin, PanelB, { type: "default-error-tab" })
    mocks.openTab.mockRejectedValueOnce(new Error("openTab default boom"))
    await expect(defaultHandle.open()).resolves.toBeNull()
    expect(consoleError).toHaveBeenCalledWith(
      "[vueAppHelper] openTab failed:",
      expect.any(Error),
    )
  })

  it("openFloating() 先 openTab 再 openWindow（保留宽高），成功时通告 opened", async () => {
    const plugin = makePlugin()
    const results: TabOpenFloatingResult[] = []
    const handle = createTab(plugin, PanelA, {
      floatingWidth: 1160,
      floatingHeight: 780,
      onOpenFloatingResult: result => results.push(result),
    })
    const tab = { id: "tab-floating" }
    mocks.openTab.mockResolvedValue(tab)

    await handle.openFloating()

    expect(mocks.openTab).toHaveBeenCalledTimes(1)
    expect(mocks.openWindow).toHaveBeenCalledWith({ width: 1160, height: 780, tab })
    expect(results).toEqual(["opened"])
  })

  it("openFloating() 在 openTab 失败时通告 tab-failed，不调用 openWindow", async () => {
    const plugin = makePlugin()
    const results: TabOpenFloatingResult[] = []
    const onOpenTabError = vi.fn()
    const handle = createTab(plugin, PanelA, {
      onOpenTabError,
      onOpenFloatingResult: result => results.push(result),
    })
    const error = new Error("openTab boom")
    mocks.openTab.mockRejectedValueOnce(error)

    await expect(handle.openFloating()).resolves.toBeUndefined()
    expect(onOpenTabError).toHaveBeenCalledWith(error)
    expect(mocks.openWindow).not.toHaveBeenCalled()
    expect(results).toEqual(["tab-failed"])

    // openTab 返回空（如宿主未返回 Tab）同样视为失败
    mocks.openTab.mockResolvedValueOnce(null)
    await handle.openFloating()
    expect(mocks.openWindow).not.toHaveBeenCalled()
    expect(results).toEqual(["tab-failed", "tab-failed"])
  })

  it("openFloating() 在 openWindow 失败时不抛出：通告 window-failed，页签留在主窗口", async () => {
    const plugin = makePlugin()
    const results: TabOpenFloatingResult[] = []
    const onOpenWindowError = vi.fn()
    const handle = createTab(plugin, PanelA, {
      onOpenWindowError,
      onOpenFloatingResult: result => results.push(result),
    })
    const tab = { id: "tab-stays" }
    mocks.openTab.mockResolvedValue(tab)
    const error = new Error("openWindow boom")
    mocks.openWindow.mockImplementationOnce(() => {
      throw error
    })

    await expect(handle.openFloating()).resolves.toBeUndefined()
    expect(mocks.openWindow).toHaveBeenCalledWith({ width: 800, height: 600, tab })
    expect(onOpenWindowError).toHaveBeenCalledWith(error)
    expect(results).toEqual(["window-failed"])
  })

  it("默认错误处理保留 openWindow 的 console.error 文案", async () => {
    const plugin = makePlugin()
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})
    const handle = createTab(plugin, PanelA)
    mocks.openTab.mockResolvedValue({ id: "tab-1" })
    mocks.openWindow.mockImplementationOnce(() => {
      throw new Error("openWindow default boom")
    })

    await handle.openFloating()
    expect(consoleError).toHaveBeenCalledWith(
      "[vueAppHelper] openWindow failed, tab stays in main window:",
      expect.any(Error),
    )
  })

  it("unmount 幂等：未挂载可调用；重复调用不再卸载；组件卸载抛错仍移除容器", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})
    const plugin = makePlugin()
    const handle = createTab(plugin, PanelA)

    // 未挂载时调用无副作用
    handle.unmount()
    handle.unmount()

    const model = plugin.addTab.mock.calls[0][0]
    const hostElement = makeElement()
    initTab(model, hostElement)
    const app = mocks.apps[0]
    app.unmount.mockImplementationOnce(() => {
      throw new Error("cleanup boom")
    })

    handle.unmount()
    expect(app.unmount).toHaveBeenCalledTimes(1)
    expect(hostElement.children).toHaveLength(0)
    expect(consoleError).toHaveBeenCalledWith(
      "[vueAppHelper] 页签组件卸载失败（已忽略，继续重建）:",
      expect.any(Error),
    )

    // 再次调用不会重复卸载 / 移除
    handle.unmount()
    expect(app.unmount).toHaveBeenCalledTimes(1)

    // 卸载后再次 init（重新打开页签）仍可挂载
    initTab(model, hostElement)
    expect(mocks.apps).toHaveLength(2)
    expect(hostElement.children).toHaveLength(1)
    handle.unmount()
    expect(mocks.apps[1].unmount).toHaveBeenCalledTimes(1)
    expect(hostElement.children).toHaveLength(0)
  })

  it("props / createApp 抛错时回收容器且不留下半挂载实例", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})
    const plugin = makePlugin()
    let shouldThrow = true
    const handle = createTab(plugin, PanelA, {
      props: () => {
        if (shouldThrow) throw new Error("props boom")
        return { ok: true }
      },
    })
    const model = plugin.addTab.mock.calls[0][0]
    const hostElement = makeElement()

    initTab(model, hostElement)
    expect(hostElement.children).toHaveLength(0)
    expect(mocks.apps).toHaveLength(0)
    expect(consoleError).toHaveBeenCalledWith(
      "[vueAppHelper] 页签面板创建失败:",
      expect.any(Error),
    )

    // 恢复后重新 init 可正常挂载
    shouldThrow = false
    initTab(model, hostElement)
    expect(mocks.apps).toHaveLength(1)
    expect(hostElement.children).toHaveLength(1)
    handle.unmount()
    expect(hostElement.children).toHaveLength(0)
  })
})
