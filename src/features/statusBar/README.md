# 状态栏

在思源笔记底部状态栏右侧显示系统资源和文档统计信息。包括 CPU 使用率、内存使用情况、系统运行时间、笔记总数/总字数、今日活动（含最近文档动态），并提供密码箱、视频管理器等快捷入口。

## 今日活动与文档动态

「今日活动」chip 显示今日新增/修改数（如 `3/5↑`），点击打开详情抽屉：

- 上半部分：今日统计（新增/修改及较昨日变化）
- 下半部分：最近文档动态，由 `blocks` 中 `type='d'` 的 SQL 快照 diff 产出（新增/删除/移动/重命名/修改）；记录的是**观测事件日志**（每天最多 50 条），按事件保留同文档的不同动作，连续 `modified` 合并为最新一条；列表按时间倒序（最新在前），每页 10 条且只渲染当前页，关闭抽屉重新打开回到第 1 页
- 跨本地自然日时，上一日的活动日志与正文版本归档到历史槽而不是丢弃；抽屉顶部提供日期选择（今天 + 历史日期），可查看任意历史日的动态和改动详情。历史**永久保留**，直到用户点删除按钮确认删除该日记录；删除会同时移除该日的活动日志与正文版本引用且不可恢复
- 动态日志分两层持久化：当天在 `status-bar-activity`（上限 50、串行整份写），历史在 `status-bar-activity-history`（按日期归档，仅在跨日归档或按日期删除时整份写）；同日重载后恢复；不重建插件启用前的历史
- 最近动态可点击查看改动详情：修改对比正文旧新版本，新建从空白到初始内容，删除从原内容到空白；重命名、移动单独列出旧新标题或路径。比较的是 Markdown 源文，不是渲染排版
- 正文版本分两层存于 `status-bar-activity-versions`（当天）与 `status-bar-activity-versions-history`（历史），只用 `@/api` 的导出/Kramdown 接口读取；不扫描全库建立正文基线，也不因点击重新抓取而改变历史详情。单版本上限 256 KiB、每个自然日总量 4 MiB，超限先清理该日最旧正文并把该条标为“已清理”，活动行仍保留；跨日归档到历史槽。正文只留本机插件数据，不发给 AI 或网络
- “改动后”在确认变更时抓取，不能用点击时的现文档替代；“改动前”优先用上一轮观察到的同文档、同 `updated` 版本，没有时尝试只读思源数据历史并标明来源。思源历史关闭、无更早版本或只返回非 Markdown 时显示缺少旧版本；连续修改合并后沿用同一详情键、最早基线和最新结果，不会把两段串成虚假的完整旧新版本
- 超过单份上限只保留完整 UTF-8 前缀并明确提示“仅比较已截取部分”；空文档、未抓到、已清理是不同状态，不会把缺失正文显示成整篇新增或删除
- 改动详情复用共享 `DiffViewer`（从 AI 预览抽出），不跨功能直接导入；共享查看器支持统一/分栏及明暗主题
- 新增/删除/移动/重命名会聚合为一条底部居中 Toast，详情列出最多 3 个受影响文档名（超出显示“等 N 篇”）；普通修改只进抽屉，避免连续编辑刷屏；抽屉行在标题下显示文档路径 `hpath`
- 快照/探针查询失败或结果被截断时，抽屉显示可见的失败提示，成功查询后自动清除
- 快照必须取全：每页 SQL 显式写 `LIMIT` 并以 `id` 做 keyset 分页直到空页（思源 `/api/query/sql` 对未写 `LIMIT` 的查询按 `search.limit` 默认截断，默认 64 行；`truncated: true` 的结果直接丢弃，不参与 diff，否则缺席文档会被误报为「删除」）
- 文档从快照消失后需连续缺席两轮完整快照，再经 `checkBlockExist` 复核仍不存在才确认删除；短暂消失后恢复的文档不产生删除也不产生新增
- 动态追踪挂在状态栏主入口，与「今日活动」监控项显隐解耦：隐藏 chip 不会丢基线与日志，重新显示后仍可看到期间动态
- 结构类 ws-main 消息（`rename` / `removeDoc` / `moveDoc` 等）与 `sync-end` 只作为即时刷新触发器，事实仍以完整快照 diff 为准；同步事件触发 1 秒防抖
- 事件时间优先取文档 `updated`（重命名/移动在 `updated` 未刷新时回落检测时刻），列表时间跨日带月日、跨年带年份
- 批量守卫按全部变更类型（新增/修改/重命名/移动/删除）计数，避免同步或索引重建刷屏
- 笔记本开关（`opened-notebook` / `closed-notebook`）后跳过两轮 diff 并重建基线，避免把索引增删误报为文档变更

### 轮询策略

- 每 30 秒先跑极小探针 `SELECT COUNT(*), MAX(updated) FROM blocks WHERE type='d'`
- 数量与最大更新时间都未变 → 跳过文档行抓取；仅 `updated` 前进 → 只增量取 `updated > 水位线` 的文档（显式 LIMIT，触达上限或出现未知 ID 时退回全量）
- 初始化、`ws-main` 结构类命令、`sync-end`、窗口重新可见、笔记本开关、待确认删除、以及每 5 分钟周期对账 → 全量分页快照
- 增量依赖 `updated` 刷新；重命名/移动若不刷新 `updated`，最迟由 5 分钟对账补齐（结构事件触发若可靠则即时）；空闲时只产生 1 条聚合探针 SQL

> 不把 `ws-main` 当作事实源的原因：本窗口自己的 `transactions` 可能被 `ExcludeSelf` 排除，不同思源版本推送的命令也不稳定；SQL 快照是覆盖本地操作的唯一完整来源，`ws-main` 仅用来降低结构变更提示的延迟。

## 功能抽屉与自定义分类

点击状态栏右侧的网格图标打开功能抽屉，集中展示功能入口，支持搜索、网格/列表视图切换。

### Tab 结构

- **全部**：未分类的非监控功能项（已分配分类的功能自动隐藏，避免重复显示）
- **监控**：状态栏监控项（文档数/总字数/今日活动/CPU/内存/运行时间）的显隐控制
- **自定义分类**：用户创建的动态分类 Tab，仅显示归属该分类的功能

### 分类管理

- 抽屉头部「管理分类」按钮进入管理面板：新建、重命名（输入框回车/失焦提交）、删除分类（成员自动回到未分类），每行显示成员计数
- 分类与归属的写操作串行执行；写盘失败时回滚内存改动，并在抽屉头部下方提示「保存失败」，关闭抽屉或下次操作时清除提示
- 每个功能项的分类角标：点击弹出菜单选择归属分类或移出到「未分类」
- 每个功能最多归属一个自定义分类；监控项不参与分类

### 存储槽位

键名集中在 `types/storage.ts`（`StatusBarStorage`），禁止在组件中散落字面量。

| 槽位 | 键 | 内容 |
|------|------|------|
| `shortcuts` | `statusBar-shortcuts` | 状态栏固定项（pin 的功能 id，有序） |
| `monitors` | `statusBar-monitors` | 监控项显隐集合（空 = 默认全显） |
| `categories` | `statusBar-categories` | 自定义分类列表（`{ id, name }`，有序） |
| `featureCategory` | `statusBar-feature-category` | 功能 → 分类 id 的单一归属映射 |
| `activity` | `status-bar-activity` | 当天动态事件日志 `{ day, events }`（最多 50 条，跨日清空，事件到达时整份重写） |
| `activityVersions` | `status-bar-activity-versions` | 当天正文版本与活动详情引用；单版本 256 KiB、总量 4 MiB，合并短时间更新后整份保存；跨日清空 |
| `activityHistory` | `status-bar-activity-history` | 按日期归档的历史活动日志（每天最多 50 条，永久保留直到用户按日期删除；跨日归档与删除时整份重写） |
| `activityVersionsHistory` | `status-bar-activity-versions-history` | 按日期归档的历史正文版本与详情引用（每日沿用单版本 256 KiB、总量 4 MiB 的正文预算，永久保留直到用户按日期删除） |

### 固定与开关

- pin 角标：将功能固定/移出到状态栏快捷区（监控项与快捷区共用同一份 `pinnedIds` 有序列表）
- 开关角标：直接启用/禁用对应功能（经 `plugin.updateSettings` 持久化）

## 功能元数据来源（单一数据源）

`featureRegistry.ts` **不自行维护**功能清单的 title / icon / color，而是派生自项目权威来源：

| 字段 | 来源 |
|------|------|
| title | `FEATURE_CONFIG[].defaultTitle`（优先按其 `titleI18nKey` 解析 i18n） |
| icon / color | `FEATURE_ICONS[id]`（`src/components/kit/icons.ts`，真源） |

本模块只声明「状态栏独有的增量信息」：收录白名单（`DRAWER_FEATURE_IDS`）、状态栏快捷图标覆盖（`SHORTCUT_ICONS`）、动作事件名（`FEATURE_EVENTS`）、监控项定义。

> ⚠️ `FEATURE_EVENTS` 刻意不从 `FEATURE_CONFIG.actions[].key` 取：后者是「面板动作标识」而非 window 事件名
> （如 `globalRelations` 动作是 `openGlobalRelations` 而事件是 `toggleGlobalRelations`），且有多个功能在 `FEATURE_CONFIG` 中并无 `actions[]`。

**新增可 pin 功能**：在 `DRAWER_FEATURE_IDS` 加一个 id（若事件名与常规不同则在 `FEATURE_EVENTS` 登记）。

## 共享组件复用

抽屉与状态栏 UI 复用共享组件，不再自建同类控件：

| 组件 | 用途 |
|------|------|
| `TieredMenu`（popup） | 分类分配弹出菜单（定位/层级/Esc/键盘/无障碍均由组件承担） |
| `Button` | 抽屉头部按钮、分类 Tab 分段切换、管理面板增删按钮 |
| `Input` | 搜索框（`borderless` + `prefix-icon` + `clearable`）、分类名输入（`error` 展示校验） |
| `IconWrapper` | 全部图标（受 `IconKey` 约束，替代原先的裸 `<Icon>` 与内联 `<svg>`） |
| `Message` | 今日活动抽屉内的文档动态查询失败提示（`severity="warn"`） |
| `Paginator` | 今日活动「最近动态」列表分页（每页 10 条，只渲染当前页） |
| `Select` | 今日活动抽屉内的历史日期选择 |
| `ConfirmDialog` | 按日期删除历史活动前的二次确认（不可恢复） |

角标（pin / 分类 / 开关）为固定 16×16 紧凑图标按钮（`AGENTS_STYLE.md` 的 `.icon-btn` 例外），保留真实 `<button>` 语义 + `aria-pressed`，键盘可达。

## 文件结构

```
statusBar/
├── index.ts                        # registerStatusBar（实例自挂载 __statusBar + destroy，交 DESTROYABLE_KEYS 销毁）
├── index.vue                       # 主面板：监控项 + 快捷入口 + 抽屉容器 + 分配菜单 + 文档动态常驻追踪
├── featureRegistry.ts              # 功能注册表（从 FEATURE_CONFIG / FEATURE_ICONS 派生）
├── types/
│   ├── index.ts                    # 类型与监控阈值常量
│   └── storage.ts                  # StatusBarStorage（TypedStorage 槽位 + 键名集中定义）
├── composables/
│   ├── useStatusBar.ts             # CPU/内存/统计采集 + 显示格式化（tooltip 文案走 i18n）
│   ├── useDocActivity.ts           # 文档动态：探针/增量轮询 + 当天事件日志 + 结构变更 Toast（快照逻辑见 utils/activity.ts）
│   ├── useStatusBarTask.ts         # 后台任务状态栏展示（跨功能统一入口）
│   ├── useFeatureCategories.ts     # 自定义分类 CRUD 与归属持久化（串行写入、失败回滚；校验返回 i18n 键）
│   └── useFeatureCategories.spec.ts # 校验、悬挂归属过滤、写失败回滚与串行保存的单元测试
├── utils/
│   ├── featureDrawer.ts            # 抽屉纯逻辑：Tab 生成、搜索/分类过滤、成员计数
│   ├── featureDrawer.spec.ts       # 抽屉过滤规则的表驱动单元测试
│   ├── activity.ts                 # 纯函数：SQL 分页/探针/增量、diff、删除复核、事件日志合并、计数、时间解析
│   ├── activity.spec.ts            # 上述纯函数的单元测试
│   ├── activityVersions.ts         # 正文版本、空/缺失状态、连续修改继承、容量清理
│   ├── activityVersions.spec.ts    # 版本裁剪/清理/历史格式的单元测试
│   ├── activityContent.ts          # 只在事件确认时读取 Markdown（导出优先，Kramdown 后备）
│   ├── activityHistory.ts          # 只读思源数据历史的可选补读，不支持的格式返回缺失
│   ├── stats.ts                    # 状态栏统计 SQL 构造（今日/昨日修改排除当天新建）
│   └── stats.spec.ts               # 统计 SQL 口径单测
├── components/
│   ├── MonitorItem.vue             # 状态栏项容器（可点击项渲染为真实 button）
│   ├── TodayActivityPanel.vue      # 今日活动 chip + 详情抽屉（统计 + 最近动态）+ Toast（数据由主入口传入）
│   ├── ActivityDetail.vue          # 抽屉内旧新版本、来源及缺失原因，返回列表收回焦点
│   ├── FeatureDrawer.vue           # 功能抽屉（Tab/搜索/分类管理面板）
│   ├── DrawerFeatureItem.vue       # 抽屉项（pin/分类/开关角标）
│   └── CategoryAssignMenu.vue      # 分类分配弹出菜单（TieredMenu 薄封装）
└── styles/                         # index.scss（状态栏面板）+ activity.scss（今日活动抽屉）
```
