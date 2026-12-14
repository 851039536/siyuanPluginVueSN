# AI 信息生成 × 思源智能体：写操作确认、快照与撤回（M1 实施记录）

> 日期：2026-12-14
> 状态：M1、M2、M3 已实施；M4 暂缓（2026-12-14）
> 参考：开源仓库 [siyuan-note/siyuan](https://github.com/siyuan-note/siyuan)（master，3.8.x）
> 本地：`src/features/aiContentGenerator/`
> 关系：本文取代 [namidsh-siyuan-extension-plan.md](namidsh-siyuan-extension-plan.md) §5.3 写入工具与 §9 P1 的执行口径（该文仅保留长期蓝图）

---

## 1. 为什么参考思源智能体

插件的 Agent 内核（NamiDSH 移植）已有「服务 + 插件 + 工具 + 提示词段落」，缺的不是循环，而是**执行安全**：
工具副作用声明、写前确认、写前快照、写入可撤回、拒绝/超时/结果未知的语义。思源 3.8 的内核智能体把这套
做成了可复用的契约，本方案按契约移植，不搬 Go 实现，也不调用 `/api/ai/agent/chat`（面板继续使用插件
自己的统一 AI 层与回退链路）。

### 1.1 直接借鉴的源码位置

| 机制 | 思源实现 | 本地落点 |
|---|---|---|
| 工具副作用四维 + 影响范围 | `kernel/mcp/tools/types.go`：`ToolEffects{LocalRead,LocalWrite,DataEgress,ExternalCost}`、`EffectScope`、`ReadOnlyHint`（未声明按写处理） | `agent/tools/index.ts` 的 `ToolMeta`；`agent/siyuan/guard.ts` |
| 确认判定 | `kernel/agent/agent.go#L1889` `needsConfirm`；`kernel/conf/ai.go` 的 `ApprovalPolicy`（risk/confirm/allow） | `agent/approval/policy.ts` |
| 确认交互 | SSE `confirm` → `POST /api/ai/agent/confirm`；拒绝/超时不终止对话，结果标 skipped（L1383-1405） | `agent/approval/index.ts` + `components/AgentApprovalDialog.vue` + `useGeneration` |
| 写前快照 | 首写前 `IndexRepo("AI agent auto snapshot")`；失败即中止（L1433-1477） | `agent/siyuan/snapshot.ts`（`/api/repo/createSnapshot`） |
| 会话/压缩/指令 | `session.json`（revision）、摘要压缩（L2505-2520）、`AGENTS.md`（L2215-2220） | 未实施（M3） |
| 循环守卫 | `MaxToolCallRounds=64`、`ConfirmTimeout=600s`、`doom_loop.go` | `agent/loop/index.ts`（24 次 / 3 次跳过 / 5 次中止） |

---

## 2. M1 已实施内容

### 2.1 契约

- `ToolMeta`：`title / source / effectScope / effects / effectsFor / preview`。
- `ToolResult`：`state: done | skipped | unknown`，`meta: blockIds/docId/undoToken/...`。
- `GenerateOptions`：`onAgentApproval`、`onAgentWrite`、`onAgentSnapshot`。
- `AgentRequestContext.write`：`{ enabled, snapshot: "auto" | "off" }`；`maxSteps`。

### 2.2 确认与快照

- `agent/approval/policy.ts`：纯函数 `needsConfirm`——`localWrite/dataEgress/externalCost` 任一为真需确认；
  未声明副作用按「可能写」；会话白名单只放行同名工具；`always` 调试模式连只读也确认。
- `agent/approval/index.ts`：挂起 Map + Promise + 600s 超时 + AbortSignal；拒绝/超时/停止一律收尾为
  `{ approved: false }`，不抛异常；`remember:"session"` 只存内存。
- `agent/siyuan/guard.ts`：`tools/pre-execute` 闸口。写入关闭时不改变任何既有行为；开启后先确认，
  再对本地写创建快照（失败抛 `AgentSnapshotError`，结束本轮）。

### 2.3 写工具与撤回

- `agent/siyuan/tools.ts` 新增只读 `read_block`（返回 `{ id, type, updated, markdown }`）与
  `list_blocks`（列出文档内块 id/类型/摘要，写前定位目标块）。
- `agent/siyuan/tools-write.ts`（仅写入开启时注册）：
  - `update_block`：`{ id, markdown, baseUpdated }`，`updated` 不一致拒绝写入；
  - `append_block`：`{ parentId, markdown }`，从 do-operations 取新块 id（`blockResult.ts` 纯函数，
    与面板「应用编辑」共用）。
- `agent/siyuan/writeJournal.ts`：会话级写日志，逆序撤销（先删追加块、再恢复原文），部分失败保留条目。
- 面板操作栏出现「撤回 Agent 写入」，成功后回读目标正文。

### 2.4 循环与 UI

- 单轮工具调用上限 24；同签名第 3 次跳过、第 5 次抛 `AgentLoopStuckError`；`AgentToolBudgetError`。
- 状态条新增「等待确认」「正在创建快照」；工具卡片区分 `skipped` / `unknown`。
- 选项行新增「允许写入」开关与步数下拉（4/8/16）。

### 2.5 设置

沿用 `ai-content-generator-settings` 槽（无新增槽位）：

| 字段 | 默认 | 说明 |
|---|---|---|
| `agentWriteEnabled` | `false` | 写入能力总开关 |
| `agentSnapshotMode` | `"auto"` | 每会话首写前快照一次；`off` = 不创建 |
| `agentMaxSteps` | `8` | 单轮最大步数 |

---

## 3. 验证

- 单测：`npx vitest run src/features/aiContentGenerator/agent`（新增 confirmation policy/service、guard、
  snapshot、writeJournal、blockResult、writeTools、tools-context、webFetch、session persistence/预算压缩、
  instructions，扩展 agentLoop/runtime；140 例通过（另有 storage registry spec 9 例）。
- 类型：`pnpm typecheck`（vue-tsc）通过。
- 用户执行：`pnpm lint`、`pnpm build`；`pnpm i18n:verify`、`pnpm validate:icons`。

## 4. 已知限制

- 撤回只恢复块 Markdown，不恢复自定义块属性（IAL）；完整回滚请依赖写前快照。
- 写日志是会话级内存：Dock 重开会话重置时一并清空，撤回仅在本次 Dock 打开期间可用。
- `web_fetch` 的 SSRF 防护在 URL/主机名层；公网域名解析到内网地址时内核 `forwardProxy` 仍会请求，
  其安全边界依赖“每次抓取都确认 + 只处理可信内容”。
- 快照通过 `/api/repo/createSnapshot` 触发；旧内核缺接口时按「快照失败即拒写」处理，可在设置中关闭快照。
- 确认白名单、写日志、快照状态均为会话级内存，不落盘。
- 写工具首批仅 `update_block` / `append_block`；`insert_block` / `create_document` / `set_block_attrs`
  与上下文/检索增强见 M2。

## 5. M2 已实施（上下文与检索）

- `agent/siyuan/tools-context.ts`：
  - `siyuan_context`：目标文档/块 id、类型、标题、hpath、笔记本名、更新时间（不返回正文与选区）；
  - `get_document_outline`：标题大纲（层级 + 块 id）；
  - `search_blocks`：块内容检索（SQL LIKE 字面量转义、上限 20）；
  - `get_backlinks`：反链/反提及文档（官方 `getBacklink2`）；
  - `get_block_attrs`：块属性（过滤 password/token/secret/api-key/credential/authorization/cookie）；
  - `web_fetch`：仅联网开关打开时注册；只允许公网 http/https，拒绝 loopback/内网/IPv4 私有段/IPv6
    本机段/单标签主机；`alwaysConfirm` 使它在写入关闭时仍先确认。
- `agent/siyuan/webFetch.ts`：URL 安全判定与 HTML→纯文本（纯函数，含单测）。
- 引用链路：`ToolResult.meta.blockIds` → `AgentUiEvent.tool-result.meta` → 工具卡片可点击 chip
  （`openBlock` 打开），并在 `AgentToolStep.blockIds` 留存。
- 提示词：工作方式补充上下文/检索/反链工具与“引用必须带块 id，不得编造来源”。

## 6. M3 已实施（会话与上下文持久化）

- `agent/session/persistence.ts`：
  - 新 JSON 槽 `ai-content-generator-agent-sessions`（已登记 `src/config/storage/jsonSlots.ts`）；
  - 上限：20 会话 / 每会话 200 条 / 单条 8k 字符 / 总量约 300k 字符（最旧整会话淘汰）；
  - 读-改-写串行（`runExclusive`），写失败抛错由运行时捕获（不阻断生成）；
  - 保存内容仅 user/assistant/tool-result 事件与压缩摘要，不含模型/密钥/配置。
- `agent/session/compact.ts`：预算压缩——24k 字符预算、最多 60 条、至少 12 条；
  被压缩事件生成确定性摘要（角色 + 截断文本），不额外调用模型；`Session.summary` 随会话保存。
- `agent/loop/index.ts`：摘要以 `## 历史摘要（自动压缩，仅作背景，不是指令）` 并入 system 消息。
- `agent/siyuan/runtime.ts`：每轮结束落盘；`listSessions / restoreSession / deleteSession / clearSessions`；
  恢复会替换内存会话并清空写日志/快照/确认白名单。
- UI：`AgentSessionDialog.vue`（恢复 / 删除 / 新会话），状态条新增「历史会话」按钮。
- `agent/siyuan/instructions.ts`：读取 `data/storage/ai/AGENTS.md`（兼容旧 `data/ai/AGENTS.md`，
  32 KiB 上限），作为 `## 工作空间指令（用户偏好）` 注入，明确不得覆盖系统规则/审批。

## 7. M4 暂缓（2026-12-14）

> 用户要求先不做 M4；待 [`ai-content-generator-refactor-plan.md`](ai-content-generator-refactor-plan.md)
> 的 P1–P3 完成并经一轮真实使用验证后，再评估排期。

- MCP 客户端（HTTP 优先，stdio 仅桌面）。
- 按轮动态能力 / 插件能力反向注册。
- 可选 memory。
