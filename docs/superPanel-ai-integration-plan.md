# 超级面板（superPanel）AI 信息生成接入优化方案

> 日期：2026-12-04
> 状态：P0、P1-1 / P1-4 / P1-6、P2-4 已实施（2026-12-04）；P1-2 / P1-3 / P1-5 与 P2-1 / P2-2 / P2-3 未实施；§6 运行时验证项部分仍待完成
> 分析对象：`src/features/superPanel/**`、`src/features/aiContentGenerator/**`、`src/utils/aiApi.ts`、`src/config/settings.ts`、`src/config/storage/**`
> 官方基线：[`siyuan-note/siyuan` v3.8.12](https://github.com/siyuan-note/siyuan/tree/v3.8.12)
> 方式：静态走读；未运行构建 / lint，未做带鉴权的运行时探测。文中行号以当前工作区（2026-12-04）为准。

---

## 1. 背景与目标

### 1.1 结论先行

从代码链路看，**超级面板是 AI 能力的「配置与开关中枢」，不是 AI 信息的「生成执行器」**：

- 超级面板的 AI 设置弹窗负责写全局 `plugin-settings`：供应商、模型、自定义模型、按供应商隔离的 API Key、自定义端点、思考模式、配置档案。所有 AI 功能都通过 `getApiConfigFromPlugin(plugin)` 读取这一份配置。
- 真正的「AI 信息生成」执行链在 `src/features/aiContentGenerator/`：右侧 Dock 面板负责选文档 / 选块、拼提示词、流式生成、停止、应用、审核。
- 超级面板里的「AI信息生成」卡片**没有 action，也没有卡片点击打开逻辑**，它只负责切换 `enableAIContentGenerator` 开关。Dock 是否注册由启动时的 `registerFeatures()` 决定。
- 因此，用户看到的「AI 信息生成挂在超级面板下面」是**产品入口层面的挂载**；代码层面是「超级面板（配置 / 开关）+ aiContentGenerator Dock（执行）」两段式结构。

这个区分是本文档与上一轮 `aiContentGenerator` 报告的核心差异，也是「旧结论勘误」一节的依据。

### 1.2 本轮目标

1. 把超级面板在 AI 信息生成链路中的真实职责、入口、状态、配置、存储完整摸清。
2. 以思源官方 v3.8.12 的 AI 能力为参照，给出**可落地、分优先级**的接入优化方案。
3. 明确哪些官方能力可以复用、哪些存在硬不兼容，避免把「统一到内核」做成一次不可逆的高风险替换。
4. 给出一份可执行的验证清单，供后续实施轮使用。

### 1.3 非目标

- 本轮不修改 `src/` 下任何代码。
- 本轮不提交 git、不改 `plugin.json`、不改版本号。
- 本轮不把 AI 调用全量迁移到内核；只讨论可选适配与渐进式改造。
- 本轮不覆盖 `aiContentGenerator` 之外的 13 个 AI 调用点的逐个重构，只说明它们与超级面板配置的耦合关系。

---

## 2. 现状梳理

### 2.1 模块定位与注册入口

| 角色 | 文件 / 行号 | 事实 |
|------|-------------|------|
| 超级面板注册 | `src/features/superPanel/index.ts:8-14` | `registerSuperPanel(plugin)` 创建 `SuperPanelManager`，`manager.init()`，并自挂载到 `(plugin as any).__superPanel` |
| 超级面板常驻 | `src/index.ts:268-269` | 注释明确「superPanel 是设置中枢，不受开关控制，始终注册」 |
| 销毁登记 | `src/index.ts:129` | `__superPanel` 在 `DESTROYABLE_KEYS` 中，`onunload` 统一销毁 |
| 管理器初始化 | `src/features/superPanel/types/index.ts:162-166` | `addTopBar()` + `addCommand()` + `addEventListener("toggleSuperPanel")` |
| 顶栏入口 | `src/features/superPanel/types/index.ts:168-182` | 顶栏图标，`Ctrl+Alt+P` 命令，`window` 事件 `toggleSuperPanel` |
| 主面板 Modal | `src/features/superPanel/types/index.ts:111-148` | `860px × 80vh`，主面板通过 `createModalVueApp` 创建 |
| AI 设置 Modal | `src/features/superPanel/types/index.ts:150-159` | `520px × 560px`，透明遮罩，作为二级弹窗 |
| AI 信息生成功能注册 | `src/index.ts:279` | 仅在 `enableAIContentGenerator` 为真时 `registerAIContentGenerator(this)` |
| AI Dock 创建 | `src/features/aiContentGenerator/index.ts:8-14` → `modules/AIContentGenerator.ts:210-237` | `registerSkillsManager` + `AIContentGenerator.init()` → `addDock()`，Dock 类型 `ai-content-generator-dock` |
| AI 卡片配置 | `src/features/config.ts:73-76` | `id: "aiContentGenerator"`，标题「AI信息生成」，**没有 `actions` 字段** |
| 卡片动作渲染 | `src/features/superPanel/components/FeatureCard.vue:19-35` | 只有 `feature.actions.length > 0` 时才渲染动作按钮 |
| 卡片开关渲染 | `src/features/superPanel/components/FeatureCard.vue:36-42` | 开关只 emit `toggle`；卡片根元素没有 `@click` |
| 开关写设置 | `src/features/superPanel/types/index.ts:297-302` | `handleToggleFeature` 只调用 `_updatePluginSettings({ [settingKey]: enabled })` |
| 开关映射 | `src/config/settings.ts:185-195` | `aiContentGenerator → enableAIContentGenerator` |

**结论**：超级面板的 AI 卡片在当前实现里既不能打开 Dock，也不能打开生成弹窗；它只是功能开关。Dock 的打开方式是思源右侧 Dock 图标本身。

**衍生问题（静态走读结论，未做运行时验证）**：`registerFeatures()` 只在 `onload()` 执行一次，`handleToggleFeature` 不触发动态 `addDock` / 移除 Dock。因此：

- 启动时关闭 `enableAIContentGenerator`，运行中再打开，Dock 不会立即出现；
- 启动时打开，运行中关闭，Dock 也不会立即消失。
- 实际生效需要重启插件 / 思源（或后续实现动态注册）。

这不是 AI 专属问题，但对「超级面板里点开关」的用户预期影响最大。

### 2.2 超级面板 AI 设置链路

#### 2.2.1 UI 结构

- 主面板头部有「AI 配置」按钮：`src/features/superPanel/components/SuperPanelHeader.vue:35-45`，点击 emit `toggleAiSettings`。
- 主面板把该事件接到 `props.onOpenAiSettings?.()`：`src/features/superPanel/index.vue:5-11`。
- 管理器 `openAiSettings()`：`src/features/superPanel/types/index.ts:321-327`。
- AI 设置面板两个 Tab：`src/features/superPanel/components/AiSettingsPanel.vue:17-60`
  - 「模型」Tab：供应商 / 模型 / 思考模式 / API Key / 自定义端点 / 联网搜索测试。
  - 「配置档案」Tab：命名快照的保存、应用、删除。
- 子组件：
  - `AiModelSettings.vue:5-99`：供应商下拉、模型下拉、自定义模型输入、DeepSeek 思考模式、API Key、自定义端点。
  - `AiSearchSettings.vue:51-84`：用 DeepSeek Search API 测试联网搜索。
  - `AiProfileSettings.vue` + `AiProfileManager.vue`：档案下拉、应用、删除、保存。
  - `providers.ts:27-63`：5 个供应商（tongyi / deepseek / xiaomi / opencode / custom），模型清单来自 `@/config/aiModels`。

#### 2.2.2 本地副本与保存

- `AiSettingsPanel.vue:122-125` 用 `reactive` 建本地副本，`apiKeys` **深拷贝**，避免与 `plugin.settings.aiApiKeys` 共享引用（旧审查 P1-1 的修复）。
- 400ms 防抖：`AiSettingsPanel.vue:135-148`。
- 关闭 / 切换供应商 / 应用档案立即 flush：`AiSettingsPanel.vue:158-179`、`:212-230`。
- 档案保存 / 删除：`AiSettingsPanel.vue:184-238`。
- 管理器写回：
  - `handleUpdateAiSettings`：`src/features/superPanel/types/index.ts:275-295`，写入 `aiApiProvider / aiModel / aiCustomModel / aiApiKeys / aiCustomEndpoint / aiEnableThinking`。
  - `handleUpdateAiProfiles`：`src/features/superPanel/types/index.ts:261-273`，整体写 `aiProfiles`。
  - `_updatePluginSettings`：`src/features/superPanel/types/index.ts:218-243`，合并旧设置后调用 `plugin.updateSettings`。
- `plugin.updateSettings`：`src/index.ts:318-345` → `saveSettings` 加密 + `plugin.saveData` + `saveFeatureFlagsSync` + `emitCustomEvent("settingsUpdated")`。
- 敏感字段：`src/config/settings.ts:313-365` 对 `aiApiKeys` 逐供应商 AES-GCM 加密，对 `aiProfiles[].apiKey` 同样加密；`loadSettings` 解密（`:371-392`）。
- 字段定义：`src/config/settings.ts:79-86`；默认值 `:155-161`。

#### 2.2.3 设置生效范围

超级面板写的是**全局配置**，不是「AI 信息生成专属配置」。读取方统一走 `getApiConfigFromPlugin(plugin)`（`src/utils/aiApi.ts:723-758`），包括但不限于：

- `src/features/aiContentGenerator/modules/AIContentGenerator.ts:197-198`
- `src/features/floatingToolbar/core/actions/translate.ts:142`
- `src/features/floatingToolbar/components/PronunciationDialog.vue:475`
- `src/features/gitPush/GitPushManager.ts:1522`
- `src/features/gitPush/managers/CommitMsgGenerator.ts:60,135,233,290,358`
- `src/features/ideaGenerator/composables/useIdeaGenerator.ts:80`
- `src/features/ideaGenerator/composables/useIdeaDetail.ts:72`
- `src/features/ideaGenerator/composables/useGuideDiverge.ts:90,147`
- `src/features/imageCreation/components/CoverTab.vue:258,277`
- `src/features/quickNote/composables/useAiPolish.ts:58`
- `src/features/skillLearning/components/SkillDialog.vue:215`
- `src/features/toolCollection/tools/wordQuery/composables/useWordQuery.ts:183`
- `src/features/toolCollection/tools/wordQuery/composables/useCodeFeature.ts:46`
- `src/features/toolCollection/tools/wordQuery/components/TranslatePanel.vue:367`
- `src/features/generalSettings/modules/WordExplainer.ts:79`
- `src/features/toolCollection/tools/deepSeekCost/components/BalanceQuery.vue:205-209`（直接读 `aiApiKeys.deepseek`）

这意味着：**改超级面板的供应商 / 密钥，会同时影响所有 AI 功能**。优化时必须把「AI 信息生成」当成「共享配置的一个消费者」，而不是独占配置的主人。

### 2.3 AI 信息生成执行链路（真正的生成链）

#### 2.3.1 触发

- Dock 内选择目标文档：`BottomInputArea.vue:18` → `selectTargetDoc` → `useDocumentTarget.selectTargetDocument()`。
- 选择当前块：`BottomInputArea.vue:28` → `selectTargetBlock`。
- 6 个快捷动作：`BottomInputArea.vue:94` emit `aiEdit(action)` → `index.vue:266-292`。
- 自定义编辑：`BottomInputArea.vue:168,179`（Ctrl+Enter / 按钮）→ `index.vue:293-343`。
- 停止：`BottomInputArea.vue:189` → `handleStop()`。
- 应用 / 插入子文档 / 撤回 / 复制：`ResultActionsBar` → `useEditOperations`。

#### 2.3.2 上下文来源

- 文档：`useDocumentTarget.ts:33-62` 用 `api.getBlockByID` + `api.exportMdContent` 拉整篇 Markdown，再 `removeFrontmatter`；`setTargetDocState` 同步写 `editTargetDoc / originalContent / generatedContent / displayedContent`（`:64-75`）。
- 当前文档识别：`useDocumentTarget.ts:85-116`，优先 `.layout__wnd--active .protyle .protyle-background[data-node-id]`，回退 `getCurrentBlockId()` + `getDocIdByBlockId`。
- 当前块：`useDocumentTarget.ts:122-150`，`getCurrentBlockId()` + `api.getBlockMarkdown` + `api.getBlockByID`。
- 多轮上下文：`useGeneration.ts:87` `MAX_CONVERSATION_TURNS = 20`；`buildConversationContext`（`:269-276`）把历史压成一段纯文本；`addConversationTurns` 对用户输入截 500 字、对助手输出截 300 字（`:278-293`）。
- 联搜索词：`index.vue:257-266` 优先用文档标题 + 可选指令，避免固定指令模板占满搜索词。

#### 2.3.3 提示词组装

- 系统提示词：
  - `src/features/aiContentGenerator/types/index.ts:86-95`：`DEFAULT_SYSTEM_PROMPTS.polish / editByInstruction / fixByReview / fixIssue`。
  - 快捷动作统一复用 `polish`，具体动作由 userInput 承载（`index.vue:275-279` 注释）。
  - 技能内容可替换系统提示词：`index.vue:305-335`；`buildSkillSystemPrompt` 在 `utils.ts`。
- 用户提示词：
  - 6 个动作：`ACTION_META[action].prompt` + `\n\n` + `editTargetDoc.content`（`index.vue:282-289`）。
  - 动作模板：`types/index.ts:46-83`，统一以 `MD_OUTPUT_SUFFIX = "保持Markdown格式，直接输出"` 收尾（`:38`）。
  - 自定义编辑：`index.vue:311-335`，有文档时拼「编辑指令 + 原文档」；无文档但选技能时直接把技能内容当 system prompt、输入当 user。
- 最终拼接：`AIContentGenerator.buildFullPrompt`（`modules/AIContentGenerator.ts:311-318`）：
  - 有 context：`context + "\n\n---\n\n用户要求:\n" + userInput`；
  - 无 context：直接 `userInput`。
- 版本化：没有模板 ID / 版本号；提示词就是代码常量 + 技能文件内容。技能有 `filePath` 稳定标识（README 说明），但生成请求本身不带版本元数据。

#### 2.3.4 API 层

- 入口：`AIContentGenerator.generateContent`（`modules/AIContentGenerator.ts:271-303`）。
- 配置：`getApiConfig()` → `getApiConfigFromPlugin(this.plugin)`（`:197-198`）。
- 模型覆盖：如果 `options.model` 非空，覆盖 `apiConfig.model`（`:278-283`）。`options.model` 来自 Dock 本地 `ai-content-generator-settings` 的 `selectedModel/customModel`（`index.vue:133-142,354-364,388-396`）。
- 调用：`runOnce` → `callAISmart`（`:239-269`）；`callAISmart` 有 `onChunk` 时走 `callAIStream`，否则 `callAI`（`src/utils/aiApi.ts:705-718`）。
- 底层：`fetch` 直连第三方 API（`aiApi.ts:421-440`），SSE 解析 `parseSSEStream`（`:318-...`），供应商 URL/请求体在 `API_PROVIDERS` / `buildRequestBody`（`:45` / `:185`）。
- 供应商 / 模型 / 密钥解析：`getApiConfigFromPlugin`（`:723-758`）：
  - provider 默认 `tongyi`，旧 `openai/zhipu` 降级为 `tongyi`；
  - model 默认 `qwen-plus`；`custom` provider 直接用 `aiCustomModel`；内置 provider 选 `custom` 模型时用 `aiCustomModel`；
  - apiKey：`aiApiKeys[provider] || aiApiKey`；
  - customEndpoint：`aiCustomEndpoint`；
  - enableThinking：`aiEnableThinking ?? false`；
  - searchConfig：固定 DeepSeek Search，复用 `aiApiKeys.deepseek`。

#### 2.3.5 流式、取消、超时

- 流式：`callAIStream`（`aiApi.ts:648-700`）→ `parseSSEStream`（`:318-...`）→ `onChunk` / `onReasoningChunk`。
- 取消：`useGeneration.startGeneration` 创建 `AbortController`（`:186-208`）；`handleStop` abort + 使旧批次失效（`:410-418`）；`executeGeneration` 用 `activeRunId` 阻止旧回调污染新批次（`:358-405`）。
- 超时：非流式 `AI_REQUEST_TIMEOUT_MS = 60_000`（`aiApi.ts:36`）；流式空闲 `AI_STREAM_IDLE_TIMEOUT_MS = 30_000`（`:38`）；`callAIStream` 用 `createTimeoutSignal`（`:675`）。
- 错误：`handleGenerationError` 区分 `AbortError`；其余写入 `errorMessage`（`useGeneration.ts:225-239`）。

#### 2.3.6 结果去向

- 流式内容先写 `generatedContent`，RAF 节流写 `displayedContent`（`useGeneration.ts:241-265`）。
- UI：预览 / 对比 / 审查三视图（`MainContentArea`）。
- 应用：`useEditOperations.applyEdit`（`:146-240`）→ `api.updateBlock("markdown", ..., docId)`；文档被拆成多块时有回滚/插入逻辑。
- 插入子文档：`useEditOperations.insertSubDocument`（`:294-...`）。
- 撤回：`undoEdit` 恢复 `originalContent`。
- 审核：`AIContentGenerator.reviewContent`（`modules/AIContentGenerator.ts:323-...`），DeepSeek 时强制 `DEEPSEEK_V4_PRO`（`:389-395`），使用 `callAI` 非流式 + `responseFormat: { type: "json_object" }`。

#### 2.3.7 错误、重试、限流

- 截断重试：仅当「有思考但无正文」时，把 `maxTokens` 翻倍重试一次，上限 `RETRY_MAX_TOKENS_CAP`（`modules/AIContentGenerator.ts:289-303`）。
- 审核 JSON 解析失败：返回 `ReviewResult.error`，不抛到 UI 外层（`:323-...` 的 `buildReviewError`）。
- 没有通用重试：对 429 / 5xx / 网络抖动没有退避重试。
- 没有速率限制 / 并发控制：Dock 侧有 `isGenerating` 防重入（`useGeneration.ts:359-361`），但没有全局请求队列。
- 没有 `Retry-After` 处理；没有请求去重。

### 2.4 超级面板里的联网搜索测试

- `AiSearchSettings.vue:51-84`：点击「测试联网搜索」→ `searchWeb(query, { searchProvider: "deepseek", deepseekApiKey })`。
- `src/utils/webSearch.ts:101` 是直连 DeepSeek Search 的实现；不是思源内核的 `/api/ai/*`。
- 该测试没有 AbortController / 超时（旧审查 P3-10 已指出），组件销毁后 in-flight 请求只写已脱离的 ref。
- 这说明超级面板并非完全「零 AI 请求」：它有一个搜索测试请求，但不参与内容生成。

### 2.5 超级面板串联的其他 AI 入口

超级面板通过「功能开关 + 全局 AI 配置」间接串联了以下 AI 入口：

| 入口 | 与超级面板的关系 | 证据 |
|------|------------------|------|
| AI 信息生成 | 卡片开关 `enableAIContentGenerator`；配置读全局 AI 设置 | `config.ts:73-76`、`superPanel/index.vue:203-210`、`aiContentGenerator/index.vue:446-447` |
| 灵感生成器 | 卡片有 `openIdeaGenerator` action；读全局 AI 配置 | `config.ts:349-358`、`superPanel/types/index.ts:92`、`useIdeaGenerator.ts:80` |
| 图片生成 | 卡片开关；读全局 AI 配置 | `config.ts:276-280`、`CoverTab.vue:258,277` |
| Git 推送 | 卡片开关；提交信息生成读全局 AI 配置 | `config.ts:286-290`、`CommitMsgGenerator.ts:60` |
| 浮动工具栏 | 卡片开关；翻译 / 发音读全局 AI 配置 | `config.ts:110-115`、`translate.ts:142`、`PronunciationDialog.vue:475` |
| 工具合集 / 单词查询 | 卡片开关；单词查询 / 翻译读全局 AI 配置 | `config.ts` toolCollection 条目、`useWordQuery.ts:183`、`TranslatePanel.vue:367` |
| 速记 | 卡片开关；AI 润色读全局 AI 配置 | `quickNote` 条目、`useAiPolish.ts:58` |
| 技能学习 | 卡片开关；技能弹窗读全局 AI 配置 | `skillLearning` 条目、`SkillDialog.vue:215` |
| 通用设置 / 单词解释 | 卡片开关；`WordExplainer` 读全局 AI 配置 | `generalSettings` 条目、`WordExplainer.ts:79` |
| DeepSeek 余额 | 不在超级面板卡片中；直接读 `aiApiKeys.deepseek` | `BalanceQuery.vue:205-209` |

**注意**：除 `ideaGenerator` 外，上述 AI 功能卡片大多没有 `actions`，所以超级面板只能开关，不能直接打开它们的 UI。这是「统一入口」的产品缺口，不是 AI 配置本身的缺口。

### 2.6 与社区第三方「超级面板」的重名 / 互调核查

- 本插件 `plugin.json` 的 `name` 是 `siyuan-plugin-vite-vue-sn`，`displayName.zh_CN` 是「SN思源插件合集」，不是「超级面板」；`superPanel` 只是内部功能 ID。
- 全仓库检索 `superPanel` / `super-panel` / `超级面板`，未发现第二个同名功能 ID 或外部插件调用。
- 公开检索到的「超级面板」文章（如腾讯云 / CSDN 的《思源笔记个人使用插件合集（开源）》）描述的是本插件合集里的控制中心，不是另一个独立插件。
- 另有一个「思源小驴 · 全局面板」的 Quicker 动作，名称和形态不同，未发现互相调用。
- 结论：**未发现与本项目 `superPanel` 重名或互相调用的社区第三方插件**。但集市检索不是穷尽的，若后续要发布到集市，建议再做一次名称/ID 冲突检查。

### 2.7 上一轮报告漏掉的内容

上一轮报告把重点放在 `aiContentGenerator` Dock 的执行链，以下内容没有覆盖或权重不足：

1. **超级面板是全局 AI 配置的唯一写入点**：供应商、模型、密钥、端点、思考模式、档案都在这里写；旧报告把它当成普通功能面板。
2. **AI 信息生成卡片没有打开动作**：旧报告默认「卡片可进入生成」，实际只有开关。
3. **开关与注册时机脱节**：`handleToggleFeature` 只写设置，不动态注册/卸载 Dock，切换后可能需要重启。
4. **配置档案（aiProfiles）链路**：保存 / 应用 / 删除、同名覆盖、密钥加密，旧报告未展开。
5. **联网搜索测试是超级面板唯一的 AI 网络请求**：走 `searchWeb` 直连 DeepSeek，不是内核。
6. **全局配置影响 13+ 个 AI 调用点**：改 provider/key 不是「AI 信息生成」一个功能的事。
7. **官方 v3.8.12 的 `conf.AI.Editing` 比旧报告假设的更完整**：有 `modelId / reasoningEffort / maxHistoryMessages / temperature / maxCompletionTokens`，但仍是全局的，不是每请求参数。
8. **官方编辑器 chat 的系统提示词是硬编码的**：旧报告没有指出这一点，导致「把 systemPrompt 传给内核」的设想不可行。

---

## 3. 与官方能力对照表

> 官方源码路径均以 v3.8.12 为基线。行号来自 raw 文件静态阅读。

| 官方能力 | 官方实现 | 本插件现状 | 可复用结论 / 不兼容点 |
|----------|----------|------------|----------------------|
| `conf.AI` 配置 | `kernel/conf/ai.go:26-33`：`Providers / Editing / Web / Agent / Embedding / Rerank / Decision / ImageGeneration` | `plugin-settings` 的 `aiApiProvider / aiModel / aiCustomModel / aiApiKeys / aiCustomEndpoint / aiEnableThinking / aiProfiles` | 可作为**可选配置源**读取，但不能直接替换插件配置：插件有 5 个自定义供应商、配置档案、按供应商 KeyMap；官方是 provider+model 注册表 |
| 编辑模型 / 推理强度 | `Editing{modelId, reasoningEffort, maxHistoryMessages, temperature, maxCompletionTokens}`（`kernel/conf/ai.go:111-117`）；默认 `7 / 1.0 / 0`（`:417-423`） | 全局 `aiModel` + Dock 本地 `model` 覆盖；`aiEnableThinking` + `reasoningEffort` | 可映射 `provider+model → modelId`、`thinking → reasoningEffort`；但官方模型 ID 与插件模型名不同，需要读取 `conf.ai.providers[].models[]` 做映射 |
| `/api/ai/editor/chat` SSE | `kernel/api/router.go:164`；`kernel/api/ai.go:97-170`；事件 `start / reasoning / content / truncated / done / error` | 未使用；全部走 `aiApi.ts` 直连第三方 | **可作为可选第二后端**，适合「整篇文档编辑」；不适合审核 JSON / DeepSeek RAG / 需要每请求参数的场景 |
| 固定 system prompt | `kernel/model/ai.go:103-110` 的 `aiEditorSystemPrompt`；`buildAIEditorMessages` 永远把它放第一条（`:116-131`） | 自定义 `DEFAULT_SYSTEM_PROMPTS` + 技能内容 | **硬不兼容**：内核不允许替换 system prompt。技能/自定义提示词必须并入 `input` 前缀，或保存为官方 action 通过 `action` 传入 |
| 多轮 history | `AIEditorChatRequest.history`（`kernel/apicontract/ai.go:14-22`）；`AIEditorMessage{role, content}`（`:91-94`）；按 `MaxHistoryMessages` 截断 | `conversationHistory` 扁平文本，20 轮，用户 500 字 / 助手 300 字截断（`useGeneration.ts:87,268-293`） | 官方是真正的 role/content 多轮，可替代扁平文本；但默认只保留 7 条，和插件 20 轮不同，需要显式配置或接受行为变化 |
| 块 / 文档 ID 上下文 | `ids []string`；`input` 为空且 `ids` 非空时内核 `getBlocksContent(ids)`（`kernel/model/ai.go:188-190` 附近） | 客户端拉整篇 Markdown 塞进 prompt（`useDocumentTarget.ts:33-62`） | 可用 `ids` 减少客户端拼装和 payload；但内核只取块内容，不包含插件自己的 frontmatter 清理 / 标题策略，需要对齐 |
| 动作模板 | `BuildAIEditorPrompt(input, action)`：含 `{{input}}` 则替换，否则 `action + ":\n\n" + input`（`kernel/model/ai.go:92-101`） | 6 个 `ACTION_META` 常量（`types/index.ts:46-83`） | 可把 6 个动作保存为官方 action（`/api/ai/editor/saveAction`），但 action 存在全局 `data/storage/ai/editor/actions.json`，会污染用户所有 AI 编辑器；建议加命名前缀或继续走 input |
| 动作管理 | `/api/ai/editor/lsActions / saveAction / removeAction`（`kernel/api/router.go:165-167`；`kernel/model/ai_editor.go`） | 无；提示词写死在代码 | 可作为 P2：让用户可视化维护动作；需处理全局命名空间和迁移 |
| 模型列表 | `/api/ai/listModels`（`kernel/api/ai.go:301-342`）返回 `models / contextLengths / displayNames` | 静态 `PROVIDER_MODELS`（`src/config/aiModels.ts:21+`），含 `claude-haiku-5-5`、`gpt-5.6-luna` 等可疑条目 | 可用官方列表替代/校验静态清单；需要 provider ID 或 `providerConfig` 映射，且部分兼容端点不支持 `/v1/models` |
| 模型测试 | `/api/ai/testModel`（`kernel/api/ai.go:232-298`）返回 `available / matched / msg` | 只有「测试联网搜索」（`AiSearchSettings.vue:51-84`），没有模型连通性测试 | 可在设置面板加「测试模型」；注意 testModel 会发一次极简生成请求，可能消耗 token |
| 密钥 / 变量 | `plugin.getSecret(name)` / `plugin.getVariable(name)`（`app/src/plugin/index.ts:656-672`） | 插件自己的 AES-GCM `enc:` 存储（`settings.ts:313-365`） | 可作为 P2 迁移到思源「密钥和变量」；但 `getSecret` 只读、需要用户在思源设置里先建密钥，不能静默迁移 |
| 联网搜索 | `conf.AI.Web`（`kernel/conf/ai.go:35-56`）：`searchProvider / fetchProvider / apiKey / exaApiKey / timeout` | 固定 DeepSeek Search，复用 `aiApiKeys.deepseek`（`aiApi.ts:744-748`） | **编辑器 chat 不使用 Web 配置**（`NewAIEditorChatStream` 没有 web 参数）；DeepSeek RAG 必须保留直连 |
| JSON 输出 / 审核 | 编辑器 chat 没有 `responseFormat`；`AIEditorChatOptions` 只有 `ModelID / ReasoningEffort` | 审核用 `callAI` + `responseFormat: { type: "json_object" }`（`AIContentGenerator.ts:395`） | **硬不兼容**：审核 JSON 必须继续直连，不能切内核编辑器 chat |
| 每请求 temperature / maxTokens | 无；只有全局 `Editing.Temperature / MaxCompletionTokens`（`kernel/model/ai.go:205-212`） | 每请求可传 `temperature / maxTokens`（`useGeneration.ts:318-320`；`aiApi.ts:449-460`） | **硬不兼容**：需要每请求参数的场景（审核、创意发散、不同动作）不能完全切内核 |
| 超时 / 取消 | provider `RequestTimeout`；流空闲 120s（`kernel/model/ai.go:242`）；请求上下文取消 | 请求 60s / 流空闲 30s；`AbortController` 取消 | 官方超时更长；可把插件超时改为可配置，或在内核后端下使用官方超时 |
| SSE 帧格式 | `writeSSEEvent` 的具体 `data:` / `event:` 帧未在本轮核实 | 自研 `parseSSEStream` 按 `data:` 行解析 | **待验证**：若接内核 SSE，需要单独适配帧格式；事件名和 payload 已核实 |
| 插件事件 | 官方插件事件（`loaded-protyle-dynamic` / `switch-protyle` / `click-editorcontent` / `open-menu-content` 等） | 手动选文档 / 块；`useDocumentTarget` 用 DOM 查询 + API | 可作为 P2：自动跟随当前文档/块，减少手动选择；需要防抖和生命周期清理 |
| Agent / 记忆 | `conf.AI.Agent`、`BuildAIMemoryContext`（`kernel/model/ai.go:196-200`） | 无 | 可选 P2；编辑器 chat 会注入 memory context，但插件没有对应 UI/配置 |

### 3.1 关键不兼容点（必须写进实施约束）

1. **内核固定 system prompt**：不能把插件的技能 / 自定义 system prompt 原样传给 `/api/ai/editor/chat`；只能拼进 `input` 或转成 `action`。
2. **内核没有每请求 `temperature / maxTokens / responseFormat / webSearch`**：审核 JSON、DeepSeek RAG、需要强参数的生成必须保留直连后端。
3. **内核 action 是全局的**：`data/storage/ai/editor/actions.json` 不属于插件，保存插件动作会影响用户在思源原生 AI 里的动作列表。
4. **内核模型 ID 与插件模型名不同**：插件是 `qwen-plus` / `deepseek-v4-pro` 这类名称；官方是 provider 下的 model `id`。需要读取 `conf.ai.providers[].models[]` 做映射，映射失败要回退直连。
5. **内核需要先配置官方 AI Provider**：`aiProviderAdmission` 会检查 `Conf.AI.HasAnyProvider()`；用户只在插件里填了 Key、没在思源设置里配 AI，内核后端不可用。
6. **官方 `getConf` 的密钥可见性待验证**：`GetMaskedConf`（`kernel/model/conf.go:1189-1212`）只清 `userData / MCPOAuth / CookieKey / AccessAuthCode`，没有清 AI provider key；但 `getConf` 前面的 `visibleConf` 是否额外 `HideConfSecret` 尚未核实。

---

## 4. 优化改造点（P0 / P1 / P2）

> 说明：以下「改动量」按文件数和逻辑复杂度估算；「风险」包含行为变化、兼容性、用户配置迁移。所有条目都只描述方案，不在本轮实施。

### P0-1 明确「AI 信息生成」卡片语义，补一个真正的打开入口

- **现状**：`src/features/config.ts:73-76` 的 `aiContentGenerator` 没有 `actions`；`FeatureCard.vue:19-35` 只在有 actions 时渲染按钮；卡片根元素没有点击事件。用户点卡片只能开关，不能打开生成面板。
- **建议**：
  1. 在 `FEATURE_CONFIG.aiContentGenerator` 增加 action，例如 `openAIContentGenerator`，标签「打开」；
  2. 在 `SuperPanelManager.ACTION_EVENT_MAP`（`superPanel/types/index.ts:80-93`）登记该 action，派发 `openAIContentGenerator` 事件；
  3. 在 `App.vue` 监听该事件，调用 AI 生成器的打开方法；
  4. 若 Dock 没有可编程 `toggle()`，给 `AIContentGenerator` 增加 `open()` / `toggle()`：保存 `createVueDockApp` 返回的 handle，或通过 `plugin.addDock` 的 `show` 状态 / Dock DOM 触发。当前 `AIContentGenerator.ts:210-237` 没有保存 handle，`createVueDockApp` 返回的 `DockAppHandle` 被丢弃。
  5. 如果短期无法可靠打开 Dock，至少把卡片 action 改为「已启用，请从右侧 Dock 打开」的提示，避免用户误以为卡片可进入。
- **文件 / 函数**：`src/features/config.ts`、`src/features/superPanel/types/index.ts`（`ACTION_EVENT_MAP`）、`src/App.vue`、`src/features/aiContentGenerator/index.ts`、`modules/AIContentGenerator.ts`、`src/utils/vueAppHelper.ts`。
- **改动量**：中（4-5 个文件；需要确认 Dock 打开 API）。
- **风险**：Dock 的编程式打开依赖思源内部行为；如果通过 DOM 点击，升级可能失效。建议优先使用官方 `addDock` / 现有 Dock 模型能力，避免 DOM hack。

### P0-2 让开关与注册时机一致（或明确提示重启）

- **现状**：`handleToggleFeature` 只写 `plugin-settings`（`superPanel/types/index.ts:297-302`）；`registerFeatures()` 只在 `onload` 执行（`src/index.ts:279`）。运行中切换 `enableAIContentGenerator` 不会动态注册/移除 Dock。
- **建议**：
  - 方案 A（推荐，低风险）：在 AI 卡片开关旁或保存 toast 中明确「重启后生效」，并在设置面板标注；避免用户以为开关立即生效。
  - 方案 B（中风险）：为 `aiContentGenerator` 实现 `enable/disable` 动态注册；需要 `AIContentGenerator` 自挂载、`destroy()`、`DESTROYABLE_KEYS` 登记，并处理 Dock 已打开时的卸载。
  - 方案 C：只对 AI 信息生成做动态，不动其他功能，减少影响面。
- **文件 / 函数**：`src/features/superPanel/types/index.ts:297-302`、`src/index.ts:262-310`、`src/features/aiContentGenerator/index.ts`、`modules/AIContentGenerator.ts`。
- **改动量**：A 低（文案 + i18n）；B/C 中高。
- **风险**：动态注册可能造成 Dock 生命周期、Vue app 卸载、事件监听重复；需要严格走 `DESTROYABLE_KEYS` + `destroy()` 模式。

### P0-3 在设置面板显示「当前生效配置」，消除全局 vs 本地模型歧义

- **现状**：
  - 超级面板设置的是全局 `aiApiProvider / aiModel`；
  - AI Dock 本地 `ai-content-generator-settings` 还有 `selectedModel / customModel`，并在生成时覆盖全局 model（`AIContentGenerator.ts:278-283`）；
  - 用户在超级面板改了模型，Dock 可能仍用本地模型；反之亦然。
- **建议**：
  - 在 AI 设置面板显示「全局默认模型」；在 Dock 模型下拉旁显示「本次使用：xxx（来自 Dock 设置 / 全局设置）」；
  - 生成前把最终 `provider / model / endpoint` 写到状态栏提示或生成摘要里，便于排查；
  - 明确优先级：Dock 本地非空 > 全局；Dock 本地为空 = 跟随全局。
- **文件 / 函数**：`src/features/superPanel/components/AiModelSettings.vue`、`src/features/aiContentGenerator/components/BottomInputArea.vue`、`src/features/aiContentGenerator/index.vue:133-142`、`src/utils/aiApi.ts:723-758`。
- **改动量**：低（展示 + 文案）。
- **风险**：低；主要是 i18n 新增键和布局空间。

### P1-1 统一配置读取：增加 `AiConfigSource` 适配层，保留插件配置为真源

- **现状**：所有 AI 功能直接 `getApiConfigFromPlugin(plugin)`，读 `plugin.settings` 的扁平字段；超级面板是唯一写入点；官方 `conf.AI` 完全没被使用。
- **建议**：
  1. 新增 `src/utils/aiConfigSource.ts`（或 `aiApi` 内部适配器），暴露 `resolveAiConfig(plugin, { purpose })`；
  2. 默认后端 = 现有 `plugin-settings`；可选后端 = 官方 `conf.AI`（只读）；
  3. 统一输出 `{ provider, model, apiKey, endpoint, thinking, reasoningEffort, source }`，消费方不直接读字段；
  4. 保留 `getApiConfigFromPlugin` 作为兼容壳，内部转调新适配层，避免 13+ 调用点一次性改动。
- **文件 / 函数**：`src/utils/aiApi.ts:723-758`、新增 `aiConfigSource.ts`、`src/features/superPanel/types/index.ts`、各 AI 调用点（渐进迁移）。
- **改动量**：中（新增适配层 + 兼容壳；调用点可分批）。
- **风险**：中；配置优先级、旧字段迁移、`aiApiKey` 遗留回退要覆盖测试。不要把 `conf.AI` 设为默认，否则用户只在插件里配了 Key 时会突然不可用。

### P1-2 增加可选的内核 SSE 后端（只用于「整篇编辑」类生成）

- **现状**：`AIContentGenerator` 全部走 `callAISmart` 直连；没有 `/api/ai/editor/chat` 适配。
- **建议**：
  1. 新增 `src/utils/siyuanAiEditor.ts`：封装 `/api/ai/editor/chat` 的 SSE 解析、`taskID`、取消（AbortController）、错误映射；
  2. 在 `AIContentGenerator` 增加 `backend: "direct" | "kernel"` 选项（默认 direct）；
  3. kernel 后端只用于「文档编辑 / 快捷动作 / 自定义编辑」这类**纯文本输出**；审核 JSON、DeepSeek RAG 强制 direct；
  4. 请求映射：
     - `input` = 当前 `userInput`（动作 prompt + 文档内容，或自定义模板）；
     - `action` = 空，或把动作模板保存为官方 action；
     - `history` = 当前 `conversationHistory` 映射成 `{role, content}`；
     - `modelId` = 从 `conf.AI` 读取并映射；映射失败回退 direct；
     - `reasoningEffort` = `low/high/max` → 官方 `low/medium/high/xhigh/max`（需要映射表，`max` 是否直传待验证）。
  5. 错误：`AI editing model unavailable` / `no AI provider configured` / `invalid reasoning effort` 要转成用户可读提示，并自动回退 direct（或提示用户配置官方 AI）。
- **文件 / 函数**：新增 `src/utils/siyuanAiEditor.ts`；`src/features/aiContentGenerator/modules/AIContentGenerator.ts:271-303`；`src/utils/aiApi.ts`（直连保留）；`src/features/aiContentGenerator/types/storage.ts`（新增 backend 字段需迁移默认值）。
- **改动量**：高（新协议、SSE、模型映射、回退、测试）。
- **风险**：高；内核固定 system prompt、无每请求参数、需要官方 Provider 配置；必须默认关闭/可选，不能替换直连。

### P1-3 用官方 `listModels / testModel` 替代或校验静态模型清单

- **现状**：`src/config/aiModels.ts` 是静态清单；`superPanel` 与 Dock 共用。清单中存在 `claude-haiku-5-5`、`gpt-5.6-luna` 等无法确认的条目，容易把错误模型名发给供应商。
- **建议**：
  1. 在 AI 设置面板增加「刷新模型列表」按钮；调用 `/api/ai/listModels`，优先使用 `providerConfig`（baseURL + protocol + apiKey）避免依赖官方 provider 配置；
  2. 结果缓存到内存（或登记一个 JSON 槽，带 TTL / 上限）；不要每次打开面板都请求；
  3. 保留静态清单作为 fallback（兼容不支持 `/v1/models` 的端点）；
  4. 增加「测试模型」按钮，调用 `/api/ai/testModel`，展示 `available / matched / msg`；注意会发一次极简生成请求。
- **文件 / 函数**：`src/features/superPanel/components/AiModelSelect.vue`、`AiSettingsPanel.vue`、`src/config/aiModels.ts`、新增 `src/utils/siyuanAiModels.ts`；如新增缓存槽，登记 `src/config/storage/jsonSlots.ts`。
- **改动量**：中。
- **风险**：中；官方 providerConfig 的字段/协议要核实；部分兼容端点不支持 listModels；testModel 可能消耗 token。

### P1-4 把多轮上下文改成官方 `history` 的 role/content（直连与内核共用）

- **现状**：`useGeneration.buildConversationContext` 把历史压成一段文本塞进 `context`；`buildFullPrompt` 再拼成「context + 用户要求」。这不是真正的多轮消息。
- **建议**：
  1. 把 `ConversationTurn` 保留为 `{role, content}`；
  2. 直连后端：在 `AiApiConfig` / `AiCallOptions` 增加 `messages` 或 `history`，`buildRequestBody` 支持把 history 转成 `messages`（system + history + user）；
  3. 内核后端：直接把 history 传给 `AIEditorChatRequest.history`；
  4. 截断策略统一：按字符 + 条数双上限，避免只按 500/300 截断导致语义丢失；
  5. 保持 `MAX_CONVERSATION_TURNS` 可配置，默认可继续 20，但内核默认 `MaxHistoryMessages` 是 7，需要在 UI 说明或发请求时截断。
- **文件 / 函数**：`src/features/aiContentGenerator/composables/useGeneration.ts:87,268-293,302-355`、`src/utils/aiApi.ts`（`buildRequestBody`）、`src/types/ai.ts`。
- **改动量**：中。
- **风险**：中；会影响直连请求体、token 预算、历史清理逻辑；需要单测覆盖。

### P1-5 用文档/块 ID 提供上下文，减少整篇 Markdown 客户端拼装

- **现状**：`useDocumentTarget` 拉整篇 Markdown，生成时全量塞进 prompt；长文档容易超上下文，且客户端与内核内容可能不一致。
- **建议**：
  - 直连后端保留现有全量内容（兼容）；
  - 内核后端优先传 `ids: [docId]` 或 `ids: [blockId]`，`input` 只放动作指令；由内核 `getBlocksContent(ids)` 取内容；
  - 需要在 UI 标明「内核模式只取块内容，不含 frontmatter / 自定义标题」；
  - 对超长文档增加 token 预算提示，避免内核截断。
- **文件 / 函数**：`src/features/aiContentGenerator/composables/useDocumentTarget.ts:33-62`、`modules/AIContentGenerator.ts`、新增 `siyuanAiEditor.ts`。
- **改动量**：中。
- **风险**：中；内核取块内容与插件 `removeFrontmatter` 行为不同；文档 ID / 块 ID 在编辑后可能变化，需要重新取。

### P1-6 统一超时、取消、错误与重试策略

- **现状**：直连 60s / 30s；内核空闲 120s / provider timeout；插件没有通用重试；审核错误只落在 UI。
- **建议**：
  1. 把超时放进配置（至少常量集中），直连和内核分别有默认值；
  2. 对 429 / 5xx / 网络错误做**有界重试**（例如 2 次、指数退避 + jitter），但不要对 4xx 鉴权错误重试；
  3. 尊重 `Retry-After`；
  4. 取消时统一 `AbortError` 语义，避免把用户停止当成失败；
  5. 增加请求 ID / 耗时 / 后端类型的日志（不带密钥）。
- **文件 / 函数**：`src/utils/aiApi.ts:36-38,421-440,648-700`、`src/features/aiContentGenerator/composables/useGeneration.ts:225-239,410-418`。
- **改动量**：中。
- **风险**：中；重试可能放大 token 消耗；需要上限和用户可见提示。

### P2-1 用官方密钥库（`plugin.getSecret` / `getVariable`）作为可选密钥源

- **现状**：插件用 AES-GCM `enc:` 存在 `plugin-settings`；`aiApiKeys` 和 `aiProfiles[].apiKey` 都加密；旧 `aiApiKey` 仍有回退。
- **建议**：
  - 增加「从思源密钥库读取」选项：用户在思源「设置 → 密钥和变量」建密钥后，插件按名称读取；
  - 不静默迁移；提供一次性迁移向导（用户确认后写入密钥库并删除插件内旧值）；
  - 保留插件加密存储作为默认，避免破坏现有用户配置。
- **文件 / 函数**：`src/config/settings.ts:313-365`、`src/utils/aiApi.ts:723-758`、`src/features/superPanel/components/ApiKeyInput.vue`。
- **改动量**：中。
- **风险**：中；`getSecret` 只读、仅本地管理员可用；密钥库名称冲突和迁移失败需要回滚。

### P2-2 官方 action 模板作为可选能力

- **现状**：6 个动作写死在 `ACTION_META`；用户不能自定义动作；审核 rubric 也写死。
- **建议**：
  - 提供「导出为思源 AI 动作」按钮，把动作保存到 `/api/ai/editor/saveAction`；
  - 名称加插件前缀（如 `SN: 润色`）避免和用户已有动作冲突；
  - 仅在 kernel 后端启用时显示；直连后端仍用本地 `ACTION_META`。
- **文件 / 函数**：`src/features/superPanel/components/AiSettingsPanel.vue`、新增 `src/utils/siyuanAiActions.ts`、`src/features/aiContentGenerator/types/index.ts`。
- **改动量**：中。
- **风险**：中；官方 action 是全局的，删除/重名会影响原生 AI；需要明确提示。

### P2-3 统一配置档案与官方 Provider 的关系

- **现状**：`aiProfiles` 是插件自己的命名快照；官方 `conf.AI.Providers` 是独立注册表。两者互不同步。
- **建议**：
  - 档案继续作为插件层「快速切换」；不自动写官方 `conf.AI`；
  - 如果未来支持官方 Provider，增加「从官方配置导入档案」和「应用档案到官方配置」两个显式动作；
  - 写入官方配置前必须用户确认，并做备份/回滚。
- **文件 / 函数**：`src/features/superPanel/components/AiSettingsPanel.vue:184-238`、`src/features/superPanel/types/index.ts:261-295`、`src/config/settings.ts:79-86`。
- **改动量**：中。
- **风险**：高；会改内核配置，影响思源原生 AI 和其他插件；必须显式、可回滚。

### P2-4 修复搜索测试与设置保存的并发/生命周期细节

- **现状**：
  - `AiSearchSettings.testSearch` 没有 AbortController / 超时，组件销毁后请求仍可能写 ref；
  - `_updatePluginSettings` 没有串行队列，防抖 flush 与档案操作可能并发，`plugin.updateSettings` 内部也没有串行化；
  - 切换供应商时 `flushSettingsSave` 立即写全量设置，若上一次 debounce 尚未完成，存在 last-writer-wins 风险。
- **建议**：
  - 搜索测试加 `AbortController` + 超时；组件卸载时 abort；
  - `SuperPanelManager` 增加 `writeQueue: Promise` 串行化 `_updatePluginSettings`；
  - `AiSettingsPanel` 的 flush 与 debounce 共用同一个队列；
  - 保存失败时保留本地状态并提示，不要静默丢失。
- **文件 / 函数**：`src/features/superPanel/components/AiSearchSettings.vue:51-84`、`src/features/superPanel/types/index.ts:218-243`、`src/features/superPanel/components/AiSettingsPanel.vue:135-161`。
- **改动量**：低-中。
- **风险**：低；主要是异步顺序和错误提示。

---

## 5. 旧结论勘误

> 上一轮报告针对 `src/features/aiContentGenerator/`，以下逐条对照。结论状态：成立 / 部分成立 / 不适用 / 作废。

| 旧结论 | 状态 | 说明 |
|--------|------|------|
| AI 信息生成执行链在 `aiContentGenerator`，使用 `callAI/callAISmart/callAIStream` 直连第三方 | **成立** | `modules/AIContentGenerator.ts:197-198,271-303`；`aiApi.ts:705-718` |
| 提示词由 `DEFAULT_SYSTEM_PROMPTS` + `ACTION_META` + 整篇文档内容拼成 | **成立** | `types/index.ts:38-95`；`index.vue:266-343`；`buildFullPrompt` `:311-318` |
| 有流式、取消、60s/30s 超时、截断重试 | **成立** | `aiApi.ts:36-38,648-700`；`useGeneration.ts:410-418`；`AIContentGenerator.ts:289-303` |
| 没有通用重试 / 限流 | **成立** | 只有截断重试；无 429/5xx 退避 |
| 审核 JSON 用 `responseFormat`，DeepSeek 强制 V4 Pro | **成立** | `AIContentGenerator.ts:389-395` |
| 多轮只是扁平文本，不是真正 role/content | **成立** | `useGeneration.ts:269-293` |
| 「AI 信息生成」是超级面板的主链路 | **部分成立** | 执行链是 Dock；超级面板是配置/开关中枢。两者是「配置 + 执行」两段式，不能把 Dock 当成超级面板内部实现 |
| 超级面板里的 AI 卡片可以打开生成面板 | **不成立** | `config.ts:73-76` 无 actions；`FeatureCard.vue:19-35` 无 actions 不渲染按钮；根元素无 click |
| 超级面板的 AI 设置只服务 `aiContentGenerator` | **不成立** | 13+ 个 AI 调用点都走 `getApiConfigFromPlugin`；见 §2.2.3 |
| 超级面板本身会生成 AI 内容 | **不成立** | `src/features/superPanel/` 内没有 `callAI/callAISmart/callAIStream/getApiConfigFromPlugin`；只有 `AiSearchSettings` 的 `searchWeb` 测试 |
| 上一轮 P0-1「配置源统一到官方 `conf.AI`」可直接做 | **作废 / 需降级** | 超级面板有配置档案、按供应商 KeyMap、5 个自定义供应商；直接替换会破坏现有配置。应做适配层，官方配置作为可选源 |
| 上一轮 P0-2「主生成链路切内核 SSE」可作为默认 | **作废 / 需降级** | 内核固定 system prompt、无每请求 `temperature/maxTokens/responseFormat/webSearch`；审核 JSON、DeepSeek RAG 必须直连。只能做可选后端 |
| 上一轮 P0-3「真实多轮」是超级面板的事 | **不适用 / 需重锚** | 多轮状态在 `aiContentGenerator` 的 `useGeneration`，不是超级面板；方案仍可做，但归属要写对 |
| 旧配置迁移 `aiApiKey` 一次性导入 | **成立但归属不同** | `getApiConfigFromPlugin` 仍有 `settings.aiApiKey` 回退（`:753`）；迁移应在配置适配层做，不应塞进超级面板初始化 |
| `docs/参考/ai-api-usage.md` 里的 `callAIChat` / bocha / jina | **与代码不符** | 当前代码是 `callAI / callAIStream / callAISmart`；联网搜索固定 DeepSeek Search；文档漂移应单独修 |
| 官方 `/api/ai/editor/chat` 可直接替代直连 | **不成立** | 路由存在（`kernel/api/router.go:164`），但固定 system prompt、无每请求参数、需要官方 Provider；只能可选 |

---

## 6. 待验证项

以下结论本轮没有做运行时验证，实施前必须逐项确认。

> 逐项可执行清单（含可直接粘贴到 F12 控制台的命令、判定标准与决策映射）见
> [completed/superPanel-ai-stage0-verification.md](./completed/superPanel-ai-stage0-verification.md)（2026-12-04 已执行并归档）。

1. **`/api/ai/editor/chat` 在当前思源 3.8.12 运行时可用性**
   - 源码路由存在（`kernel/api/router.go:164`）；未带鉴权实测。
   - 需要确认：插件 `fetch` 是否自动带 session/token；未配置官方 AI Provider 时返回什么错误；SSE 响应是否被插件环境正常读取。

2. **插件能否读取内核 AI 配置明文**
   - `kernel/model/conf.go:1189-1212` 的 `GetMaskedConf` 只清 `userData / MCPOAuth / CookieKey / AccessAuthCode`，没有清 AI provider key。
   - 但 `kernel/api/system.go:823-843` 的 `getConf` 先走 `visibleConf(c)`；`visibleConf` 是否对非管理员 / 发布模式调用 `HideConfSecret` 尚未核实。
   - 需要确认：`/api/system/getConf` 或 `window.siyuan.config.ai` 能否拿到 `providers[].apiKey` / `editing.modelId`；如果拿不到，P1-1/P1-2 的模型映射要改走用户手动配置。

3. **`minAppVersion 2.10.14` 与官方 AI API 引入版本**
   - `plugin.json` 当前 `minAppVersion: "2.10.14"`；实际运行 3.8.12。
   - `/api/ai/editor/chat`、`conf.AI.Editing` 是哪个版本引入的未核实。若低于 2.10.14 的用户安装，调用会 404；需要运行时版本门控。

4. **SSE 帧格式**
   - 事件名和 payload 已从 `kernel/api/ai.go:97-170` 核实（`start/reasoning/content/truncated/done` + error）。
   - `writeSSEEvent` 的具体 `event:` / `data:` 行格式未核实；接入前需要用真实请求抓一次流。

5. **官方 AI 配置写入接口**
   - 是否存在插件可用的 `/api/setting/setAI`、参数结构、是否要求管理员；本轮未核实。
   - 如果不建议写官方配置，P2-3 就只做「导入 / 应用」显式动作。

6. **官方 action 的全局作用域**
   - `kernel/model/ai_editor.go` 的 actions 存在 `data/storage/ai/editor/actions.json`，看起来是工作区级全局，不是插件级。
   - 需要确认：插件保存/删除 action 是否会影响思源原生 AI 编辑器；是否需要命名前缀。

7. **社区「超级面板」重名**
   - 本轮公开检索未发现独立同名插件；但集市检索不穷尽。发布前建议再查 `siyuan-note/bazaar` 的插件清单和插件 ID。

8. **`listModels` / `testModel` 对兼容端点的支持**
   - 官方 `listModels` 支持 `providerConfig`（`kernel/api/ai.go:305-342`），但部分 OpenAI 兼容端点不实现 `/v1/models`；需要 fallback 到静态清单。
   - `testModel` 会发一次极简生成请求，可能消耗 token；需要用户确认或限频。

---

## 7. 建议落地顺序与验收清单

### 7.1 落地顺序

**阶段 0：运行时核实（不改代码）**

1. 用当前 3.8.12 实例 + 已配置的官方 AI Provider，手工请求 `/api/ai/editor/chat`，确认 SSE 帧、错误码、取消行为。
2. 确认 `/api/system/getConf` / `window.siyuan.config.ai` 是否返回明文 key 和 `editing.modelId`。
3. 确认 `plugin.getSecret` 在当前桌面端可用，且能读到用户已建密钥。
4. 确认 `listModels` / `testModel` 对 `tongyi / deepseek / custom` 的实际返回。

**阶段 1：P0（低风险、用户可感知）**

1. P0-1 补「打开 AI 信息生成」action，或至少把卡片文案改成「启用后从右侧 Dock 打开」。
2. P0-2 明确开关生效时机；优先文案提示，暂不做动态注册。
3. P0-3 在设置面板 / Dock 显示「当前生效模型」。

**阶段 2：P1（配置适配 + 可选内核后端）**

1. P1-1 `AiConfigSource` 适配层 + 兼容壳。
2. P1-6 超时 / 取消 / 错误 / 有界重试统一。
3. P1-4 多轮 `history` 改造（直连先做，内核后做）。
4. P1-2 内核 SSE 可选后端（默认关闭，白名单场景）。
5. P1-3 模型列表 / 测试。
6. P1-5 文档/块 ID 上下文（仅内核后端）。

**阶段 3：P2（增强与治理）**

1. P2-1 官方密钥库可选源。
2. P2-2 官方 action 导出。
3. P2-3 档案与官方 Provider 的显式导入/应用。
4. P2-4 搜索测试与保存队列。

### 7.2 验收命令

按仓库规则，以下命令由用户本地执行；AI 不执行 `pnpm lint` / `pnpm vite build`。

```bash
pnpm typecheck        # 必须用 vue-tsc，不要用 npx tsc --noEmit
pnpm test             # 纯函数 / 行为断言
pnpm audit:storage    # 若新增/修改 JSON 槽、文件槽、localStorage 键
pnpm i18n:verify      # 若新增/修改 i18n 键
pnpm validate:icons   # 若新增图标
pnpm audit:encoding   # 若批量改文件（本方案不涉及）
pnpm lint             # 用户执行
pnpm build            # 用户执行
```

### 7.3 手工回归清单

**超级面板**

- 打开 AI 设置，切换 5 个供应商，确认模型默认值、Key 占位、端点显示正确。
- 输入 Key → 关闭 → 重开，确认 Key 仍在；切换供应商再切回，确认 Key 不丢。
- 保存档案 → 切换供应商 → 应用档案，确认整组字段回填并立即生效。
- 删除档案，确认列表和持久化同步。
- 测试联网搜索：成功、无结果、失败三条路径；关闭面板后不再写状态。
- 切换「AI信息生成」开关：确认当前行为（是否需要重启）与提示一致。

**AI 信息生成 Dock**

- 选择当前文档 / 当前块，确认内容加载、frontmatter 处理、标题显示。
- 6 个快捷动作各跑一次；自定义编辑（有文档 / 无文档 + 技能）各跑一次。
- 生成中停止，确认不写入历史、不触发审核、无残留 loading。
- 生成后应用、撤回、插入子文档、复制；确认文档内容与 diff 一致。
- 审核：开启自动审核、直接审查、自动修复、单问题修复；确认 JSON 解析失败时有错误态。
- 联网搜索：确认搜索状态、来源列表、失败降级不阻断生成。
- 思考模式：DeepSeek V4 系列开关、推理强度 low/high/max；确认截断重试只发生一次。

**若启用内核后端（P1-2）**

- 官方 AI Provider 未配置时：提示清晰，自动回退直连或禁用内核选项。
- 模型映射失败时：提示「无法映射到思源 AI 模型」，不发送错误 modelId。
- 生成 / 停止 / 历史 / 文档 ID 上下文 / 超时 / 错误码各跑一次。
- 审核 JSON 与 DeepSeek RAG 确认仍走直连。

### 7.4 文档维护说明

按 `docs/README.md` §五.5，新增 docs 文档应同步「活跃文档」索引。本轮受「唯一写操作是新增一个 Markdown」约束，**未修改 `docs/README.md`**；后续可单独提交补登，避免本轮越界。

---

## 8. P0 实施记录（2026-12-04）

> 本轮只落地 §4 的 P0-1 / P0-2 / P0-3（低风险、用户可感知项）。P1 / P2 未动，
> §6 的运行时验证项（内核 SSE、明文配置、SSE 帧格式等）仍未做，故 P1 不应在验证前开工。

### 8.1 P0-1 真正的「打开」入口

- `src/features/config.ts`：`aiContentGenerator` 增加 action `openAIContentGenerator`。
- `src/features/superPanel/types/index.ts`：`ACTION_EVENT_MAP` 登记该 action → `openAIContentGenerator` 事件。
- `src/App.vue`：中心调度监听该事件，转调 `plugin.__aiContentGenerator.open()`；实例不存在（功能未启用）时提示先启用。
- `src/features/aiContentGenerator/index.ts`：register 内自挂载 `__aiContentGenerator`（供 App.vue 与 `DESTROYABLE_KEYS` 使用）。
- `src/features/aiContentGenerator/modules/AIContentGenerator.ts`：新增 `open()` / `destroy()`，保存 `createVueDockApp` 返回的 `DockAppHandle`。
- `src/index.ts`：`DESTROYABLE_KEYS` 增加 `__aiContentGenerator`。

**打开方式（已按 3.8.12 前端产物核实）**：SiYuan 没有公开的「显示 Dock」API。`Plugin.addDock` 以
`this.name + options.type` 作为 Dock 模型键，并渲染为 `.dock__item[data-type="${plugin.name}${type}"]`；
内核在 `window` 的 click 监听中对 `closest(".dock__item")` 调用 `toggleModel(type)`。
因此 `open()` 复用与用户点击图标完全相同的路径：按上述 `data-type` 找到图标 → 未激活则 `item.click()`。
这是 DOM 依赖（内核升级需回归），但没有可用的公开 API 替代。

### 8.2 P0-2 开关与注册时机

采用方案 A（提示，不做动态注册）：`FeatureMeta` 新增 `toggleHintKey`，AI 卡片声明
`aiContentGeneratorToggleHint`，由 `FeatureCard` 渲染为描述下方的小字提示「切换后需重启思源生效」。
动态注册（方案 B/C）未做——需要 Dock 生命周期与 `DESTROYABLE_KEYS` 双向编排，风险高于本轮目标。

### 8.3 P0-3 当前生效模型

- Dock：`useGeneration` 新增 `effectiveModelInfo`（`{ model, source }`），
  `refreshProvider()` 同时解析全局模型；`BottomInputArea` 在选项行下方显示
  「本次使用：<模型> · Dock 设置 / 全局设置」。
- 超级面板：AI 设置「模型」页顶部显示「当前全局默认模型：<模型>」并说明
  「全局配置，所有 AI 功能共用；Dock 内的模型选择只覆盖该面板」。
- 解析规则与 `getApiConfigFromPlugin` 对齐（custom 供应商 / 自定义模型取 `aiCustomModel`），
  仅用于展示，请求链路不变。

### 8.4 本轮验证与未验证

已执行：`pnpm i18n:merge`、`pnpm i18n:verify`（5938 leaf keys 对齐）、`pnpm typecheck`（vue-tsc 通过）。

未执行（按仓库规则由用户执行）：`pnpm lint`、`pnpm build`。

未验证（需在运行中的思源里确认）：Dock 是否被 `item.click()` 正常打开；已打开时是否保持不关闭；
中文 / 英文界面下新增文案与换行是否正常；`aiModel` 与当前供应商不匹配时「本次使用」的展示是否符合预期。

---

## 9. P1-1 / P1-6 实施记录（2026-12-04）

### 9.1 P1-1 配置适配层

- 新增 `src/utils/aiConfigSource.ts`：`resolveAiConfig(plugin, { purpose })` 输出
  `{ provider, model, apiKey, customEndpoint, enableThinking, searchConfig, source, purpose }`。
- 模型回落规则 `resolveAiModelName` 迁入适配层；`aiApi.ts` 保留同名 re-export，
  存量导入路径不变。`getApiConfigFromPlugin` 退化为兼容壳（内部转调适配层），13+ 调用点零改动。
- `purpose: "review"` 在 DeepSeek 上强制 V4 Pro：原先写在 `reviewContent` 里的模型覆盖
  上移为配置策略，UI 层不再各写一份。
- **官方 `conf.AI` 未接入**：§6.2 的明文读取与模型 ID 映射未核实；`source` 当前恒为 `"plugin"`，
  待核实后再扩展联合类型，避免「只在插件里配了 Key」的用户因默认源切换而失效。

### 9.2 P1-6 超时 / 取消 / 有界重试

- 新增 `src/utils/aiRetry.ts`（纯策略 + 可注入执行器）：
  - 只重试 429 / 5xx / 网络层 `TypeError`；401/403/400 等 4xx、`AbortError`、`TimeoutError` 不重试。
  - 指数退避 800ms 起、封顶 8s、±20% 抖动；`Retry-After`（秒数或 HTTP-date）优先，
    并钳制到 30s 上限。
  - `runWithRetry` 在等待期间响应取消信号；`sleep` / `random` 可注入，便于单测。
- `aiApi.ts` 接入：
  - `postJson` 抛出带 `status` / `retryAfterMs` 的 `AiHttpError`。
  - 非流式：仅重试 HTTP 请求本身（`prepareRequest` 里的联网搜索只执行一次，不会重复搜索 / 重复回调）。
  - 流式：只有「本轮尚未收到任何 chunk / reasoning」时才允许重试；一旦有内容送达即禁止重试，
    避免重复输出。
  - 每次尝试独立建超时信号，超时与取消语义不变。
- UI：`AiCallOptions` / `GenerateOptions` 新增 `onRetry`；Dock 在重试等待期间显示
  「网络异常，正在重试（n/m）...」（`generationTipRetry`）。重试日志用 `console.warn`，
  只含次数 / 次数上限 / 等待毫秒，不含密钥与请求体。

### 9.3 验证

- 新增 `src/utils/aiRetry.spec.ts`（28 项）与 `src/utils/aiApi.model.spec.ts` 扩展（11 项）：
  覆盖状态码判定、Retry-After 解析与钳制、退避与抖动、取消传播、自定义 `shouldRetry`、
  review 用途模型强制、历史供应商降级、Key 回退。
- 已执行：`pnpm i18n:merge`、`pnpm i18n:verify`（5939 leaf keys 对齐）、`pnpm typecheck`、
  定向 `vitest`（aiApi/aiRetry/aiContentGenerator 63 项；扩至 utils/config/superPanel 共 190 项全过）。
- 未执行（按仓库规则由用户执行）：`pnpm lint`、`pnpm build`。
- 待运行时确认：429/5xx 真实重试是否按预期发生且不重复输出；`Retry-After` 头部是否被目标供应商返回；
  重试提示文案在长等待下的观感。

---

## 10. P1-4 实施记录（2026-12-04）

### 10.1 从两步串接改为真正的 messages

- `src/types/ai.ts`：新增 `AiChatMessage { role: "user" | "assistant", content }`；
  `AiCallOptions` / `GenerateOptions` 增加 `history`，删除只服务 aiContentGenerator 的 `GenerateOptions.context`。
- `src/features/aiContentGenerator/history.ts`（新增，纯函数）：
  - 默认上限：20 轮 / 单条 2000 字 / 历史总 16000 字。
  - 单条超限用 head+tail 采样（保留开头需求与结尾结论，中间省略），不再直接切尾。
  - 发送时从最新往回累计总预算，预算不足即丢弃更旧的整条消息；裁剪后若首条不是 `user`，
    丢弃无配对的前导 `assistant`。
- `aiApi.ts` 的 `prepareRequest`：`messages = [system, ...history, user]`；再次过滤空消息与非法角色、
  丢弃前导 assistant（对外部传入 history 的防御）。
- `AIContentGenerator`：删除 `buildFullPrompt` 的「扁平历史 + 用户要求」拼装，`userInput` 只承载本次请求；
  `runOnce` 把 `history` 透传给 `callAISmart`。
- `useGeneration`：`addConversationTurns` 改为按单条上限 head+tail 采样后入历史（替代 500/300 字切尾），
  发送时用 `buildChatHistory` 统一裁剪。副作用修复：搜索关键词提取不再被历史文本污染
  （旧实现把扁平历史拼进 prompt，`extractSearchQuery` 取前 128 字可能取到历史而不是本次需求）。

### 10.2 验证

- 新增 `src/features/aiContentGenerator/history.spec.ts`（11 项）：单条截断、轮数上限、总预算、
  前导 assistant 裁剪、脏数据过滤。
- 新增 `src/utils/aiApi.request.spec.ts`（6 项，mock fetch）：消息顺序 `system → history → user`、
  空消息/非法角色过滤、5xx 重试成功、401 不重试、**流式已有 chunk 后失败不重试**、无 chunk 时允许重试。
- 已执行：`pnpm typecheck`、定向 `vitest`（utils / aiContentGenerator / superPanel / config 共 207 项全过）。
- 未执行（按仓库规则由用户执行）：`pnpm lint`、`pnpm build`。
- 待运行时确认：多轮追问的上下文效果与 token 消耗；「应用编辑」后历史中的文档版本是否会造成误解
  （如有需要，后续可只保留最近一轮文档编辑的指令而不保留全文）。

---

## 11. P2-4 实施记录（2026-12-04）

### 11.1 搜索测试的取消与生命周期

`AiSearchSettings.vue`：

- 每次测试新建 `AbortController`，重复点击先中止上一次；`signal` 传给 `searchWeb`。
- 超时不需要在组件内重复实现：`searchWeb` 内部已有 15s 超时（`SEARCH_TIMEOUT_MS`）并区分
  `TimeoutError` / 用户取消的 `AbortError`。
- 组件卸载时 `abort()` 并置 `disposed`；成功/失败/`finally` 都先判断「已卸载或被新请求取代」，
  不再回写已脱离的 ref，也不会让旧请求清掉新请求的 loading 状态。

### 11.2 设置写入串行化

`SuperPanelManager`：

- 新增 `writeQueue` + `runExclusive()`：防抖 flush、切换供应商、应用档案的写入全部排队执行。
- `newSettings` 的合并移到排队之后（`{ ...plugin.settings, ...fields }` 在队首计算），
  避免并发调用都基于同一份旧设置计算、后完成者覆盖先完成者（last-writer-wins）。
- 队列中某个任务失败不会阻塞后续任务（`run.then(task, task)`）。
- `AiSettingsPanel` 的防抖与 flush 共用同一上抛通道，flush 会先清掉待执行的防抖定时器，无需第二套队列。
- 保存失败时管理器保留本地状态并弹错误提示；不会静默丢弃用户刚改的内容。

### 11.3 验证

- `pnpm typecheck` 通过；`superPanel` + `utils` 定向 vitest 共 160 项通过。
- 未执行（按仓库规则由用户执行）：`pnpm lint`、`pnpm build`。
- 待运行时确认：关闭 AI 设置面板时若搜索仍在进行，不应再弹出成功/失败结果；
  连续快速切换供应商与保存档案，最终落盘应为最后一次操作的结果（可对比 `plugin-settings` 内容）。

---

## 附录：关键证据索引

### 本地代码

- 超级面板入口 / 管理器：`src/features/superPanel/index.ts:8-14`、`src/features/superPanel/types/index.ts:98-362`
- 超级面板主视图：`src/features/superPanel/index.vue:5-81,152-210`
- AI 设置面板：`src/features/superPanel/components/AiSettingsPanel.vue:17-60,122-238`
- AI 模型设置：`src/features/superPanel/components/AiModelSettings.vue:5-99`
- 搜索测试：`src/features/superPanel/components/AiSearchSettings.vue:51-84`
- 供应商元数据：`src/features/superPanel/components/providers.ts:27-86`
- 功能配置：`src/features/config.ts:73-76,213-217`
- 全局设置字段 / 加密：`src/config/settings.ts:79-86,155-161,185-195,313-365`
- AI 调用统一入口：`src/utils/aiApi.ts:36-38,421-440,648-700,705-718,723-758`
- AI 生成模块：`src/features/aiContentGenerator/modules/AIContentGenerator.ts:197-198,210-237,271-303,311-318,323-395`
- 生成 composable：`src/features/aiContentGenerator/composables/useGeneration.ts:21-38,87,92-132,268-293,302-355,358-418`
- 文档/块目标：`src/features/aiContentGenerator/composables/useDocumentTarget.ts:33-62,85-116,122-150`
- 编辑操作：`src/features/aiContentGenerator/composables/useEditOperations.ts:146-294`
- 提示词常量：`src/features/aiContentGenerator/types/index.ts:38-95`
- 本地设置槽：`src/features/aiContentGenerator/types/storage.ts:9-43`
- 存储注册表：`src/config/storage/jsonSlots.ts:11,265-266`

### 官方源码（v3.8.12）

- AI 路由：`kernel/api/router.go:161-172`
- AI 编辑器 SSE：`kernel/api/ai.go:97-170`
- 模型列表：`kernel/api/ai.go:301-342`
- 模型测试：`kernel/api/ai.go:232-298`
- 请求契约：`kernel/apicontract/ai.go:14-22,91-100`
- 固定 system prompt / 消息组装：`kernel/model/ai.go:103-131`
- 编辑器 chat 实现：`kernel/model/ai.go:154-244`
- `conf.AI` / `Editing` / `Provider` / `Model`：`kernel/conf/ai.go:26-33,111-117,274-307,417-423`
- 配置脱敏：`kernel/model/conf.go:1189-1212`
- `getConf`：`kernel/api/system.go:823-843`
- 导出配置清空 AI key：`kernel/api/system.go:543-569`
- 插件 `getSecret / getVariable`：`app/src/plugin/index.ts:656-672`
