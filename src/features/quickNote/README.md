# 速记（quickNote）

日常待办、灵感收集、项目跟进与每周复盘的综合工作面板。保持 persistent Modal 弹窗形态，支持拖拽移动、右下角缩放与最小化收纳为纯图标小按钮；白底蓝绿商务风格，顶部固定「今天要处理的」聚焦视图自动汇总今日到期/逾期任务与卡点项目。面板在 360px 至最大尺寸间可自由缩放，内部布局按容器宽度内在自适应。

## 功能

### 今天要处理的（顶部固定）

- 今日到期与逾期未完成的任务红字标出，逾期项截止日期加粗强调，逾期项排前
- 状态为「卡住」的项目列出来标红，提示当前卡点
- 展开态最多展示 3 条，其余经「还有 N 项」跳到待办 Tab；无紧急事项时只留一行绿色提示，计数为 0 时不显示红色徽章

### 今天待办

- 添加任务时填写内容、选择优先级（紧急/高/中/低）、设置截止日期、关联项目
- 完成任务打勾标记，已完成任务灰显删除线
- 过期未做任务整行标红，提供「一键顺延到明天」按钮（累计顺延次数）
- 未来任务按日期分组（今天/明天/本周/更远）
- 输入框内 Ctrl/⌘+Enter 快速提交（Enter 仍用于换行）
- 昨天未完成任务启动时自动顺延到今天（面板常驻跨天时同样触发，`lastRolloverDate` 防重复）

> **注意**：每日自动顺延会把逾期项的截止日期改写为今天，因此**次日打开时该任务通常已不再标红**（仅保留「已顺延 N」计数）。
> 逾期红字与「顺延到明天」按钮只在守卫窗口内可见：即当天已过期、但尚未被自动顺延的任务（同一会话内跨天亦可触发，见下）。

### 灵感速记

- 随手记录想法（保留 AI 润色能力，流式回填）
- 支持为每条灵感添加多个标签（逗号/顿号/空格分隔）
- 标签筛选栏按标签过滤灵感列表

### 项目跟进

- 记录项目名称、当前进度、下一步计划、卡点描述
- 三种状态：进行中 / 已完成 / 卡住（卡住态红色左边框强调）
- 任务可挂载到项目下（TodoItem 关联 projectId）
- 项目卡片显示关联待办的完成进度条（已完成数/总数），可展开查看关联待办

### 每周复盘

- 周切换头：← 更早 / → 更近，可回看本周及最近 7 周历史（纯派生，从待办 doneAt 实时回溯，无快照存储）
- 统计卡片行：本期完成数、环比上周（升绿/降红/持平灰）、日均完成
- 优先级分布环形图（所选周紧急/高/中/低各完成多少）
- 项目精力分布条形图（所选周各项目关联待办完成数）
- 卡点汇总清单（实时状态快照，带「当前」徽章标注，非所选周历史）

> `weekOffset` 语义：**0 = 本周，递增 = 更早**。周界由 `getWeekStart(offset, now)` 按 offset 向前减 7 天求得，
> 结果恒为周一零点；周日归入其所在周的末尾（`day === 0` 归一化为 7）。该函数在 `pureUtils.spec.ts` 有边界用例覆盖。

## 视觉风格

白底简洁商务风格，蓝绿色主色调（`$color-info` 蓝 + `$color-success` 绿），页头与 Tab 栏以边框分隔、不使用装饰性渐变或阴影。数据可视化使用项目通用 `Chart.vue` 组件（Chart.js 内核）。

## 布局与响应式

面板尺寸由用户拖拽决定（360×320 起），因此内部布局**不依赖视口媒体查询**：

- 表单次要字段行用 `flex-wrap` + `min-width`：宽度不足时日期/下拉自动换行，而不是被压扁
- 项目表单「当前进度 / 下一步」用 `repeat(auto-fit, minmax(160px, 1fr))`，窄面板自动落单列
- 复盘统计卡 `minmax(88px, 1fr)`、双图 `minmax(200px, 1fr)`，缩到 360px 时自动单列
- `@include mobile` 只承担移动端字号与触摸命中区扩展，不参与列数切换

纵向节奏：头部 30px（`$s-1` 上下 + 22px 控件）、Tab 栏 `$s-1 $s-3`、内容区统一 `$s-3` 内边距；
内容区用 `scrollbar-gutter: stable` 预留滚动条轨道，不再用非对称 padding 人工留位，底部多留 `$s-4`
避开右下角缩放把手。「今天要处理的」固定条默认最多 3 条，0 条时只留一行提示。

## 共享组件与自绘边界

表单与操作控件统一走 `src/components/`：`Input` / `Textarea` / `DatePicker` / `Select` /
`Button` / `ProgressBar` / `Tag` / `ConfirmDialog` / `Chart`。尺寸统一为 `small`（28px 视觉高度、
12px 字号），纯图标按钮走 `size="xsmall"`（22px、图标 12），与全库档位一致；亮/暗主题、焦点环、
禁用态由共享组件承担。

以下控件保留自绘，均为「共享组件无等价语义」的场景，需在改动时同步维护：

| 控件 | 原因 |
|------|------|
| Tab 按钮（`.panel-tab`） | 需要 `role="tab"` + roving tabindex + KeepAlive 草稿保活；共享 `Tabs` 套件无法在不丢草稿的前提下接管 |
| 优先级色点组 | 四色圆形单选，无等价共享控件；已补 `role="radiogroup"` / `role="radio"` / `aria-checked` 与焦点环 |
| 计数徽章（`%qn-count-badge`） | Tab / 分组 / 聚焦区共用的小号计数，需贴文字基线且等宽数字；`Tag` / `Badge` 几何过重 |
| 右下角缩放把手 | 指针专用命中区，不是可聚焦控件 |
| 定位菜单项 | 原生 `<button role="menuitemradio">` + 方向键/Home/End/Esc 键盘语义，需自行管理焦点归还 |

## 目录职责

```
quickNote/
├── index.ts                    # QuickNoteManager（persistent Modal 生命周期 + 位置/尺寸/拖拽/缩放/最小化应用）+ registerQuickNote
├── index.vue                   # 弹窗主面板壳层（加载/失败重试 + 聚焦区 + Tab 导航 + 缩放把手 + 状态同步 + composable 编排）
├── pointerSession.ts           # 指针会话底座（pointerId 过滤 / pointercancel / 失焦 / buttons===0 兜底与幂等清理）
├── layout.ts                   # 布局应用层（状态 → 遮罩 flex / 容器绝对定位 / 尺寸与视口钳制）
├── pureUtils.ts                # 无依赖纯函数（日期换算 / 周界 / 标签拆分 / 逾期 / 顺延 / 裁剪 / 面板几何 / 快捷键判定），可直接单测
├── pureUtils.spec.ts           # 上述纯函数的单元测试（含 pruneAppData、diffInDays、formatShortDateTime 用例）
├── utils.ts                    # generateId / createPersistGuard / polishText / createPolishHandler / handleSubmitShortcut
├── components/
│   ├── shell/MiniBar.vue       # 最小化图标条（共享 Button + 未完成计数徽章）
│   ├── shell/PanelHeader.vue   # 面板头部（标题 + 定位菜单键盘语义 + 最小化/关闭）
│   ├── shell/PanelTabs.vue     # Tab 栏（计数 + ←→/Home/End roving tabindex）
│   ├── shell/PanelSkeleton.vue # 数据加载骨架屏
│   ├── common/EmptyState.vue   # 统一空态（图标 + 文案 + 可选操作）
│   ├── common/ItemActions.vue  # 条目行内操作（编辑/删除双按钮）
│   ├── today/TodayFocus.vue    # 「今天要处理的」今日到期/逾期任务 + 卡住项目标红列表
│   ├── todo/TodoTab.vue        # 待办 Tab（表单 + 分组列表 + 已完成列表，持有编辑中状态）
│   ├── todo/TodoItem.vue       # 待办单条目（优先级色条/逾期标红/顺延按钮）
│   ├── todo/TodoForm.vue       # 待办新增/编辑表单（优先级/截止日期/关联项目，编辑态由 editingTodo prop 切换）
│   ├── inspiration/InspirationTab.vue  # 灵感 Tab（表单 + 筛选栏 + 列表，标签筛选状态在此）
│   ├── inspiration/InspirationItem.vue  # 灵感单条目（标签/编辑态 AI 润色）
│   ├── inspiration/InspirationForm.vue  # 灵感新增表单 + 标签筛选栏
│   ├── project/ProjectTab.vue  # 项目 Tab（表单 + 卡片列表，持有编辑中状态）
│   ├── project/ProjectItem.vue # 项目卡片（状态徽章/进度条/关联待办折叠）
│   ├── project/ProjectForm.vue # 项目新增/编辑表单
│   └── review/WeeklyReview.vue # 每周复盘（周切换头 + 统计卡片行 + 环形图 + 条形图 + 卡点清单，index.vue 直接渲染）
├── composables/
│   ├── useAiPolish.ts          # AI 润色：并发锁 + API Key 校验 + callAISmart 流式 + 错误码（**仅在 index.vue 实例化一次**）
│   ├── useAutoCollapse.ts      # 表单次要字段展开/失焦收起（三个新增表单共用）
│   ├── useTodoList.ts          # 待办 CRUD + 每日自动顺延 + 逾期检测 + 日期分组 + 日期基准校准（导出 TodoListApi 类型）
│   ├── useInspirations.ts      # 灵感 CRUD + 标签筛选（导出 InspirationsApi 类型）
│   ├── useProjects.ts          # 项目 CRUD + 关联待办进度计算 + 卡住筛选（todosRef 构造参数注入，导出 ProjectsApi 类型）
│   ├── useWeeklyReview.ts      # 复盘周切换纯派生（weekOffset 回溯任意周统计 + 卡点汇总，导出 ReviewApi 类型）
│   └── useConfirmDialog.ts     # 删除二次确认弹窗受控状态（index.vue 单实例持有，经 props 下传各 Tab；回调异常记录日志）
├── types/
│   ├── index.ts                # 类型入口（re-export data + events + i18n + position + tabs，外部导入路径不变）
│   ├── i18n.ts                 # 文案键白名单 + QuickNoteI18n 类型 + getQuickNoteI18n（缺键补空串）
│   ├── i18n.spec.ts            # 白名单与中英文分片的双向一致性契约
│   ├── position.ts             # 弹窗位置/尺寸设置类型 + 位置 → 对齐 / 收起图标映射表
│   ├── events.ts               # 面板交互事件名常量（遮罩收起 / 状态回放）
│   ├── data.ts                 # 数据模型 + 更新载荷类型 + 分组键 + 优先级/状态元数据映射表
│   ├── tabs.ts                 # 四个 Tab 的 key / i18n 标签键单一数据源
│   └── storage.ts              # QuickNoteStorage（data + settings 两槽 + 统一数据槽串行写锁 mutate / 单次加载 loadAll）
└── styles/
    ├── index.scss              # 仅共享 %占位类（count-badge / helper-text / empty-state），零 CSS
    ├── panel.scss              # 根面板 + 滚动区 + 缩放把手 + 加载错误态（仅 index.vue 引用）
    ├── utilities.scss          # 跨组件共享类（panel-section / 分组列表 / 灵感与项目列表）
    ├── MiniBar.scss / PanelHeader.scss / PanelTabs.scss / PanelSkeleton.scss
    ├── EmptyState.scss / ItemActions.scss
    ├── TodayFocus.scss         # 「今天要处理的」聚焦区
    ├── TodoItem.scss / TodoForm.scss
    ├── InspirationItem.scss / InspirationForm.scss
    ├── ProjectItem.scss / ProjectForm.scss
    └── WeeklyReview.scss
```

## 分层约定

子组件**不得**自行导入 composable 编排业务逻辑（见 `AGENTS_ARCH.md § 禁止将逻辑下放给子组件`）。
AI 润色是本模块唯一的跨组件逻辑，按此约定处理：

```
index.vue  useAiPolish(plugin)  →  { polishing, polish }
   ├─→ TodoTab  → TodoForm                              （props 透传）
   └─→ InspirationTab → InspirationForm / InspirationItem（props 透传）
```

单实例的收益：`polishing` 并发锁跨入口生效。若各子组件各自 `useAiPolish`，会得到多个互不相知的
`polishing` ref，用户可在润色进行中从另一入口再次发起请求，锁形同虚设。

## 日期基准与跨天刷新

`useTodoList` 的「今天/明天」分组、逾期红字均派生自内部 `now` ref（而非在 computed 里直接
`new Date()`），并导出 `refreshNow()` 校准。这是因为弹窗为 persistent Modal 常驻不销毁，
而 `computed` 只在依赖的响应式数据变化时重算——若不加校准，面板跨过午夜后分组与逾期状态会停留在前一天。

当前校准时机：`load()`、切入「待办」Tab 时，以及日期变化时（`refreshNow()` 检测到跨天会补执行一次自动顺延）。`useWeeklyReview` 用同样的 `refreshNow()` 模式处理周界。

## 数据模型与自动顺延

统一存储槽 `quick-note-data`（`AppData`）包含 `todos` / `inspirations` / `projects` 三个数组与 `lastRolloverDate`。

**并发写（串行锁）**：三个 composable 共享 `QuickNoteStorage` 的实例级写队列，所有变更都经
`mutate(current => payload)` 在锁内「读最新 → 合并 → 写回」，避免跨模块交错写用旧快照覆盖彼此的数组；
`save` 返回失败会抛出异常，由 `createPersistGuard` 统一 console.error + 顶部提示。

**单次加载**：面板挂载时 `storage.loadAll()` 只读一次统一数据槽（并在同一把串行锁内执行增长裁剪后落盘），
快照分发给三个 composable；`loaded` 未就绪前聚焦区与 Tab 内容不渲染，杜绝加载期交互被旧快照覆盖。

**加载失败**：`loadData()` 失败时 `loaded` 保持 `false`，内容区渲染 `role="alert"` 错误提示 + 「重试」，
不再进入「空数据可编辑」状态 —— 否则用户新增一条记录就会用空数组覆盖既有数据。

**Tab 计数语义**：待办 = 未完成数、灵感 = 总数（不随标签筛选变化）、项目 = 非已完成数、复盘不计数；
数据就绪前不渲染计数，避免 0→N 跳动。

**自动顺延**：`useTodoList.load()` 读取 `lastRolloverDate` 与今天对比，非今天则将已逾期未完成任务顺延到今天并累计
`rolloverCount`，更新 `lastRolloverDate` 后持久化。面板是 persistent Modal 常驻不销毁，因此 `refreshNow()`
在日期变化时（切 Tab / 面板重开）也会补执行一次顺延，保证「每日一次」在跨天后仍然生效。

**增长裁剪**（`pruneAppData`，`loadAll` 时执行）：已完成待办保留 63 天（覆盖复盘 7 周回溯 + 环比前一周窗口）、
灵感上限 500 条、项目上限 200 条（裁剪时进行中优先，被裁项目的待办 `projectId` 自动置空）。无变更时不写盘。

## 位置、尺寸与拖拽机制

`createModalVueApp` 的遮罩层是全屏 fixed flex 容器（默认居中）。定位分两种模式：

- **五档预设**：`layout.ts` 的 `applyPanelLayout()` 按 `POSITION_ALIGN_MAP` 改写遮罩
  `align-items` / `justify-content` 实现贴边/居中，贴边档位附加边缘间距
- **custom 自定义**：拖拽产生，容器绝对定位到 `customX/customY`（视口坐标，应用时 clamp 到视口内）

尺寸：

- 默认 `624px × 70vh`；面板右下角的 L 形把手可拖拽调整大小（最小 `360 × 320`），
  松手持久化 `panelWidth` / `panelHeight`
- 缩放不改变当前定位模式：预设档继续由 flex 锚定（贴右/贴底时尺寸向屏幕内侧生长），
  custom 档以左上角为锚点；预设菜单可随时重新贴边
- 每次应用都按视口重新钳制（四周留 8px）：手动放大后窗口变小会自动收敛，窗口恢复后再回到持久化尺寸
- 窗口 resize / 界面缩放 / 跨屏移动时，custom 坐标与尺寸重新钳制；预设档位由遮罩 flex 自动回流
  （这正是此前面板被拖出屏幕后只能靠「速记恢复」找回的根因）

拖拽由 `startDrag()` 驱动，缩放由 `startResize()` 驱动，两者共用 `pointerSession.ts`：

- 仅响应鼠标左键 / 主触点；右键、中键与多指副触点不参与
- `pointercancel`、窗口失焦、`pointermove` 的 `buttons === 0` 均会兜底结束会话，
  避免在窗口外松手后会话悬挂
- 会话结束持久化坐标/尺寸；`consumeDragClick()` 供图标按钮 click 护栏吞掉拖拽后的误触点击

该实现与 `vueAppHelper` 的遮罩 DOM 结构耦合，helper 重构时需同步调整。

## 恢复兜底

弹窗被拖到异常位置（如顶部）导致无法点击/拖动时，可打开状态栏「功能列表」抽屉，点击「速记恢复」条目，
派发 `resetQuickNote` 事件，经 App.vue 调度调用 `QuickNoteManager.reset()`：
将定位重置为居中、尺寸恢复默认、清除自定义坐标与绝对定位残留、退出最小化，持久化后重新应用展开态。

## 最小化机制

最小化态统一为 **32px 纯图标小按钮**（30px 图标按钮 + 右上角待办计数徽标，GitHub 风格），
收起按钮的箭头方向由当前定位派生（`POSITION_COLLAPSE_ICONS`）。Manager 的 `setMinimized()`
将容器固定为 `32 × 32`，遮罩设为透明 + `pointer-events: none` 实现点击穿透；展开时还原尺寸与遮罩。
最小化状态持久化。

**启动自动打开**：勾选「启动时自动打开（最小化）」后，每次启动都先用最小化图标出现
（`QuickNoteManager.openMinimized()`），不展开遮挡笔记正文；该启动形态只改内存态，
不覆盖持久化的「上次展开/收起」状态 —— 手动展开后仍会照常写回设置。

- **预设档位**：图标位置由遮罩 flex 对齐决定（顶/底/左/右/居中）
- **custom 自定义**：图标原地收起在面板左上角（保持绝对定位），按住图标可继续拖动；
  展开时按展开尺寸重新钳制坐标 —— 不会出现「图标在左边、展开却跳到别处」的割裂
- **静止半透明**：整个小方块（边框/底色/图标/计数）默认 40% 透明度，悬停恢复不透明，
  降低常驻图标对界面的视觉干扰；悬停淡入 0.12s，切换动画期间让位给宽高过渡
- **切换动画**：最小化/展开瞬间挂 0.12s 宽高过渡类，图标以 0.12s 缩放淡入；
  动画类只在切换瞬间存在，窗口 resize 与手动拖拽缩放保持即时，避免跟手滞后
- 待办计数超过 99 折叠显示为 `99+`，徽标不拦截指针事件（点击仍落在图标按钮上）

面板为 persistent Vue 实例，`reset()` / 初始化回放等外部路径改动 Manager 状态时，
经 `QUICK_NOTE_STATE_EVENT` 通知面板把本地 `position` / `minimized` ref 拉回权威状态，
避免出现「Manager 已展开、界面仍渲染小图标」的失配。

## 联动链路

```
statusBar FEATURES 条目 → emitCustomEvent("toggleQuickNote")
  → App.vue onMounted 监听 → plugin.__quickNote.toggle()

statusBar「速记恢复」抽屉条目 → emitCustomEvent("resetQuickNote")
  → App.vue onMounted 监听 → plugin.__quickNote.reset()
```

## 存储

| 键 | 内容 |
|------|------|
| `quick-note-data` | 统一数据（`AppData`：待办/灵感/项目/顺延记录）；增长型槽：已完成待办保留 63 天、灵感上限 500、项目上限 200（`loadAll` 时裁剪） |
| `quick-note-settings` | 功能设置（`{ position, customX, customY, minimized, panelWidth, panelHeight }`，对象浅合并兜底未来字段；`panelHeight: 0` 表示按视口 70% 派生） |

> 注：重构后数据从 `quick-note-items` 升级为 `quick-note-data`（结构完全不同），旧数据不做迁移。
