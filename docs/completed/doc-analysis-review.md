# 文档分析（docAnalysis）UI 重构与三轮代码优化审查记录

> **归档说明（2026-11-28）**：第一轮清理、A1–A5 布局重构、第二轮结构优化、第三轮规范对齐均已完成并通过 AI 侧验证，本文档不再更新。行为约定与存储槽位以 `src/features/docAnalysis/README.md` 为准；样式/组件规范由 `AGENTS_STYLE.md` 与 `scripts/audit-scss.mjs` 承接。

- 日期：2026-11-28
- 对象：`src/features/docAnalysis/`（共 80 个文件，含 2 个 `.spec.ts`）
- 依据：`AGENTS.md` / `AGENTS_ARCH.md` / `AGENTS_STYLE.md` / `AGENTS_I18N.md` / `AGENTS_BUILD.md`
- 方式：静态走查 + `pnpm typecheck` / `pnpm test` / `pnpm audit:scss -- --changed` / `pnpm i18n:verify`
- 方案：`.trae/documents/文档分析UI重构与三轮代码优化方案.md`
- 基线：第二轮结束时 `640f511e` 后工作区干净；本轮起点 `68cecff0`

> 报告口径：每阶段五段式——改了什么 / 为什么改 / 可能风险 / 验证结果 / 回滚方式。

---

## 第一轮：清理冗余（已提交）

### 1. 改了什么

| 文件 | 变更 |
|---|---|
| `composables/useDocStats.ts` | 删除死导出 `duplicateGroups`（`index.vue` 未解构，仅内部使用） |
| `styles/_mixins.scss` | 删除无引用的 `%modal-body` 占位符 |
| `styles/StatTable.scss` | 合并重复的 `.st-td-count` 声明 |
| `styles/index.scss` | 去掉 `.empty-state--done` 的 `!important` |
| `README.md` | 删除失实的「批量操作：批量标记、批量发布」条目 |
| `index.vue` | 抽出 `resetStatsState()`，`clearStatsFilter` 与 `handleReset` 复用 |

### 2. 为什么改

命中 R1-1…R1-5：死导出、重复选择器、`!important`、文档漂移、重复逻辑。

### 3. 可能风险

`duplicateGroups` 若被外部引用会编译失败；`!important` 移除后极窄场景 padding 可能被其它规则覆盖。均已用 `grep` 确认无引用。

### 4. 验证结果

`pnpm typecheck` 通过；`pnpm test` 全量通过；`pnpm audit:scss -- --changed` 无新增。

### 5. 回滚方式

单文件级还原上述 6 个文件即可，无数据/接口变更。

---

## A 阶段：UI 布局重构（A1–A5，已提交）

### A1 顶栏 + 过滤区

- 新增 `components/PanelHeader/`（95 行 + 43 行 SCSS）：Tabs 与动作按钮单行化，按钮全部改共享 `Button`。
- 新增 `components/FilterBar/`（194 行 + 97 行 SCSS）：1 行常驻搜索 + 折叠高级筛选 + 生效项数徽标 + 清空。
- 删除 `components/DocListView/FilterSettings.vue`、`styles/FilterSettings.scss`。
- `index.vue` 466 → 399 行。

**偏离说明**：方案第 9 条要求移除 340px 裸断点，但该断点是面板宽度自适应（极窄 Dock 隐藏 Tab 文字），非移动端断点；换 `@include mobile` 会在 400px 桌面反向破坏。已保留并加注释，`audit:scss` 未判为违规。

### A2 统计概览

- 新增 `StatSection.vue`（可折叠分区）+ `DistributionBar.vue`（8px 分布条，分段用 `Button` ghost+dense）。
- 重写 `HeroCard.vue` 为 KPI 三列 + 4px 健康度进度条。
- `StatsView/index.vue` 改单列 7 分区（size/time 默认展开，其余收起，会话内记忆）。
- 删除 `StatsOverview.scss` 的 `columns: 2` 与 `StatTable` 外框/标题栏。

### A3 文档列表

- 新增 `ResultBar.vue`（计数 + 筛选 Tag + 排序 + 方向）、`PlatformFilterBar.vue`（单行横滚 chips + badge + 清除）。
- 新增 `styles/panel.scss` 骨架；结果栏/平台栏移到滚动区外，列表独立滚动。
- 空/错态统一 `Message`；`DocListView.scss` 106 → 54 行。

### A4 排版 Tab

- `PublishPanel/index.vue` 重写：`--pane-editor/--pane-preview` 变量控制显隐（值用 `block`，避免 flex 下内部 `height:100%` 退化），`@media (min-width: 520px)` 恢复并排；吸底操作栏；`watch(docId) + contentToken` 修复切换文档不重载。

**修复记录**：`icon="palette"` 非注册 `IconKey`（TS2322）→ 改 `themeColor`；窗格变量误用 `flex` 导致布局退化 → 改 `block`。

### A5 弹层收敛

- 属性面板/设置面板改共享 `Dialog`（不再自建 overlay），`Tag` 徽章、`Button` 行内操作、`Message` 错误态。
- 发布标准迁入设置新增分区；删除面板底部 footer 与长列表；`index.vue` 399 → 354 行。
- `_mixins.scss` 89 → 21 行（删 6 个 `%modal-*`）；`styles/index.scss` 删除。

### A 阶段风险与验证

风险集中在选择器改名（`FilterSettings` → `FilterBar`、面板骨架拆分）与吸底栏遮挡滚动区；已逐组件核对类名，`audit:scss` 无新增，用户侧完成 400px/浮动窗口目视回归。

---

## 第二轮：结构优化（已提交）

| # | 改动 | 结果 |
|---|---|---|
| R2-1 | 顶栏抽 `PanelHeader`、属性面板状态机抽 `useAttrsPanel` | `index.vue` 354 → 301 行 |
| R2-2 | `AttrsPanel` 拆 `PlatformStatusList` + `AttrsTable` | 455 → 282 行 |
| R2-3 | 排版逻辑入 `usePublishEditor` | 381 → 202 行 |
| R2-4/5/6 | `useDocQuery` / `categoryResolver` / `docQueryBuilder` | `useDocAnalysis` 309 → 212、`useDocStats` 241 → 191 |
| R2-7 | 新增 `utils/docStorage.ts` 单例 | 消除两处各自 `new DocAnalysisStorage` |
| R2-8/9 | 返回值与命名统一；`SUMMARY_IDS_BY_SECTION` 提升模块级 | — |
| R2-10 | 新增 `categoryResolver.spec.ts`（10 用例）、`docQueryBuilder.spec.ts`（7 用例） | 用例总数 +17 |

**偏离说明**：R2-1 目标 `index.vue ≤180` 行未达成（实际 301 行：模板约 145 + 接线约 156）。再拆只能得到纯透传 composable，`AGENTS_ARCH.md` 列为「不应提取」。

**验证**：`pnpm typecheck` 通过；`pnpm test` 134 文件 / 1661 用例通过（5 skipped）；`audit:scss --changed` P0/P1/P2 全 0。

---

## 第三轮：规范对齐（本轮）

### 1. 改了什么

#### R3-1 i18n 全量

- `src/i18n/{zh_CN,en_US}/docAnalysis.json`：键数 57 → 232（新增 175 键），中英逐键对齐。
- 元数据表改为持有 i18n **键**，由视图层解析：
  - `StatCardDef.shortLabel` → `labelKey`（+ `suffixUnitKey`）；`StatSectionDef.title` → `titleKey`
  - `DeductionOptionDef.label` → `labelKey`
  - `SORT_FIELD_OPTIONS` 的 `label` → `labelKey`
  - `getCategoryLabel()` → `getCategoryLabelKey()`（返回键名）
  - `WordCountBin` 由 `{label,count}` 改为 `{id,count}`，`WC_TOP_BIN_LABEL` → `WC_TOP_BIN_ID`
- 组件消费：`PanelHeader`、`FilterBar`、`DocListView`、`ResultBar`、`PlatformFilterBar`、`DocListItem`、`StatsView`、`HeroCard`、`DistributionBar`、`StatSection`、`StatTable`、`AttrsPanel`、`AttrsTable`、`PlatformStatusList`、`PublishPanel`、`MarkdownEditor`、`PreviewPane`、`SettingsPanel` 及 5 个分区全部改为 `i18n.xxx`；`index.vue` 负责向下透传 `i18n`。
- `usePublishEditor` 的 4 条硬编码提示改读既有/新增键；`useAttrsPanel` 增加 `fallbackMessage` 入参。

#### R3-2 共享组件替换

| 位置 | 原实现 | 现实现 |
|---|---|---|
| `DocListItem` 属性按钮 | 原生 `<button>` | `Button`（ghost/xsmall/dense/icon=`info`） |
| `HealthSection` 扣分项/排除书签 | 原生 `<input type=checkbox>` ×2 | `Checkbox`（binary + label） |
| `ExcludeSection` 文本域 | 原生 `<textarea>` | `Textarea`（size=small/rows=3） |
| `PlatformSection` 名称/ID/关键词 | 原生 `<input>` ×3 | `Input`（xsmall，等宽字体保留） |
| `PlatformSection` 行内 5 个操作 | 原生 `<button>` | `Button`（icon=`checkCircle/circleOutline/eye/eyeOff/chevronUp/chevronDown/deleteOutline`） |
| `PlatformSection` 新增/恢复默认 | 原生 `<button>` | `Button`（icon=`plus`/`refreshLeft`） |
| `MarkdownEditor` 文本域 | 原生 `<textarea>` | `Textarea` + `:deep` 去壳（保留深色代码面配色与铺满高度） |

**偏离说明**：`PlatformStatusList` 的平台行仍是 `div[role=button][tabindex=0]`（含 Enter 键处理）。它是「行容器可点击」的可访问模式而非原生控件，替换成 `Button` 会破坏整行布局与内部行内按钮的嵌套语义，故保留。

#### R3-3 SCSS Token / 过渡 / 断点

- `styles/panel.scss`：根容器补 `font-size: $t-xs`，作为全模块基础字号。
- `MarkdownEditor.scss` 重写为共享 Textarea 去壳样式，过渡仍为 0.12s。
- `HealthSection.scss`：删除 `.settings-check-row`/`.settings-check-label` 原生 checkbox 样式，改 `:deep(.si-checkbox)` 两列布局。
- `PlatformSection.scss`：删除原生 input/button 样式（`.platform-btn`、`.row-btn-icon` 几何、`.cell-input` 边框/hover/focus），保留宽度档位与错误描边（`:deep(.si-input__wrapper)`）。
- 两处裸断点补注释说明「面板宽度自适应 / 宽屏分栏，非移动端断点」：`PanelHeader.scss:43`（≤340px）、`PublishPanel.scss:162`（≥520px）。

#### R3-4 日志规范

- 全模块 21 处 `console.error` 统一为 `[文档分析] <中文说明>`（原 4 处英文 `[DocAnalysis] ...` 亦改中文）。
- `docStatsAnalyzer` 的 8 处子维度日志收敛到 `reportFailure(label, error)`，统一前缀并置位失败标记。

#### R3-5 异常处理

- `useDocQuery`：查询失败兜底文案改 `i18n.queryFailed`（原硬编码「查询失败」）。
- `useDocAnalysis`：笔记本加载、配置加载、配置保存（含 `queryDocs` 保存失败）、视图设置保存失败均 `showMessage` 提示。
- `usePersistedRef`：新增 `onError` 回调，健康度设置与重名排除保存失败时弹提示。
- `useDocStats`：分析主流程失败提示 `analyzeFailed`；子维度失败经 `consumeAnalysisFailure()` 汇总后提示一次 `analyzePartialFailed`，不打断其余维度。
- `usePublishEditor`：文档内容加载失败、推广配置保存失败补提示；渲染失败内联文案改 `renderErrorDetail`（`{message}` 占位）。
- `useAttrsPanel`：无异常 message 时用 `i18n.loadAttrsFailed`（原硬编码）。

#### R3-6 文件头注释

逐个核对 80 个 `.ts`/`.vue`（排除 `*.spec.ts`）：全部已有文件头注释，本轮无缺失、无需补写。

#### R3-7 文档

- `src/features/docAnalysis/README.md` 重写：布局结构图（顶栏/过滤/统计/列表/排版）、响应式说明、功能条目与实现对齐、新增「存储」章节（6 个槽位 key/内容/默认值）。
- 本审查记录落盘，完成后按 `docs/README.md` 规则归档。

### 2. 为什么改

| 规则/缺陷 | 命中项 |
|---|---|
| `AGENTS_I18N.md` § 禁止硬编码兜底 / i18n 唯一数据源 | R3-1：模板与元数据表不再持有中文文案 |
| 共享组件优先复用（硬规则） | R3-2：7 处原生控件清零 |
| `AGENTS_STYLE.md` § Token / 过渡 0.12s / 断点 | R3-3：根字号统一、原生控件样式移除、断点注释 |
| 日志格式统一（对齐 `s3Backup` 的 `[S3备份]`） | R3-4：21 处前缀统一 |
| 异常必须给用户可见反馈 | R3-5：静默 catch 清零（子维度汇总为一次提示） |
| 文档与实现一致 | R3-7：README 布局/存储章节、审查记录归档 |

### 3. 可能风险

1. **i18n 键漏配**：`DocI18n` 为 `Record<string, string>`，漏配不会编译报错，界面会显示键名。已用 `pnpm i18n:verify` 校验中英 5462 个叶子键对齐；运行时若出现键名可据此定位。
2. **共享组件视觉差异**：`PlatformSection` 输入框从「透明紧凑」改为 `Input` 默认描边；`MarkdownEditor` 由原生 textarea 改为 `Textarea` 去壳。已用 `:deep` 覆盖保留原配色/间距，仍需用户目视回归（重点：浅色/深色主题下的编辑器对比度、平台行高度）。
3. **Checkbox 布局**：`HealthSection` 两列布局由 `:deep(.si-checkbox)` 控制，共享组件内部 padding 变化会影响列宽；窄面板下若出现换行不齐需微调 `flex-basis`。
4. **子维度失败提示**：`partialFailure` 为模块级标记，Dock 与浮动窗口两个实例共享；极端情况下 A 实例失败会让 B 实例多弹一次提示（仅提示，不影响数据）。
5. **`resultCountShort` 丢失加粗**：原「共 **N** 条」的 `strong` 为拆分结构，i18n 单键模板下改为纯文本，属轻微视觉变化。
6. **类型变更外溢**：`WordCountBin`、`StatCardDef`、`StatSectionDef`、`DeductionOptionDef` 字段改名，仅模块内消费，已由 `pnpm typecheck` 全量覆盖。

### 4. 验证结果

| 命令 | 结果 |
|---|---|
| `pnpm typecheck` | ✅ 通过（修复 4 处：3 处漏传 `i18n` prop、1 处 `showMessage` severity 越界） |
| `pnpm test` | ✅ 134 文件通过 / 1 skipped；1661 用例通过 / 5 skipped |
| `pnpm i18n:verify` | ✅ 中英 5462 叶子键全对齐、无重复键、无新增跨分片冲突 |
| `pnpm audit:scss -- --changed` | ✅ 6 个 scss + 24 个 vue：P0 0 / P1 6（均为 `MarkdownEditor.scss` 存量硬编码半透明白，基线内新增 0）/ P2 0 |

**用户侧目视回归清单**（未执行，需 `pnpm dev`）：

- [ ] 400px Dock：三 Tab 文案随语言切换；顶栏「分析」不被裁切
- [ ] 过滤栏：标题/全文/字数/笔记本/书签占位与按钮文案正确；高级筛选徽标数正确
- [ ] 统计：KPI 标签、分区标题、表头、分布条与折叠摘要文案正确；点数下钻后筛选 Tag 显示中文类别
- [ ] 列表：空闲/加载/空/错误态文案、滚动加载计数、平台 chips 提示与「待发布至」提示正确
- [ ] 属性面板：标题、加载态、平台状态徽章（已发布/未发布）、确认弹窗文案；YAML 折叠行数
- [ ] 设置：五个分区标签与内容、平台行输入与行内按钮、保存/取消
- [ ] 排版：编辑/预览切换、一键排版、复制/下载提示、渲染失败内联文案；切换文档后正文重载
- [ ] 英文界面（切到 en_US）：上述全部不出现键名/中文残留

### 5. 回滚方式

不执行 git 操作，由用户决定。涉及文件：

- i18n：`src/i18n/zh_CN/docAnalysis.json`、`src/i18n/en_US/docAnalysis.json`
- 类型/元数据：`types/index.ts`、`types/constants.ts`、`types/statCards.ts`、`types/manager.ts`
- 分析器：`utils/docStatsAnalyzer.ts`
- composables：`useDocAnalysis.ts`、`useDocQuery.ts`、`useDocStats.ts`、`usePersistedRef.ts`、`usePublishEditor.ts`、`useAttrsPanel.ts`、`useStatsOverview.ts`
- 组件：`index.vue`、`PanelHeader`、`FilterBar`、`DocListView`（4）、`StatsView`（5）、`AttrsPanel`（3）、`PublishPanel`（3）、`SettingsPanel`（6）
- 样式：`panel.scss`、`PanelHeader.scss`、`HealthSection.scss`、`ExcludeSection.scss`、`PlatformSection.scss`、`MarkdownEditor.scss`
- 文档：`src/features/docAnalysis/README.md`

回滚顺序建议：先还原 `types/*` 与两个 i18n 分片（类型与文案真源），再还原组件与样式，最后还原 composables。仅回滚样式不影响功能，仅回滚 i18n 会导致界面显示键名。

---

## 四、遗留与后续

1. `audit:scss` P1 6 条（`MarkdownEditor.scss` 半透明白/`#e0e0e0`）为存量基线，本轮新增 0；若后续统一暗色 Token 可一次清掉。
2. `index.vue` 301 行仍超方案 R2-1 的 180 行目标（已说明原因，不再拆）。
3. `MarkdownEditor` 的深色代码面配色（`#e0e0e0` 等）与宿主主题未联动，浅色主题下对比度需目视确认；如需彻底解决应在共享 `Textarea` 增加 `variant="code"` 一类语义变体，属跨组件改造，不在本轮范围。
