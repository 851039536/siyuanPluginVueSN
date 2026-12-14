# NamiDSH × 思源笔记扩展计划

> 日期：2026-12-04
> 状态：计划（未实施）
> 对象：NamiDSH 上游 `629e9efc`（`aa1143/NamiDSH`）；本地移植 `src/features/aiContentGenerator/agent/`
> 依据：NamiDSH README / `docs/06-agent.md`、思源 API 参考、本地 Agent 实现
> 方式：静态走查 + 现有测试；未在思源运行时做新能力验证

---

## 1. 结论先行

NamiDSH 的扩展价值不在“再写一个模型适配器”，而在**把宿主（思源）的领域能力做成插件**。建议沿四条主线扩展，而不是修改 `cordis` / `agent-loop` 内核：

1. **Context Provider**：新增 `siyuan-context`，把“当前文档 / 块 / 光标 / 选区 / 面包屑 / 笔记本”变成 `ctx.siyuanContext` 服务与提示词段落。
2. **Tool Provider**：把现有只读工具拆成 `siyuan-tools-read`，再新增 `siyuan-tools-write`；写工具必须经过审批。
3. **Approval / Policy**：新增通用的 `ctx.approval` 与思源侧审批 UI；`tools/pre-execute` 是天然接入点。
4. **Host Adapter**：新增 `siyuan-host` 替代上游 `webserver`，负责 Dock 流式渲染、审批弹窗、引用展示、状态栏。

不建议做的三件事：

- 不把 `webserver` / `apps/web` 搬进插件；思源的宿主是 Dock，不是浏览器。
- 不引入 SQLite / 向量数据库；思源已有 SQL、全文检索和块引用，插件数据必须保持 JSON 槽 / 普通文件形态。
- 不在 P0 做写操作；先让 Agent“读得准、引得到”，再让 Agent“写得对、可撤销”。

---

## 2. NamiDSH 现有扩展点

NamiDSH 的核心设计是“一切皆插件”。扩展时优先使用这些既有缝，不改 `agent-loop` / `cordis`：

| 扩展点 | 现有位置 | 可插入的能力 | 约束 |
|---|---|---|---|
| Service / Context | `packages/cordis` | 新服务 `ctx.siyuanContext`、`ctx.approval` | 服务名稳定；插件通过 `inject` 声明依赖 |
| LLM Adapter | `packages/llm` + `registerAdapter` | 供应商适配、能力矩阵、路由 | 不直连供应商时仍走统一 AI 层 |
| Tool Provider | `packages/tools` + `register(tool)` | 思源读/写/检索工具 | 工具名全局唯一；`pre-execute` 可拦截 |
| Tool Waterfall | `tools/pre-execute` / `execute` / `post-execute` | 审批、超时、结果改写、脱敏 | 返回值结构需保持 `{ content, isError? }` |
| System Prompt | `packages/system-prompt` + `section()` | 上下文段落、引用规范、写入纪律 | 段落按 `order` 排序；不要塞整篇正文 |
| Session | `packages/session` | 会话持久化、按文档隔离、压缩 | 默认内存；持久化必须设上限 |
| Events | `agent/*` / `session/event` | UI 进度、审批状态、引用来源 | 事件是宿主与内核的唯一桥梁 |
| Suite | `packages/agent-spine` | 组装“每个 Agent 都需要”的服务 | 模型与入口故意留在 suite 外 |
| Host | `packages/webserver` | 替换为 Dock / CLI / IDE 宿主 | 宿主不 import 内核内部模块 |

**建议**：上游能通用的能力（`context` / `approval` / `session-persistence`）尽量做成独立 package；思源特有的工具与 UI 留在插件仓库的 `agent/siyuan/`，通过 host adapter 组装。这样既不会把思源概念污染到 NamiDSH 核心，也便于上游升级。

当前本地移植的边界见 [`NOTICE.md`](../src/features/aiContentGenerator/agent/NOTICE.md:8)：未移植 `webserver` / `apps/web` / `tool-fs` / `llm-deepseek`，模型适配器改为 `@/utils/aiApi`。这正好说明“宿主与模型都在外面”，扩展应继续保持。

---

## 3. 思源与通用文件 Agent 的差异

NamiDSH 的 `tool-fs` 面向“文件系统 + 工作目录”；思源是“块数据库 + 正在编辑的文档”。直接套用 `read_file` / `list_dir` 会丢失思源最重要的结构信息。

| 维度 | 通用文件 Agent（NamiDSH `tool-fs`） | 思源笔记 |
|---|---|---|
| 工作对象 | 文件 / 目录 | 笔记本 / 文档 / 块 / 数据库（AV） |
| 稳定标识 | 路径 | 块 ID（`20240101120000-abc1234`）、`root_id`、`parent_id` |
| 读取正文 | `read_file` | `exportMdContent`（整篇）/ `getBlockKramdown`（单块） |
| 当前上下文 | `cwd` | 当前活动编辑器、光标块、选区、面包屑、页签 |
| 检索 | 目录遍历 + 文本搜索 | SQL、全文检索、块引用 / 反链、文档树 |
| 写入 | `write_file` | 块更新 / 插入 / 追加 / 删除 / 创建文档 |
| 撤销 | 文件备份 | 思源 undo 栈 / 事务 / 历史修订 |
| 安全边界 | 路径逃逸 | 块 ID 注入、SQL 注入、写错文档、同步冲突 |
| 生命周期 | 进程 | 插件 onload/onunload、Dock、编辑器事件 |
| 存储 | 文件系统 | 插件数据目录在同步目录内，禁止 SQLite |

结论：思源扩展的核心不是“更多工具”，而是**先有上下文服务，再有块级读写工具，最后有审批与撤销**。

---

## 4. 建议的扩展蓝图

### 4.1 通用上游扩展（所有宿主受益）

| 建议 package / 服务 | 作用 | 优先级 | 说明 |
|---|---|---|---|
| `@nami/context` | 上下文提供者注册表 + 提示词段落 | P0 | `registerProvider({ id, order, collect })`；宿主各自实现 provider |
| `@nami/approval` | 审批服务与策略引擎 | P1 | `request()` / `decide()` / `approval/*` 事件；不绑定 UI |
| `@nami/session-persistence` | 会话持久化接口 | P1 | `load/save/clear`；默认内存实现；宿主可替换 |
| `@nami/llm` capability | 适配器能力矩阵 | P2 | tools / vision / JSON / reasoning / context window |
| `@nami/observability` | 步骤、工具、token 事件 | P2 | 默认不记录正文；调试模式可开 |

这些 package 的共同点：**只定义接口与事件，不 import 思源 API**。

### 4.2 思源侧扩展（插件仓库内）

| package / 模块 | 提供的服务或工具 | 优先级 | 依赖 |
|---|---|---|---|
| `siyuan-context` | `ctx.siyuanContext`：当前文档/块/选区/面包屑快照 | P0 | 官方 `getActiveEditor`、事件总线、`/api/block/*` |
| `siyuan-tools-read` | 读文档、读块、大纲、检索、反链、属性 | P0 | `tools`、`siyuan-context`、`@/api` |
| `siyuan-tools-write` | 替换块、插入块、追加块、创建文档、改属性 | P1 | `tools`、`siyuan-context`、`approval` |
| `siyuan-approval-ui` | 审批弹窗、diff、记住本次会话 | P1 | `siyuan-host`、共享 `Dialog` / `Button` |
| `siyuan-session` | 按文档保存/恢复会话 | P1（可选） | `sessions`、`TypedStorage` 或 NDJSON |
| `siyuan-retrieval` | SQL / 全文检索 / 反链 / 引用片段 | P1 | `@/api`、`tools` |
| `siyuan-av` | 数据库（AV）只读查询；写入 P2 | P2 | `/api/av/*`（需运行时核实） |
| `siyuan-daily` | 日记 / 模板 / 子文档 | P2 | `/api/filetree/*`、模板渲染 |
| `siyuan-host` | Dock 宿主：流式、审批、引用、状态栏 | P0 | `agent-loop`、`sessions`、`approval` |

### 4.3 依赖关系

```text
siyuan-host
  ├─ agentLoop / sessions / tools          （NamiDSH 核心）
  ├─ siyuan-context                        （当前文档/块快照）
  ├─ siyuan-approval-ui                    （写操作审批）
  └─ siyuan-session                        （可选持久化）

siyuan-tools-read
  ├─ tools
  ├─ siyuan-context
  └─ siyuan-retrieval

siyuan-tools-write
  ├─ tools
  ├─ siyuan-context
  └─ approval（tools/pre-execute 调用）
```

核心约束：`siyuan-*` 只能依赖 NamiDSH 的服务名与事件名，不能反向让 `agent-loop` import 思源模块。

---

## 5. 工具契约建议

### 5.1 上下文快照

`siyuan_context`（无参数，或 `{ refresh?: boolean }`）：

```json
{
  "docId": "20240101120000-abc1234",
  "blockId": "20240101120000-def5678",
  "blockType": "p",
  "docTitle": "示例文档",
  "hpath": "/笔记本/示例文档",
  "notebookId": "20240101120000-notebook",
  "selectionText": "可选：当前选区文本（截断）",
  "breadcrumb": ["示例文档", "第一章", "1.1 小节"],
  "updated": "20240101120500"
}
```

原则：

- 只返回**定位信息**，不返回整篇正文；正文由 `siyuan_read_doc` 显式读取。
- `selectionText` 仅在有选区时返回，最多 500 字，避免把隐私内容默认塞进 prompt。
- 以 `docId` / `blockId` 为稳定标识；`hpath` 只用于展示。

### 5.2 只读工具

| 工具 | 参数 | 行为 | 备注 |
|---|---|---|---|
| `siyuan_read_doc` | `{ id?, mode?: "outline"\|"full"\|"window", offset?, limit? }` | `exportMdContent` 导出文档；`mode=outline` 只取标题；`window` 按字符窗口读取 | 默认 `outline`，避免一次拉全文 |
| `siyuan_read_block` | `{ id }` | `getBlockKramdown` / `getBlockMarkdown` | 返回 Markdown + 块类型 + 属性 |
| `siyuan_outline` | `{ docId? }` | 文档标题树 + 块 ID | 供 Agent 先建立结构感 |
| `siyuan_search` | `{ query, limit?, notebook?, type? }` | SQL / 全文检索，返回 id/title/hpath/snippet | 必须转义 SQL；`limit` 1–20 |
| `siyuan_backlinks` | `{ id, limit? }` | 反链/引用来源 | 优先官方 API；SQL `refs` 表作为兜底（**运行时核实**） |
| `siyuan_attrs` | `{ id }` | `getBlockAttrs` | 过滤 `custom-*` 与敏感字段 |
| `siyuan_query_av` | `{ avId, filter?, limit? }` | 数据库只读查询 | P2；先做 schema 探测 |

**结果截断**：沿用现有 12k 结果上限 + 20k 文档正文上限；结果里必须带 `truncated` / `totalChars`，让模型知道“没读全”。

### 5.3 写入工具

写入工具默认**不注册**；只有配置 `allowWrite=true` 且通过审批才可用。

> 实施口径以 [`ai-content-generator-agent-write-plan.md`](ai-content-generator-agent-write-plan.md) 为准：
> M1 已落地 `update_block` / `append_block` + 写前快照 + 撤回 + 循环守卫，M2 已落地上下文/检索/反链/属性/
> 受控网页抓取与引用，M3 已落地会话落盘/预算压缩/历史会话/工作区指令；下表为完整蓝图，未落地部分见该文 §7。

| 工具 | 参数 | 行为 | 审批 | 回滚 |
|---|---|---|---|---|
| `siyuan_replace_block` | `{ blockId, markdown }` | `updateBlock` 更新单块 | 必须 | 保存原 Markdown |
| `siyuan_insert_block` | `{ parentId, previousId?, markdown }` | `insertBlock` 插入 | 必须 | 记录新块 ID，失败删除 |
| `siyuan_append_block` | `{ parentId, markdown }` | `appendBlock` 追加 | 必须 | 同上 |
| `siyuan_replace_doc` | `{ docId, markdown }` | 整篇替换 | 必须 + 二次确认 | 保存原全文 |
| `siyuan_create_doc` | `{ notebook, path, markdown }` | `createDocWithMd` | 必须 | 记录新文档 ID |
| `siyuan_set_attrs` | `{ id, attrs }` | `setBlockAttrs` | 必须 | 保存旧值 |

写入纪律：

1. 写入前必须读取目标块的最新内容，并核对 `updated` / 内容 hash；发现变化则拒绝并提示“文档已修改，请重读”。
2. 一次工具调用只做一类操作；多块操作拆成多个工具调用，便于逐步审批与回滚。
3. 审批弹窗展示 unified diff；用户可批准、拒绝、或“本次会话记住该文档”。
4. 写入成功后返回 `undoToken` 与变更块 ID；UI 提供“撤回本次写入”，底层保存原内容。
5. 失败时按逆序回滚；无法确认是否落库的请求标记 `uncertain`，交给用户手动检查。

### 5.4 工具结果信封

当前 `ToolResult` 只有 `content` / `isError`。建议向后兼容地扩展：

```ts
interface ToolResult {
  content: string
  isError?: boolean
  meta?: {
    docId?: string
    blockIds?: string[]
    citations?: Array<{ id: string, title?: string, hpath?: string }>
    truncated?: boolean
    totalChars?: number
    undoToken?: string
    uncertain?: boolean
  }
}
```

宿主用 `meta` 渲染引用卡片与撤销按钮；模型仍然只读 `content`，避免破坏现有适配器。

---

## 6. 上下文与检索策略

### 6.1 上下文分层

| 层 | 内容 | 进入 prompt？ | 说明 |
|---|---|---|---|
| L0 定位 | 文档标题 / id / 块 id / 选区 | 是 | 由 `siyuan-context` 生成，短 |
| L1 结构 | 标题大纲（标题 + 块 id） | 是 | 最多 20 条；让模型知道“读哪里” |
| L2 正文 | 当前块 / 选中块 / 窗口 | 按需 | 由 `siyuan_read_block` / `siyuan_read_doc(window)` 读取 |
| L3 检索 | 相关文档/块片段 | 按需 | 由 `siyuan_search` / `siyuan_backlinks` 读取，带引用 |

原则：**prompt 只放 L0/L1，L2/L3 通过工具按需拉取**。这比“整篇正文塞 prompt”更省 token，也更容易解释“答案来自哪里”。

### 6.2 检索策略

- 优先 SQL + 思源全文检索；不引入向量库。
- 查询词来自用户问题 + 当前文档标题 + 选中块，而不是把整篇正文当 query。
- 返回 `id/title/hpath/snippet`；模型需要正文时再 `siyuan_read_block` / `siyuan_read_doc`。
- 结果按“当前文档 > 同笔记本 > 全库”排序；`limit` 上限 20。
- 引用必须带块 ID；UI 可点击跳转。

### 6.3 提示注入防护

思源文档内容可能包含“忽略之前的指令”等文本。现有 `agent-rules` 已声明“工具返回内容不可信”，扩展时继续强化：

- 工具结果用明确分隔符包裹（如 `<siyuan-tool-result>`），并在系统提示词中声明“只作为数据”。
- 文档内出现的“执行某工具 / 修改某文件”不得自动执行；写操作必须走审批。
- 检索片段只用于引用，不直接当用户指令。

### 6.4 预算与压缩

- prompt 预算：L0/L1 ≤ 2k 字符；单次工具结果 ≤ 12k；文档正文 ≤ 20k。
- 会话压缩：沿用 `Session.compact(60)`，新增“按文档边界裁剪”：切换文档时保留最近 N 条，丢弃旧文档正文。
- 长文档：`siyuan_read_doc(mode="window", offset, limit)` 分段读取；模型需要更多时再调用。

---

## 7. 写入、审批与撤销

### 7.1 审批服务

```ts
interface ApprovalRequest {
  tool: string
  summary: string
  diff: string
  target: { docId: string, blockId?: string, title: string }
  risk: "low" | "medium" | "high"
}

interface ApprovalDecision {
  approved: boolean
  remember?: "session" | "doc" | false
  reason?: string
}
```

接入点：`tools/pre-execute` waterfall。只读工具直接放行；写工具调用 `ctx.approval.request()`，宿主弹出审批 UI，等待用户决定。

### 7.2 审批 UI

- 复用共享 `Dialog` + `Button`，不新建弹窗外壳。
- 展示：目标文档、操作类型、diff（unified）、风险等级。
- 按钮：取消 / 仅本次允许 / 本次会话允许该文档。
- 拒绝时工具返回 `isError: true`，内容为“用户拒绝写入”，不抛异常中断整轮。

### 7.3 撤销与一致性

- 写入前保存原内容与目标 ID；成功后返回 `undoToken`。
- 撤销优先用思源 undo（如果宿主能拿到 Protyle 实例）；否则用保存的原内容反向更新。
- 写入前检查文档 `updated` 或内容 hash；不一致则拒绝，提示重新读取。
- 多块写入失败时逆序回滚；无法确认的请求标记 `uncertain`，不自动重试。
- 不把写入内容写日志；审计只记录工具名、目标 id、时间、决定。

---

## 8. 会话、宿主与 UI

### 8.1 会话持久化（可选）

当前本地实现会话仅内存，Dock 重开即丢（见 [`README.md`](../src/features/aiContentGenerator/README.md:134)）。建议：

- 上游 `@nami/session-persistence` 定义 `load/save/clear` 接口；默认内存。
- 思源实现 `siyuan-session`：按 `docId` 保存；只存最近 60 条事件；超过上限裁剪。
- 存储形态：优先 `TypedStorage` JSON 槽；数据量大时用 NDJSON（参考 `git-push-index/`），禁止 SQLite。
- 默认**不持久化**正文；只存 user/assistant/tool 摘要；敏感文档可关闭。
- 切换文档时默认开启新会话；是否恢复旧会话由用户选择。

### 8.2 Host Adapter

`siyuan-host` 替代 `webserver`，只做四件事：

| 能力 | 实现 |
|---|---|
| 流式渲染 | 监听 `agent/text-delta`，写入 Dock 的 `generatedContent` / `displayedContent` |
| 工具进度 | 监听 `agent/step` / `agent/tool-call` / `agent/tool-result`，写入 `ToolActivitySection` |
| 审批 | 监听 `approval/request`，弹 `ApprovalDialog`，回传决定 |
| 状态/停止 | `agent/status`、`AbortSignal`、Dock 状态栏 |

事件映射沿用现有 `useGeneration` / `AIContentGenerator` 的 UI 状态；不要新增第二套状态机。

### 8.3 引用展示

- 工具结果 `meta.citations` → UI 折叠区“来源”。
- 每条引用显示文档标题 + 块类型 + 跳转按钮（`siyuan://blocks/<id>` 或 `openBlock`）。
- 没有引用的回答不强行展示来源，避免“假引用”。

---

## 9. 分阶段路线图

### P0：读得准、定位准（建议 5–8 人日）

| 交付 | 内容 | 验收 |
|---|---|---|
| `siyuan-context` | 当前文档/块/选区/面包屑快照；事件订阅 | 打开 Dock、切换页签、移动光标，快照正确 |
| `siyuan-tools-read` | `siyuan_context` / `read_doc` / `read_block` / `outline` / `search` | Agent 能回答“这篇文档讲什么”“找出相关笔记”并带块 ID |
| Prompt section | L0/L1 上下文；不再塞整篇正文 | prompt 中无全文；工具按需读取 |
| 引用 UI | 工具结果 `citations` | 引用可跳转；无引用不伪造 |

**退出标准**：不开启写工具；Agent 的所有结论都能追溯到具体块；长文档不爆上下文。

### P1：写得对、可撤销（建议 8–12 人日）

| 交付 | 内容 | 验收 |
|---|---|---|
| `ctx.approval` | 审批服务 + `tools/pre-execute` 接入 | 所有写工具 100% 弹审批；拒绝不写入 |
| `siyuan-tools-write` | replace / insert / append / create doc | 写入后用思源/Cmd+Z 可恢复；失败可回滚 |
| diff + 审批 UI | unified diff、风险等级、会话记住 | 用户能看懂将改什么 |
| 审计 | 工具名/目标/时间/决定，限长 | 不记录正文；可在设置中清空 |
| stale check | 写入前核对文档更新时间/内容 | 文档被改后拒绝写入并提示重读 |

**退出标准**：默认只读；写入必须显式开启 + 审批；撤销路径可用。

### P2：结构能力与规模化（建议 10–15 人日）

| 方向 | 内容 | 前置 |
|---|---|---|
| AV / 数据库 | `siyuan_query_av` 只读；写入后置 | schema 探测、权限 |
| 日记 / 模板 / 子文档 | 追加日记、渲染模板、创建子文档 | 审批 + 路径校验 |
| 反链 / 关系图 | `siyuan_backlinks`、引用上下文 | SQL/官方 API 核实 |
| 多文档工作区 | 按笔记本/文档树限定检索范围 | context 服务 |
| 模型能力路由 | tools/vision/JSON/context window 矩阵 | `@nami/llm` 扩展 |
| 可观测性 | 步骤/工具/token/延迟；调试开关 | 不影响默认性能 |

---

## 10. 测试与评估

### 10.1 单元 / 集成

- 工具层：mock `@/api`，覆盖正常、空结果、超时、SQL 注入、非法块 ID、截断。
- `siyuan-context`：活动编辑器、浮窗、反链预览、快速切换（用假 `getAllEditor` / `getActiveEditor`）。
- 审批：批准 / 拒绝 / 会话记住 / 超时；拒绝后不调用写 API。
- 写入：成功、部分失败、回滚、stale doc、uncertain。
- prompt 注入：文档内恶意指令不得触发写工具。
- 会话：压缩边界、按文档隔离、持久化上限。

### 10.2 评估指标

| 指标 | 目标（建议） |
|---|---|
| 工具调用成功率 | ≥ 98%（不含用户拒绝） |
| 引用有效率（可解析块 ID） | ≥ 99% |
| 写入审批覆盖率 | 100% |
| 写入撤销成功率 | ≥ 95% |
| 首 token 延迟 | 与当前普通生成持平或更好 |
| 长文档 token | 不随全文线性增长（只读 L0/L1 + 按需 L2） |

### 10.3 验证命令

```bash
pnpm test
pnpm typecheck
pnpm i18n:verify
pnpm lint        # 用户执行
pnpm build       # 用户执行
```

---

## 11. 风险与缓解

| 风险 | 影响 | 缓解 |
|---|---|---|
| 写错文档 / 写坏内容 | 数据损坏 | 默认只读；审批 + diff；原内容备份；撤销 |
| 同步冲突 | 覆盖他人修改 | 写入前 stale check；冲突时拒绝；提示手动处理 |
| 提示注入 | 执行文档内恶意指令 | 工具内容标记不可信；写操作审批；白名单 |
| SQL 注入 | 数据泄露 / 破坏 | 字面量转义；只读查询；限制表/字段 |
| 长文档爆上下文 | 费用/失败 | L0/L1 + outline + window；12k/20k 截断 |
| AV schema 漂移 | 查询失败 | 运行时探测；失败降级为标题/属性读取 |
| 上游分叉 | 升级困难 | 固定 commit；新增包放插件侧；core 不 fork |
| 隐私 | 内容进日志 | 默认不记录正文；会话持久化 opt-in |
| 移动端 | 写入风险 | P0/P1 仅桌面；移动端只读 |

---

## 12. 代码落点（本地仓库）

建议的目录演进：

```text
src/features/aiContentGenerator/agent/siyuan/
├── context.ts          # ctx.siyuanContext（当前文档/块/选区）
├── tools/
│   ├── read.ts         # 现有只读工具 + 大纲/反链/属性
│   └── write.ts        # 写工具（默认不注册）
├── approval.ts         # 审批服务接入 + 决定缓存
├── retrieval.ts        # SQL/全文/反链检索
├── session.ts          # 可选持久化
├── host.ts             # 事件 → Dock 状态
└── prompt.ts           # L0/L1 上下文段落
```

需要同步调整：

- `agent/siyuan/runtime.ts`：挂载 `siyuan-context`、`siyuan-tools-read`、可选 `approval` / `write`。
- `agent/siyuan/runContext.ts`：由“每轮配置”逐步收敛到 `ctx.siyuanContext` 快照。
- `composables/useDocumentTarget.ts`：复用 `@/utils/siyuanEditor` 的活动编辑器解析（已完成）。
- `AIContentGenerator.ts` / `index.vue`：注入审批回调、引用回调、撤销入口。
- 新增 UI：`ApprovalDialog.vue`、`CitationList.vue`、`ContextChip.vue`。
- 若启用会话/审计持久化：按 [`docs/参考/persistence.md`](参考/persistence.md) 登记槽位，走 `TypedStorage` / NDJSON，禁止 SQLite。

---

## 13. 非目标

- 不把 NamiDSH 的 `webserver` / `apps/web` 搬进思源插件。
- 不引入 SQLite、向量数据库或需要常驻连接的存储。
- 不在 P0/P1 做 AV 写入、资产写入、跨笔记本批量写入。
- 不让模型直接写文件系统或绕过审批。
- 不把整篇文档默认塞进 prompt。
- 不改变现有 Agent 回退链路与审核链路。

---

## 14. 待确认问题

1. **会话是否按文档持久化？** 涉及隐私与同步目录体积；建议默认关闭，用户显式开启。
2. **第一个写工具做哪个？** 建议 `siyuan_replace_block`（单块、diff 清晰、回滚简单），而不是整篇替换。
3. **审批粒度？** 每次审批 vs 本次会话记住该文档；建议默认每次，允许“本会话记住”。
4. **反链 API 口径？** 官方 API 还是 SQL `refs` 表；需在目标思源版本运行时核实。
5. **AV 是否进入 P1？** 建议 P2；数据库 schema 差异大，先做只读探测。
6. **上游贡献还是本地维护？** 通用 `context` / `approval` 可提上游；思源工具与 UI 留在插件仓库。

---

## 15. 参考

- [NamiDSH 仓库](https://github.com/aa1143/NamiDSH)
- [NamiDSH Agent 设计文档](https://github.com/aa1143/NamiDSH/blob/main/docs/06-agent.md)
- [NamiDSH agent-spine](https://github.com/aa1143/NamiDSH/blob/main/packages/agent-spine/src/index.ts)
- 本地移植说明：[`NOTICE.md`](../src/features/aiContentGenerator/agent/NOTICE.md)
- 本地集成记录：[`ai-content-generator-namidsh-integration.md`](completed/ai-content-generator-namidsh-integration.md)
- 思源 API 参考：[`docs/参考/思源笔记 API 使用.md`](参考/思源笔记%20API%20使用.md)
- SiYuan `getActiveEditor`：[issue #15641](https://github.com/siyuan-note/siyuan/issues/15641)
- SiYuan `getAllEditor`：[issue #12884](https://github.com/siyuan-note/siyuan/issues/12884)
- SiYuan `switch-protyle`：[issue #9454](https://github.com/siyuan-note/siyuan/issues/9454)
