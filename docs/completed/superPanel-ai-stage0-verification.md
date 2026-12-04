# Stage 0 运行时核实清单（超级面板 AI 接入）

> 状态：**已完成并归档**（2026-12-04）
> 用途：本清单为只读核实模板，执行完毕后保留作历史记录；后续实施以 [superPanel-ai-integration-plan.md](../superPanel-ai-integration-plan.md) 为准，本文不再更新。
> 说明：文中「记录」字段保留原始空白模板，未回填实测值。
> 配套方案：[superPanel-ai-integration-plan.md](../superPanel-ai-integration-plan.md) §6 / §7.1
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

> 只想跑第 2/3/4 项：直接使用 [附录 A 的一键脚本](#附录-a第-234-项一键脚本输出-json-报告)，会合并输出一份 JSON 报告。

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

---

## 附录 A：第 2/3/4 项一键脚本（输出 JSON 报告）

用法：

1. F12 → Console，整段粘贴，回车（约 1 分钟内返回；SSE 最多读 60s）。
2. 脚本会自动把 JSON 复制到剪贴板（不支持 `copy()` 时手动复制控制台输出）。
3. 报告里**不包含完整 API Key**：只输出 `plaintext / masked / empty / missing`、长度、前缀 4 位与后缀 2 位。

```js
(async () => {
  const startedAt = performance.now()
  const R = { generatedAt: new Date().toISOString(), env: {}, config: {}, chat: {}, sse: {} }
  let finished = false
  let timer = null

  const mask = (v) => {
    if (v === undefined) return { state: "missing" }
    if (v === null || v === "") return { state: "empty" }
    if (typeof v !== "string") return { state: "non-string", type: typeof v }
    const masked = /[*•]{2,}/.test(v)
    return {
      state: masked ? "masked" : (v.length >= 8 ? "plaintext" : "short"),
      length: v.length,
      prefix: v.slice(0, 4),
      suffix: v.slice(-2),
    }
  }

  const classifyKeys = (states) => {
    if (states.includes("plaintext")) return "plaintext"
    if (states.includes("masked")) return "masked"
    if (states.includes("empty") || states.includes("short")) return "no-key"
    return "missing"
  }

  const finish = () => {
    if (finished) return R
    finished = true
    if (timer) clearTimeout(timer)
    R.durationMs = Math.round(performance.now() - startedAt)
    R.verdicts = {
      configVisibility: R.config?.getConf?.apiKeyState || R.config?.browser?.apiKeyState || "unknown",
      chat: R.chat?.verdict || "not-run",
      sse: R.sse?.verdict || "not-run",
    }
    window.__stage0Report = R
    const out = JSON.stringify(R, null, 2)
    console.log(out)
    try {
      if (typeof copy === "function") {
        copy(out)
        console.log("✅ JSON 已复制到剪贴板，直接粘贴回给助手即可")
      } else {
        console.log("⚠️ 当前环境无 copy()，请手动复制上面的 JSON")
      }
    } catch {
      console.log("⚠️ 复制失败，请手动复制上面的 JSON")
    }
    return R
  }

  // ---------- 环境 ----------
  const sys = window.siyuan?.config?.system || {}
  R.env = {
    kernelVersion: sys.kernelVersion,
    os: sys.os,
    readonly: window.siyuan?.config?.readonly,
    isPublish: window.siyuan?.isPublish,
  }

  // ---------- 2. 配置是否明文可见 ----------
  const ai = window.siyuan?.config?.ai || {}
  const browserProviders = (ai.providers || []).map((p) => ({
    id: p.id,
    name: p.name,
    baseURL: p.baseURL,
    enabled: p.enabled,
    apiKey: mask(p.apiKey),
    models: (p.models || []).map((m) => ({ id: m.id, name: m.name, enabled: m.enabled })),
  }))
  R.config.browser = {
    editingModelId: ai.editing?.modelId ?? null,
    providers: browserProviders,
    apiKeyState: classifyKeys(browserProviders.map((p) => p.apiKey)),
  }

  try {
    const res = await fetch("/api/system/getConf", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    })
    const json = await res.json()
    const conf = json?.data?.conf || json?.data
    const confProviders = (conf?.ai?.providers || []).map((p) => ({
      id: p.id,
      name: p.name,
      baseURL: p.baseURL,
      apiKey: mask(p.apiKey),
    }))
    R.config.getConf = {
      status: res.status,
      code: json?.code,
      editing: conf?.ai?.editing ?? null,
      providers: confProviders,
      apiKeyState: classifyKeys(confProviders.map((p) => p.apiKey)),
    }
  } catch (e) {
    R.config.getConf = { error: String(e) }
  }

  // ---------- 3. chat 可用性 ----------
  const modelId = ai.editing?.modelId
    || (ai.providers || []).flatMap((p) => p.models || []).find((m) => m.enabled !== false)?.id
    || ""

  const ctrl = new AbortController()
  timer = setTimeout(() => ctrl.abort(), 60000)

  let res
  try {
    res = await fetch("/api/ai/editor/chat", {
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
      signal: ctrl.signal,
    })
  } catch (e) {
    R.chat = { modelId, error: String(e), verdict: "request-failed" }
    return finish()
  }

  const contentType = res.headers.get("content-type") || ""
  R.chat = { modelId, status: res.status, ok: res.ok, contentType }

  if (!res.ok || !contentType.includes("text/event-stream")) {
    try {
      R.chat.bodyPreview = (await res.text()).slice(0, 800)
    } catch (e) {
      R.chat.bodyPreview = String(e)
    }
    R.chat.verdict = res.status === 404
      ? "route-missing"
      : (res.status === 401 || res.status === 403 ? "auth-required" : "error-response")
    return finish()
  }

  // ---------- 4. SSE 帧 ----------
  R.chat.verdict = "sse-available"
  if (!res.body) {
    R.chat.verdict = "no-body"
    return finish()
  }
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buffer = ""
  let currentEvent = ""
  let chunkCount = 0
  let rawFirstChunk = ""
  let cancelError = null
  const events = new Set()
  const eventSeq = []
  const deadline = Date.now() + 60000

  try {
    while (Date.now() < deadline) {
      const { value, done } = await reader.read()
      if (done) break
      chunkCount++
      const text = dec.decode(value, { stream: true })
      if (!rawFirstChunk) rawFirstChunk = text.slice(0, 600)
      buffer += text
      const lines = buffer.split("\n")
      buffer = lines.pop() || ""
      for (const line of lines) {
        if (line.startsWith("event:")) {
          currentEvent = line.slice(6).trim()
          continue
        }
        if (!line.startsWith("data:") || !currentEvent) continue
        try {
          const payload = JSON.parse(line.slice(5).trim())
          events.add(currentEvent)
          if (eventSeq.length < 30) {
            const entry = { event: currentEvent, keys: Object.keys(payload || {}) }
            if (currentEvent === "content" || currentEvent === "reasoning") {
              entry.tokenPreview = String(payload.token || "").slice(0, 30)
            }
            if (currentEvent === "done") entry.finishReason = String(payload.finishReason || "")
            if (currentEvent === "error") entry.message = String(payload.message || "").slice(0, 200)
            if (currentEvent === "start") entry.hasTaskID = !!payload.taskID
            eventSeq.push(entry)
          }
        } catch {}
        currentEvent = ""
      }
      if (events.has("done") || events.has("error")) break
    }
  } catch (e) {
    R.sse.readError = String(e)
  } finally {
    try {
      await reader.cancel()
    } catch (e) {
      cancelError = String(e)
    }
  }

  R.sse = {
    readChunks: chunkCount,
    eventNames: Array.from(events),
    eventSeq,
    rawFirstChunk,
    tailBuffer: buffer.slice(0, 200),
    cancelError,
    verdict: events.has("done")
      ? "frames-ok"
      : (events.size > 0 ? "no-done-event" : "no-frames"),
  }

  return finish()
})()
```

### 报告字段说明

| 字段 | 含义 |
|---|---|
| `verdicts.configVisibility` | `plaintext` = 官方配置里的 Key 可明文读取；`masked` = 被脱敏；`no-key` = 未配置 |
| `verdicts.chat` | `sse-available` / `route-missing` / `auth-required` / `error-response` / `request-failed` |
| `verdicts.sse` | `frames-ok` = 读到 `done`；`no-done-event` = 有帧但无结束事件；`no-frames` = 连接成功但读不到事件 |
| `sse.eventSeq` | 前 30 个事件的事件名 + payload 键名（正文只保留 30 字预览） |
| `sse.rawFirstChunk` | 第一块原始帧（600 字），用于确认 `event:` / `data:` 行格式 |
| `config.*.providers[].apiKey` | 仅 `state/length/prefix/suffix`，**不含完整密钥** |

> 若 `verdicts.chat = auth-required`：先确认当前是桌面端、已登录、非发布模式；仍失败则 P1-2 需要额外的会话方案，不能直接做。

