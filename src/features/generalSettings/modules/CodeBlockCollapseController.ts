import type { Plugin } from "siyuan"

export interface CodeBlockCollapseLabels {
  expand: string
  collapse: string
}

interface ProtyleEntry {
  mutationObserver: MutationObserver
  resizeObserver: ResizeObserver
}

interface BlockState {
  button: HTMLButtonElement
  expanded: boolean
  onClick: () => void
}

/** 清理旧版本注入到内容区的按钮、类和内联高度；新版本不再产生这些节点。 */
export function cleanupLegacyCodeBlockCollapse(): void {
  for (const block of document.querySelectorAll<HTMLElement>(".code-block")) {
    block.classList.remove("code-block-collapse-wrapper", "code-block-collapsed")
    const hljs = block.querySelector<HTMLElement>(".hljs")
    if (hljs) hljs.style.removeProperty("max-height")
    block.querySelectorAll(".code-collapse-bar").forEach((node) => node.remove())
  }
  document.getElementById("codeblock-collapse-script")?.remove()
  document.getElementById("codeblock-collapse-style")?.remove()
}

/**
 * 长代码局部折叠。只加类名和最大高度变量，不写行内排版值，也不向代码正文插入节点。
 * 控制器自己持有全部观察器、动画帧和按钮，关闭功能时可以完整还原。
 */
export class CodeBlockCollapseController {
  private readonly plugin: Plugin
  private readonly protyles = new Map<Element, ProtyleEntry>()
  private readonly blocks = new Map<HTMLElement, BlockState>()
  private labels: CodeBlockCollapseLabels
  private height = 400
  private frame = 0
  private active = false
  private readonly onProtyleLoaded = () => this.scan()

  constructor(plugin: Plugin, labels: CodeBlockCollapseLabels) {
    this.plugin = plugin
    this.labels = labels
  }

  public start(height: number, labels: CodeBlockCollapseLabels): void {
    this.active = true
    this.height = height
    this.labels = labels
    cleanupLegacyCodeBlockCollapse()
    this.plugin.eventBus.on("loaded-protyle-dynamic", this.onProtyleLoaded)
    this.plugin.eventBus.on("loaded-protyle-static", this.onProtyleLoaded)
    this.scan()
  }

  public setHeight(height: number, labels: CodeBlockCollapseLabels): void {
    this.height = height
    this.labels = labels
    for (const root of this.protyles.keys()) {
      (root as HTMLElement).style.setProperty("--gs-code-max-height", `${height}px`)
    }
    this.schedule()
  }

  public destroy(): void {
    this.active = false
    this.plugin.eventBus.off("loaded-protyle-dynamic", this.onProtyleLoaded)
    this.plugin.eventBus.off("loaded-protyle-static", this.onProtyleLoaded)
    if (this.frame) cancelAnimationFrame(this.frame)
    this.frame = 0
    for (const entry of this.protyles.values()) {
      entry.mutationObserver.disconnect()
      entry.resizeObserver.disconnect()
    }
    this.protyles.clear()
    for (const block of Array.from(this.blocks.keys())) this.removeBlock(block)
    for (const root of document.querySelectorAll<HTMLElement>(".protyle")) {
      root.style.removeProperty("--gs-code-max-height")
    }
    cleanupLegacyCodeBlockCollapse()
  }

  private scan(): void {
    if (!this.active) return
    document.querySelectorAll<HTMLElement>(".protyle").forEach((root) => this.attach(root))
    this.schedule()
  }

  private attach(root: HTMLElement): void {
    if (this.protyles.has(root)) return
    root.style.setProperty("--gs-code-max-height", `${this.height}px`)
    const mutationObserver = new MutationObserver(() => {
      if (this.shouldRefresh(root)) this.schedule()
    })
    mutationObserver.observe(root, { childList: true, subtree: true })
    const resizeObserver = new ResizeObserver(() => this.schedule())
    resizeObserver.observe(root)
    this.protyles.set(root, { mutationObserver, resizeObserver })
  }

  private shouldRefresh(root: Element): boolean {
    return this.active && root.isConnected
  }

  private schedule(): void {
    if (!this.active || this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      if (this.active) this.refresh()
    })
  }

  private refresh(): void {
    for (const [block, state] of Array.from(this.blocks)) {
      if (!block.isConnected || !state.button.isConnected) this.removeBlock(block)
    }
    for (const root of this.protyles.keys()) {
      if (!root.isConnected) {
        this.protyles.get(root)?.mutationObserver.disconnect()
        this.protyles.get(root)?.resizeObserver.disconnect()
        this.protyles.delete(root)
      }
    }
    for (const root of this.protyles.keys()) {
      this.scanBlocks(root as HTMLElement)
    }
    for (const [block, state] of Array.from(this.blocks)) {
      this.refreshBlock(block, state)
    }
  }

  private scanBlocks(root: Element): void {
    root.querySelectorAll<HTMLElement>(".code-block").forEach((block) => {
      if (this.blocks.has(block)) return
      const action = block.querySelector<HTMLElement>(".protyle-action")
      if (!action) return
      const button = document.createElement("button")
      button.type = "button"
      button.className = "gs-code-toggle"
      const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg")
      icon.setAttribute("viewBox", "0 0 16 16")
      icon.setAttribute("aria-hidden", "true")
      icon.setAttribute("focusable", "false")
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path")
      path.setAttribute("d", "M4 6l4 4 4-4")
      icon.appendChild(path)
      button.appendChild(icon)
      action.appendChild(button)
      const state: BlockState = {
        button,
        expanded: false,
        onClick: () => {
        state.expanded = !state.expanded
        this.refreshBlock(block, state)
        },
      }
      button.addEventListener("click", state.onClick)
      this.blocks.set(block, state)
    })
  }

  private refreshBlock(block: HTMLElement, state: BlockState): void {
    const hljs = block.querySelector<HTMLElement>(".hljs")
    const overflows = !!hljs && hljs.scrollHeight > this.height + 1
    state.button.hidden = !overflows
    if (!overflows) {
      block.classList.remove("gs-code-block-collapsed")
      state.expanded = false
      return
    }
    const collapsed = !state.expanded
    block.classList.toggle("gs-code-block-collapsed", collapsed)
    state.button.classList.toggle("gs-code-toggle--expanded", !collapsed)
    const expandedValue = String(!collapsed)
    if (state.button.getAttribute("aria-expanded") !== expandedValue) {
      state.button.setAttribute("aria-expanded", expandedValue)
    }
    const label = collapsed ? this.labels.expand : this.labels.collapse
    if (state.button.getAttribute("aria-label") !== label) state.button.setAttribute("aria-label", label)
    if (state.button.title !== label) state.button.title = label
  }

  private removeBlock(block: HTMLElement): void {
    const state = this.blocks.get(block)
    if (state) {
      state.button.removeEventListener("click", state.onClick)
      state.button.remove()
    }
    block.classList.remove("gs-code-block-collapsed")
    this.blocks.delete(block)
  }

}
