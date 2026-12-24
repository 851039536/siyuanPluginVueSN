/**
 * 插件入口：主类 PluginSample
 * onload 同步读取功能开关并条件注册各功能模块；onunload 统一销毁持有持久资源的实例
 */
import type { PluginSettings } from "@/config/settings"
import { Plugin } from "siyuan"

import {
  destroyCommands,
  initCommands,
} from "@/commands"

import {
  clearCachedKey,
  DEFAULT_SETTINGS,
  loadFeatureFlagsSync,
  loadSettings,
  saveFeatureFlagsSync,
  saveSettings,
  setFeatureFlagsDir,
} from "@/config/settings"
import {
  registerAIContentGenerator,
  registerApiDebugger,
  registerBookmarkMarker,
  registerComponentPreview,
  registerDataSnapshot,
  registerDiskBrowser,
  registerDocAnalysis,
  registerDocNavigation,
  registerElevationAssistant,
  registerEncryption,
  registerEverythingSearch,
  registerFlashcardReading,
  registerFloatingBox,
  registerFloatingToolbar,
  registerFormatAssistant,
  registerGeneralSettings,
  registerGitPush,
  registerGlobalRelations,
  registerHtmlViewer,
  registerIdeaGenerator,
  registerImageCreation,
  registerMinimalBrowser,
  registerOperationLog,
  registerPageLock,
  registerPasswordVault,
  registerQuickNote,
  registerResourceManager,
  registerRssReader,
  registerS3Backup,
  registerS3FileManager,
  registerScriptLauncher,
  registerSkillLearning,
  registerStatistics,
  registerStatusBar,
  registerStorageManager,
  registerSuperPanel,
  registerTableOfContents,
  registerTextDiff,
  registerThemeColor,
  registerToolCollection,
  // unitConverter 已迁移至 toolCollection/tools/unitConverter/
  // wordQuery 已迁移至 toolCollection/tools/wordQuery/
  registerVideo,
  registerWebsiteNavigation,
} from "@/features"
import { applyCompactMode } from "@/features/compactMode"
import {
  DESKTOP_ONLY_FEATURE_IDS,
  type FeatureId,
} from "@/features/config"

import {
  destroy,
  init,
} from "@/main"
import { emitCustomEvent } from "@/utils/eventBus"
import {
  clearDockPreloads,
  runAllDockPreloads,
} from "@/utils/dockPreload"

import { setupIconifyOffline } from "@/utils/iconifySetup"
import { clearRendererCache } from "@/utils/mdRenderer"
import { isMobileFrontend } from "@/utils/platform"
import { resolvePluginDataDir, resolvePluginDataDirSync } from "@/utils/pluginDataDir"
import { initOperationLog } from "@/utils/operationLog"
// ========== 全局样式导入 ==========
// 使用普通 import 而非 @use，确保 CSS 在插件加载时就注入
// Vite 会将此 CSS 编译到 index.css 并在入口点立即注入
import "@/index.scss"

export default class PluginSample extends Plugin {
  // 插件配置（onload 同步阶段赋值，非空断言）
  public settings!: PluginSettings
  /** 浮动工具栏实例（由 floatingToolbar 功能模块注入） */
  public __floatingToolbar?: import("@/features/floatingToolbar/core/FloatingToolbar").FloatingToolbar
  // ⚠️ `__gitPush` **不在此声明字段**：由 gitPush 的 register 内部经 `(plugin as any).__xxx` 自挂载，
  //    并在 DESTROYABLE_KEYS 中登记（见下方条目注释）。与 `__globalRelations` / `__statistics`
  //    保持同一做法——声明了反而触发 `noUnusedLocals`，且易被误认为「registerFeatures 需要接收返回值」。
  /** 主题色实例（rebuildThemeColor 维护，onunload 经 DESTROYABLE_KEYS 销毁） */
  private __themeColor?: { destroy: () => void }
  /** 卸载标记：onload 发起的异步初始化（设置加载 / 建库重试）在卸载后不得再产生副作用 */
  private unloaded = false
  // ⚠️ `__globalRelations` / `__statistics` **不在此声明字段**：它们由各自功能模块的 register
  //    经 `(plugin as any).__xxx` 自挂载，本文件只读不写，声明了反而会触发 `noUnusedLocals`
  //    （TS 看不见字符串键的赋值）。二者的实例形状见其在 DESTROYABLE_KEYS 中的注释。
  //    —— 与 `__pageLock` / `__s3Backup` 等绝大多数条目保持一致的做法。

  /** 持有持久资源（定时器/监听器/Modal）、需在 onunload 统一 destroy 的实例字段清单 */
  private static readonly DESTROYABLE_KEYS = [
    "__pageLock", // 页面锁定（interval + 事件监听器）
    "__promptsModal", // 提示词库（实例对象惰性自挂载；Vue app 随弹窗关闭销毁）
    "__flashcardReading", // 单词阅读
    "__floatingBox", // 悬浮框
    "__floatingToolbar", // 浮动工具栏
    "__generalSettings", // 通用设置
    "__formatAssistant", // 排版助手
    "__htmlViewer", // HTML 展示
    "__themeColor", // 主题色
    "__bookmarkMarker", // 书签标记
    "__scriptLauncher", // 脚本启动器
    "__s3Backup", // S3 备份
    "__s3FileManager", // S3 文件管理
    "__textDiff", // 文本对比
    "__quickNote", // 速记（persistent Modal）
    "__toolCollection", // 工具合集（Vue app + 容器 DOM）
    "__docAnalysis", // 文档分析（addTab 模型 + 独立窗口）
    "__docNavigation", // 文档层级导航（IntersectionObserver + 事件监听 + Vue app）
    "__superPanel", // 超级面板（持久 Modal + 事件监听器）
    "__websiteNavigation", // 网站导航（非持久 Modal，卸载时清理打开的 DOM）
    "__minimalBrowser", // 极简浏览器（addTab 模型 + 独立窗口 + 全局事件监听）
    "__everythingSearch", // Everything 搜索（addTab 模型 + 独立窗口）
    "__ideaGenerator", // 灵感生成器（addTab 模型 + 独立窗口 + 全局事件监听）
    "__globalRelations", // 全局关系列表（Modal，register 内部自挂载）
    "__statistics", // 数据统计（自动刷新定时器 + 事件监听器，register 内部自挂载）
    "__componentPreview", // 组件预览（addTab 模型 + 独立窗口 + 全局事件监听）
    "__statusBar", // 状态栏（Vue app + 状态栏 DOM）
    "__gitPush", // Git 推送（Dock/Tab Vue app + 探测链 + fs.watch + 行数统计内存缓存）
    "__storageManager", // 数据管理（Dock Vue app + 用量缓存）
    "__operationLogFeature", // 操作日志页面（Dock Vue app，不负责共享记录服务生命周期）
    "__operationLog", // 操作日志共享服务（记录队列 + 监听器；应在页面销毁之后收尾）
    "__elevationAssistant", // 提权助手（persistent Modal Vue app + PowerShell 子进程）
    "__aiContentGenerator", // AI信息生成（Dock Vue app，register 内部自挂载）
    "__passwordVault", // 密码箱（自动备份调度 + 空闲锁定定时器 + 会话密钥）
    "__videoManager", // 视频管理器（命令入口与功能启用标记，destroy 释放监听）
  ] as const

  onload() {
    setupIconifyOffline() // 预加载 mdi + ph 图标数据，确保断网可用

    // 关键：初始化功能开关文件持久化目录（必须在 loadFeatureFlagsSync 之前）
    // 不能用 (this as any).dataDir —— 运行时为 undefined，会导致 flags 文件永不落盘
    setFeatureFlagsDir(resolvePluginDataDirSync(this))

    // 同步读取功能开关（优先从文件，跨重启可靠）
    // 因为 addDock() 必须在 onload 同步阶段完成，不能等异步 loadData
    const savedFlags = loadFeatureFlagsSync()
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...savedFlags,
    }
    // 操作日志服务先于各功能注册启动，供所有模块的动作记录使用；功能关闭或移动端不记录。
    ;(this as any).__operationLog = initOperationLog(
      this,
      this.settings.enableOperationLog && !isMobileFrontend(),
    )
    this.registerFeatures()

    // 统一执行各 Dock 功能的启动预载（registerDockPreload 已完成注册，异步不阻塞启动）
    void runAllDockPreloads()

    // 初始化斜杠命令
    initCommands(this)

    init(this)

    // 异步加载真实配置并更新（失败时保持默认配置运行，仅记录日志）
    this.loadAndApplySettings().catch((err) => {
      console.error("[PluginSample] 异步加载配置失败，继续使用默认配置:", err)
    })
  }

  /**
   * 异步加载真实配置，覆盖默认值
   */
  private async loadAndApplySettings() {
    const settings = await loadSettings(this)
    // 等待期间插件可能已被卸载（重载/禁用）：此后的写入与主题监听都会泄漏
    if (this.unloaded) return
    this.settings = settings
    // 启动早期内核可能尚未就绪（同步解析为空）：此处补齐目录并落盘一次
    const dataDir = await resolvePluginDataDir(this)
    if (this.unloaded) return
    if (dataDir) {
      setFeatureFlagsDir(dataDir)
    }
    // 同步回文件缓存，确保下次 onload 同步阶段能读到最新开关
    saveFeatureFlagsSync(this.settings)
    // 根据真实配置同步紧凑模式 CSS 类（settings 已合并 DEFAULT_SETTINGS，无需兜底默认值）
    applyCompactMode(this.settings)
    // 主题色可能在异步加载后需要重新应用（scheme 已变）
    this.rebuildThemeColor()
  }

  /**
   * 插件存储数据被同步合并（`sync`）或其它前端实例写入（`overwrite`）后由思源调用。
   *
   * ⚠️ 必须覆盖：SiYuan 3.8.9 用 `plugin.onDataChanged === Plugin.prototype.onDataChanged`
   * 判断插件是否自行处理，未覆盖时把每次数据变更**升级为整插件重载**（teardown →
   * 重新 eval 脚本 → onload）。同步会连续触发多次数据变更，插件于是被反复卸载/重载：
   * 旧实例在途的 `loadData` 全部返回 410「Plugin lifecycle has ended」。
   * 这里只做无副作用刷新 —— 写入任何存储都会再次触发数据变更。
   */
  public onDataChanged(reason?: "sync" | "overwrite"): void {
    if (this.unloaded) return
    console.info(`[PluginSample] 插件数据已变更（${reason ?? "unknown"}），重新加载配置`)
    // 不 await：思源会等待本钩子，而 plugin.loadData 在请求回调未触发时可能长期不兑现
    //（官方 API 文档明示），阻塞会卡住该插件的生命周期队列（重载/禁用）
    void this.refreshSettingsAfterDataChange().catch((error) => {
      console.error("[PluginSample] 数据变更后刷新配置失败:", error)
    })
  }

  /** 数据变更后的无副作用刷新：重读配置并应用外观（禁止写入存储） */
  private async refreshSettingsAfterDataChange(): Promise<void> {
    const settings = await loadSettings(this)
    if (this.unloaded) return
    this.settings = settings
    applyCompactMode(settings)
    this.rebuildThemeColor()
    emitCustomEvent("settingsUpdated")
  }

  /** 重建主题色实例：先销毁旧实例，再按 enableThemeColor 开关决定是否注册 */
  private rebuildThemeColor() {
    this.__themeColor?.destroy()
    this.__themeColor = this.settings.enableThemeColor
      ? registerThemeColor(this.settings.themeColorScheme, this.settings.customThemeColor)
      : undefined
  }

  onunload() {
    // 先置标记：阻断 onload 发起的异步初始化在卸载后继续写入/注册监听
    this.unloaded = true
    // 清除缓存的加密密钥（内存安全）
    clearCachedKey()
    // 清除 Markdown 渲染器缓存
    clearRendererCache()

    // Git 推送的销毁已统一走 DESTROYABLE_KEYS（其内包含 Dock/Tab Vue app 卸载、
    // 探测链与 fs.watch 释放、GitExecutor 子进程 kill、行数统计内存缓存清理），
    // 故此处不再保留个别功能的特例清理分支。

    // 统一销毁各功能实例（新增功能只需将实例字段名加入 DESTROYABLE_KEYS）
    for (const key of PluginSample.DESTROYABLE_KEYS) {
      const instance = (this as any)[key] as { destroy?: () => void } | undefined
      instance?.destroy?.()
    }

    // 清理 Dock 预加载注册表
    clearDockPreloads()

    destroyCommands()
    destroy()
  }

  /**
   * 注册所有功能模块（必须同步调用，addDock 需在 onload 同步阶段完成）
   * 根据 this.settings 中的 enable* 开关决定是否注册各功能
   */
  private registerFeatures() {
    const s = this.settings
    const desktopFrontend = !isMobileFrontend()
    /** 开关打开且当前前端支持该功能时才注册（桌面端专属功能在移动端不加载） */
    const canRegister = (id: FeatureId, enabled: boolean): boolean =>
      enabled && (desktopFrontend || !DESKTOP_ONLY_FEATURE_IDS.has(id))

    // superPanel 是设置中枢（功能开关的管理入口），不受开关控制，始终注册
    registerSuperPanel(this)

    if (s.enablePageLock) registerPageLock(this)
    if (s.enableTableOfContents) registerTableOfContents(this)
    if (s.enableDocNavigation) registerDocNavigation(this)
    // shortcut 已迁移至 toolCollection/tools/shortcut/
    // wordQuery 已迁移至 toolCollection/tools/wordQuery/
    if (s.enableGeneralSettings) registerGeneralSettings(this)
    // unitConverter 已迁移至 toolCollection/tools/unitConverter/
    if (canRegister("diskBrowser", s.enableDiskBrowser)) registerDiskBrowser(this)
    if (canRegister("aiContentGenerator", s.enableAIContentGenerator)) registerAIContentGenerator(this)
    if (s.enableImageCreation) registerImageCreation(this)
    if (s.enableStatistics) registerStatistics(this)
    if (s.enableEncryption) registerEncryption(this)
    if (s.enableVideo) registerVideo(this)
    if (s.enableEverythingSearch) registerEverythingSearch(this)
    if (s.enableStatusBar) registerStatusBar(this)
    if (s.enableFloatingToolbar) registerFloatingToolbar(this)
    if (s.enableFloatingBox) registerFloatingBox(this)
    if (s.enableTextDiff) registerTextDiff(this)
    if (s.enableFlashcardReading) registerFlashcardReading(this)
    if (s.enablePasswordVault) registerPasswordVault(this)
    if (s.enableDocAnalysis) registerDocAnalysis(this)
    if (s.enableFormatAssistant) registerFormatAssistant(this)
    if (s.enableHtmlViewer) registerHtmlViewer(this)
    if (canRegister("resourceManager", s.enableResourceManager)) registerResourceManager(this)
    if (s.enableRssReader) registerRssReader(this)
    this.rebuildThemeColor() // 主题色（方法内部检查 enableThemeColor 开关）
    if (s.enableBookmarkMarker) registerBookmarkMarker(this)
    if (canRegister("apiDebugger", s.enableApiDebugger)) registerApiDebugger(this)
    if (s.enableWebsiteNavigation) registerWebsiteNavigation(this)
    if (s.enableMinimalBrowser) registerMinimalBrowser(this)
    if (s.enableComponentPreview) registerComponentPreview(this)
    if (canRegister("scriptLauncher", s.enableScriptLauncher)) registerScriptLauncher(this)
    if (canRegister("elevationAssistant", s.enableElevationAssistant)) registerElevationAssistant(this)
    if (s.enableDataSnapshot) registerDataSnapshot(this)
    if (canRegister("gitPush", s.enableGitPush)) registerGitPush(this)
    if (s.enableSkillLearning) registerSkillLearning(this)
    if (s.enableToolCollection) registerToolCollection(this)
    if (s.enableS3Backup) registerS3Backup(this)
    if (s.enableS3FileManager) registerS3FileManager(this)
    if (s.enableGlobalRelations) registerGlobalRelations(this)
    if (s.enableQuickNote) registerQuickNote(this)
    if (s.enableIdeaGenerator) registerIdeaGenerator(this)
    if (canRegister("storageManager", s.enableStorageManager)) registerStorageManager(this)
    if (canRegister("operationLog", s.enableOperationLog)) registerOperationLog(this)
  }

  /**
   * 更新插件配置
   */
  async updateSettings(newSettings: PluginSettings) {
    const prev = this.settings
    this.settings = newSettings
    const success = await saveSettings(this, newSettings)
    if (success) {
      // 同步回文件缓存：确保依赖 flags 的子开关（如速记启动自动打开）下次启动即可读到最新值
      saveFeatureFlagsSync(newSettings)
      // 广播设置变更，供 statusBar 等独立挂载模块同步功能开关状态
      emitCustomEvent("settingsUpdated")
      // 主题色支持即时生效：仅当主题相关字段变化时重建实例
      //（超级面板 AI 配置保存等高频路径不触碰主题字段，无需销毁重建）
      if (
        !prev
        || prev.enableThemeColor !== newSettings.enableThemeColor
        || prev.themeColorScheme !== newSettings.themeColorScheme
        || prev.customThemeColor !== newSettings.customThemeColor
      ) {
        this.rebuildThemeColor()
      }
    }
    return success
  }
}
