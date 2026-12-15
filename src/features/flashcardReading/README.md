# 单词阅读

闪卡式单词阅读/记忆工具，支持分类管理、搜索、发音播放、练习统计和打字练习。提供列表、统计、边学边写三种主视图；快速浏览弹窗内使用单卡视图。

## 目录结构

```
src/features/flashcardReading/
├── index.ts                         # 功能注册入口 → FlashcardReading
├── FlashcardReading.ts              # 注册类 + 弹窗控制（showFlashcardDialog 等）+ destroy 清理
├── index.vue                        # 主面板组件（列表/统计/边学边写 + 新建/编辑/删除确认）
├── utils.ts                         # 纯工具函数（过滤/统计/加权队列/随机索引/格式化/复制/练习次数同步）
├── utils.spec.ts                    # 纯函数单元测试
├── sync.ts                          # 跨窗口同步桥（BroadcastChannel 变更通知）
├── sync.spec.ts                     # 跨窗口同步桥单元测试
├── README.md
├── types/
│   ├── index.ts                     # 类型 + CARD_CONFIG 共享常量 + FlashcardTabManager 独立窗口管理器
│   └── storage.ts                   # 重新导出共享 FlashcardStorage 与 STORAGE_KEY
├── composables/
│   ├── useFlashcardStorage.ts       # 存储 composable（模块级单例存储 + cards/categories + 刷新合并）
│   ├── useFlashcardOperations.ts    # 列表侧操作（弹窗开关 + 删除写盘）
│   ├── useI18n.ts                   # 以中文分片为键/默认值来源的 i18n composable
│   ├── usePlayWord.ts               # 发音（SpeechSynthesis，卸载时取消）
│   └── useTypingQueue.ts            # 打字练习加权队列（调用 utils 纯函数）
├── components/
│   ├── PanelHeader.vue              # 面板标题栏 + 存储路径
│   ├── CategoryFilter.vue           # 分类筛选 + 搜索
│   ├── CardList.vue                 # 列表视图
│   ├── SingleCardView.vue           # 单卡视图（快速浏览弹窗使用）
│   ├── StatisticsView.vue           # 统计视图
│   ├── TypingPractice.vue           # 边学边写
│   ├── CardDialog.vue               # 卡片创建/编辑弹窗（共享 Dialog 承载）
│   ├── FlashcardDialog.vue          # 弹窗式快速浏览
│   ├── FlashcardMeta.vue            # 共用元信息（分类 + 练习次数标签）
│   ├── FlashcardActions.vue         # 共用操作按钮组（标记/播放/复制/编辑/删除）
│   ├── CardNavigation.vue           # 共用卡片导航（上一个/随机/计数/跳过/下一个）
│   └── FlashcardEmpty.vue           # 共用空态
└── styles/
    ├── _variables.scss              # 局部 token + 重复样式 mixin（唯一来源）
    ├── index.scss                   # 主面板外壳
    ├── PanelHeader.scss / CategoryFilter.scss / CardList.scss / SingleCardView.scss
    ├── StatisticsView.scss / TypingPractice.scss / FlashcardDialog.scss / CardDialog.scss
    └── FlashcardMeta.scss / FlashcardActions.scss / CardNavigation.scss / FlashcardEmpty.scss
```

样式按「各组件自己 `scoped` 引入、共享组件自带样式」组织；`index.scss` 不再汇总子视图样式，也不存在全局 `.tag` / `.empty-state` / `.card-navigation` 选择器。标签、按钮、对话框、确认框、输入框、进度条分别复用共享组件库的 `Tag` / `Button` / `Dialog` / `ConfirmDialog` / `Input` / `Textarea` / `ProgressBar`。

## 数据流说明

- **存储单例**：`useFlashcardStorage` 维护模块级共享 `FlashcardStorage` 实例与 `cards`/`categories` 响应式状态，Dock 面板与快速浏览弹窗复用同一份数据；`resetFlashcardStorage()` 在插件卸载时重置。
- **加载与刷新**：`loadCards()` 每次只读取一次卡片并派生类别；加载进行中再次请求会标记补跑一轮，避免刷新丢失；读取失败会抛错，其他组件通过事件触发刷新时在监听侧记录错误。
- **写入串行**：`FlashcardStorage` 的所有读-改-写操作（创建/更新/删除/练习次数自增）经内部串行队列执行，避免并发写入互相覆盖；保存失败会抛错，由调用方提示。
- **数据同步事件**：任何入口（CardDialog 保存、列表删除、标记、快速浏览、浮动工具栏收藏）写入后均通过 `emitCustomEvent("flashcardDataChanged")` 广播，监听侧统一刷新共享状态；调用方不再额外手动全量重载。
- **跨窗口同步**：同一工作空间的其他窗口通过 `BroadcastChannel` 接收「数据已变更」信号后重新从存储加载；窗口重新聚焦时也会兜底刷新一次。BroadcastChannel 不可用或消息丢失时仍由聚焦刷新兜底。
- **弹窗自包含**：CardDialog 只接收 `visible` + `editingCard` + `i18n` + `plugin`，表单校验与持久化在弹窗内部完成，仅 emit `saved`/`close` 通知。
- **删除确认**：由 `index.vue` 持有待删除卡片并使用共享 `ConfirmDialog`，删除本身由 `useFlashcardOperations` 完成。

## 单词标记与边学边写过滤

- **标记入口**：列表卡片操作区与边学边写当前词旁的标记按钮（`FlashcardActions`），写入 `Flashcard.typingHidden`（共享模型字段，见 `@/utils/sharedStorage/flashcardStorage.ts`）；已标记单词在列表中标题弱化显示。
- **过滤开关**：边学边写顶部"隐藏标记/显示标记"开关，持久化到 `TypingSettings.hideMarked`；开启时 `index.vue` 的 `typingCards` 剔除已标记单词，仅影响练习队列，列表/统计视图不受影响。
- **练习中标记**：边学边写内标记当前词且开关开启时，通过 `typingQueue.remove()` 从队列原位剔除并保持进度。

## 双形态承载（Dock 面板 + 独立窗口）

- **独立窗口**：面板头部"在独立窗口打开"按钮（浮动窗口内经 `isFloating` 自动隐藏）→ `FlashcardTabManager.openFloating()`（`types/index.ts`）：`openTab` 创建/聚焦主窗口页签（`iconBookmark` 图标）→ `openWindow` 移入浮动窗口；关闭浮动窗口时页签自动移回主窗口。
- **页签模型**：`plugin.addTab({ type: "flashcard-reading-tab" })` 在 Manager 构造时同步注册，模块级 `tabRegistered` 防多进程重复注册；页签内以 `mode: "tab"` 挂载同一 `index.vue`，容器补 `vp-dock-root` 全局基准字号。
- **独立窗体 UI 精简**：浮动窗口中 `PanelHeader` 传 `floating` 隐藏重复标题（页签标题已标识功能名），添加/刷新等操作按钮保留。
- **跨窗口同步**：独立窗口是独立渲染进程，DOM 事件 `flashcardDataChanged` 不跨窗口；本功能用 `BroadcastChannel` 广播失效信号，其他窗口收到后重新加载共享存储，并在窗口聚焦时兜底刷新。应用原理上只保证「最终看到最新数据」，不解决两个窗口同时写入的互相覆盖（见扩展建议）。

## 存储

| key | 形态 | 所有者 | 增长性与清理 |
|-----|------|--------|--------------|
| `flashcard-cards` | 插件 JSON 槽，卡片数组（`Flashcard[]`） | `flashcardReading`、`floatingToolbar` | 用户持续添加会增长；无自动上限/裁剪，通过界面删除卡片，或由存储管理功能清空/重置该槽。写入为整份数组覆盖 |
| `flashcard-typing-settings` | 插件 JSON 槽，`{ sessionSize, timerEnabled, hideMarked }` | `flashcardReading` | 固定小对象，不增长；随打字练习设置更新 |

两个槽位均已在 `src/config/storage/jsonSlots.ts` 登记（`flashcardReading.cards` / `flashcardReading.typingSettings`）。卡片模型字段见 `@/utils/sharedStorage/flashcardStorage.ts`；不引入数据库文件，也不在 localStorage 存储业务数据。

## 扩展建议

### 1. 跨窗口并发写保护
- 当前已用 `BroadcastChannel` 同步数据失效并在窗口聚焦时兜底刷新；但各窗口的读-改-写只在进程内串行，两个窗口同时修改仍可能互相覆盖，后续可加跨窗口写仲裁/单写者或按卡片粒度的合并写。

### 2. 间隔重复算法（Spaced Repetition）
- 在现有 `practiceCount` 之上引入 SM-2/FSRS 调度字段与复习日志；先补 schema version 与一次性迁移守卫，新持久化数据登记到存储注册表。

### 3. 导入/导出
- 支持 JSON/CSV（可扩展 Anki 导出格式）批量导入导出，导入前做标题去重与预览，使用 `triggerBlobDownload`/`triggerDownload`。

### 4. 卡片排序、筛选与批量操作
- 按练习次数/掌握度/创建时间排序，多分类筛选，批量删除/移动/标记，删除撤销（Undo）。

### 5. 打字练习增强
- 错题自动进入复习队列，记录每轮正确率与耗时，练习完成展示错误排行榜，支持自定义每轮卡片数范围（当前 5-100）。

### 6. 学习体验
- 卡片翻面查看、主面板单卡模式、键盘快捷键（←/→、Enter、Esc）、发音音色/语速设置。

### 7. 统计增强
- 基于会话历史增加按天趋势、正确率分布与薄弱类别；聚合逻辑继续放纯函数并用测试覆盖。

## 平台支持

移动端可用。窄屏按 GitHub/Primer 密度规则适配（见 `AGENTS_STYLE.md` § 移动端密度与触摸目标）：
卡片列表改单列，卡片操作按钮移到标题下方独立一行（6 个按钮并排会把标题挤到约 60px 宽）；
控件视觉保持 32–36px、命中区由伪元素扩到 40px；筛选栏的共享 Select/Input（xsmall 档 22px）、
分页与底部视图切换抬到 32–36px；边学边写参考区高度 140→96px，小屏改为面板内滚动。
快速浏览弹窗宽度改为 `min(440px, 92vw)`，避免 360px 手机上溢出视口。
移动端隐藏「打开存储目录」按钮（依赖 Electron `shell`，移动端不可用），其余读写走插件存储、无 Node 依赖。
