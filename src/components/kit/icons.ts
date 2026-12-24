/**
 * 图标配置模块
 * 统一管理所有功能的图标，方便后续维护和扩展
 */

export interface IconConfig {
  /** 图标名称（Iconify 格式：collection:icon-name） */
  icon: string
  /** 图标颜色（可选，默认继承主题色） */
  color?: string
  /** 图标大小（可选，默认继承父元素） */
  size?: string | number
}

/**
 * 功能图标配置
 * 使用 Iconify 图标库，支持多种图标集
 *
 * 常用图标集：
 * - mdi: Material Design Icons
 * - carbon: IBM Carbon Design System
 * - lucide: Lucide Icons
 * - tabler: Tabler Icons
 * - heroicons: Heroicons
 *
 * 浏览图标：https://icon-sets.iconify.design/
 */
export const FEATURE_ICONS = {
  // 超级面板
  superPanel: {
    icon: "mdi:view-dashboard",
    color: "#3b82f6",
  },

  // 目录索引
  tableOfContents: {
    icon: "mdi:format-list-bulleted-square",
    color: "#10b981",
  },

  // 文档导航
  docNavigation: {
    icon: "mdi:file-tree",
    color: "#8b5cf6",
  },
  docNavParent: {
    icon: "mdi:folder-open",
    color: "#8b5cf6",
  },
  docNavChildren: {
    icon: "mdi:folder-multiple",
    color: "#8b5cf6",
  },
  docNavReference: {
    icon: "mdi:book-open-variant",
    color: "#8b5cf6",
  },
  docNavSiblings: {
    icon: "mdi:format-list-bulleted-square",
    color: "#8b5cf6",
  },
  docNavBacklink: {
    icon: "mdi:link-variant",
    color: "#8b5cf6",
  },
  docNavBacklinkSearch: {
    icon: "mdi:magnify",
    color: "#8b5cf6",
  },
  docNavFilter: {
    icon: "mdi:filter-variant",
    color: "#8b5cf6",
  },
  docNavKeywordEdit: {
    icon: "mdi:pencil",
    color: "#8b5cf6",
  },

  // 页面锁定
  pageLock: {
    icon: "mdi:lock",
    color: "#ef4444",
  },

  // 单词查询
  wordQuery: {
    icon: "mdi:book",
    color: "#06b6d4",
  },

  // 通用设置
  generalSettings: {
    icon: "mdi:tune",
    color: "#a855f7",
  },

  // 数据备份（已合并到 s3Backup）

  // 二维码生成
  qrCode: {
    icon: "mdi:qrcode",
    color: "#6366f1",
  },

  // 条形码生成
  barcode: {
    icon: "mdi:barcode",
    color: "#6366f1",
  },

  // 快捷键面板
  shortcuts: {
    icon: "mdi:keyboard",
    color: "#14b8a6",
  },

  // 本地磁盘浏览器
  diskBrowser: {
    icon: "mdi:harddisk",
    color: "#f97316",
  },

  // AI信息生成
  aiContentGenerator: {
    icon: "mdi:robot",
    color: "#9333ea",
  },

  // 数据统计
  statistics: {
    icon: "mdi:chart-bar",
    color: "#0ea5e9",
  },

  // 文档分析
  docAnalysis: {
    icon: "mdi:file-search-outline",
    color: "#0ea5e9",
  },

  // 内容加密
  encryption: {
    icon: "mdi:lock",
    color: "#dc2626",
  },

  // 视频管理器
  video: {
    icon: "mdi:video",
    color: "#e11d48",
  },

  // Everything本地搜索
  everythingSearch: {
    icon: "mdi:file-search",
    color: "#3b82f6",
  },

  // 状态栏
  statusBar: {
    icon: "mdi:monitor-dashboard",
    color: "#8b5cf6",
  },

  // 浮动工具栏
  floatingToolbar: {
    icon: "mdi:format-text",
    color: "#f97316",
  },

  // 悬浮框
  floatingBox: {
    icon: "mdi:widgets",
    color: "#8b5cf6",
  },

  // 文本对比
  textDiff: {
    icon: "mdi:file-compare",
    color: "#06b6d4",
  },

  // 提示词库
  prompts: {
    icon: "mdi:brain",
    color: "#a855f7",
  },

  // 主题色
  themeColor: {
    icon: "mdi:palette",
    color: "#d97757",
  },

  // 技能学习
  skillLearning: {
    icon: "mdi:code-braces-box",
    color: "#6366f1",
  },

  // 工具合集
  toolCollection: {
    icon: "mdi:toolbox-outline",
    color: "#6366f1",
  },

  // 密码箱
  passwordVault: {
    icon: "mdi:shield-key",
    color: "#f59e0b",
  },

  // 提权助手
  elevationAssistant: {
    icon: "mdi:shield-check",
    color: "#dc2626",
  },

  // 热力图标记
  heatmapMarker: {
    icon: "mdi:map-marker-radius",
    color: "#ef4444",
  },

  // 排版助手
  formatAssistant: {
    icon: "mdi:format-align-left",
    color: "#10b981",
  },

  // HTML 展示
  htmlViewer: {
    icon: "mdi:code-tags",
    color: "#f97316",
  },

  // 资源管理
  resourceManager: {
    icon: "mdi:folder-cog",
    color: "#06b6d4",
  },

  // S3 备份
  s3Backup: {
    icon: "mdi:cloud-upload",
    color: "#f59e0b",
  },

  // S3 文件管理
  s3FileManager: {
    icon: "mdi:folder-network",
    color: "#0ea5e9",
  },

  // 单词阅读
  flashcardReading: {
    icon: "mdi:card-bulleted",
    color: "#f472b6",
  },
  headphones: {
    icon: "mdi:headphones",
    color: "#f472b6",
  },

  // 查询单词
  flashcardQuery: {
    icon: "mdi:magnify",
    color: "#3b82f6",
  },

  // 编程字段翻译
  codeTranslation: {
    icon: "mdi:code-json",
    color: "#8b5cf6",
  },

  // 书签标记
  bookmarkMarker: {
    icon: "mdi:bookmark-multiple",
    color: "#10b981",
  },

  // API调试器
  apiDebugger: {
    icon: "mdi:flask",
    color: "#0ea5e9",
  },
  // 网站导航
  websiteNavigation: {
    icon: "mdi:web",
    color: "#6366f1",
  },

  // 极简浏览器
  minimalBrowser: {
    icon: "mdi:earth",
    color: "#0ea5e9",
  },

  // 灵感生成器
  ideaGenerator: {
    icon: "mdi:lightbulb-on-outline",
    color: "#9333ea",
  },

  // RSS 订阅
  rssReader: {
    icon: "mdi:rss",
    color: "#f97316",
  },
  scriptLauncher: {
    icon: "mdi:script-text-outline",
    color: "#f59e0b",
  },
  // 图片生成
  imageCreation: {
    icon: "mdi:image-text",
    color: "#f59e0b",
  },
  // 数据快照
  // 数据管理（统一持久化数据控制台）
  storageManager: {
    icon: "mdi:database-cog",
    color: "#0ea5e9",
  },
  // 操作日志（统一操作审查）
  operationLog: {
    icon: "mdi:clipboard-text-clock-outline",
    color: "#64748b",
  },

  dataSnapshot: {
    icon: "mdi:camera-marker",
    color: "#0ea5e9",
  },
  // 全局关系列表
  globalRelations: {
    icon: "mdi:relation-many-to-many",
    color: "#06b6d4",
  },
  // 速记
  quickNote: {
    icon: "mdi:note-edit-outline",
    color: "#f59e0b",
  },
  // Git 推送
  gitPush: {
    icon: "mdi:source-repository",
    color: "#f05032",
  },
  // 代码块设置
  codeBlockEnable: {
    icon: "mdi:star-four-points",
    color: "#fbbf24",
  },
  codeBlockStyle: {
    icon: "mdi:palette-swatch",
    color: "#a855f7",
  },
  codeBlockDefault: {
    icon: "mdi:code-tags",
  },
  codeBlockGithub: {
    icon: "mdi:github",
  },
  codeBlockMac: {
    icon: "mdi:apple",
  },
  codeBlockAdvanced: {
    icon: "mdi:cog-outline",
    color: "#8b5cf6",
  },
  codeBlockBackground: {
    icon: "mdi:image-outline",
  },
  codeBlockBorder: {
    icon: "mdi:border-outside",
  },
  codeBlockShadow: {
    icon: "mdi:circle-opacity",
  },
  codeBlockFont: {
    icon: "mdi:format-font",
  },
  codeBlockColor: {
    icon: "mdi:palette",
  },
  codeBlockCollapse: {
    icon: "mdi:package-variant-closed",
  },
  codeBlockHeight: {
    icon: "mdi:ruler",
  },

  // 表格样式
  tableBorder: {
    icon: "mdi:border-outside",
  },
  tableCell: {
    icon: "mdi:border-all",
  },
  tableHeader: {
    icon: "mdi:table-headers-eye",
  },
  tableRowOdd: {
    icon: "mdi:table-row",
  },
  tableRowEven: {
    icon: "mdi:table-row-plus-after",
  },
  tableTextColor: {
    icon: "mdi:format-color-text",
  },
  borderRadius: {
    icon: "mdi:rounded-corner",
  },
  starFourPoints: {
    icon: "mdi:star-four-points",
    color: "#fbbf24",
  },

  // 组件预览
  componentPreview: {
    icon: "mdi:view-grid-outline",
    color: "#0ea5e9",
  },
} as const

/**
 * 通用图标配置
 */
export const COMMON_ICONS = {
  // 操作类
  close: {
    icon: "mdi:close",
  },
  check: {
    icon: "mdi:check",
  },
  circleOutline: {
    icon: "mdi:circle-outline",
  },
  layoutGrid: {
    icon: "mdi:view-grid-outline",
  },
  x: {
    icon: "mdi:close",
  },
  settings: {
    icon: "mdi:cog",
  },
  save: {
    icon: "mdi:content-save",
  },
  cancel: {
    icon: "mdi:close-circle",
  },
  edit: {
    icon: "mdi:pencil",
  },
  delete: {
    icon: "mdi:delete",
  },
  inbox: {
    icon: "mdi:inbox",
  },
  linkOff: {
    icon: "mdi:link-off",
  },
  magnify: {
    icon: "mdi:magnify",
  },
  folderOpen: {
    icon: "mdi:folder-open-outline",
  },
  send: {
    icon: "mdi:send",
  },
  eraser: {
    icon: "mdi:eraser",
  },
  /** 合并（视频/音频合并等场景） */
  merge: {
    icon: "mdi:merge",
  },
  checkboxMultipleOutline: {
    icon: "mdi:checkbox-multiple-outline",
  },
  pencilMultiple: {
    icon: "mdi:pencil-box-multiple",
  },
  add: {
    icon: "mdi:plus",
  },
  plus: {
    icon: "mdi:plus",
  },
  copy: {
    icon: "mdi:content-copy",
  },
  upload: {
    icon: "mdi:upload",
  },
  cloudUpload: {
    icon: "mdi:cloud-upload-outline",
  },
  fileUploadOutline: {
    icon: "mdi:file-upload-outline",
  },
  folderPlus: {
    icon: "mdi:folder-plus",
  },
  folderMove: {
    icon: "mdi:folder-move",
  },
  viewGrid: {
    icon: "mdi:view-grid",
  },
  refresh: {
    icon: "mdi:refresh",
  },
  refreshLeft: {
    icon: "mdi:undo",
  },
  "folder-open-outline": {
    icon: "mdi:folder-open-outline",
  },
  "information-outline": {
    icon: "mdi:information-outline",
  },
  notebook: {
    icon: "mdi:notebook-outline",
  },
  loading: {
    icon: "mdi:loading",
  },
  // 收藏类
  star: {
    icon: "mdi:star",
    color: "#fbbf24",
  },
  starOutline: {
    icon: "mdi:star-outline",
  },

  // 状态类
  success: {
    icon: "mdi:check-circle",
    color: "#10b981",
  },
  error: {
    icon: "mdi:alert-circle",
    color: "#ef4444",
  },
  warning: {
    icon: "mdi:alert",
    color: "#f59e0b",
  },
  info: {
    icon: "mdi:information",
    color: "#3b82f6",
  },

  // 统计/数据类
  chartLine: {
    icon: "mdi:chart-line",
  },
  chartCandlestick: {
    icon: "mdi:chart-finance",
  },
  calendarCheck: {
    icon: "mdi:calendar-check",
  },
  fire: {
    icon: "mdi:fire",
    color: "#f97316",
  },
  trophy: {
    icon: "mdi:trophy",
    color: "#eab308",
  },
  trophyOutline: {
    icon: "mdi:trophy-outline",
  },
  thumbUpOutline: {
    icon: "mdi:thumb-up-outline",
  },
  armFlexOutline: {
    icon: "mdi:arm-flex-outline",
  },
  checkCircleOutline: {
    icon: "mdi:check-circle-outline",
  },

  // 导航类
  menu: {
    icon: "mdi:menu",
  },
  back: {
    icon: "mdi:arrow-left",
  },
  forward: {
    icon: "mdi:arrow-right",
  },
  up: {
    icon: "mdi:arrow-up",
  },
  down: {
    icon: "mdi:arrow-down",
  },
  chevronLeft: {
    icon: "mdi:chevron-left",
  },
  chevronRight: {
    icon: "mdi:chevron-right",
  },
  chevronDoubleLeft: {
    icon: "mdi:chevron-double-left",
  },
  chevronDoubleRight: {
    icon: "mdi:chevron-double-right",
  },
  shuffle: {
    icon: "mdi:shuffle-variant",
  },
  swapVertical: {
    icon: "mdi:swap-vertical",
  },
  trendingUp: {
    icon: "mdi:trending-up",
  },
  trendingDown: {
    icon: "mdi:trending-down",
  },
  trendingNeutral: {
    icon: "mdi:trending-neutral",
  },
  translate: {
    icon: "mdi:translate",
  },
  skipNext: {
    icon: "mdi:skip-next",
  },

  // 文件类
  file: {
    icon: "mdi:file-document",
  },
  fileOutline: {
    icon: "mdi:file-document-outline",
  },
  folder: {
    icon: "mdi:folder",
  },
  /** 文件树（gitPush 变更目录树视图入口等场景） */
  fileTree: {
    icon: "mdi:file-tree",
  },
  /** 工作区文件浏览器（gitPush 卡片顶栏「浏览工作区文件」入口） */
  workspaceFiles: {
    icon: "mdi:file-tree-outline",
  },
  folderAlert: {
    icon: "mdi:folder-alert",
  },
  image: {
    icon: "mdi:image",
  },
  accountGroup: {
    icon: "mdi:account-group-outline",
  },
  account: {
    icon: "mdi:account",
  },
  shield: {
    icon: "mdi:shield-outline",
  },
  shieldCheck: {
    icon: "mdi:shield-check",
  },
  shieldAlert: {
    icon: "mdi:shield-alert-outline",
  },

  // 灵感生成器 — 预设分类图标
  ideaCatDesktop: {
    icon: "mdi:monitor",
  },
  ideaCatCli: {
    icon: "mdi:console",
  },
  ideaCatSiyuan: {
    icon: "mdi:puzzle",
  },
  ideaCatWeb: {
    icon: "mdi:web",
  },
  ideaCatProductivity: {
    icon: "mdi:lightning-bolt",
  },
  ideaCatAutomation: {
    icon: "mdi:robot",
  },

  // 速记 — 日历/重复/箭头
  calendar: {
    icon: "mdi:calendar",
  },
  repeat: {
    icon: "mdi:repeat",
  },
  arrowRight: {
    icon: "mdi:arrow-right",
  },
  alertCircle: {
    icon: "mdi:alert-circle",
    color: "#ef4444",
  },
  alertCircleOutline: {
    icon: "mdi:alert-circle-outline",
    color: "#ef4444",
  },
  checkCircle: {
    icon: "mdi:check-circle",
    color: "#22c55e",
  },

  // 其他
  search: {
    icon: "mdi:magnify",
  },
  filter: {
    icon: "mdi:filter",
  },
  filterVariant: {
    icon: "mdi:filter-variant",
  },
  codeTags: {
    icon: "mdi:code-tags",
  },
  sort: {
    icon: "mdi:sort",
  },
  help: {
    icon: "mdi:help-circle",
  },
  eye: {
    icon: "mdi:eye",
  },
  eyeOff: {
    icon: "mdi:eye-off",
  },

  // 列表相关
  list: {
    icon: "mdi:format-list-bulleted",
  },
  listBulleted: {
    icon: "mdi:format-list-bulleted",
  },
  listOrdered: {
    icon: "mdi:format-list-numbered",
  },
  textBox: {
    icon: "mdi:text-box",
  },
  contentCopy: {
    icon: "mdi:content-copy",
  },
  starCircle: {
    icon: "mdi:star-circle",
  },
  chevronUp: {
    icon: "mdi:chevron-up",
  },
  chevronDown: {
    icon: "mdi:chevron-down",
  },
  linkVariant: {
    icon: "mdi:link-variant",
  },
  download: {
    icon: "mdi:download",
  },
  downloadOutline: {
    icon: "mdi:download-outline",
  },
  databaseRemoveOutline: {
    icon: "mdi:database-remove-outline",
  },
  fileCopy: {
    icon: "mdi:file-document-multiple",
  },
  openInNew: {
    icon: "mdi:open-in-new",
  },

  // 编程翻译相关
  code: {
    icon: "mdi:code-braces",
  },
  format: {
    icon: "mdi:format-text",
  },
  formatSize: {
    icon: "mdi:format-size",
  },
  // 文档排版相关
  formatFont: {
    icon: "mdi:format-font",
  },
  formatLineSpacing: {
    icon: "mdi:format-line-spacing",
  },
  formatLetterSpacing: {
    icon: "mdi:format-letter-spacing",
  },
  formatParagraph: {
    icon: "mdi:format-pilcrow",
  },
  formatBold: {
    icon: "mdi:format-bold",
  },
  lightbulb: {
    icon: "mdi:lightbulb",
  },
  regex: {
    icon: "mdi:regex",
    color: "#f97316",
  },
  sparkles: {
    icon: "mdi:auto-fix",
    color: "#a855f7",
  },
  codeComment: {
    icon: "mdi:comment-text",
  },
  browser: {
    icon: "mdi:web",
  },
  home: {
    icon: "mdi:home",
  },
  desktop: {
    icon: "mdi:monitor",
  },
  dockWindow: {
    icon: "mdi:dock-window",
  },
  play: {
    icon: "mdi:play",
  },
  stop: {
    icon: "mdi:stop",
  },
  pronunciation: {
    icon: "mdi:volume-high",
  },
  timerOutline: {
    icon: "mdi:timer-outline",
  },
  tagOutline: {
    icon: "mdi:tag-outline",
  },

  // 状态栏 / 功能抽屉（statusBar 专用）
  pinOutline: {
    icon: "mdi:pin-outline",
  },
  pinFilled: {
    icon: "mdi:pin",
  },
  toggleOn: {
    icon: "mdi:toggle-switch",
  },
  toggleOff: {
    icon: "mdi:toggle-switch-off-outline",
  },
  cpuChip: {
    icon: "mdi:chip",
  },
  memoryChip: {
    icon: "mdi:memory",
  },
  fileText: {
    icon: "mdi:file-document-outline",
  },
  textAa: {
    icon: "mdi:format-text",
  },
  chartLineUp: {
    icon: "mdi:chart-line",
  },
  counterClockwise: {
    icon: "mdi:restore",
  },
  gridFour: {
    icon: "mdi:view-grid",
  },

  // 状态栏快捷入口（Phosphor 线性风格，与抽屉内的功能图标有意区分）
  videoOutline: {
    icon: "ph:video",
  },
  lockKey: {
    icon: "ph:lock-key",
  },
  puzzlePiece: {
    icon: "ph:puzzle-piece",
  },
  codeOutline: {
    icon: "ph:code",
  },
  textAlignLeft: {
    icon: "ph:text-align-left",
  },
  linkOutline: {
    icon: "ph:link",
  },
  imageSquare: {
    icon: "ph:image-square",
  },
  binoculars: {
    icon: "ph:binoculars",
  },
  imageOutline: {
    icon: "ph:image",
  },
  bookmarkOutline: {
    icon: "ph:bookmark-simple",
  },
  notePencil: {
    icon: "ph:note-pencil",
  },

  // Skills 查看器 — AI 工具徽标图标
  claudeTool: {
    icon: "mdi:chat-processing-outline",
  },
  codeBraces: {
    icon: "mdi:code-braces",
  },
  qoderTool: {
    icon: "mdi:creation-outline",
  },
  traeTool: {
    icon: "mdi:flash-outline",
  },
  opencodeTool: {
    icon: "mdi:cube-outline",
  },
  codexTool: {
    icon: "mdi:robot-outline",
  },
  cursorTool: {
    icon: "mdi:cursor-default-click-outline",
  },
  geminiTool: {
    icon: "mdi:star-four-points-outline",
  },
  copilotTool: {
    icon: "mdi:github",
  },

  // 通用动作 / 视图切换
  minus: {
    icon: "mdi:minus",
  },
  columns: {
    icon: "mdi:view-column",
  },
  /** 手风琴布局（卡片一次只展开一张） */
  viewAccordion: {
    icon: "mdi:view-agenda-outline",
  },
  /** 详细模式紧凑密度（隐藏 Markdown / 标签 / 备注等次要信息行） */
  viewCompact: {
    icon: "mdi:view-compact-outline",
  },

  // 通用动作补充：列表 / 编辑 / 状态 / 归档场景（供共享 Button 的 icon prop 使用）
  unfoldMoreHorizontal: {
    icon: "mdi:unfold-more-horizontal",
  },
  archiveOutline: {
    icon: "mdi:archive-outline",
  },
  clockOutline: {
    icon: "mdi:clock-outline",
  },
  cloudRefreshOutline: {
    icon: "mdi:cloud-refresh-outline",
  },
  deleteOutline: {
    icon: "mdi:delete-outline",
  },
  pencilOutline: {
    icon: "mdi:pencil-outline",
  },
  folderOutline: {
    icon: "mdi:folder-outline",
  },
  helpCircleOutline: {
    icon: "mdi:help-circle-outline",
  },
  history: {
    icon: "mdi:history",
  },
  noteTextOutline: {
    icon: "mdi:note-text-outline",
  },
  refreshCircle: {
    icon: "mdi:refresh-circle",
  },
  undoVariant: {
    icon: "mdi:undo-variant",
  },
  applicationBrackets: {
    icon: "mdi:application-brackets",
  },
  minusBoxOutline: {
    icon: "mdi:minus-box-outline",
  },
  plusBoxOutline: {
    icon: "mdi:plus-box-outline",
  },
  pauseCircle: {
    icon: "mdi:pause-circle",
  },
  pauseCircleOutline: {
    icon: "mdi:pause-circle-outline",
  },
  fileDocumentCheckOutline: {
    icon: "mdi:file-document-check-outline",
  },
  fileDocumentMultipleOutline: {
    icon: "mdi:file-document-multiple-outline",
  },
  clipboardCheckOutline: {
    icon: "mdi:clipboard-check-outline",
  },
  fileDownloadOutline: {
    icon: "mdi:file-download-outline",
  },
  tagOffOutline: {
    icon: "mdi:tag-off-outline",
  },
  tagPlusOutline: {
    icon: "mdi:tag-plus-outline",
  },
  sourceBranch: {
    icon: "mdi:source-branch",
  },
  sourceBranchCheck: {
    icon: "mdi:source-branch-check",
  },
  sourceCommit: {
    icon: "mdi:source-commit",
  },
  /** 交互式变基（重排 / 合并提交） */
  rebase: {
    icon: "mdi:source-branch-sync",
  },
  cogOutline: {
    icon: "mdi:cog-outline",
  },
  chartTimelineVariant: {
    icon: "mdi:chart-timeline-variant",
  },
} as const

/**
 * 获取图标配置
 */
export function getIconConfig(
  key: keyof typeof FEATURE_ICONS | keyof typeof COMMON_ICONS,
): IconConfig {
  return (
    (FEATURE_ICONS as any)[key]
    || (COMMON_ICONS as any)[key] || { icon: "mdi:help-circle" }
  )
}

/**
 * 图标类型定义
 */
export type FeatureIconKey = keyof typeof FEATURE_ICONS
export type CommonIconKey = keyof typeof COMMON_ICONS
export type IconKey = FeatureIconKey | CommonIconKey
