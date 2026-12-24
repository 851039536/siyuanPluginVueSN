/**
 * 功能配置 - 单一数据源
 *
 * 所有功能在此注册，其他模块通过 FeatureId 类型获得编译时验证。
 * 添加/删除功能时，只需修改此文件，TypeScript 将自动检查：
 * - features/index.ts 导出是否一致（通过 `_assertExtends` 编译时断言）
 */

export interface FeatureAction {
  /** 操作键名 */
  key: string
  /** 操作标签 */
  label: string
  /** 快捷键 */
  hotkey: string
}

export interface SubFeatureMeta {
  id: string
  defaultLabel: string
  labelI18nKey?: string
  icon: string
  color: string
}

export interface FeatureMeta {
  id: string
  defaultTitle: string
  defaultDesc: string
  titleI18nKey?: string
  descI18nKey?: string
  actions?: FeatureAction[]
  subFeatures?: SubFeatureMeta[]
  /**
   * 开关提示的 i18n 键（superPanel 命名空间下的扁平键）。
   * 仅用于「开关只在插件启动时读取、切换后必须重启才生效」的功能，
   * 渲染在功能卡片描述下方，避免用户误以为开关立即生效。
   */
  toggleHintKey?: string
}

export const FEATURE_CONFIG = [
  {
    id: "tableOfContents",
    defaultTitle: "目录索引",
    defaultDesc: "快速生成文档目录和大纲",
  },
  {
    id: "docNavigation",
    defaultTitle: "文档导航",
    defaultDesc: "显示父子文档导航链接",
  },
  {
    id: "pageLock",
    defaultTitle: "页面锁定",
    defaultDesc: "锁定页面防止误编辑",
  },
  {
    id: "generalSettings",
    defaultTitle: "通用设置",
    defaultDesc: "字体、标题、代码块等通用配置",
  },
  {
    id: "qrCode",
    defaultTitle: "二维码生成",
    defaultDesc: "生成文本或链接的二维码",
  },
  {
    id: "shortcuts",
    defaultTitle: "快捷键面板",
    defaultDesc: "查看和管理快捷键",
  },
  {
    id: "diskBrowser",
    defaultTitle: "本地磁盘",
    defaultDesc: "浏览本地磁盘和文件夹",
  },
  {
    id: "aiContentGenerator",
    defaultTitle: "AI信息生成",
    defaultDesc: "使用AI生成Markdown格式内容，支持自定义对话和上下文",
    actions: [{
      key: "openAIContentGenerator",
      label: "打开",
      hotkey: "",
    }],
    // 开关只在 onload 的 registerFeatures() 读取：切换后须重启才注册/移除 Dock
    toggleHintKey: "aiContentGeneratorToggleHint",
  },
  {
    id: "statistics",
    defaultTitle: "数据统计",
    defaultDesc: "显示笔记数据统计和分析",
  },
  {
    id: "encryption",
    defaultTitle: "内容加密",
    defaultDesc: "使用算法对选中文本进行加密和解密",
    descI18nKey: "enableEncryptionDesc",
  },
  {
    id: "video",
    defaultTitle: "视频管理器",
    defaultDesc: "管理和播放文档中的视频文件",
    actions: [{
      key: "openVideoManager",
      label: "打开",
      hotkey: "Ctrl+Alt+V",
    }],
  },
  {
    id: "everythingSearch",
    defaultTitle: "Everything搜索",
    defaultDesc: "本地文件快速搜索工具",
    actions: [{
      key: "openEverythingSearch",
      label: "打开",
      hotkey: "Ctrl+Alt+E",
    }],
  },
  {
    id: "statusBar",
    defaultTitle: "状态栏",
    defaultDesc: "在状态栏显示 CPU、内存使用情况及文档统计",
    titleI18nKey: "statusBar.title",
    descI18nKey: "statusBar.description",
  },
  {
    id: "floatingToolbar",
    defaultTitle: "浮动工具栏",
    defaultDesc: "选中文字时显示包含多种操作的工具栏",
    titleI18nKey: "floatingToolbar.title",
    descI18nKey: "floatingToolbar.description",
    subFeatures: [
      {
        id: "translate",
        defaultLabel: "英译中替换",
        labelI18nKey: "floatingToolbar.translate",
        icon: "mdi:translate",
        color: "#0d9488",
      },
      {
        id: "pronunciation",
        defaultLabel: "谐音翻译",
        labelI18nKey: "floatingToolbar.pronunciation",
        icon: "mdi:volume-high",
        color: "#f43f5e",
      },
    ],
  },
  {
    id: "floatingBox",
    defaultTitle: "悬浮框",
    defaultDesc: "页面右侧显示可展开的功能悬浮框",
    titleI18nKey: "floatingBox.title",
    descI18nKey: "floatingBox.description",
  },
  {
    id: "textDiff",
    defaultTitle: "文本对比",
    defaultDesc: "提供文本差异对比功能，支持字符、词语、行和补丁模式对比",
    titleI18nKey: "textDiff.title",
    descI18nKey: "enableTextDiffDesc",
  },
  {
    id: "passwordVault",
    defaultTitle: "密码箱",
    defaultDesc: "加密存储和管理密码条目，支持分类和搜索",
  },
  {
    id: "prompts",
    defaultTitle: "提示词库",
    defaultDesc: "管理常用的提示词模板",
    titleI18nKey: "prompts.title",
    descI18nKey: "prompts.description",
  },
  {
    id: "flashcardReading",
    defaultTitle: "单词阅读",
    defaultDesc: "闪卡式阅读工具，支持分类和翻转",
    titleI18nKey: "flashcardReading.panelTitle",
    descI18nKey: "flashcardReading.description",
  },
  {
    id: "heatmapMarker",
    defaultTitle: "热力图标记",
    defaultDesc: "自动标记文档中来自单词本的英文词汇，根据练习次数显示热力渐变",
  },
  {
    id: "docAnalysis",
    defaultTitle: "文档分析",
    defaultDesc: "分析文档内容字符量，查找内容较少的文档",
    titleI18nKey: "docAnalysis.title",
    descI18nKey: "docAnalysis.description",
  },
  {
    id: "formatAssistant",
    defaultTitle: "排版助手",
    defaultDesc: "将Markdown文档转换为微信公众号等平台的富文本格式",
    actions: [{
      key: "openFormatAssistant",
      label: "打开",
      hotkey: "Ctrl+Alt+G",
    }],
  },
  {
    id: "htmlViewer",
    defaultTitle: "HTML展示",
    defaultDesc: "右键选中文本后以HTML方式预览，支持HTML片段的增删改查",
  },
  {
    id: "rssReader",
    defaultTitle: "RSS订阅",
    defaultDesc: "订阅和管理RSS/Atom源，在右侧边栏阅读文章",
    titleI18nKey: "rssReader.title",
    descI18nKey: "rssReader.description",
  },
  {
    id: "resourceManager",
    defaultTitle: "资源管理",
    defaultDesc: "管理思源笔记资源文件：搜索排序、重命名、回收站删除、上传导出、压缩与清理",
    titleI18nKey: "resourceManager.panelTitle",
    descI18nKey: "resourceManager.description",
  },
  {
    id: "superPanel",
    defaultTitle: "超级面板",
    defaultDesc: "统一的插件功能入口面板，集中展示与管理所有功能",
    titleI18nKey: "superPanel.title",
    descI18nKey: "superPanel.description",
  },
  {
    id: "themeColor",
    defaultTitle: "主题色",
    defaultDesc: "覆盖思源笔记 CSS 变量，切换全局主题色",
  },
  {
    id: "bookmarkMarker",
    defaultTitle: "书签标记",
    defaultDesc: "根据文档书签内容在文件树中显示颜色标记",
    // bookmarkMarker 分片为扁平结构，标题键是顶层 bookmarkMarkerTitle（非嵌套 .title）
    titleI18nKey: "bookmarkMarkerTitle",
    actions: [{
      key: "openBookmarkMarker",
      label: "设置",
    }],
  },
  {
    id: "apiDebugger",
    defaultTitle: "API调试器",
    defaultDesc: "调试和测试思源笔记API接口",
  },
  {
    id: "websiteNavigation",
    defaultTitle: "网站导航",
    defaultDesc: "管理常用网站链接，支持分类筛选和快捷访问",
    titleI18nKey: "websiteNavigation.panelTitle",
    descI18nKey: "enableWebsiteNavigationDesc",
  },
  {
    id: "minimalBrowser",
    defaultTitle: "极简浏览器",
    defaultDesc: "内置极简浏览器，支持网页浏览与收藏",
    titleI18nKey: "minimalBrowser.title",
    descI18nKey: "enableMinimalBrowserDesc",
    actions: [{
      key: "openMinimalBrowser",
      label: "打开",
      hotkey: "Ctrl+Alt+B",
    }],
  },
  {
    id: "componentPreview",
    defaultTitle: "组件预览",
    defaultDesc: "在独立窗口查看共享 Codex UI 组件的用法快照与代码示例",
    titleI18nKey: "componentPreview.title",
    descI18nKey: "enableComponentPreviewDesc",
    actions: [{
      key: "openComponentPreview",
      label: "打开",
    }],
  },
  {
    id: "scriptLauncher",
    defaultTitle: "脚本启动器",
    defaultDesc: "快速启动和管理自定义脚本，支持多种语言分类",
  },
  {
    id: "imageCreation",
    defaultTitle: "图片生成",
    defaultDesc: "图片生成工具，支持文章封面和代码图片两种模式",
  },
  {
    id: "dataSnapshot",
    defaultTitle: "数据快照",
    defaultDesc: "创建、比较、查看和上传数据快照",
  },
  {
    id: "gitPush",
    defaultTitle: "Git 推送",
    defaultDesc: "同时推送项目到 GitHub 和 Gitee，持久化项目路径映射",
  },
  {
    id: "skillLearning",
    defaultTitle: "技能学习",
    defaultDesc: "代码片段练习库，配合闪卡式记忆掌握 C#/JS/TS/Vue 编程技能",
    titleI18nKey: "skillLearning.title",
    descI18nKey: "skillLearning.description",
  },
  {
    id: "toolCollection",
    defaultTitle: "工具合集",
    defaultDesc: "底部面板集成多种实用小工具，左侧工具列表切换",
    titleI18nKey: "toolCollection",
    descI18nKey: "toolCollectionDesc",
  },
  {
    id: "s3Backup",
    defaultTitle: "S3 备份",
    defaultDesc: "本地 ZIP 压缩备份 + S3 兼容存储上传，支持自动备份定时调度",
    titleI18nKey: "s3Backup",
    descI18nKey: "s3BackupDesc",
  },
  {
    id: "s3FileManager",
    defaultTitle: "S3 文件管理",
    defaultDesc: "S3 兼容存储的可视化文件管理器，支持上传/下载/移动/复制/重命名/删除",
    titleI18nKey: "s3FileManager.s3FileManager",
    descI18nKey: "s3FileManager.description",
    actions: [{
      key: "openS3FileManager",
      label: "打开",
    }],
  },
  {
    id: "globalRelations",
    defaultTitle: "全局关系列表",
    defaultDesc: "基于思源 refs 表与 getBacklink2 API，查询全库文档间的双向链接关系",
    titleI18nKey: "globalRelations.panelTitle",
    descI18nKey: "globalRelations.description",
    actions: [{
      key: "openGlobalRelations",
      label: "打开",
      hotkey: "Ctrl+Alt+N",
    }],
  },
  {
    id: "quickNote",
    defaultTitle: "速记",
    defaultDesc: "快速记录多行笔记，支持完成/待完成状态与弹窗位置设置",
    titleI18nKey: "quickNote.title",
    descI18nKey: "quickNote.description",
    subFeatures: [
      {
        id: "quickNoteAutoOpen",
        defaultLabel: "启动时自动打开（最小化）",
        labelI18nKey: "quickNote.autoOpen",
        icon: "mdi:rocket-launch-outline",
        color: "#f59e0b",
      },
    ],
  },
  {
    id: "ideaGenerator",
    defaultTitle: "灵感生成器",
    defaultDesc: "AI 批量生成程序开发与小功能开发创意灵感",
    titleI18nKey: "ideaGenerator.title",
    descI18nKey: "enableIdeaGeneratorDesc",
    actions: [{
      key: "openIdeaGenerator",
      label: "打开",
      hotkey: "Ctrl+Alt+I",
    }],
  },
  {
    id: "storageManager",
    defaultTitle: "数据管理",
    defaultDesc: "统一查看、导出、备份与还原插件持久化数据",
    titleI18nKey: "storageManager.title",
    descI18nKey: "storageManager.description",
  },
  {
    id: "operationLog",
    defaultTitle: "操作日志",
    defaultDesc: "集中记录并审查各功能模块的实际操作",
    titleI18nKey: "operationLog.title",
    descI18nKey: "operationLog.description",
  },
  {
    id: "elevationAssistant",
    defaultTitle: "提权助手",
    defaultDesc: "为常用工具创建管理员快捷方式，并诊断目标程序的权限需求",
    titleI18nKey: "elevationAssistant.title",
    descI18nKey: "elevationAssistant.description",
  },
] as const

/**
 * 功能 ID 联合类型 - 由 FEATURE_CONFIG 自动推导
 */
export type FeatureId = (typeof FEATURE_CONFIG)[number]["id"]

/**
 * 仅桌面端可用的功能 ID（移动端不注册、不显示入口）。
 *
 * 判据：依赖 Node / Electron / git 子进程等桌面能力，移动端无法完成核心操作；
 * 或核心交互面向桌面场景（本地磁盘、脚本执行、文件资源管理）。
 * 注册门控见 `src/index.ts` 的 `registerFeatures()`。
 */
export const DESKTOP_ONLY_FEATURE_IDS: ReadonlySet<FeatureId> = new Set<FeatureId>([
  "diskBrowser",
  "aiContentGenerator",
  "resourceManager",
  "apiDebugger",
  "scriptLauncher",
  "elevationAssistant",
  "gitPush",
  // 数据管理的清单/备份/还原/导入导出全部经 Node fs 读写数据目录，
  // 无 Node 能力时所有操作都只能失败，故整体不注册（而非半残展示）
  "storageManager",
  "operationLog",
])
