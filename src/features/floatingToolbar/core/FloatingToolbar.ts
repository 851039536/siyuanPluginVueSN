import { Plugin } from "siyuan"
import { copyToClipboard } from "@/utils/domUtils"
import type { OperationLogSpec } from "@/utils/operationLog"
import { reportOperation } from "@/utils/operationLog"
import {
  ToolbarAction,
  ToolbarActionManager,
} from "../types"
import { HeatmapMarker } from "./HeatmapMarker"
import { WordPracticeCache } from "./wordCache"
import {
  debounce,
  findProtyleContainer,
  getI18nText,
  getSelectionText,
  showI18nMessage,
} from "./utils"
import { SelectionContextMenu } from "./SelectionContextMenu"

/**
 * 浮动工具栏增强类
 * 为思源笔记的原生浮动工具栏添加自定义功能按钮
 */
export class FloatingToolbar {
  private plugin: Plugin
  private actionManager: ToolbarActionManager
  private wordCache: WordPracticeCache
  private heatmapMarker: HeatmapMarker
  private contextMenu: SelectionContextMenu
  private lastSelectionText: string = ""
  private observers: Map<HTMLElement, MutationObserver> = new Map()
  private isProcessing: boolean = false
  private readonly debouncedHandleMouseUp: () => void
  private readonly styleId = "floating-toolbar-enhanced-styles"
  private readonly notebookHighlightClass = "word-from-notebook"

  constructor(plugin: Plugin) {
    this.plugin = plugin
    this.actionManager = new ToolbarActionManager()
    this.wordCache = new WordPracticeCache(plugin)
    this.heatmapMarker = new HeatmapMarker(this.wordCache, plugin)
    this.contextMenu = new SelectionContextMenu(
      () => this.actionManager.getAllActions(),
    )
    // 防抖处理选择事件，避免频繁触发
    this.debouncedHandleMouseUp = debounce(
      this.handleSelectionChange.bind(this),
      300,
    )
  }

  /**
   * 初始化浮动工具栏增强
   */
  init(): void {
    // 注册所有内置功能
    this.registerBuiltinActions()
    // 绑定事件监听器
    this.bindEvents()
    // 选中内容右键菜单
    this.contextMenu.init()
    // 添加样式（仅添加一次）
    this.ensureStyles()
  }

  /**
   * 启用热力图标记功能
   */
  async enableHeatmapMarker(): Promise<void> {
    await this.heatmapMarker.enable()
  }

  /**
   * 禁用热力图标记功能
   */
  disableHeatmapMarker(): void {
    this.heatmapMarker.disable()
  }

  /**
   * 注册内置功能
   */
  private registerBuiltinActions() {
    // 注册复制功能
    this.actionManager.registerAction({
      id: "copy",
      name: (this.plugin.i18n as any)?.floatingToolbar?.copy || "复制",
      icon: '<svg><use xlink:href="#iconCopy"></use></svg>',
      hotkey: undefined,
      handler: this.copyText.bind(this),
    })
  }

  /**
   * 注册新功能（供外部使用）
   */
  registerAction(action: ToolbarAction) {
    this.actionManager.registerAction(action)
  }

  /**
   * 移除功能
   */
  unregisterAction(actionId: string) {
    this.actionManager.unregisterAction(actionId)
  }

  /**
   * 绑定事件监听器
   * 使用防抖处理 mouseup 事件
   */
  private bindEvents() {
    document.addEventListener("mouseup", this.handleDocumentMouseUp, {
      passive: true,
    })
  }

  /**
   * 处理文档级别的鼠标释放事件
   * 使用箭头函数保持上下文
   */
  private handleDocumentMouseUp = () => {
    // 获取当前选择
    const selection = window.getSelection()
    const selectedText = selection?.toString().trim() || ""

    // 记录当前选择内容用于防抖比较
    this.lastSelectionText = selectedText

    // 选择为空时清理工具栏
    if (!selectedText) {
      this.cleanupAllToolbars()
      return
    }

    // 检测是否为英文单词，并查询是否来自单词本
    this.checkAndHighlightWordInNotebook(selectedText)

    // 使用防抖处理
    this.debouncedHandleMouseUp()
  }

  /**
   * 处理选择变化（防抖后调用）
   */
  private handleSelectionChange() {
    const selectedText = this.lastSelectionText

    // 选择内容有效，开始处理
    if (selectedText) {
      this.processSelection()
    }
  }

  /**
   * 检测选中的英文单词是否来自单词本，并高亮背景
   * 仅当选中内容为纯英文字母时进行检测
   */
  private async checkAndHighlightWordInNotebook(selectedText: string) {
    if (!/^[a-z]+$/i.test(selectedText)) {
      this.removeNotebookHighlight()
      return
    }

    try {
      await this.wordCache.ensureFresh()
      const found = this.wordCache.getPracticeCount(selectedText) !== undefined

      if (found) {
        document.body.classList.add(this.notebookHighlightClass)
      } else {
        this.removeNotebookHighlight()
      }
    } catch {
      this.removeNotebookHighlight()
    }
  }

  /**
   * 移除单词本高亮标记
   */
  private removeNotebookHighlight() {
    document.body.classList.remove(this.notebookHighlightClass)
  }

  /**
   * 处理选择状态
   */
  private processSelection() {
    if (this.isProcessing) return
    this.isProcessing = true

    try {
      const selection = window.getSelection()

      if (!selection?.rangeCount) {
        return
      }

      // 查找选择范围内的 protyle 容器
      const range = selection.getRangeAt(0)
      const protyle = findProtyleContainer(range.commonAncestorContainer)

      if (protyle) {
        this.processToolbar(protyle)
      }
    } finally {
      // 使用 requestAnimationFrame 延迟重置处理状态
      requestAnimationFrame(() => {
        this.isProcessing = false
      })
    }
  }

  /**
   * 处理单个工具栏
   */
  private processToolbar(protyle: Element) {
    const toolbar = protyle.querySelector(".protyle-toolbar") as HTMLElement
    if (!toolbar) return

    // 使用 requestAnimationFrame 在下一帧添加按钮
    requestAnimationFrame(() => {
      this.addCustomButtons(toolbar, protyle)
    })
  }

  /**
   * 清理所有工具栏的标记
   */
  private cleanupAllToolbars() {
    const toolbars = document.querySelectorAll(
      '[data-custom-buttons-added="true"]',
    )
    toolbars.forEach((toolbar) => {
      toolbar.removeAttribute("data-custom-buttons-added")
    })
    // 清理 observers
    this.observers.forEach((observer) => {
      observer.disconnect()
    })
    this.observers.clear()
    // 移除单词本高亮
    this.removeNotebookHighlight()
  }

  /**
   * 添加自定义按钮到工具栏
   */
  private addCustomButtons(toolbar: HTMLElement, protyle: Element) {
    // 防止重复添加
    if (toolbar.dataset.customButtonsAdded === "true") return
    toolbar.dataset.customButtonsAdded = "true"

    // 获取所有已注册的功能
    const actions = this.actionManager.getAllActions()

    // 反转数组并添加按钮（以便按注册顺序显示）
    // 使用 DocumentFragment 批量添加，减少重排
    const fragment = document.createDocumentFragment()

    actions.reverse().forEach((action) => {
      // 检查按钮是否已存在
      if (toolbar.querySelector(`button[data-type="${action.id}"]`)) return

      // 创建按钮元素（而不是使用 insertAdjacentHTML）
      const button = this.createActionButton(action, toolbar, protyle)
      if (button) {
        fragment.appendChild(button)
      }
    })

    // 在工具栏开头批量插入按钮
    if (toolbar.firstChild) {
      toolbar.insertBefore(fragment, toolbar.firstChild)
    } else {
      toolbar.appendChild(fragment)
    }

    // 监听工具栏隐藏事件，移除标记
    this.setupToolbarObserver(toolbar)
  }

  /**
   * 创建操作按钮
   */
  private createActionButton(
    action: ToolbarAction,
    toolbar: HTMLElement,
    protyle: Element,
  ): HTMLButtonElement | null {
    const button = document.createElement("button")
    button.className =
      "protyle-toolbar__item b3-tooltips b3-tooltips__ne custom-toolbar-button"
    button.dataset.type = action.id
    button.setAttribute("aria-label", action.name)
    button.style.cssText = "font-size:14px;"
    button.innerHTML = action.icon

    if (action.hotkey) {
      button.setAttribute("data-hotkey", action.hotkey)
    }

    // 绑定点击事件（按钮随工具栏 DOM 重建，监听器自动释放）
    button.addEventListener(
      "click",
      async (clickEvent) => {
        clickEvent.stopPropagation()
        // 隐藏工具栏
        toolbar.classList.add("fn__none")
        // 获取选中的文本
        const selectedText = getSelectionText(protyle)
        // 执行按钮功能
        try {
          await action.handler(selectedText)
        } catch (error) {
          console.error(`Action ${action.id} failed:`, error)
        }
      },
    )

    return button
  }

  /**
   * 设置工具栏观察器
   */
  private setupToolbarObserver(toolbar: HTMLElement) {
    // 清理旧的 observer
    const existingObserver = this.observers.get(toolbar)
    if (existingObserver) {
      existingObserver.disconnect()
    }

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (
          mutation.type === "attributes"
          && mutation.attributeName === "class"
          && toolbar.classList.contains("fn__none")
        ) {
          toolbar.removeAttribute("data-custom-buttons-added")
          observer.disconnect()
          this.observers.delete(toolbar)
          break
        }
      }
    })

    observer.observe(toolbar, {
      attributes: true,
      attributeFilter: ["class"],
    })

    this.observers.set(toolbar, observer)
  }

  /**
   * 复制文本
   */
  private async copyText(text: string) {
    if (!text) {
      showI18nMessage(this.plugin, "noTextSelected", "未选中文本")
      return
    }

    const startedAt = Date.now()
    const spec: OperationLogSpec = {
      module: "floatingToolbar",
      action: "floatingToolbar.copy",
      title: getI18nText(this.plugin, "floatingToolbar.logCopyTitle", "复制选中文本"),
      facts: [
        {
          label: getI18nText(this.plugin, "floatingToolbar.logFactChars", "字符数"),
          value: String(text.length),
        },
      ],
    }
    const success = await copyToClipboard(text)
    if (success) {
      showI18nMessage(this.plugin, "copySuccess", "已复制到剪贴板")
      reportOperation(spec, {
        outcome: "success",
        durationMs: Date.now() - startedAt,
      })
    } else {
      showI18nMessage(this.plugin, "copyFailed", "复制失败")
      reportOperation(spec, {
        outcome: "failed",
        error: getI18nText(this.plugin, "floatingToolbar.logCopyFailed", "复制选中文本失败"),
        durationMs: Date.now() - startedAt,
      })
    }
  }

  /**
   * 确保样式已添加（单例模式）
   */
  private ensureStyles() {
    if (document.getElementById(this.styleId)) return

    const style = document.createElement("style")
    style.id = this.styleId
    style.textContent = `
            /* 自定义浮动工具栏按钮样式 */
            .custom-toolbar-button {
            }

            .custom-toolbar-button:hover {
                background-color: var(--b3-theme-surface-lighter);
            }

            .custom-toolbar-button:active {
                background-color: var(--b3-theme-surface);
            }

            /* 单词本词汇选中高亮 */
            body.word-from-notebook .protyle-wysiwyg ::selection {
                background: rgba(255, 193, 7, 0.5) !important;
                color: var(--b3-protyle-color, inherit) !important;
                text-shadow: 0 0 1px rgba(0, 0, 0, 0.1);
            }
        `
    document.head.appendChild(style)
  }

  /**
   * 销毁工具栏增强，清理资源
   */
  destroy() {
    // 移除事件监听
    document.removeEventListener("mouseup", this.handleDocumentMouseUp)

    // 销毁选中内容右键菜单
    this.contextMenu.destroy()

    // 复用统一的清理逻辑
    this.cleanupAllToolbars()

    // 销毁热力图标记
    this.heatmapMarker.destroy()

    // 移除注入的样式
    document.getElementById(this.styleId)?.remove()

    // 清理功能管理器
    this.actionManager.clear()
  }
}
