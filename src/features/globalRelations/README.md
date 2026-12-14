# 全局关系列表（globalRelations）

全库文档间**双向链接关系**浏览器：以「文档对」为单位聚合思源 `refs` 表，识别互引（双向）与单向引用，并按方向展开查看引用锚文本与反链/提及文档。

> 对照依据：SiYuan v3.9.0 内核 `kernel/api/ref.go`、`kernel/sql/block_ref.go`、`refs` 表结构，以及本机 `siyuan.db` 实测数据。完整复审结论见 [`REVIEW.md`](./REVIEW.md)。

## 功能

- **关系总览**：文档对总数、涉及文档数、双向/单向对数（独立聚合查询，**不受列表 500 行截断影响**）
- **方向筛选**：全部 / 双向 / 单向 三档切换
- **搜索**：按任一侧文档标题或路径即时过滤
- **详情展开**（点击行尾箭头）：按方向分区展示引用锚文本 + 反链/提及文档
- **文档跳转**：点击文档名经 `siyuan://blocks/<id>` 打开
- **截断保护**：主列表最多 500 个文档对（按引用总数倒序），详情锚文本 50 条、反链 20 个，超限均有提示

## 关系模型：文档对（无向）

| 概念 | 定义 |
|------|------|
| 一行 | 一个**无向文档对**（A、B 的 id 按字典序规范为 `aId`/`bId`） |
| `bidirectional` | `aToB > 0 && bToA > 0`（A→B 与 B→A 都有引用） |
| `refCount` | `aToB + bToA`（两方向引用数之和） |
| 左右顺序 | 单向：左 = 真实引用方；双向：A 在左、B 在右，箭头显示为环形（`repeat`） |
| 详情 | 单向 1 段、双向 2 段（`A → B` / `B → A`），每段独立标注方向引用数，两段之和 = 行上 `refCount` |

> 上一版把 A→B、B→A 当成两条独立行，导致「双向关系」被计为对数的 2 倍（本机库实测：2 对双向关系显示成 4 行）。现模型下单行 = 单对，列表行数、方向筛选与统计卡片三者同口径。

## 数据源

| 用途 | 来源 |
|------|------|
| 主列表（文档对聚合 + 双向判定 + 两方向计数） | `@/api` 的 `sqlOrThrow()` 执行一段 `refs` 聚合 SQL（`WITH pairs → agg`） |
| 统计（对数/文档数/双向/单向） | 同类聚合 SQL 的独立统计查询，与列表查询并行 |
| 引用锚文本 | `sqlOrThrow()` 查 `refs.content`（`DISTINCT`，上限 50） |
| 反链/提及文档 | `@/api` 的 `getBacklink()`（`/api/ref/getBacklink2`）+ `mergeBacklinkDocs()` 合并去重（上限 20） |

`refs` 表结构（SiYuan v3.9.0 实测）：

```
refs(id, def_block_id, def_block_parent_id, def_block_root_id, def_block_path,
     block_id, root_id, box, path, content, markdown, type)
id 索引：idx_refs_def_block_id / idx_refs_def_block_root_id / idx_refs_box_docpath
```

- `root_id` = 引用方文档；`def_block_root_id` = 被引用方文档（被引用块所属文档）
- `content` = 锚文本明文；`markdown` = `((id "锚文本"))`
- 文档标题在 `blocks.content`、路径在 `blocks.hpath`（文档块的 `name` 为空）

## 口径与边界（重要）

- **只统计 `refs` 表**（块引用 / 嵌入等写入 refs 的形态）。纯文本**提及**不进列表，只在详情的 `backmentions` 里出现 —— 详情标题因此写作「反链/提及文档」。
- **自引用排除**：`root_id <> def_block_root_id`。
- **悬空引用丢弃**：目标文档已删除 / `def_block_root_id` 为空的行被 `JOIN blocks` 静默丢弃（本机库 495 行中有 82 行属此类；聚合出的 393 个无向对里，仅 357 对的两端文档仍在 `blocks` 中）。
- **卡片与列表同源**：统计 SQL 复用同一套 `JOIN blocks` 有效性过滤，因此卡片数字恒等于列表可见口径（截断时除外，统计不受 500 行限制）。
- **跨笔记本不区分**：全库聚合，未按 `box` 过滤。
- **`refs.type` 未参与过滤**：当前内核本库实测全部为 `textmark`，与思源反链面板「引用 + 嵌入」一并计入的口径一致；如需按形态拆分，应先实测 `type` 取值。
- **统计与截断解耦**：统计来自独立聚合查询，列表被截断到 500 对时卡片仍是真实总数。
- **失败不再伪装空态**：SQL 失败经 `sqlOrThrow()` 抛错显示错误信息；详情里 `getBacklink2` 请求失败与「无反链」由 `getBacklink()` 的 `null` 区分。

## 目录结构

```
globalRelations/
├── index.ts                     # registerGlobalRelations(plugin) — 命令注册 + Manager 自挂载
├── index.vue                    # 面板：头部 / 统计 / 工具栏 / 内容区
├── README.md
├── REVIEW.md                    # 复审报告（对照思源源码/API 与实测数据）
├── components/
│   ├── StatsRow.vue             # 统计卡片行（4 张）
│   └── RelationRow.vue          # 单条文档对 + 按方向展开的详情
├── composables/
│   └── useGlobalRelations.ts    # 数据层：两条聚合 SQL、方向详情、过滤、刷新序号
├── types/
│   └── index.ts                 # 类型定义 + GlobalRelationsManager
├── utils.ts                     # 纯函数：行/统计归一、展示方向、截断切片、锚文本解析
├── utils.spec.ts                # 上述纯函数的 vitest 行为断言
└── styles/
    ├── _tokens.scss             # 共享常量（双向强调色）
    ├── index.scss               # 面板骨架
    ├── RelationRow.scss         # 关系行
    └── StatsRow.scss            # 统计卡片
```

## 生命周期与挂载

- `registerGlobalRelations(plugin)` 内部创建 `GlobalRelationsManager` 并**自挂载** `(plugin as any).__globalRelations`
- 字段名已登记于 `src/index.ts` 的 `DESTROYABLE_KEYS`，由 `onunload` 统一调用 `destroy()`
- 快捷键：`⌃⌥N`（命令面板可搜索「全局关系列表」）
- Modal 走 `createModalVueApp()`（非 persistent）：每次打开重建 Vue 实例并 `onMounted` 刷新，关闭即卸载，无持久定时器/监听器

## 复用说明

本模块不自建 UI 控件，一律复用共享组件库：

| 场景 | 使用组件 |
|------|---------|
| 刷新 / 关闭 / 方向筛选 / 文档名 / 展开箭头 / 反链条目 | `Button` |
| 双向、引用计数徽标 | `Tag` |
| 搜索框 | `Input`（`prefix-icon="search"`） |
| 加载态 | `Loader` |
| 图标（含双向环形箭头 `repeat`） | `IconWrapper` |

跨模块能力同样走统一入口：SQL 走 `@/api` 的 `sqlOrThrow()`、转义走 `@/utils/sqlHelpers`、文档跳转走 `@/utils/domUtils` 的 `openBlock()`、Modal 走 `@/utils/vueAppHelper` 的 `createModalVueApp()`。

## 存储

本功能**无任何持久化槽位**：无 `TypedStorage` 槽、无 localStorage 键、无文件目录；列表与统计每次打开时实时查询。

## 验证

```bash
pnpm test src/features/globalRelations/utils.spec.ts   # 纯函数行为断言（AI 可执行）
pnpm i18n:verify                                        # 中英键对齐（含 {max} 占位文案）
pnpm typecheck                                          # vue-tsc
pnpm lint                                               # ESLint
```

手动冒烟：打开面板核对四张卡（本机库：关系总数 357 / 涉及文档 392 / 双向 2 / 单向 355；旧实现为 359 / 392 / 4 / 355）→ 双向行只出现一次且箭头为环形 → 展开后两段方向计数相加等于行上引用数 → 键盘 Tab 可达文档名与展开箭头 → 搜索/筛选行数与卡片一致。

## 已知取舍

- **两次全表聚合**：列表与统计是两条独立 `refs` 聚合查询，换取「统计不受截断影响」。10 万级 refs 预计百毫秒量级；如出现性能反馈，再评估缓存或改为单查询。
- **列表按引用总数倒序截断到 500 对**：大库下搜索/筛选只作用于已加载的 500 对（面板底部有截断提示，统计不受影响）。
- **`ORDER BY` 追加了 A/B 标题**：并列引用数时排序稳定，截断边界可复现。
- **不支持实时刷新**：思源数据变更后需手动点刷新或重开面板。
- **详情两段请求**：双向关系展开会并行发 2 次 `getBacklink2`（每方向一次），仅按需触发且不重复加载已展开的行。
