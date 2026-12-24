import type { Plugin } from "siyuan"
import { removeStyle } from "@/utils/domUtils"
import { emitCustomEvent } from "@/utils/eventBus"
import { type OperationLogFact, runLoggedOperation } from "@/utils/operationLog"
import { createVueDockApp } from "@/utils/vueAppHelper"
import GeneralSettingsPanel from "./index.vue"
import { DocCountManager } from "./modules/DocCountManager"
import { HighlightManager } from "./modules/HighlightManager"
import {
  cleanupLegacyCodeBlockCollapse,
  CodeBlockCollapseController,
} from "./modules/CodeBlockCollapseController"
import {
  GENERAL_SETTING_MODULE_IDS,
  normalizeGeneralSetting,
  type GeneralSettingModuleId,
  type GeneralSettingValues,
} from "./settingsModules"
import { GeneralSettingsStorage } from "./types/storage"
import {
  applyCodeBlockExtensionStyles,
  applyCodeBlockStyle,
  applyDocumentFontSpacing,
  applyListStyleEnhancedCss,
  applyLegacyListCss,
  applyTableStyleCss,
  generateLevelDisplayCss,
  generateTabPinCSS,
  CODEBLOCK_STYLES,
} from "./utils/styles"
import type {
  CodeBlockSettings,
  DocCountSettings,
  DocumentFontSettings,
  HeadingSettings,
  HighlightSettings,
  ListStyleSettings,
  TabPinSettings,
  TableStyleSettings,
} from "./types/storage"
import { clearGeneralSettingsCss, setGeneralSettingsCss } from "./utils/ownedStyle"

/** 统计两份设置对象之间发生变化的顶层键数（只输出计数，不输出设置值） */
function countChangedKeys(previous: unknown, next: unknown): number {
  const before = previous && typeof previous === "object"
    ? previous as Record<string, unknown>
    : {}
  const after = next && typeof next === "object"
    ? next as Record<string, unknown>
    : {}
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  let changed = 0
  for (const key of keys) {
    try {
      if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) changed += 1
    } catch {
      changed += 1
    }
  }
  return changed
}

/**
 * 通用设置的唯一所有者：读取、归一化、应用与保存都从这里经过。
 * 面板只提交草稿，不再各自创建存储或决定何时落盘。
 */
export class GeneralSettings {
  private readonly plugin: Plugin
  private readonly storage: GeneralSettingsStorage
  private readonly values = new Map<GeneralSettingModuleId, unknown>()
  private readonly loading = new Map<GeneralSettingModuleId, Promise<void>>()
  private readonly applyTimers = new Map<GeneralSettingModuleId, ReturnType<typeof setTimeout>>()
  private readonly saveTimers = new Map<GeneralSettingModuleId, ReturnType<typeof setTimeout>>()
  private readonly saveChains = new Map<GeneralSettingModuleId, Promise<void>>()
  /** 最近一次成功落盘的设置快照：用于计算本次保存的变更键数，并识别「恢复默认」 */
  private readonly savedValues = new Map<GeneralSettingModuleId, unknown>()
  private docCountManager: DocCountManager | null = null
  private highlightManager: HighlightManager | null = null
  private codeBlockCollapse: CodeBlockCollapseController | null = null
  private legacyListCss = ""
  private destroyed = false

  constructor(plugin: Plugin) {
    this.plugin = plugin
    this.storage = new GeneralSettingsStorage(plugin)
  }

  public async init() {
    this.addDock()
    try {
      this.legacyListCss = await this.storage.migrateLegacyListCssOnce()
    } catch (error) {
      console.error("迁移旧版列表样式失败，已跳过本次迁移:", error)
    }
    for (const id of GENERAL_SETTING_MODULE_IDS) {
      const settings = await this.getModule(id)
      this.savedValues.set(id, structuredClone(settings))
      await this.applyModule(id, settings)
    }
  }

  private addDock() {
    createVueDockApp(this.plugin, GeneralSettingsPanel, {
      position: "RightTop",
      width: 360,
      icon: "iconSettings",
      title: this.plugin.i18n.generalSettings,
      type: "general-settings-dock",
      i18n: this.plugin.i18n,
    })
  }

  /** 面板读取当前值；返回副本，草稿修改不能在提交前污染唯一状态。 */
  public async getModule<K extends GeneralSettingModuleId>(
    id: K,
  ): Promise<GeneralSettingValues[K]> {
    if (!this.values.has(id)) {
      let pending = this.loading.get(id)
      if (!pending) {
        pending = this.loadFromStorage(id).finally(() => this.loading.delete(id))
        this.loading.set(id, pending)
      }
      await pending
    }
    return structuredClone(this.values.get(id) ?? normalizeGeneralSetting(id, undefined)) as GeneralSettingValues[K]
  }

  /** 面板唯一提交入口：先归一化，再应用和保存；不要求面板 await。 */
  public updateModule<K extends GeneralSettingModuleId>(
    id: K,
    value: GeneralSettingValues[K],
  ): void {
    if (this.destroyed) return
    const normalized = normalizeGeneralSetting(id, value)
    this.values.set(id, normalized)
    this.scheduleApply(id)
    this.scheduleSave(id)
    emitCustomEvent("general-settings-changed", { moduleId: id, settings: structuredClone(normalized) })
  }

  private async loadFromStorage(id: GeneralSettingModuleId): Promise<void> {
    let raw: unknown
    switch (id) {
      case "documentFont":
        raw = await this.storage.documentFont.load()
        break
      case "codeblock":
        raw = await this.storage.codeblock.load()
        break
      case "heading":
        raw = await this.storage.heading.load()
        break
      case "listStyle":
        raw = await this.storage.listStyle.load()
        break
      case "tableStyle":
        raw = await this.storage.tableStyle.load()
        break
      case "tabPin":
        raw = await this.storage.tabPin.load()
        break
      case "docCount":
        raw = await this.storage.docCount.load()
        break
      case "highlight":
        raw = await this.storage.highlight.load()
        break
    }
    this.values.set(id, normalizeGeneralSetting(id, raw))
  }

  private async saveModule(id: GeneralSettingModuleId, value: unknown): Promise<boolean> {
    switch (id) {
      case "documentFont":
        return this.storage.documentFont.save(value as DocumentFontSettings)
      case "codeblock":
        return this.storage.codeblock.save(value as CodeBlockSettings)
      case "heading":
        return this.storage.heading.save(value as HeadingSettings)
      case "listStyle":
        return this.storage.listStyle.save(value as ListStyleSettings)
      case "tableStyle":
        return this.storage.tableStyle.save(value as TableStyleSettings)
      case "tabPin":
        return this.storage.tabPin.save(value as TabPinSettings)
      case "docCount":
        return this.storage.docCount.save(value as DocCountSettings)
      case "highlight":
        return this.storage.highlight.save(value as HighlightSettings)
    }
  }

  private scheduleApply(id: GeneralSettingModuleId): void {
    const pending = this.applyTimers.get(id)
    if (pending) clearTimeout(pending)
    const delay = id === "codeblock" ? 100 : 0
    this.applyTimers.set(id, setTimeout(() => {
      this.applyTimers.delete(id)
      const value = this.values.get(id)
      if (value !== undefined && !this.destroyed) {
        void this.applyModule(id, value)
      }
    }, delay))
  }

  private async applyModule(id: GeneralSettingModuleId, settings: unknown): Promise<void> {
    try {
      switch (id) {
        case "documentFont":
          applyDocumentFontSpacing(settings as DocumentFontSettings)
          break
        case "codeblock":
          this.applyCodeBlockStyleFromSettings(settings as CodeBlockSettings)
          break
        case "heading":
          this.applyHeadingStyles(settings as HeadingSettings)
          break
        case "listStyle":
          applyListStyleEnhancedCss(settings as ListStyleSettings)
          applyLegacyListCss(this.legacyListCss)
          break
        case "tableStyle":
          applyTableStyleCss(settings as TableStyleSettings)
          break
        case "tabPin":
          this.applyTabPinStyles(settings as TabPinSettings)
          break
        case "docCount":
          this.updateDocCount(settings as DocCountSettings)
          break
        case "highlight":
          this.updateHighlightController(settings as HighlightSettings)
          break
      }
    } catch (error) {
      console.error(`应用通用设置失败 (${id}):`, error)
    }
  }

  private updateDocCount(settings: DocCountSettings): void {
    if (settings.enableDocCount) {
      if (!this.docCountManager) {
        this.docCountManager = new DocCountManager()
        this.docCountManager.start()
      }
      this.docCountManager.setUpdateInterval(Number.parseInt(settings.updateInterval))
      this.docCountManager.setDisplayFormat(settings.displayFormat || "bracket")
      this.docCountManager.setFontStyle({
        fontSize: settings.fontSize,
        color: settings.fontColor,
        fontWeight: settings.fontWeight,
        opacity: settings.opacity ?? 0.8,
      })
    } else {
      this.docCountManager?.stop()
      this.docCountManager = null
    }
  }

  private updateHighlightController(settings: HighlightSettings): void {
    if (settings.enableHighlight) {
      if (!this.highlightManager) {
        this.highlightManager = new HighlightManager(settings, this.plugin)
        this.highlightManager.enable()
      } else {
        this.highlightManager.updateOptions(settings)
        this.highlightManager.enable()
      }
    } else {
      this.highlightManager?.disable()
      this.highlightManager = null
    }
  }

  private applyTabPinStyles(settings: TabPinSettings): void {
    if (!settings.enabled) {
      setGeneralSettingsCss("tabPin", "")
      return
    }
    setGeneralSettingsCss("tabPin", generateTabPinCSS(settings))
  }

  private applyHeadingStyles(settings: HeadingSettings): void {
    if (!settings.enabled) {
      setGeneralSettingsCss("heading", "")
      return
    }
    const colors = settings.colors || {}
    const colorCss = Object.entries(colors)
      .map(([level, color]) => `
        .protyle-wysiwyg [data-node-id].${level},
        .protyle-wysiwyg .${level},
        .b3-typography .${level} {
          color: ${color};
        }`)
      .join("\n")
    const fontSizes = settings.fontSizes || {}
    const fontSizeCss = Object.entries(fontSizes)
      .map(([level, size]) => `
        .protyle-wysiwyg [data-node-id].${level},
        .protyle-wysiwyg .${level},
        .b3-typography .${level} {
          font-size: ${size}px;
        }`)
      .join("\n")
    const levelCss = settings.levelDisplay && settings.levelDisplay !== "none"
      ? generateLevelDisplayCss(settings.levelDisplay, settings.customMarkers || [])
      : ""
    const centerAlignCss = settings.titleCenterAlign
      ? `.protyle-title__input { text-align: center; }`
      : ""
    const titleColorCss = settings.titleColor
      ? `.protyle-title__input { color: ${settings.titleColor}; }`
      : ""
    const titleFontSizeCss = settings.titleFontSize
      ? `.protyle-title__input { font-size: ${settings.titleFontSize}px; }`
      : ""
    setGeneralSettingsCss(
      "heading",
      [colorCss, fontSizeCss, levelCss, centerAlignCss, titleColorCss, titleFontSizeCss].join("\n"),
    )
  }

  private applyCodeBlockStyleFromSettings(settings: CodeBlockSettings): void {
    applyCodeBlockStyle(settings.style || "default")
    applyCodeBlockExtensionStyles(settings)
    const labels = {
      expand: this.plugin.i18n.codeBlockExpandAction || "Expand code block",
      collapse: this.plugin.i18n.codeBlockCollapseAction || "Collapse code block",
    }
    if (settings.enableCollapse ?? true) {
      const height = settings.collapseHeight ?? 400
      if (!this.codeBlockCollapse) {
        this.codeBlockCollapse = new CodeBlockCollapseController(this.plugin, labels)
        this.codeBlockCollapse.start(height, labels)
      } else {
        this.codeBlockCollapse.setHeight(height, labels)
      }
    } else {
      this.codeBlockCollapse?.destroy()
      this.codeBlockCollapse = null
      cleanupLegacyCodeBlockCollapse()
    }
  }

  private scheduleSave(id: GeneralSettingModuleId): void {
    const pending = this.saveTimers.get(id)
    if (pending) clearTimeout(pending)
    this.saveTimers.set(id, setTimeout(() => {
      this.saveTimers.delete(id)
      this.enqueueSave(id)
    }, 300))
  }

  /** 模块 id → 面板已使用的模块标题（作为日志 target，随界面语言切换） */
  private moduleLabel(id: GeneralSettingModuleId): string {
    const i18n = this.plugin.i18n as unknown as Record<string, string>
    const keyMap: Record<GeneralSettingModuleId, string> = {
      documentFont: "documentFontSettings",
      codeblock: "codeBlockSettings",
      heading: "headingSettings",
      listStyle: "listStyleSettings",
      tableStyle: "tableStyleSettings",
      tabPin: "tabPinSettings",
      docCount: "docCountSettings",
      highlight: "highlightStyleSettings",
    }
    return i18n[keyMap[id]] || id
  }

  private enqueueSave(id: GeneralSettingModuleId): void {
    const value = structuredClone(this.values.get(id))
    const previous = this.saveChains.get(id) ?? Promise.resolve()
    const next = previous
      .catch(() => undefined)
      .then(async () => {
        // 每次防抖后的实际保存请求记一条：连续拖动/逐键输入已在 300ms 防抖内合并
        const i18n = this.plugin.i18n as unknown as Record<string, string>
        const savedBefore = this.savedValues.get(id)
        const defaultValue = normalizeGeneralSetting(id, undefined)
        const changedKeys = countChangedKeys(savedBefore, value)
        const isReset = savedBefore !== undefined
          && changedKeys > 0
          && countChangedKeys(value, defaultValue) === 0
        const facts: OperationLogFact[] = [{
          label: i18n.logGeneralSettingsChangedKeys || "变更项",
          value: String(changedKeys),
        }]
        const spec = {
          module: "generalSettings" as const,
          action: isReset ? "settings.reset" : "settings.save",
          title: isReset
            ? (i18n.logResetGeneralSettings || "重置通用设置")
            : (i18n.logSaveGeneralSettings || "保存通用设置"),
          target: this.moduleLabel(id),
          facts,
        }
        await runLoggedOperation(spec, async () => {
          const saved = await this.saveModule(id, value)
          if (saved === false) throw new Error("save returned false")
          this.savedValues.set(id, structuredClone(value))
        }, {
          // 设置值不入日志，失败原因也只用模块已翻译的安全文案
          classifyError: () => ({ error: i18n.logGeneralSettingsSaveFailed || "保存通用设置失败" }),
        })
      })
      .catch((error) => {
        console.error(`保存通用设置失败 (${id}):`, error)
      })
    this.saveChains.set(id, next)
  }

  private async flushSaves(): Promise<void> {
    for (const [id, timer] of this.saveTimers) {
      clearTimeout(timer)
      this.saveTimers.delete(id)
      this.enqueueSave(id)
    }
    await Promise.allSettled(this.saveChains.values())
  }

  private cleanupStyles(): void {
    for (const timer of this.applyTimers.values()) clearTimeout(timer)
    this.applyTimers.clear()
    clearGeneralSettingsCss()
    for (const style of CODEBLOCK_STYLES) {
      document.body.classList.remove(`codeblock-style-${style}`)
    }
    document.body.classList.remove("gs-codeblock-enhanced")
    removeStyle("legacy-list-style")
  }

  public destroy(): void {
    this.destroyed = true
    for (const timer of this.applyTimers.values()) clearTimeout(timer)
    this.applyTimers.clear()
    void this.flushSaves()
    this.docCountManager?.stop()
    this.docCountManager = null
    this.highlightManager?.disable()
    this.highlightManager = null
    this.codeBlockCollapse?.destroy()
    this.codeBlockCollapse = null
    cleanupLegacyCodeBlockCollapse()
    this.cleanupStyles()
  }
}
