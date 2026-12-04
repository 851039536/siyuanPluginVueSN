# Stage 0 运行时核实清单（超级面板 AI 接入）

> 配套方案：[superPanel-ai-integration-plan.md](./superPanel-ai-integration-plan.md) §6 / §7.1
> 目的：在真实运行的思源里确认方案中「静态走读无法确认」的假设，输出一张「问题 → 答案 → 证据」表。
> 本清单**只读**，不修改任何配置、不保存 action、不写官方 AI 配置。

## 0. 前置与安全须知

- 在**桌面端**、**本地管理员**身份下操作；思源版本以 3.8.12 为基线（其它版本也能跑，版本号记下来即可）。
- 打开方式：`F12` → Console，逐条粘贴。命令都包在 `(async () => { ... })()` 里，可直接按回车执行。
- ⛔ **不要执行** `/api/ai/editor/saveAction`、`/api/ai/editor/removeAction`、`/api/setting/patch`：
  验证阶段不写入，避免污染全局 AI 动作或官方配置。
- ⚠️ `testModel` 会真实发起一次极简生成请求，可能消耗少量 token（见第 6 项）。
- 每项末尾有「记录」行，把观察值填进去；全部完成后把本文档结果发回即可。

---

## 1. 环境与版本

```js
(() => {
  const sys = window.siyuan?.config?.system || {}
  console.log({
    kernelVersion: sys.kernelVersion,
    os: sys.os,
    name: sys.name,
    workspaceDir: sys.workspaceDir,
    lang: window.siyuan?.config?.appearance?.lang,
    readonly: window.siyuan?.config?.readonly,
    isPublish: window.siyuan?.isPublish,
  })
})()
```

**判定**：记录 `kernelVersion` 与工作区路径。后续所有结论都绑定这个版本。

**对应决策**：是否需要在 P1-2 加 `kernelVersion` 门控（若无法确认 `/api/ai/*` 的引入版本，改为「运行时探测 + 默认关闭」）。

**记录**：`kernelVersion = ______`，`workspaceDir = ____________________`

---

## 2. 官方 AI 配置是否明文可见

先看前端已加载的配置，再调一次 `getConf` 对比：

```js
(async () => {
  const ai = window.siyuan?.config?.ai || {}
  console.log("window.siyuan.config.ai.editing =", ai.editing)
  console.log("providers =", (ai.providers || []).map(p => ({
    id: p.id, name: p.name, baseURL: p.baseURL,
    apiKey: p.apiKey, authType: p.authType, enabled: p.enabled,
    models: (p.models || []).map(m => ({ id: m.id, name: m.name, enabled: m.enabled })),
  })))

  const r = await fetch("/api/system/getConf", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  })
  const j = await r.json()
  const conf = j?.data?.conf || j?.data
  console.log("getConf status/code =", r.status, j?.code)
  console.log("getConf ai.editing =", conf?.ai?.editing)
  console.log("getConf providers =", (conf?.ai?.providers || []).map(p => ({
    id: p.id, name: p.name, baseURL: p.baseURL, apiKey: p.apiKey,
  })))
})()
```

**判定**：

| 观察 | 结论 |
|---|---|
| `apiKey` 是 `sk-...` 明文 | 配置可读 → P1-1 官方源、P1-2 模型映射可直接读 |
| `apiKey` 为空 / `***` / 只有最后几位 | 配置被脱敏 → 只能让用户手填或从官方 UI 复制 |
| `providers` 为空 | 本机未配置官方 AI → 第 3/5/6 项必须先配置或只能验证错误路径 |

**记录**：`明文 / 脱敏 / 未配置`，`editing.modelId = ______`

---

## 3. `/api/ai/editor/chat` 可用性

```js
(async () => {
  const ai = window.siyuan?.config?.ai || {}
  const modelId = ai?.editing?.modelId
    || (ai.providers || []).flatMap(p => p.models || []).find(m => m.enabled !== false)?.id
    || ""
  console.log("使用 modelId =", modelId)

  const res = await fetch("/api/ai/editor/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      taskID: "stage0-" + Date.now(),
      ids: [],
      input: "只回答两个字：收到",
      action: "",
      history: [],
      modelId,
      reasoningEffort: "low",
    }),
  })
  console.log("status =", res.status, "content-type =", res.headers.get("content-type"))
  console.log("ok =", res.ok)

  if (!res.ok || !(res.headers.get("content-type") || "").includes("text/event-stream")) {
    console.log("错误体 =", await res.text())
    return
  }
  console.log("✅ SSE 可用，继续看第 4 项")
  await res.body?.cancel()
})()
```

**判定**：

| 观察 | 结论 |
|---|---|
| `200 + text/event-stream` | 路由可用 → P1-2 可做 |
| `401 / 403` | 插件 fetch 鉴权问题 / 非管理员 → P1-2 需先解决会话，或放弃 |
| `404` | 当前版本无此路由 → 必须版本门控或放弃 P1-2 |
| `400/500` + JSON `msg` | 路由存在但配置/参数不满足 → 记录 `msg`，按提示修配置后重试 |

**记录**：`status = ______`，`content-type = ______`，`错误 msg = ____________________`

---

## 4. SSE 帧格式（第 3 项成功时执行）

```js
(async () => {
  const ai = window.siyuan?.config?.ai || {}
  const modelId = ai?.editing?.modelId
    || (ai.providers || []).flatMap(p => p.models || []).find(m => m.enabled !== false)?.id
    || ""

  const res = await fetch("/api/ai/editor/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      taskID: "stage0-frames-" + Date.now(),
      ids: [],
      input: "请输出一句包含 Markdown 加粗的话。",
      action: "",
      history: [],
      modelId,
      reasoningEffort: "low",
    }),
  })
  if (!res.ok || !res.body) { console.log("不可用：", res.status, await res.text()); return }

  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let frames = 0
  while (frames < 30) {
    const { value, done } = await reader.read()
    if (done) break
    console.log("--- chunk " + (++frames) + " ---")
    console.log(dec.decode(value, { stream: true }))
  }
  await reader.cancel()
  console.log("已主动取消（验证取消路径无报错）")
})()
```

**要确认的 4 点**：

- [ ] 帧是 `event: xxx` + `data: {...}` 两行结构（前端解析器按此实现）
- [ ] 事件名与载荷是否与 3.8.12 前端解析器一致（见下表）
- [ ] 结束是否有显式 `done`，`data.finishReason` 是否有值
- [ ] `reader.cancel()` 后服务端是否安静停止（控制台无报错）

| 事件 | 3.8.12 前端解析出的载荷 | 用途 |
|---|---|---|
| `start` | `{ taskID, prompt? }` | 建立任务、可拿 prompt |
| `content` | `{ token }` | 正文增量 |
| `reasoning` | `{ token }` | 思考增量 |
| `truncated` | `{ message }` | 输出被截断 |
| `error` | `{ message }` | 服务端错误 |
| `done` | `{ finishReason }` | 正常结束 |

> 以上事件名与载荷来自本机 3.8.12 前端产物（`81848` 模块的 SSE 解析器）；第 4 项只用于确认运行时是否与静态一致。

**对应决策**：P1-2 的 SSE 解析器按此表实现；若运行时多出事件或字段变化，以实测为准并回来更新方案。

**记录**：帧样例（贴 3~5 行）：

```
（粘贴）
```

---

## 5. `listModels`（推荐用 UI 触发，再复制请求）

**推荐做法**（最可靠，避免猜 `providerConfig` 字段）：

1. 打开 思源设置 → AI → 模型提供商 → 选一个已有供应商（或新增一个）
2. `F12` → Network，过滤 `listModels`
3. 点界面上的「获取模型列表」
4. 右键该请求 → **Copy → Copy as fetch**，粘贴到 Console 执行
5. 看响应里的 `models` / `contextLengths` / `displayNames` / `msg`

**判定**：

| 观察 | 结论 |
|---|---|
| `code=0`，`models` 非空 | P1-3 可用官方列表替代静态清单 |
| `code≠0` / 404 / 超时 | 端点不支持 `/v1/models` → P1-3 保留静态清单 + 手动刷新 |
| 需要 `providerConfig` 才可用 | 记录请求体字段，P1-3 按同样结构构造 |

**记录**：`code = ______`，`models 数量 = ______`，`错误 msg = ____________________`

> 备注：官方 `providerConfig` 的结构（3.8.12 前端产物）：`{ id, name/displayName, baseURL, apiKey, authType, protocol, requestTimeout, models[] }`。字段可能随版本变化，**以 Network 复制的请求为准**。

---

## 6. `testModel`（会消耗 token）

同样推荐 UI 触发：AI → 供应商 → 模型 → 「测试连接」，然后在 Network 里看 `testModel` 的请求与响应。

**判定**：

- [ ] 响应含 `available` / `matched` / `msg`
- [ ] `available=true` 时模型确实可用；`matched` 表示匹配到的模型名
- [ ] 失败时的错误文案是否可读（用于 P1-3 的错误提示）

**记录**：`available = ______`，`matched = ______`，`msg = ____________________`

---

## 7. `getSecret` / `getVariable`

先在 思源设置 → 密钥和变量 里新建：
- 密钥：名称 `STAGE0_SECRET`，值任意（如 `abc123`）
- 变量：名称 `STAGE0_VAR`，值任意

然后：

```js
(() => {
  const p = window.siyuan?.ws?.app?.plugins?.find(x => x.name === "siyuan-plugin-vite-vue-sn")
  console.log("插件实例 =", !!p)
  if (!p) return
  console.log("getSecret 类型 =", typeof p.getSecret, "getVariable 类型 =", typeof p.getVariable)
  console.log("STAGE0_SECRET 读到 =", JSON.stringify(p.getSecret?.("STAGE0_SECRET")))
  console.log("STAGE0_VAR 读到 =", JSON.stringify(p.getVariable?.("STAGE0_VAR")))
  console.log("不存在的键 =", JSON.stringify(p.getSecret?.("__STAGE0_NOT_EXIST__")))
})()
```

**判定**：

| 观察 | 结论 |
|---|---|
| `STAGE0_SECRET` 返回 `abc123` | P2-1 可选密钥源可行 |
| 返回空字符串但方法存在 | 只能读已建密钥；需引导用户先建（仍可用于 P2-1，但不能静默迁移） |
| `typeof getSecret !== "function"` | 当前版本不支持 → P2-1 放弃 |

**记录**：`getSecret = ______`，`getVariable = ______`，`不存在键 = ______`

---

## 8. 官方 action 的作用域（只读）

```js
(async () => {
  const r = await fetch("/api/ai/editor/lsActions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  })
  console.log("status =", r.status)
  console.log(await r.json())
})()
```

再检查工作区文件是否存在（用文件资源管理器）：

```
<workspaceDir>/data/storage/ai/editor/actions.json
```

**判定**：

- [ ] `lsActions` 返回动作数组（说明接口可用、动作是工作区级）
- [ ] `actions.json` 路径存在（说明保存/删除会改到用户全局动作）
- [ ] 如果要做 P2-2：必须给动作名加插件前缀，且保存/删除前明确提示用户

**记录**：`lsActions code = ______`，`动作数量 = ______`，`actions.json 存在 = 是 / 否`

---

## 9. 官方配置写入路径（只做静态确认，不调用）

已从 3.8.12 前端产物确认：官方设置写入走 **`POST /api/setting/patch`**，body 形如
`{ "ai": { ... } }`（具体 section 由前端 `patch("providers", ...)` 决定）。

需要你确认的只有两点：

- [ ] 你的思源是**本地管理员**（非只读、非发布模式）——第 1 项已记录 `readonly / isPublish`
- [ ] 你是否接受「P2-3 只做显式导入/应用，且写入前自动备份」——这是产品决策，不是技术验证

⛔ 本次不要调用 `/api/setting/patch`。

---

## 10. 结论回填表

| # | 核实项 | 观察值 | 结论（可做/需降级/不可做） |
|---|---|---|---|
| 1 | 版本与环境 | | |
| 2 | 配置明文 | | |
| 3 | editor/chat | | |
| 4 | SSE 帧 | | |
| 5 | listModels | | |
| 6 | testModel | | |
| 7 | getSecret | | |
| 8 | 官方 action 作用域 | | |
| 9 | 写入路径 / 权限 | | |

### 决策映射

| 核实结果 | 对方案的影响 |
|---|---|
| 第 3 项可用 + 第 4 项帧符合预期 | **P1-2 内核 SSE 后端可做**（默认关闭、失败回退直连） |
| 第 3 项 404 或鉴权失败 | P1-2 放弃；P1-5（文档 ID 上下文）一并放弃 |
| 第 2 项明文可读 | P1-1 官方配置作为可选源；模型映射可直接读 `conf.ai` |
| 第 2 项脱敏 | P1-1 官方源降级为「用户手填 provider/model」 |
| 第 5 项可用 | P1-3 用官方模型列表 + 静态清单 fallback |
| 第 5 项不可用 | P1-3 维持静态清单，只加「测试连接」 |
| 第 7 项可读 | P2-1 可做（显式迁移，不静默） |
| 第 8 项工作区级 | P2-2 必须加前缀 + 显式提示 |
| 第 9 项接受备份 | P2-3 做「导入/应用 + 自动备份」，否则只做导入 |

> 任何一项结论与方案假设不符，先更新方案对应小节，再动代码。
