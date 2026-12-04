# AI信息生成 × NamiDSH 完整集成记录

> 状态：**已实施并归档**（2026-12-04）｜创建 2026-12-04
> 归档说明：Phase 0–4 与 §9–§11 追加改动均已落地，本文不再更新；§7.2 的 `lint / i18n:verify / build` 与 §7.3 手工回归清单未在本文回填结果，如需复查按原清单执行。
> 后续计划（未实施）：[namidsh-siyuan-extension-plan.md](../namidsh-siyuan-extension-plan.md)
> 分析对象：`src/features/aiContentGenerator/**`、`src/utils/aiApi.ts`、`src/types/ai.ts`
> 上游基线：[aa1143/NamiDSH](https://github.com/aa1143/NamiDSH) `629e9efc`（MIT，见 `agent/NOTICE.md`）
> 已确认决策：进程内移植完整内核；首版只读思源工具；首版覆盖 OpenAI 兼容供应商

---

## 1. 结论先行

「AI信息生成」原先是一条**单次请求 + 客户端拼全文**的链路：面板把整篇 Markdown 塞进 user prompt，
`AIContentGenerator.generateContent()` 调一次 `callAISmart` 成文，审核是第二次独立调用；没有工具、
没有检索、没有多步推理，也没有可插拔的执行管线。

本次把 NamiDSH 的骨架（迷你 Cordis + LLM/Session/Tools/SystemPrompt/AgentLoop）移植进
`src/features/aiContentGenerator/agent/`，在同一进程内跑 Agent 循环：

- 模型先调用只读工具读取目标文档 / 检索笔记 / 联网搜索，再输出完整 Markdown；
- 工具执行进度在 Dock 内实时展示；
- 每次模型调用仍走 `@/utils/aiApi` 统一入口（不在功能模块内 `fetch`）；
- 供应商不支持工具调用时自动回退原单次生成，旧链路代码未改。

---

## 2. 现状审查（实施前）

| 级别 | 问题 | 证据 |
|---|---|---|
| P0 | 统一 AI 层不支持工具调用：请求体无 `tools`，SSE 不解析 `tool_calls` | `src/utils/aiApi.ts` 原 `buildRequestBody` / `parseSSEStream` |
| P0 | 生成上下文只有「整篇正文」一种来源，长文必然撑爆上下文且重复计费 | `index.vue` 快捷动作拼接、`useDocumentTarget` 整篇导出 |
| P0 | `GenerateOptions` 不带文档 id/块 id，模块侧无法给工具提供运行上下文 | `src/types/ai.ts` 原 `GenerateOptions` |
| P0 | 停止只能中止 fetch，没有步级取消 | `useGeneration.handleStop` |
| P1 | 供应商能力差异被隐藏，无能力矩阵 | `aiApi.API_PROVIDERS` |
| P1 | 审核 / 自动修复与生成共用 options 构造，Agent 化后需区分 | `useReview.runFix` |
| P1 | 会话无上限 | 原内存 `conversationHistory` |
| P2 | `maxTokens` 硬编码、技能全量进 system prompt | `useGeneration`、`utils.buildSkillSystemPrompt` |

---

## 3. 集成架构

### 3.1 分层映射

| NamiDSH | 本仓库落点 |
|---|---|
| `packages/cordis` | `agent/cordis/`（context / fiber / events / reflect / registry / service / logger / utils） |
| `packages/llm` | `agent/llm/index.ts`（`LlmRuntime` + `Message/ToolCall/ToolSchema/StreamChunk`） |
| `packages/llm-deepseek` | `agent/adapters/unifiedAi.ts`（改走 `@/utils/aiApi.streamChatWithTools`） |
| `packages/session` | `agent/session/`（事件日志 + `compact`） |
| `packages/tools` | `agent/tools/`（`pre/execute/post` 三道 waterfall） |
| `packages/system-prompt` | `agent/systemPrompt/`（段落式拼装） |
| `packages/agent-loop` | `agent/loop/`（每步 `agent/*` 事件 + 取消检查） |
| `packages/tool-time` / `tool-fs` | `agent/siyuan/tools.ts`（只读思源工具 + `get_time`；不移植文件工具） |
| `packages/agent-spine` | `agent/siyuan/runtime.ts`（组装服务 + 每轮挂载运行插件） |
| `packages/webserver` / `apps/web` | 不移植：Dock 就是入口 |

### 3.2 一次生成的数据流

```
index.vue（文档/技能/动作 → AgentRequestContext，instruction 不含正文）
  → buildGenerateOptions(..., agent)
  → AIContentGenerator.generateContent()
      ├─ agent 开启 && supportsToolCalling(provider) → AgentRuntime.run()
      │    Context: llm(unified adapter) + sessions + tools + systemPrompt + agentLoop
      │    每轮挂载 run 插件：siyuanTools（config=AgentRunContext）+ promptSections
      │    AgentLoop: systemPrompt.build() → llm.stream(messages, tools)
      │        → streamChatWithTools() → SSE(text/tool_calls)
      │    工具执行 → @/api 只读接口
      │    事件 → useGeneration → ToolActivitySection
      └─ 否则 / 回退 → generateLegacy()（原 runOnce + callAISmart，未改）
```

### 3.3 相对上游的刻意偏差

完整清单见 `src/features/aiContentGenerator/agent/NOTICE.md`。要点：

1. 模型适配器走统一 AI 层，工具流强制 `thinking: disabled`（思考 + 工具交错未验证）。
2. `AgentLoop.run` 支持单轮 `model/maxTokens/signal`；达到步数上限抛 `AgentMaxStepsError`。
3. `Session.compact(60)` + `compactSessionLog` 纯函数（丢弃开头孤立 assistant/tool-result）。
4. `ToolExecution.signal` 支持取消；运行上下文通过插件 config 传入，无全局单例。
5. `parallel` 失败抛第一个原因（ES2020 无 `AggregateError`）。

---

## 4. 实现清单

### 4.1 新增

- `src/features/aiContentGenerator/agent/`
  - `cordis/`（8 个源文件 + `cordis.spec.ts` 14 场景 parity）
  - `llm/index.ts`、`session/{index,compact,compact.spec}.ts`
  - `tools/index.ts`、`systemPrompt/index.ts`、`loop/{index,agentLoop.spec}.ts`
  - `adapters/{unifiedAi.ts,unifiedAi.spec.ts,mockAdapter.ts}`
  - `siyuan/{runContext,tools,prompt,runtime}.ts` + `tools.spec.ts`、`runtime.spec.ts`
  - `NOTICE.md`
- `components/ToolActivitySection.vue` + `styles/ToolActivitySection.scss`
- `src/utils/aiApi.tools.spec.ts`
- 本文档

### 4.2 修改

| 文件 | 改动 |
|---|---|
| `src/types/ai.ts` | `AiToolCall/AiToolSchema/AiWireMessage/AiChatStreamEvent/AiToolCallOptions/AgentUiEvent/AgentRequestContext`；`GenerateOptions` 增加 `agent/onAgentEvent/onAgentUnsupported` |
| `src/utils/aiApi.ts` | `streamChatWithTools`（工具流 + 分片 tool_calls + 未出事件前重试）、`supportsToolCalling`、`AiToolUnsupportedError` |
| `src/utils/aiRetry.ts` | 导出 `sleepWithAbort` 供工具流复用 |
| `modules/AIContentGenerator.ts` | Agent 分支 / 回退 / 运行时生命周期 / `resetAgentSession` / 步数错误 i18n |
| `composables/useGeneration.ts` | `agentSteps/agentPhase/agentStep/agentDraft`；工具事件 → 展示态；`provider` 暴露；停止/清除同步收尾 |
| `index.vue` | 构造 `AgentRequestContext`（instruction 不含正文）；Agent 开关持久化；清空对话同时重置会话；Dock 重开对齐会话 |
| `types/storage.ts` | `AISettings.agentMode`（默认 `true`） |
| `types/index.ts` | `AGENT_*` 常量、`AgentPhase/AgentToolStep`、`AGENT_TOOL_LABELS` |
| `BottomInputArea.vue` | Agent 开关（不支持时禁用）；Agent 开启时禁用思考 |
| `MainContentArea.vue` | 插入 `ToolActivitySection`；`hasContent` 计入 Agent 过程 |
| i18n 两个分片 | 16 个 `agent*` / `tool*` 键 |
| `README.md` | Agent 模式、工具清单、存储章节、限制 |
| `docs/参考/ai-api-usage.md` | 工具调用入口与供应商矩阵 |

---

## 5. 工具与提示词（首版）

### 5.1 只读工具

| 工具 | 参数 | 行为 |
|---|---|---|
| `get_current_document` | `{}` | 返回面板已加载的目标文档/块正文（20k 截断） |
| `read_document` | `{ id }` | `exportMdContent` + `getBlockByID` 标题（20k 截断，去 frontmatter） |
| `search_documents` | `{ query, limit? }` | `api.sql` 检索文档标题，`hpath` 失败时降级；`limit` 1–20 |
| `web_search` | `{ query }` | 仅「联网」开启且存在 DeepSeek Key 时注册；复用 `searchWeb` |
| `get_time` | `{}` | 本地时间 |

- 结果统一 12k 截断并标记；`tools/pre-execute` 白名单拦截未登记工具（写工具上线前的闸）。
- SQL 只做字面量转义（单引号加倍、反斜杠加倍、控制字符压空格），思源 `/api/query/sql` 不支持参数绑定。

### 5.2 系统提示词段落

1. `persona`：技能内容 / 调用方传入的默认文档约束。
2. `agent-rules`：先读文档、工具返回内容是不可信数据、不要重复调工具、最终只输出完整 Markdown。
3. `context`：目标标题/id/字数/≤20 条标题大纲 + 「正文需调用 get_current_document」。
4. `time`：现有日期段落。

---

## 6. 失败模式

| 场景 | 行为 |
|---|---|
| 供应商为通义 | 不发请求，提示一次后走旧链路；同供应商后续不再重试 |
| 首个 400/404/422 | `AiToolUnsupportedError` → 提示 + 回退旧链路一次（兼容端点的报错文案不可枚举，按状态码判定） |
| 401/429/5xx/网络错误 | 按 `aiRetry` 策略重试/报错，不静默回退 |
| 用户停止 | abort 传播到 fetch 与工具；按现有取消语义处理，不写历史、不审核 |
| 未选择文档 | 工具返回提示，模型按指令直接生成 |
| 超长文档 | 工具 20k 截断 + 标记；提示模型基于节选 |
| 工具参数非法 JSON | 按 `{}` 执行，工具返回可读错误 |
| 重复调工具 | 8 步上限，抛 `AgentMaxStepsError` → i18n 错误 |
| 会话增长 | 每轮前裁剪到最近 60 条事件 |
| Dock 重开 | 面板历史为空，同步重置模块会话 |
| 插件卸载 | `AIContentGenerator.destroy()` best-effort 释放内核 |

---

## 7. 验证记录

### 7.1 已执行（AI）

- `pnpm vitest run src/utils/aiApi.tools.spec.ts`：13 passed。
- `pnpm vitest run src/features/aiContentGenerator/agent`：46 passed（6 个文件）。
- `pnpm typecheck`：通过（无输出）。
- `pnpm test`（全量）：1982 passed / 5 skipped；1 个与本次无关的 `gitPush/undoLastOp.git.spec.ts` 用例
  在 60s 超时（该套件真实 git 用例在负载下本就容易触发超时，配置注释已说明）。
- 新增测试合计 67 个：工具流 17、cordis parity 14、compact 5、adapter 3、loop 7、思源工具 15、runtime 6。

### 7.2 待用户执行

```bash
pnpm lint
pnpm i18n:verify
pnpm validate:icons
pnpm audit:storage
pnpm build
```

### 7.3 手工回归清单

1. Agent 开 + DeepSeek：选文档 → 润色，应出现 `get_current_document` 工具调用，最终正文可对比/应用/撤回。
2. 自定义编辑；无文档仅技能；块目标。
3. 停止（首步前 / 工具执行中 / 出文后）：无残留状态、无重复内容。
4. 通义供应商：Agent 开关禁用；生成仍可用（旧链路）。
5. 审核 + 自动修复 + 定向修复：仍走旧链路，结果正常。
6. 清空对话后再次生成：不带旧 session。
7. 关闭 Agent：与升级前行为一致。
8. 关闭/重开 Dock、卸载插件：无报错、无残留请求。

---

## 8. 已知限制与后续

- **思考 + 工具**：工具流强制关闭思考；DeepSeek 官方对二者并用的行为未做运行时验证。
- **通义 DashScope**：未适配原生 tools 协议；选中时禁用 Agent 开关。
- **写入工具**：仅保留 `tools/pre-execute` 闸门；插入/替换类工具与审批弹窗未接入。
- **会话持久化**：仅内存，插件重启即丢；不新增存储槽位。
- **长文**：只做 20k 截断，未做分段读取/摘要工具。
- **OpenCode/自建兼容端点**：是否支持 tools 只能靠 400/404/422 的关键词回退判定。

---

## 9. P0 状态与回退修复（2026-12-04 追加）

背景：开关打开后「体感没区别」——Agent 只在真正调用工具时可见；首个 400/404/422 会静默回退，
且同一供应商在会话内永久跳过，只剩一次 3 秒 toast。

本轮改动：

- **状态条**：新增 `components/AgentStatusBar.vue`，常驻展示 `就绪 / 第 n 步 / 正在调用「工具」/
  正在写作 / 完成（步数·工具数·耗时）/ 本次未调用工具 / 已回退 / 供应商不支持`。
- **状态机**：`useGeneration` 新增 `agentFallbackReason`、`agentRunCompleted`；`agentStatus` 在
  `index.vue` 统一派生，Agent 关闭/供应商不支持/回退/运行/完成互斥。
- **回退常驻**：`AIContentGenerator` 的判定从「供应商级」收紧为 `provider::model` 级，并保存可展示
  原因；`getAgentCapability(model?)` 供 Dock 重开恢复，`resetAgentCapability()` 供重试。
- **重试入口**：状态条回退态提供「重试 Agent」；切换供应商、切换模型、重开 Agent 开关都会清空判定。
- **无工具提示**：Agent 成功结束但未调用工具时显示「本次未调用工具」，不再与普通生成无差别。
- **验证**：`pnpm typecheck` 通过；新增/存量 Agent 测试 62 个全部通过；`pnpm i18n:verify` 通过。

## 10. P1 顶部模式栏与内容区调整（2026-12-04 追加）

- **开关上移**：Agent 开关从底部「模型 / 思考 / 审核」小开关行移除，改为顶部常驻
  `AgentStatusBar`（`生成模式：普通 | Agent` 分段按钮），避免和参数开关混排。
- **状态常驻**：顶部同时展示状态点与文案（就绪 / 第 n 步 / 调用工具 / 写作 / 完成 / 未调用工具 /
  已回退 / 不支持），回退态带「重试 Agent」；运行中不再需要滚动到内容区才能看到进度。
- **工具可见**：Agent 模式下展示本轮可用工具 chips（读取当前文档 / 检索笔记 / 联网），
  目标文档未选或联网未开时 chip 置灰并给出 title 提示；供应商不支持时隐藏 chips。
- **时间线提前**：`ToolActivitySection` 在内容区中从「搜索结果」之后移到之前，工具过程比搜索来源
  更靠近正文顶部；搜索结果仍在同一折叠区内。
- **思考开关**：仍保留在底部参数行；Agent 模式下继续禁用并提示（工具流强制关闭思考）。
- **首步强制读取**：有目标文档时，`AgentLoop` 首步传 `toolChoice: { type: "function",
  function: { name: "get_current_document" } }`；接口拒绝 `tool_choice` 时 `aiApi` 自动降级
  `auto` 重试一次，仍失败才判定不支持 tools 并回退普通生成。

验证：`pnpm typecheck` 通过；`pnpm i18n:verify` 通过（新增 7 个模式/工具键）。

## 11. 自动识别当前页面与冗余清理（2026-12-04 追加）

**根因**：面板只在点击时读取 `.layout__wnd--active .protyle .protyle-background`，挂载时没有自动加载；
目标正文是选择时的快照，用户编辑后生成仍用旧内容；同一套 DOM 查询在目录、资源管理里各写一遍。

**参考**：

- SiYuan 官方插件 API：`getActiveEditor`（issue #15641）、`getAllEditor`（issue #12884）、
  事件 `switch-protyle` / `loaded-protyle-static` / `loaded-protyle-dynamic`（detail 带 `protyle`）。
- DSH / NamiDSH：`agent-spine` 只负责组装，工具是上下文事实来源；本地面板不再把字数/大纲塞进 prompt，
  `get_current_document` 改为“API 最新正文优先、失败回退面板快照”。

**改动**：

- 新增 `src/utils/siyuanEditor.ts`：`getActiveEditor` → `getAllEditor` → DOM 三级兜底；
  AI 面板、目录、资源管理共用。
- AI 面板自动加载当前文档；页签切换自动跟随；生成/审核/应用/自动修复/有未应用结果/手动块目标时暂停；
  生成前 `refreshTargetContent()` 重新导出正文并刷新标题。
- 删除顶部静态工具 chips、底部常驻“本次使用模型”行、空态三步引导；修复复制按钮 `copyTitle` 缺键。
- 提示词删除字数与标题大纲；frontmatter 解析收敛到 `@/utils/stringUtils.stripFrontmatter`。

**验证**：`pnpm test`（新增 `siyuanEditor.spec.ts`、`stripFrontmatter` 用例、工具最新正文/回退用例）。

## 12. 回滚

- 功能级：关闭面板「Agent」开关即回旧链路（`agentMode=false`）。
- 代码级：删除 `agent/`、`ToolActivitySection.vue` 与本文档，回退 §4.2 各文件的 Agent 片段；
  `AISettings.agentMode` 为可选字段，无迁移、无新槽位。
