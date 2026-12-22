/**
 * 存储槽注册表 - JSON 槽
 *
 * 一行一槽，按 owner 分组。key 必须与功能侧 TypedStorage 的 key 完全一致；
 * 存量不合规命名标 legacyName: true（冻结，不做 kebab 校验）。
 */
import { jsonSlot } from "./helpers"

export const JSON_SLOTS = [
  // ==================== core ====================
  jsonSlot("core.pluginSettings", ["core"], "plugin-settings", "插件全局配置", {
    sensitive: true,
    resettable: false,
    notes: "AI 密钥 / 档案经 AES-GCM 加密；导出默认排除，导入需显式确认",
  }),

  // ==================== generalSettings ====================
  jsonSlot("generalSettings.font", ["generalSettings"], "font-settings", "字体设置（已退役）", {
    resettable: false,
    notes: "旧版全局字体覆盖；已停止读取。插件不再设置文档字体，数据仅保留供备份/回滚查看",
  }),
  jsonSlot("generalSettings.codeblock", ["generalSettings"], "codeblock-settings", "代码块设置"),
  jsonSlot("generalSettings.heading", ["generalSettings"], "heading-settings", "标题设置"),
  jsonSlot("generalSettings.list", ["generalSettings"], "list-settings", "列表设置（已退役）", {
    resettable: false,
    notes: "旧版列表样式；已停止读取。保留原数据，含手写 css 的旧用户配置不自动丢弃",
  }),
  jsonSlot("generalSettings.highlight", ["generalSettings"], "highlight-settings", "高亮设置"),
  jsonSlot("generalSettings.documentFont", ["generalSettings"], "document-font-settings", "文档间距设置", {
    notes: "仅字间距与段落间距；字体、字号、行高、字重由思源原生设置负责",
  }),
  jsonSlot("generalSettings.tableStyle", ["generalSettings"], "table-style-settings", "表格样式设置"),
  jsonSlot("generalSettings.listStyle", ["generalSettings"], "list-style-settings", "列表样式设置"),
  jsonSlot("generalSettings.legacyListCss", ["generalSettings"], "legacy-list-css-settings", "旧版列表自定义 CSS", {
    notes: "从已退役 list-settings 一次性迁入的用户手写 CSS，仅用于兼容旧样式；不参与设置面板编辑",
  }),
  jsonSlot("generalSettings.docCount", ["generalSettings"], "doc-count-settings", "文档数设置"),
  jsonSlot("generalSettings.tabPin", ["generalSettings"], "tabpin-settings", "页签钉住设置"),
  jsonSlot("generalSettings.appearance", ["generalSettings"], "appearance-settings", "外观设置（已退役）", {
    resettable: false,
    notes: "历史占位槽，没有任何活动读取方；仅保留数据与备份可见性",
  }),

  // ==================== pageLock / generalSettings（共享） ====================
  jsonSlot("pageLock.globalPassword", ["pageLock", "generalSettings"], "global-password", "全局锁定密码", {
    sensitive: true,
    resettable: false,
    notes: "仅存 PBKDF2 哈希 + 盐；禁止在通用设置恢复默认时删除",
  }),
  jsonSlot("pageLock.locks", ["pageLock"], "page-lock-data", "页面锁定记录", {
    growth: true,
    sensitive: true,
    notes: "仅存密码哈希 + 盐；随锁定文档数增长",
  }),

  // ==================== gitPush ====================
  jsonSlot("gitPush.projects", ["gitPush"], "git-push-projects", "Git 项目", { growth: true }),
  jsonSlot("gitPush.categories", ["gitPush"], "git-push-categories", "Git 项目分类"),
  jsonSlot("gitPush.concurrency", ["gitPush"], "git-push-concurrency", "Git 并发数"),
  jsonSlot("gitPush.concurrencyMigration", ["gitPush"], "git-push-concurrency-migration", "并发迁移标记"),
  jsonSlot("gitPush.networkTimeout", ["gitPush"], "git-push-network-timeout", "网络超时"),
  jsonSlot("gitPush.localTimeout", ["gitPush"], "git-push-local-timeout", "本地超时"),
  jsonSlot("gitPush.tags", ["gitPush"], "git-push-tags", "Git 标签"),
  jsonSlot("gitPush.commitTemplates", ["gitPush"], "git-push-commit-templates", "提交模板"),
  jsonSlot("gitPush.opsPaused", ["gitPush"], "git-push-ops-paused", "Git 操作暂停状态"),
  jsonSlot("gitPush.showArchived", ["gitPush"], "git-push-show-archived", "显示归档项目"),
  jsonSlot("gitPush.branchMode", ["gitPush"], "git-push-branch-mode", "推送分支模式"),
  jsonSlot("gitPush.cardLayout", ["gitPush"], "git-push-card-layout", "项目卡片布局"),
  jsonSlot("gitPush.cardCompact", ["gitPush"], "git-push-card-compact", "项目卡片紧凑密度"),
  jsonSlot("gitPush.compareBase", ["gitPush"], "git-push-compare-base", "对比基准分支"),
  jsonSlot("gitPush.giteaSiteUrl", ["gitPush"], "git-push-gitea-site-url", "Gitea 站点地址"),
  jsonSlot("gitPush.diffPrefs", ["gitPush"], "git-push-diff-prefs", "差异视图偏好"),
  jsonSlot("gitPush.analysisCache", ["gitPush"], "git-push-analysis-cache", "提交分析缓存", {
    growth: true,
    notes: "实测 1.49MB / 6786 条；仅分析结束时整份重写（低频操作）",
  }),
  jsonSlot("gitPush.lineStatsCache", ["gitPush"], "git-push-line-stats-cache", "行数统计快照", {
    growth: true,
    notes: "行数排行展示快照；逐文件增量缓存见 gitPush.lineStatsStore",
  }),
  jsonSlot("gitPush.lineStatsStore", ["gitPush"], "git-push-line-stats-store", "行数统计增量缓存", {
    growth: true,
    notes: "逐文件行数 + (mtime,size) 判据；JSON 槽 + 内存态，不持有文件句柄",
  }),
  jsonSlot("gitPush.analysisView", ["gitPush"], "git-push-analysis-view", "分析视图偏好"),
  jsonSlot("gitPush.reportPrefs", ["gitPush"], "git-push-report-prefs", "提交报告偏好"),
  jsonSlot("gitPush.consistencyCache", ["gitPush"], "git-push-consistency-cache", "一致性检查缓存", {
    growth: true,
  }),
  jsonSlot("gitPush.ruleCheckPrefs", ["gitPush"], "git-push-rulecheck-prefs", "提交规则检查偏好"),
  jsonSlot("gitPush.commitFixPrefs", ["gitPush"], "git-push-commitfix-prefs", "提交信息修正偏好"),
  jsonSlot("gitPush.dropCommitPrefs", ["gitPush"], "git-push-dropcommit-prefs", "丢弃提交偏好"),
  jsonSlot("gitPush.repoCleanPrefs", ["gitPush"], "git-push-repoclean-prefs", "仓库清理偏好"),
  jsonSlot("gitPush.repoCleanBatch", ["gitPush"], "git-push-repoclean-batch", "仓库清理批次缓存", {
    growth: true,
    notes: "清理向导的批次结果缓存（按仓库 + 批次 id）；会话结束后可清空",
  }),
  jsonSlot("gitPush.secretScanBatch", ["gitPush"], "git-push-secret-scan-batch", "密钥扫描批次缓存", {
    growth: true,
    notes: "密钥扫描的批次结果缓存；不保存命中内容，仅保留计数与位置",
  }),
  jsonSlot("gitPush.secretResolutions", ["gitPush"], "git-push-secret-resolutions", "敏感信息人工标记", {
    growth: true,
    sensitive: true,
    notes: "只存本机仓库归属、不可逆匹配标识与出现位置摘要，不保存密钥原文；不导出、不跨设备同步",
  }),
  jsonSlot("gitPush.secretResolutionKey", ["gitPush"], "git-push-secret-resolution-key", "敏感信息标记密钥", {
    sensitive: true,
    resettable: false,
    notes: "本地随机 HMAC 密钥；与标记分槽存放，重置后旧标记不再匹配",
  }),
  jsonSlot("gitPush.bfgPrefs", ["gitPush"], "git-push-bfg-prefs", "BFG 清理偏好"),
  jsonSlot("gitPush.reportCache", ["gitPush"], "git-push-report-cache", "提交报告缓存", {
    growth: true,
    notes: "整份 JSON 重写（低频报告生成）",
  }),
  jsonSlot("gitPush.indexMeta", ["gitPush"], "git-push-index-meta", "提交索引元数据"),
  jsonSlot("gitPush.indexEnabled", ["gitPush"], "git-push-index-enabled", "提交索引开关"),
  jsonSlot("gitPush.indexMaxCommits", ["gitPush"], "git-push-index-max-commits", "索引最大提交数"),
  jsonSlot("gitPush.scanDir", ["gitPush"], "git-push-scan-dir", "扫描导入目录"),
  jsonSlot("gitPush.scanDirs", ["gitPush"], "git-push-scan-dirs", "扫描导入目录列表", {
    notes: "多个可选扫描目录；新版优先读取，空时回退旧版 git-push-scan-dir",
  }),
  jsonSlot("gitPush.probeConfig", ["gitPush"], "git-push-probe-config", "实时探测配置"),
  jsonSlot("gitPush.profiles", ["gitPush"], "git-push-profiles", "推送账号", {
    sensitive: true,
    notes: "推送令牌密文落盘；导出默认排除",
  }),
  jsonSlot("gitPush.defaultProfile", ["gitPush"], "git-push-default-profile", "默认推送账号"),
  jsonSlot("gitPush.customIdes", ["gitPush"], "git-push-custom-ides", "自定义 IDE 列表"),
  jsonSlot("gitPush.scriptSessionPids", ["gitPush"], "script-session-pids", "脚本会话进程 ID"),

  // ==================== passwordVault ====================
  jsonSlot("passwordVault.masterPassword", ["passwordVault"], "password-vault-master-password", "主密码哈希", {
    sensitive: true,
    resettable: false,
    notes: "仅存哈希 + 迭代数；清空将导致条目永久不可解密",
  }),
  jsonSlot("passwordVault.verifySalt", ["passwordVault"], "password-vault-verify-salt", "验证盐", {
    sensitive: true,
    resettable: false,
    notes: "与主密码绑定，清空将导致无法验证",
  }),
  jsonSlot("passwordVault.encryptionSalt", ["passwordVault"], "password-vault-encryption-salt", "加密盐", {
    sensitive: true,
    resettable: false,
    notes: "与条目加密绑定，清空将导致无法解密",
  }),
  jsonSlot("passwordVault.hint", ["passwordVault"], "password-vault-hint", "密码提示", {
    sensitive: true,
    notes: "提示语可能泄露线索；导出默认排除",
  }),
  jsonSlot("passwordVault.entries", ["passwordVault"], "password-vault-entries", "密码条目", {
    growth: true,
    sensitive: true,
    notes: "条目整体加密（AES-GCM + AAD 绑定 id）；导出需用户显式勾选",
  }),
  jsonSlot("passwordVault.categories", ["passwordVault"], "password-vault-categories", "密码分类", {
    sensitive: true,
    notes: "分类名整体加密为单块；旧数据为明文数组，保存时自动升级",
  }),
  jsonSlot("passwordVault.backupSalt", ["passwordVault"], "password-vault-backup-salt", "云端备份盐", {
    resettable: false,
    notes: "PBKDF2 盐（随快照信封携带）；重置不影响旧快照还原，仅影响后续自动备份",
  }),
  jsonSlot("passwordVault.backupSettings", ["passwordVault"], "password-vault-backup-settings", "云端备份设置", {
    notes: "自动备份开关与快照保留份数；默认关闭（上传前须用户显式开启）",
  }),
  jsonSlot("passwordVault.backupState", ["passwordVault"], "password-vault-backup-state", "云端备份状态", {
    notes: "设备标识 + 最近一次上传指纹 + 最近错误；非增长",
  }),
  jsonSlot("passwordVault.security", ["passwordVault"], "password-vault-security", "密码箱安全设置", {
    notes: "自动锁定分钟数与「关闭即锁定」",
  }),

  // ==================== docAnalysis ====================
  jsonSlot("docAnalysis.options", ["docAnalysis"], "doc-analysis-options", "文档分析选项"),
  jsonSlot("docAnalysis.platforms", ["docAnalysis"], "doc-analysis-platforms", "发布平台元数据"),
  jsonSlot("docAnalysis.dupFilter", ["docAnalysis"], "doc-analysis-dup-filter", "重名过滤规则"),
  jsonSlot("docAnalysis.publishPromote", ["docAnalysis"], "doc-analysis-publish-promote", "发布推广配置"),
  jsonSlot("docAnalysis.healthSettings", ["docAnalysis"], "doc-analysis-health-settings", "健康度设置"),
  jsonSlot("docAnalysis.viewSettings", ["docAnalysis"], "doc-analysis-view-settings", "视图设置"),

  // ==================== s3Backup / s3FileManager ====================
  jsonSlot("s3.connections", ["s3Backup", "s3FileManager", "passwordVault"], "s3-connections", "S3 共享连接档案", {
    sensitive: true,
    resettable: false,
    notes: "多档案注册表；AK/SK 经 AES-GCM 加密，三功能共用；备份/文件管理/密码箱只存档案引用与各自目录",
  }),
  jsonSlot("s3Backup.config", ["s3Backup", "s3FileManager", "passwordVault"], "s3-backup-config", "S3 连接配置（已退役）", {
    sensitive: true,
    resettable: false,
    notes: "旧版单档案连接配置；仅由一次性迁移读取，迁移提交并验证后清除，不再写入",
  }),
  jsonSlot("s3Backup.settings", ["s3Backup"], "s3-backup-settings", "S3 备份设置"),
  jsonSlot("s3Backup.history", ["s3Backup"], "s3-backup-history", "本地备份历史", {
    growth: true,
    notes: "上限 50",
  }),
  jsonSlot("s3Backup.log", ["s3Backup"], "s3-backup-log", "S3 备份日志", {
    growth: true,
    notes: "上限 200",
  }),
  jsonSlot("s3Backup.checksums", ["s3Backup"], "s3-backup-checksums", "备份校验值", {
    growth: true,
    notes: "上限 100",
  }),
  jsonSlot("s3Backup.uploadHostMap", ["s3Backup"], "s3-backup-upload-host-map", "备份上传设备映射", {
    growth: true,
    notes: "上限 200",
  }),
  jsonSlot("s3FileManager.config", ["s3FileManager"], "s3-file-manager-config", "S3 文件管理配置（已退役）", {
    sensitive: true,
    resettable: false,
    notes: "旧版独立凭证副本；仅由一次性迁移读取，迁移完成后清除，不再写入",
  }),
  jsonSlot("s3FileManager.settings", ["s3FileManager"], "s3-file-manager-settings", "S3 文件管理连接引用与目录范围"),
  jsonSlot("s3FileManager.prefs", ["s3FileManager"], "s3-file-manager-prefs", "S3 文件管理偏好"),
  jsonSlot("s3FileManager.logs", ["s3FileManager"], "s3-file-manager-log", "S3 文件操作日志", {
    growth: true,
    notes: "上限 200 条；整份重写",
  }),

  // ==================== rssReader ====================
  jsonSlot("rssReader.settings", ["rssReader"], "rssReader-settings", "RSS 设置", { legacyName: true }),
  jsonSlot("rssReader.feeds", ["rssReader"], "rssReader-feeds", "RSS 订阅源", {
    growth: true,
    legacyName: true,
  }),
  jsonSlot("rssReader.items", ["rssReader"], "rssReader-items", "RSS 文章", {
    growth: true,
    legacyName: true,
    notes: "标记单篇已读会重写约 1.2MB（存量风险，暂不迁移）",
  }),

  // ==================== htmlViewer ====================
  jsonSlot("htmlViewer.snippets", ["htmlViewer"], "html-viewer-snippets", "HTML 片段", { growth: true }),
  jsonSlot("htmlViewer.categories", ["htmlViewer"], "html-viewer-categories", "HTML 片段分类"),

  // ==================== prompts ====================
  jsonSlot("prompts.prompts", ["prompts"], "siyuan-prompts", "提示词", {
    growth: true,
    legacyName: true,
  }),
  jsonSlot("prompts.categories", ["prompts"], "siyuan-categories", "提示词分类", { legacyName: true }),
  jsonSlot("prompts.legacySkills", ["prompts"], "siyuan-skills", "旧版技能（已迁移）", {
    legacyName: true,
    exportable: false,
    resettable: false,
    notes: "只回读不删除",
  }),
  jsonSlot("prompts.migration", ["prompts"], "siyuan-prompts-migration-v1", "提示词库迁移标记", {
    exportable: false,
    resettable: false,
    notes: "一次性迁移标记（旧 key / content* → contents），不导出不重置",
  }),

  // ==================== quickNote ====================
  jsonSlot("quickNote.data", ["quickNote"], "quick-note-data", "速记数据", { growth: true }),
  jsonSlot("quickNote.settings", ["quickNote"], "quick-note-settings", "速记设置"),

  // ==================== statusBar ====================
  jsonSlot("statusBar.shortcuts", ["statusBar"], "statusBar-shortcuts", "状态栏快捷入口", { legacyName: true }),
  jsonSlot("statusBar.monitors", ["statusBar"], "statusBar-monitors", "状态栏监控项", { legacyName: true }),
  jsonSlot("statusBar.categories", ["statusBar"], "statusBar-categories", "状态栏分类", { legacyName: true }),
  jsonSlot("statusBar.featureCategory", ["statusBar"], "statusBar-feature-category", "功能分类映射", { legacyName: true }),
  jsonSlot("statusBar.activity", ["statusBar"], "status-bar-activity", "今日文档动态", {
    growth: true,
    notes: "按本地日期保存观测到的动态，最多 50 条；跨日清空，事件到达时整份重写",
  }),
  jsonSlot("statusBar.activityVersions", ["statusBar"], "status-bar-activity-versions", "今日活动改动正文版本", {
    growth: true,
    notes: "当天改动前后的 Markdown 版本与详情引用；单版本最多 256 KiB、总量 4 MiB，超限先清理最旧正文；跨日清空，合并短时间写入后整份保存",
  }),
  jsonSlot("statusBar.activityHistory", ["statusBar"], "status-bar-activity-history", "历史文档动态", {
    growth: true,
    notes: "按本地日期归档的历史活动日志，永久保留直到用户在今日活动详情中按日期删除；每天最多 50 条；跨日归档与删除时整份重写",
  }),
  jsonSlot("statusBar.activityVersionsHistory", ["statusBar"], "status-bar-activity-versions-history", "历史活动改动正文版本", {
    growth: true,
    notes: "历史日期改动前后的 Markdown 版本与详情引用；每个历史日沿用单版本 256 KiB、当天总量 4 MiB 的正文预算；永久保留直到用户按日期删除；跨日归档与删除时整份重写",
  }),

  // ==================== statistics ====================
  jsonSlot("statistics.history", ["statistics"], "statistics-history", "统计历史快照", {
    growth: true,
    notes: "每天 +1，写入时裁剪至最近 730 天；整份重写",
  }),
  jsonSlot("statistics.settings", ["statistics"], "statistics-settings", "统计设置"),
  jsonSlot("statistics.milestoneRules", ["statistics"], "milestone-rules", "里程碑规则"),
  jsonSlot("statistics.milestoneAchievements", ["statistics"], "milestone-custom-achievements", "自定义成就"),
  jsonSlot("statistics.milestoneLevelConfig", ["statistics"], "milestone-level-config", "等级配置"),

  // ==================== flashcardReading / floatingToolbar ====================
  jsonSlot("flashcardReading.cards", ["flashcardReading", "floatingToolbar"], "flashcard-cards", "闪卡", {
    growth: true,
    notes: "改一张卡重写约 126KB（实测）",
  }),
  jsonSlot("flashcardReading.typingSettings", ["flashcardReading"], "flashcard-typing-settings", "打字练习设置"),

  // ==================== skillLearning ====================
  jsonSlot("skillLearning.cards", ["skillLearning"], "skill-learning-cards", "技能卡片", { growth: true }),
  jsonSlot("skillLearning.presetLoaded", ["skillLearning"], "skill-learning-preset-loaded", "预设加载标记"),

  // ==================== encryption ====================
  jsonSlot("encryption.password", ["encryption"], "encryption-password", "文档加密密码", {
    sensitive: true,
    resettable: false,
    notes: "经 settingsCrypto 加密落盘；清空将导致既有密文无法解密",
  }),
  jsonSlot("encryption.legacyPassword", ["encryption"], "encryption_password.json", "旧版加密密码", {
    legacyName: true,
    exportable: false,
    resettable: false,
    notes: "旧 key：明文且带 .json 后缀；迁移到 encryption-password 后删除",
  }),

  // ==================== apiDebugger ====================
  jsonSlot("apiDebugger.settings", ["apiDebugger"], "api-debugger-settings", "API 调试器历史", {
    growth: true,
    sensitive: true,
    notes: "请求头/体可能含密钥；上限 50；导出默认排除",
  }),

  // ==================== everythingSearch ====================
  jsonSlot("everythingSearch.config", ["everythingSearch"], "everything-search-config", "Everything 配置"),
  jsonSlot("everythingSearch.options", ["everythingSearch"], "everything-search-options", "Everything 选项"),
  jsonSlot("everythingSearch.cacheClean", ["everythingSearch"], "everything-search-cache-clean", "缓存清理偏好"),
  jsonSlot("everythingSearch.cleanHistory", ["everythingSearch"], "everything-search-clean-history", "缓存清理历史", {
    growth: true,
    notes: "上限 500 条；清理完成后整份重写",
  }),

  // ==================== imageCreation ====================
  jsonSlot("imageCreation.cover", ["imageCreation"], "image-creation-cover-settings", "封面设置"),
  jsonSlot("imageCreation.codeImage", ["imageCreation"], "image-creation-code-image-settings", "代码图片设置"),

  // ==================== websiteNavigation / minimalBrowser ====================
  jsonSlot("websiteNavigation.entries", ["websiteNavigation", "minimalBrowser"], "website-navigation-entries", "网站导航条目", {
    growth: true,
    notes: "书签条目；minimalBrowser 共享读取",
  }),
  jsonSlot("websiteNavigation.categories", ["websiteNavigation", "minimalBrowser"], "website-navigation-categories", "网站导航分类", {
    notes: "未写入时返回内置默认分类",
  }),

  // ==================== 单设置功能 ====================
  jsonSlot("docNavigation.settings", ["docNavigation"], "docNavigation-settings", "文档导航设置", { legacyName: true }),
  jsonSlot("diskBrowser.settings", ["diskBrowser"], "disk-browser-settings", "本地磁盘设置"),
  jsonSlot("minimalBrowser.settings", ["minimalBrowser"], "minimal-browser-settings", "极简浏览器设置"),
  jsonSlot("bookmarkMarker.settings", ["bookmarkMarker"], "bookmark-marker-settings", "书签标记设置"),
  jsonSlot("textDiff.settings", ["textDiff"], "textdiff-settings", "文本对比设置", { legacyName: true }),
  jsonSlot("formatAssistant.settings", ["formatAssistant"], "format-assistant-settings", "排版助手设置"),
  jsonSlot("aiContentGenerator.settings", ["aiContentGenerator"], "ai-content-generator-settings", "AI 信息生成设置"),
  jsonSlot("aiContentGenerator.skillSources", ["aiContentGenerator"], "ai-content-generator-skill-sources", "AI 技能加载来源"),
  jsonSlot("aiContentGenerator.agentSessions", ["aiContentGenerator"], "ai-content-generator-agent-sessions", "AI 智能体会话", {
    growth: true,
    notes: "含会话正文（可能包含笔记内容）；上限 20 会话 / 200 条 / 单条 8k / 单会话 120k / 总量约 300k 字符，最旧整会话淘汰",
  }),
  jsonSlot("componentPreview.size", ["componentPreview"], "component-preview-size", "组件预览尺寸"),

  // ==================== toolCollection ====================
  jsonSlot("toolCollection.tabOrder", ["toolCollection"], "toolCollection-tabOrder", "工具排序", { legacyName: true }),
  jsonSlot("toolCollection.width", ["toolCollection"], "toolCollection-width", "面板宽度", { legacyName: true }),
  jsonSlot("toolCollection.height", ["toolCollection"], "toolCollection-height", "面板高度", { legacyName: true }),
  jsonSlot("toolCollection.wordQuery", ["toolCollection"], "word-query-settings", "单词查询设置"),
  jsonSlot("toolCollection.shortcutCustom", ["toolCollection"], "plugin-toolCollection-shortcut-custom", "快捷键自定义", {
    legacyName: true,
  }),
  jsonSlot("toolCollection.legacyShortcutCustom", ["toolCollection"], "plugin-shortcuts-custom", "旧版快捷键（已迁移）", {
    legacyName: true,
    exportable: false,
    resettable: false,
    notes: "迁移后应删除",
  }),
  jsonSlot("toolCollection.legacyShortcutAll", ["toolCollection"], "plugin-shortcuts-all", "旧版快捷键全量（已迁移）", {
    legacyName: true,
    exportable: false,
    resettable: false,
    notes: "迁移后应删除",
  }),

  // ==================== scriptLauncher ====================
  jsonSlot("scriptLauncher.scripts", ["scriptLauncher"], "scriptLauncher-scripts", "脚本清单", { legacyName: true }),
  jsonSlot("scriptLauncher.settings", ["scriptLauncher"], "scriptLauncher-settings", "脚本启动器设置", { legacyName: true }),
  jsonSlot("scriptLauncher.runningProcesses", ["scriptLauncher"], "scriptLauncher-running-processes", "运行中进程", {
    legacyName: true,
    notes: "会话级记录，重启后可恢复查看",
  }),

  // ==================== elevationAssistant ====================
  jsonSlot("elevationAssistant.tools", ["elevationAssistant"], "elevation-assistant-tools", "提权工具清单", {
    growth: true,
    notes: "最多 50 条；仅保存工具元数据与快捷方式记录，诊断结果不落盘",
  }),

  // ==================== resourceManager ====================
  jsonSlot("resourceManager.customCategories", ["resourceManager"], "resourceManager-customCategories", "自定义分类", {
    legacyName: true,
  }),
  jsonSlot("resourceManager.hiddenBuiltIn", ["resourceManager"], "resourceManager-hiddenBuiltIn", "隐藏的内置分类", {
    legacyName: true,
  }),
  jsonSlot("resourceManager.deletionHistory", ["resourceManager"], "resource-manager-deletion-history", "删除审计历史", {
    growth: true,
    notes: "FIFO 保留最近 20 批；仅记录路径/体积/引用数，不含文件内容",
  }),
] as const
