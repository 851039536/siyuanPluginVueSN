# AI 信息生成：面板重构与功能瘦身计划

> 日期：2026-12-14
> 状态：**已实施（2026-12-15）**；P1–P3 全部完成，实施记录与偏差见 §12
> 对象：`src/features/aiContentGenerator/`
> 关联：[`ai-content-generator-agent-write-plan.md`](ai-content-generator-agent-write-plan.md)（智能体 M1–M3 已实施，M4 暂缓）
> 背景：用户反馈当前面板“排版和功能怪怪的”，要求审查比对、删除不必要的功能；M4 先不做。

> **实施摘要（2026-12-15）**：按 §10 的推荐项执行（交叉审核整块删除、插入子文档删除、
> Skills 管理移入设置抽屉、功能名保持「AI 信息生成」、联网以 Agent 工具为主并在设置中标注回退模式 RAG）。
> P1 与 P2 合并为一次改造（删除决策已定，不再维护隐藏旧代码的中间态），P3 清理已同批完成；
> 偏差与验证结果见 §12。

---

## 1. 目标与原则

### 1.1 目标

1. **排版可读**：400px Dock 内减少常驻控件与行数，结果区占比提升，输入区始终可用。
2. **功能单一心智**：生成只有一条主链路（Agent 可用则用、失败自动回退）；会话只有一套（持久化 Agent 会话）；输出只有一种主路径（生成→预览→应用，或 Agent 直接写入后撤回）。
3. **删除低价值功能**：交叉审核、普通/Agent 双模式、面板对话历史、插入子文档、内部调参控件。
4. **保留核心能力**：Agent 工具/确认/快照/撤回、会话落盘与历史、工作区指令、文档目标跟随、Diff、应用/撤回、技能选择、联网/思考。

### 1.2 原则

- 先做**无损布局重构**（P1），再做**破坏性功能删除**（P2），最后清理（P3）。
- 每阶段独立提交、可回滚；不触碰 Agent 内核、审批/快照/写日志、存储 schema。
- 复用共享组件（`Toolbar` / `Select` / `TieredMenu` / `Drawer` / `Textarea` / `Panel` / `Button` / `Tag`），不新造控件。
- 删除必须同步清理：i18n 分片、settings 字段、类型、样式、测试、README/docs，不留“半删除”死代码。

### 1.3 非目标（本计划不做）

- M4：MCP 客户端、按轮动态能力、插件能力反向注册、memory（见 §11）。
- 修改 Agent 工具集/审批策略/会话存储格式。
- 移动端适配（本功能 desktop-only）。
- 主题/样式体系重构（仅动本功能样式）。

---

## 2. 现状审计

### 2.1 文件与规模基线

| 区域 | 文件/规模 | 观察 |
|---|---|---|
| 面板编排 | [`index.vue`](../src/features/aiContentGenerator/index.vue) 815 行 | 同时编排生成、审核、编辑、文档目标、会话、技能，职责过载 |
| 生成管道 | [`useGeneration.ts`](../src/features/aiContentGenerator/composables/useGeneration.ts) 717 行 | 普通/Agent 双管线 + 对话历史 + 审核回调 |
| 模块 | [`AIContentGenerator.ts`](../src/features/aiContentGenerator/modules/AIContentGenerator.ts) 782 行 | Dock、生成、Agent 运行、审核、会话/写入 API |
| 底栏 | [`BottomInputArea.vue`](../src/features/aiContentGenerator/components/BottomInputArea.vue) 434 行 | 4 行结构、20+ 控件、条件显隐导致跳动 |
| 顶栏 | [`AgentStatusBar.vue`](../src/features/aiContentGenerator/components/AgentStatusBar.vue) 190 行 + scss | 独立状态条，与底栏开关语义重复 |
| 内容区 | [`MainContentArea.vue`](../src/features/aiContentGenerator/components/MainContentArea.vue) 356 行 | 3 视图 + 3 折叠区 + 操作条 |
| 操作条 | [`ResultActionsBar.vue`](../src/features/aiContentGenerator/components/ResultActionsBar.vue) 142 行 | 最多 9 个动作按钮 |
| 交叉审核 | `useReview.ts` 281 + `ReviewPanel.vue` 383 + `ReviewRadarChart.vue` 199 + 样式 436 ≈ **1,299 行** | 独立子系统；默认关闭仍占开关/页签/动作 |
| Skills 管理 | `skills/` 子模块约 **2,852 行** | 独立产品（扫描/编辑/复制到 10 个 AI 工具） |
| 面板对话历史 | `history.ts` + `history.spec.ts` 211 行 | 仅普通模式使用；与 Agent 持久化会话重复 |
| i18n | `aiContentGenerator.json` **228 键** | 审核约 39 键、Agent 约 63 键、动作/提示若干 |

### 2.2 排版问题

1. **三层常驻区挤压结果区**：状态条 + 内容区 + 四行底栏；Dock 高 600px 时结果区常不足一半。
2. **底栏控件密度过高**：最宽时同时出现 20+ 个交互控件：
   - 文档/块选择 3 个 + 清除 1 个；
   - 技能下拉 + 预览/刷新/管理 3 个图标；
   - 联网开关；
   - 6 个快捷动作按钮；
   - 模型输入/下拉；
   - 思考开关 + 思考强度下拉；
   - 审核开关；
   - 允许写入开关 + 步数下拉 + 快照下拉；
   - 输入框 + 发送/停止。
3. **条件显隐造成布局跳动**：
   - 快捷动作仅 `editTargetDoc` 存在时出现；
   - 思考强度仅支持思考的模型；
   - 写入/步数/快照仅 Agent 且写入开启；
   - **输入行仅在“有目标文档或有技能”时渲染**（`v-if="editTargetDoc || currentSkillIndex >= 0"`），首次打开面板无法直接提问。
4. **动作条语义混杂**：最多 9 个按钮（停止/应用/插入子文档/撤回编辑/撤回 Agent 写入/复制/直接审查/清空对话/清除），未按“运行中 / 有结果 / 危险操作”分组。
5. **视图层级混乱**：预览 / 对比 / 审查三个平级按钮；审查是“质量报告”，不是内容视图。
6. **过程区各自为政**：推理、工具调用、搜索来源三个折叠块堆在正文上方，没有统一“过程”容器。
7. **状态表达重复**：顶部“普通/Agent + 运行状态”，底栏“思考/审核/写入”，没有唯一状态入口；按钮禁用态（Agent 模式禁用思考）进一步造成“能看不能点”的困惑。
8. **文案不一致**：功能名“AI信息生成”，空态标题“AI 内容编辑助手”，审核叫“交叉审核”。

### 2.3 流程与功能问题

1. **双生成管线**：普通模式与 Agent 模式两套分支；Agent 已能在不支持 tools 时自动回退（`generateLegacy`），仍要求用户先选模式，并维护两套状态/文案/回退提示。
2. **双会话系统**：
   - 面板 `conversationHistory`（普通模式多轮）；
   - Agent 持久化会话（`ai-content-generator-agent-sessions` + 历史会话弹窗）；
   - “清空对话历史”与“新会话/恢复/删除”语义重叠；恢复 Agent 会话会清空面板历史。
3. **双写入路径**：
   - 生成结束后的“应用”；
   - Agent 运行中的直接写入（确认+快照+撤回）。
   - Agent 已写入后仍可点“应用”，可能重复覆盖；用户无法从 UI 判断该用哪个。
4. **交叉审核过重**：
   - 生成结束后自动审核（开关）会额外发起一次 V4 Pro 调用；
   - 审核页签 + 评级/雷达/问题清单/自动修复（最多 2 轮）/定向修复/直接审查；
   - 默认关闭，却常驻一个开关、一个页签、一个动作按钮，并带来约 1,299 行代码与 39 个 i18n 键。
5. **快捷动作行**与自定义输入重复：6 个固定 prompt 占一整行，用户仍需输入框做真实指令。
6. **Skills 管理过重**：技能管理是跨工具的产品（扫描 10 个 AI 工具目录、编辑/删除/复制），在生成面板贡献 3 个常驻图标按钮；生成只需“选择技能”。
7. **插入子文档**是第三种输出方式，低频且与“应用/Agent 写入”职责重叠。
8. **暴露内部调参**：步数下拉、快照下拉；这些是安全/性能默认值，普通用户无需调整。
9. **思考开关在 Agent 模式被禁用**却仍显示（`:disabled="agentMode && supportsAgent"`）；联网在普通模式走 RAG、Agent 模式走 `web_search` 工具，开关语义随模式变化。
10. **技能默认选中**：无持久化选择时自动选中第一个技能（`useSkillsLoader` 中 `currentSkillIndex = 0`），用户可能未察觉就带上技能提示词。
11. **首次可用性**：空态只显示引导，不显示输入框；必须先生成/选择文档或技能才能输入。

---

## 3. 功能处置结论

> 标记：**删除** = 移除功能与代码；**合并** = 保留能力、收敛入口；**保留** = 不动；**暂缓** = 记录不实施。

| 功能/区域 | 结论 | 理由 | 影响面 |
|---|---|---|---|
| 交叉审核（自动审核、审核页签、雷达、自动修复、定向修复、直接审查） | **删除** | 成本高、状态多、与主链路无关；约 1,299 行 + 约 300 行模块逻辑 + 39 i18n 键 | `useReview`、`ReviewPanel`、`ReviewRadarChart`、`MainContentArea`、`AIContentGenerator`、`types/ai`、`types/index`、settings、i18n、README |
| 普通/Agent 模式切换 | **删除** | Agent 已含自动回退；双管线造成分支与文案冗余 | `AgentStatusBar`、`BottomInputArea`、`useGeneration`、`AISettings.agentMode`、i18n |
| 面板对话历史 + “清空对话” | **删除** | Agent 持久化会话已覆盖多轮；两套语义冲突 | `history.ts`/spec、`useGeneration`、`ResultActionsBar`、i18n |
| 插入为子文档 | **删除** | 第三种输出方式；低频；后续如需由 Agent `create_document` 承担 | `useEditOperations`、`MainContentArea`、`ResultActionsBar`、i18n |
| 快捷动作行 | **合并**为输入框旁“动作”下拉 | 保留 6 个动作，省一整行 | `BottomInputArea`（`ACTION_META` 不变） |
| Agent 步数/快照下拉 | **删除 UI**（保留默认值：步数 8、快照 auto） | 内部调参不应占主界面；错误信息已可指导 | `BottomInputArea`、settings 字段（保留但不再暴露） |
| Skills 管理入口（预览/刷新/管理） | **合并**：面板只留技能选择；管理移入设置抽屉/命令 | 管理是独立子产品；减少常驻控件 | `SkillSection`、新 SettingsDrawer、`App.vue`（命令保留） |
| Agent 状态条 | **合并**为单行 Header | 释放垂直空间；状态与目标/模型同排 | `AgentStatusBar` → `Toolbar` 变体 |
| 联网/思考/允许写入 | **合并**进设置抽屉；思考仅对支持模型显示，Agent 模式固定关闭思考 | 降低选项密度 | `BottomInputArea`、新 SettingsDrawer、i18n |
| 预览/对比/审查三视图 | **删除审查**，保留预览/对比 | 审查随子系统删除 | `MainContentArea`、`DiffPreview` |
| 推理/工具/搜索折叠区 | **保留**，收进统一“过程”`Panel` | 信息有用但不应各占一层 | `MainContentArea`、`CollapsibleSection` |
| 空态 | **保留并改名**，输入区始终显示 | 首次可用性；命名一致 | `ContentAreaEmpty`、`BottomInputArea` |
| 技能默认选中 | 改为默认“无技能”，仅恢复显式选择 | 避免静默加技能 | `useSkillsLoader` |
| 联网双实现 | Agent 模式统一用工具检索；普通回退不叠加 RAG | 统一开关语义 | `useGeneration`/`AIContentGenerator`（P2） |
| M4 | **暂缓** | 用户要求先不做 | 见 §11 |

**保留不动**：Agent 内核（cordis/loop/tools/approval/snapshot/journal）、会话持久化与历史会话、工作区指令、文档目标跟随、Diff、应用/撤回、复制、停止、技能扫描与选择、联网/思考能力（移入设置）。

---

## 4. 目标信息架构

```
┌ AI 信息生成 ─────────────────────────────────────┐
│ [📄 文档/块 ▼] [技能 ▼]      ● 状态   [模型 ▼] [历史] [⋯] │  Header（单行）
├──────────────────────────────────────────────────┤
│                                                  │
│   内容区：预览 / 对比                             │
│   过程（可折叠：推理 · 工具 · 搜索）               │
│   操作条（有结果时：应用 / 撤回 / 复制；运行中：停止）│
│                                                  │
├──────────────────────────────────────────────────┤
│  [动作 ▼]   [ 输入指令或问题…              ] [发送] │  Composer（始终可见）
└──────────────────────────────────────────────────┘
        ⋯ → 设置抽屉
```

### 4.1 Header（目标 ≤ 6 个元素）

- 目标选择：一个 `Select`/`Button` 打开文档/块选择（合并现有两个按钮 + 清空）。
- 技能选择：一个可搜索 `Select`（保留来源色点）。
- 状态：小圆点 + 短文本（就绪/运行/等待确认/回退），`Tooltip` 展示完整原因。
- 模型：一个紧凑 `Select`（高级设置里可改自定义模型）。
- 历史：纯图标按钮打开 `AgentSessionDialog`。
- 更多：`⋯` 打开设置抽屉（或 `TieredMenu`）。

### 4.2 设置抽屉（共享 `Drawer`，右侧）

分组：
1. **模型**：模型下拉 / 自定义模型、思考开关与强度（仅支持模型）。
2. **联网**：联网搜索开关（说明 Agent 模式下作为工具）。
3. **Agent 执行**：允许写入（默认关）、写前快照说明（只读文案，不给下拉）、步数说明（只读或隐藏）。
4. **技能**：重新扫描、管理 Skills（打开原管理弹窗）。
5. **会话**：历史会话（打开列表）、新会话。
6. **危险操作**：清除当前结果（非删除历史）。

### 4.3 Composer

- 始终渲染：无目标时占位提示“选择文档以编辑，或直接输入问题”。
- 左：`动作` 下拉（6 个快捷动作，仅选中文档时可用）。
- 中：`Textarea`（Ctrl/Cmd+Enter 发送）。
- 右：`发送` / `停止`（运行中切换）。
- 提交校验：无目标且无技能时，要求输入非空（问答模式）；有目标时技能/输入任一即可。

### 4.4 内容区与操作条

- 视图：`预览` / `对比`（有差异才可用）。
- 过程：一个 `Panel` 内用 `Tabs` 或内联分区展示推理/工具/搜索，默认折叠。
- 操作条按状态分组：
  - 运行中：停止；
  - Agent 已写入本次：`已写入 N 处` + `撤回 Agent 写入`（不再显示“应用”）；
  - 普通结果：应用 / 撤回编辑 / 复制；
  - 通用：清除结果。
- 空态：引导文案 + 输入框可见，不再占满全屏。

---

## 5. 分阶段改造清单

### P1：布局重构 ✅（2026-12-15 实施，与 P2 合并）

**目标**：先解决“怪”的排版，验证信息架构；审核/插入/对话历史暂时隐藏但代码保留。

1. 新增 `components/AgentHeaderBar.vue`（`Toolbar` + `Tag` + `Select` + `Button`），替换 `AgentStatusBar` 的展示职责。
2. 新增 `components/AgentSettingsDrawer.vue`（`Drawer` + `FormField/Switch/Select`），迁移思考/联网/写入/技能管理/会话入口；新增 `styles/AgentSettingsDrawer.scss`。
3. 重构 `BottomInputArea.vue`：删除快捷动作行与选项行常驻控件；保留目标/技能/输入/发送；动作收进 `TieredMenu`；输入行始终渲染。
4. `index.vue`：接入 Header/SettingsDrawer；`showReview` 等入口临时隐藏（`v-if=false` 或 feature flag），不删状态。
5. `MainContentArea.vue`：视图按钮暂时隐藏“审查”，过程区包进 `Panel`；操作条按状态分组（仍保留旧按钮但降级到“更多”）。
6. 样式：新增/调整 `styles/AgentHeaderBar.scss`、`styles/AgentSettingsDrawer.scss`、`components/styles/BottomInputArea.scss`；清理不再使用的壳层规则。
7. 验收：400px 下底栏 ≤ 2 行、可见控件 ≤ 10；首次打开即可输入；无运行时错误。

### P2：功能删除 ✅（2026-12-15 已实施，按 §10 推荐项）

1. **删除交叉审核**
   - 文件：`composables/useReview.ts`、`components/ReviewPanel.vue`、`components/ReviewRadarChart.vue`、`styles/ReviewPanel.scss`、`styles/ReviewRadarChart.scss`。
   - `MainContentArea`：删除审查视图/属性/事件；`AIContentGenerator`：删除 `reviewContent`、`buildSkillRubric`、`validateRating/validateIssues/validateDetailedScore/buildReviewError`、`REVIEW_MAX_TOKENS`、`onReview` 注入；`index.vue`：删除审核状态/联动；`types/ai.ts`：删除 `ReviewRating/IssueSeverity/ReviewIssue/ReviewResult`；`types/index.ts`：删除 `RATING_*`/`SEVERITY_LEVELS`/`DEFAULT_SYSTEM_PROMPTS.fixByReview/fixIssue`。
   - settings：删除 `AISettings.enableReview`（旧数据多余键忽略）。
2. **删除普通/Agent 双模式**
   - `useGeneration`：去掉 `agentMode` 分支与 `GenerateOptions.agent.enabled` 语义（始终尝试 Agent，失败回退）。
   - `BottomInputArea`/`AgentStatusBar(Header)`：删除模式分段按钮；状态只剩“就绪/运行/回退/不可用”。
   - settings：删除 `agentMode`；`index.vue` 删除模式 watcher/回退重置的分支判断。
3. **删除面板对话历史**
   - 文件：`history.ts`、`history.spec.ts`；`useGeneration` 删除 `conversationHistory/clearConversation/buildChatHistory/MAX_CONVERSATION_TURNS` 与 `GenerateOptions.history` 组装；`ResultActionsBar` 删除“清空对话”；`index.vue` 删除 `handleClearConversation`。
4. **删除插入子文档**
   - `useEditOperations` 删除 `insertSubDocument/isInsertingSubDoc` 与 `createDocWithMd` 调用；`MainContentArea`/`ResultActionsBar` 删除对应属性/事件/按钮；`index.vue` 删除接线。
5. **删除 Agent 步数/快照 UI**
   - `BottomInputArea` 删除两个下拉；settings 字段保留为内部默认（或后续下沉为常量）；Header 设置抽屉仅保留“允许写入”。
6. **Skills 管理入口收敛**
   - `SkillSection` 只保留选择器（删除预览/刷新/管理三图标；预览可留在选中项 Tooltip 或设置抽屉）；设置抽屉提供“重新扫描/管理技能”；斜杠命令与 `App.vue` 挂载保留。
7. **统一写入路径**
   - 操作条：本次运行有 Agent 写入时隐藏“应用”，显示“已写入 N 处 / 撤回”；无写入时才显示“应用”。
8. **联网语义统一**
   - Agent 模式只用工具检索；`webSearch` 开关只控制是否注册 `web_search`；普通回退不再叠加 RAG（或在设置中明确标注“仅回退模式”）。

### P3：清理与验收 ✅（2026-12-15）

1. i18n：删除审核/模式/对话/插入/步数/快照相关键（约 60–70 个），zh/en 同步；`pnpm i18n:verify`（仅允许既有 gitPush 缺口）。
2. 类型/常量：清理 `types/ai.ts`、`types/index.ts`、`types/storage.ts` 中已删除功能的类型与默认值。
3. 样式：删除 `styles/Review*.scss`、`MainContentArea.scss` 审查段、`ResultActionsBar.scss` 无用规则；`pnpm audit:scss -- --changed` 通过。
4. 测试：删除 `useReview` 相关（如有）；保留并更新 `useSkillsLoader.spec`（默认无技能）；`agent/*` 测试不改语义；跑目标 spec。
5. 文档：更新 feature `README.md`（目录树、功能清单、设置、存储）、`docs/README.md`；在本文标记 P1/P2/P3 完成状态。
6. grep 验收：`ReviewResult|useReview|ReviewPanel|enableReview|agentMode|conversationHistory|insertSubDocument|clearConversation` 在 `src/features/aiContentGenerator` 无残留（历史文档除外）。

---

## 6. 删除项清理清单（执行 P2 时逐项勾选）

| 项 | 文件 | 处理 |
|---|---|---|
| 审核组合式 | `composables/useReview.ts` | 删除 |
| 审核面板/雷达 | `components/ReviewPanel.vue`、`ReviewRadarChart.vue`、对应 scss | 删除 |
| 审核类型 | `types/ai.ts`（`Review*`/`IssueSeverity`）、`types/index.ts`（`RATING_*`/`SEVERITY_LEVELS`） | 删除 |
| 审核提示词/校验 | `modules/AIContentGenerator.ts`（约 300 行） | 删除 |
| 审核设置 | `AISettings.enableReview` | 删除 |
| 面板对话历史 | `history.ts`、`history.spec.ts`、`useGeneration` 相关状态 | 删除 |
| 普通/Agent 模式 | `AISettings.agentMode`、状态条分段、`useGeneration` 分支 | 删除 |
| 插入子文档 | `useEditOperations` 相关方法/状态 | 删除 |
| Agent 调参 UI | 步数/快照下拉、i18n 键 | 删除（默认值保留内部） |
| 审核/模式 i18n | 约 60–70 键 | 删除并同步 zh/en |

> 注意：`AISettings` 删除字段**不做存储迁移**；`loadSettings` 的 `Object.assign` 会带上旧键，但 `saveSettings` 只写新对象，旧键在下一次保存后自然消失。若担心一个周期内残留，可在加载时白名单拷贝（P3 可选）。

---

## 7. 兼容与回滚

- **存储**：无 schema 变化；设置槽 key 不变；会话槽不变。删除的字段不影响读旧数据。
- **Skills**：子模块与 `App.vue` 弹窗保留；斜杠命令保留；仅移除面板入口。
- **Agent 内核**：P1/P2 不改 cordis/loop/tools/approval/snapshot/journal/runtime；仅在 `index.vue`/`useGeneration` 收窄调用。
- **回滚**：P1 是纯 UI；P2 按功能分提交（审核、模式、对话、插入、调参），可单点 revert。
- **风险**：删除审核会永久失去该能力（如需保留，执行 P2 前改为“手动检查”精简版）；删除插入子文档后暂无 UI 入口创建子文档（可由后续 Agent `create_document` 补回）。

---

## 8. 验收标准

### P1（布局）

1. 400px Dock、600px 高度下：底栏 ≤ 2 行；常驻可见交互控件 ≤ 10；结果区高度占比 ≥ 55%。
2. 首次打开面板即可输入并发送（无需先选文档/技能）。
3. 设置抽屉能完成：切模型/思考/联网/允许写入/打开历史会话/管理技能。
4. 运行状态、等待确认、快照创建、回退原因在 Header 一处可见（Tooltip 补全）。

### P2（功能）

1. 生成只有一条链路；不支持 tools 时自动回退并提示一次，无模式选择。
2. 会话只有一套；历史会话弹窗可恢复/删除/新建；无面板级“清空对话”。
3. 输出动作按上下文：Agent 已写入 → 只显示撤回写入；否则显示应用/撤回/复制。
4. 无审核入口、无审核页签、无插入子文档按钮、无步数/快照下拉。
5. grep 清单无残留引用；无未使用 i18n 键。

### P3（清理）

1. `pnpm typecheck` 通过；目标 `vitest run` 通过；`pnpm i18n:verify` 仅剩既有 gitPush 缺口；`audit:scss --changed`、`validate:icons`、`audit:storage` 与基线一致。
2. README/docs 更新完成；无死代码、无未注册组件/样式。

---

## 9. 验证命令（实施时）

```bash
pnpm typecheck
npx vitest run src/features/aiContentGenerator/agent src/features/aiContentGenerator
pnpm i18n:verify          # 仅允许既有 gitPush 缺口
pnpm validate:icons
pnpm audit:scss -- --changed
pnpm audit:storage        # 仅允许既有 gitPush 缺口
# 用户执行：pnpm lint / pnpm build
```

---

## 10. 待确认（执行 P2 前）— 已决策：均按推荐项

1. **交叉审核**：✅ 整块删除。
2. **插入为子文档**：✅ 删除。
3. **Skills 管理**：✅ 移入设置抽屉（重扫 / 管理 / 预览细则）。
4. **功能显示名**：✅ 保持“AI 信息生成”。
5. **联网语义**：✅ Agent 以工具检索为主；回退模式仍走 RAG，并在设置抽屉提示中明确标注。

---

## 11. M4 暂缓记录

- **M4 范围**：MCP 客户端（HTTP 优先，stdio 仅桌面）、按轮动态能力/插件能力反向注册、可选 memory。
- **状态**：暂缓（2026-12-14），本计划与重构不实施。
- **重新排期条件**：本重构 P1–P3 完成并经一轮真实使用验证后再评估。
- 记录位置：[`ai-content-generator-agent-write-plan.md`](ai-content-generator-agent-write-plan.md) 的“后续”章节已改为“M4 暂缓”，与本文件保持一致。

---

## 12. 实施记录与偏差（2026-12-15）

### 12.1 完成项

- **P1 布局**：新增 `AgentHeaderBar`（共享 `Toolbar`：目标菜单 + 技能 + 状态 + 历史 + 设置）与
  `AgentSettingsDrawer`（共享 `Drawer`）；`BottomInputArea` 改为始终可见的单行 Composer
  （动作菜单 `TieredMenu` + `Textarea` + 发送/停止）；`MainContentArea` 的过程区收进默认收起的
  `Panel`；操作条按状态分组（运行中停止 / 已写入撤回 / 普通结果应用·撤回编辑·复制 / 清除）。
- **P2 删除**：交叉审核（`useReview`、`ReviewPanel`、`ReviewRadarChart`、样式、类型/常量/提示词/校验、
  `enableReview`、`onReview` 接线）、普通/Agent 双模式（`agentMode`、模式分段、状态条 `off` 态）、
  面板对话历史（`history.ts` + spec、`conversationHistory`、清空对话）、插入子文档
  （`insertSubDocument` / `isInsertingSubDoc`）、Agent 步数/快照 UI（设置字段保留并继续传入上下文）、
  Skills 面板入口收敛（`SkillSection` 只留选择器，管理/重扫/预览移入设置抽屉）。
- **P3 清理**：i18n 删除 68 个失效键（zh/en 同步；其中 `agentThinkingDisabled` 按新设置抽屉需要恢复），
  新增 18 个设置/Composer/过程相关键（后续冗余清理合并重复项后最终 177 键）；类型/样式/文档同步；
  技能默认选中改为「无技能」（仅恢复显式持久化选择）；明确类型 `instructionLabel` 取代 `reviewLabel`。

### 12.2 与计划的偏差（有意），及取舍理由

1. **模型选择只放设置抽屉，不放 Header**：400px 下 Header 放 6 个元素会把技能与状态挤到不可读；
   Header 保留 5 个元素（目标 / 技能 / 状态 / 历史 / 设置），模型在设置抽屉内（`Select` + 生效模型说明）。
2. **P1 与 P2 合并实施**：删除决策已按 §10 确定，不再写「隐藏旧代码」的中间态，避免两次改动同一批文件。
3. **设置抽屉增加「预览技能细则」**：`SkillPreviewModal` 需要调用方，预览入口随管理/重扫一并收进抽屉。
4. **技能提示词统一走 `buildSkillSystemPrompt`**：有目标文档的自定义编辑在选中技能时也附带默认
   「直接输出完整文档」约束（旧实现仅用技能内容）；与快捷动作路径一致。
5. **无目标且无技能也可提交**（问答模式）：`canExecuteEdit` 改为「有目标 → 技能或输入任一；
   无目标 → 输入非空即可」，并新增 `DEFAULT_SYSTEM_PROMPTS.answerQuestion`。
6. **思考开关**：仅支持思考的模型可见；供应商支持工具调用时禁用并提示「Agent 会关闭思考」
   （工具链路需要确定性输出），与旧行为一致但不再常驻主界面。
7. **清空当前结果仍会隐藏「撤回 Agent 写入」**：撤回入口与结果区绑定（与旧行为一致）；如后续需要，
   可把写入计数移到 Header 或独立常驻行（未在本次范围内）。
8. **`resolveAiConfig` 的 `purpose: "review"` 曾保留在配置层**：初版只删调用方、保留共享能力；
   在随后的冗余清理（§12.5）中已整段删除（含共享单测），避免留下无调用方的死配置分支。

### 12.3 验证结果

```bash
pnpm typecheck                              # ✅
npx vitest run src/features/aiContentGenerator  # ✅ 21 files / 164 tests
pnpm i18n:verify                            # ✅（仅既有跨分片基线冲突）
pnpm validate:icons                         # ✅
pnpm audit:storage                          # ✅
```

按仓库规则未由 AI 执行：`pnpm lint`、`pnpm build`（由用户执行）。

### 12.4 §6 删除项清理清单

全部完成（审核相关 7 项 + 对话历史 + 双模式 + 插入子文档 + 调参 UI + 审核/模式 i18n 共 68 键）。
`src/features/aiContentGenerator` 内不再出现 `ReviewResult|useReview|ReviewPanel|enableReview|agentMode|
conversationHistory|insertSubDocument|clearConversation` 引用（历史文档除外）。

### 12.5 冗余清理（2026-12-15 追加）

- **共享类型死代码**：`src/types/ai.ts` 删除 `ReviewRating` / `IssueSeverity` / `ReviewResult`
  （删除审核后已无引用）。
- **配置层死分支**：`src/utils/aiConfigSource.ts` 删除 `purpose: "review"`（`AiConfigPurpose` /
  `ResolveAiConfigOptions` / `ResolvedAiConfig.purpose`）及「DeepSeek 审核强制 V4 Pro」特判，
  `resolveAiConfig(plugin)` 简化；`src/utils/aiApi.model.spec.ts` 同步删两条 review 用例；
  `AIContentGenerator.getApiConfig()` 不再带 `purpose` 参数。
- **未消费的入参/prop**：`useGeneration` 删除从未读取的 `customModel` 入参；
  `BottomInputArea` 删除未使用的 `currentSkill` prop（验证改由 `currentSkillIndex` 承担）。
- **多余对外返回**：`useDocumentTarget` 不再返回内部函数 `autoLoadCurrentDocument`。
- **i18n 去重**：`skillPreviewClose` 与新增的 `settingsClose` 合并为单一 `dialogClose`
  （`AgentApprovalDialog` / `AgentSessionDialog` / `AgentSettingsDrawer` / `SkillPreviewModal` 共用）；
  空态标题改为复用 `aiContentGenerator`，删除 `emptyTitle`；最终 177 键。
- **陈旧注释**：清理「审核」「清空对话」等已删除流程的注释（`useDocumentTarget`、`AIContentGenerator`）。
- 验证：`pnpm typecheck`、`npx vitest run src/utils/aiApi.model.spec.ts src/features/aiContentGenerator`
  （22 files / 173 tests）、`pnpm i18n:verify` 均通过。
