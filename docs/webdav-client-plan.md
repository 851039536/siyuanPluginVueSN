# WebDAV 客户端功能实现计划

> **日期**：2026-12-05
> **对象**：新增 `src/features/webdav/`（功能层）与 `src/utils/webdav/`（协议层）
> **依据**：静态走查仓库当前工作区（Git 分支 `master`，与本次改动前一致）；界面参照用户提供的 RaiDrive WebDAV 连接页截图
> **方式**：静态走查 + 现状取证；未做运行时实测（文内已标注"未实测"项）
> **状态**：未实施

---

## 1. 背景与目标

### 1.1 需求来源

插件已具备 S3 兼容存储的可视化文件管理（`src/features/s3FileManager/`），但缺少 WebDAV 入口。用户希望参考 RaiDrive 的 WebDAV 连接配置界面，在插件内新增一个可用的 WebDAV 客户端：能保存多个连接、浏览远程目录、上传下载、增删改名。

### 1.2 RaiDrive 界面能力 → 插件能力对照

| RaiDrive 界面项 | 本计划处置 | 说明 |
|---|---|---|
| 虚拟驱动器（`Y: (Network)`）、模拟本地磁盘 | **不实现** | 需要 WinFsp/文件系统驱动挂载盘符，浏览器插件无此能力。以"连接名称"承载区分 |
| 地址 `https://host:port` | **实现** | 拆为协议 / 主机 / 端口 / 根路径四个字段 |
| 账户、密码、匿名 | **实现** | 匿名时隐藏账号密码；密码加密落盘 |
| 只读 | **实现** | 在客户端入口统一拦截写方法 |
| TLS/SSL（TLS 1.2） | **实现** | `TLSv1` / `TLSv1.2` / `TLSv1.3` 三档，映射到 `https.request` 的 `minVersion`/`maxVersion` |
| 超时（秒） | **实现** | 默认 100 秒，作用于单次请求 |
| 代理 | **不实现** | v1 无代理链；如后续需要，可复用 `/api/network/forwardProxy`（`src/api.ts:964-983`） |
| 容量（GB） | **部分实现** | 仅作为用量条分母；服务端支持 RFC 4331 时优先用服务端配额 |
| 带宽：下载/上传（MB/s） | **实现** | 客户端令牌桶节流，0 = 不限速；不保证服务端侧带宽 |
| 文件资源管理器（文件预览、立即获取属性、异步提交、维护修改日期、监视进程、快速复制/移动/删除） | **部分实现** | 只做"文件预览"与"复制/移动走单次 COPY/MOVE 请求"；其余是本地缓存语义，WebDAV 客户端无对应行为 |
| 覆盖目标文件 / 重命名源文件 / 跳过 | **部分实现** | v1 固定"覆盖"（`Overwrite: T`），另两种留待后续 |
| 自动 RaiDrive 后自动连接、连接时输入账号密码、文件锁 | **不实现** | 依赖 RaiDrive 自身生命周期与服务端锁语义 |

### 1.3 不在本期范围

- 盘符挂载、本地缓存（LocalCache）、透明文件系统
- WebDAV `LOCK`/`UNLOCK` 与 `If` 头
- Digest / NTLM 认证（v1 仅 Basic + 匿名）
- 断点续传、分片上传
- 服务端配额强制（只读展示，不做阻断）

---

## 2. 现状调研

### 2.1 仓库内没有 WebDAV 实现

| 检索词 | 结果 | 结论 |
|---|---|---|
| `webdav`（忽略大小写） | 仅 2 处有效命中：`src/i18n/zh_CN/gitPush.json:1005`、`:1007`（gitPush 帮助文案，指"思源同步（S3/WebDAV）"） | 与插件自身能力无关 |
| `PROPFIND` / `MKCOL` | 0 命中 | 无协议层 |
| `axios` / `XMLHttpRequest` | 0 命中 | 无第三方 HTTP 客户端 |
| `sftp` / FTP 客户端库 | 0 命中 | 无同类远程存储实现 |

### 2.2 可复用范式：`s3FileManager`

`src/features/s3FileManager/` 的结构与 WebDAV 客户端高度同构，可直接照搬骨架：

| 能力 | 现有实现 |
|---|---|
| persistent Modal 生命周期 | `src/features/s3FileManager/index.ts:19-97`（构造时创建、`init` 预热挂载并隐藏、`destroy` 清理监听与 DOM） |
| 首次可见才发网络请求 | `S3_FM_FIRST_OPEN_EVENT` + `emitCustomEvent`（`src/features/s3FileManager/types/index.ts:107`） |
| 连接配置 + 凭证加解密 | `src/features/s3FileManager/composables/useS3FmClient.ts:38-52`（读时解密）、`components/FmConfigDialog.vue`（写时 `encryptSettingStrict`） |
| TypedStorage 存储槽 | `src/features/s3FileManager/types/storage.ts:20-48` |
| 目录列表 + 面包屑 + 右键菜单 + 传输进度 + 操作日志 | `components/FmEntryList.vue`、`FmBreadcrumb.vue`、`FmContextMenu.vue`、`FmLogPanel.vue` |
| 目录缓存与渲染阈值 | `MAX_CACHE_DIRS = 30`、`RENDER_BATCH_SIZE = 200`（`types/index.ts:98-104`） |

### 2.3 可复用底层

- 请求骨架：`src/utils/s3/s3Client.ts:396-416` 用 `getNodeHttp()` 直连，含重定向上限、`rejectUnauthorized` 控制、超时设置、流式写盘（`:458-497`）。WebDAV 复用同一套"受控请求"写法，只是把签名换成 Basic 认证。
- Node 能力探测：`src/utils/nodeModules.ts:132` 的 `getNodeHttp()`，非 Electron 环境返回 `null`（移动端不可用），错误文案沿用 `src/utils/s3/types.ts:73` 的 `MSG_DESKTOP_ONLY`。
- 凭证加密：`src/utils/settingsCrypto.ts:57-75` 的 `encryptSettingStrict`（失败抛错，不允许明文降级）。
- 弹窗：`src/utils/vueAppHelper.ts:198-318` 的 `createModalVueApp`（`persistent: true` 时关闭只隐藏）。

### 2.4 构建形态无需改动

- 产物：Vite lib 模式单入口 **CJS**（`vite.config.ts:214-220`），部署时只有 `index.js` + `i18n/` + `assets/`，无 `node_modules`。
- 外部化：`vite.config.ts:237-241` 已 external `node:http` / `node:https` / `node:crypto` / `node:fs` / `node:path` / `stream` 等。
- 结论：WebDAV 协议层只用 Node 内置模块，**不需要新增 npm 依赖、不需要改 `vite.config.ts`**。

### 2.5 结论

新增 WebDAV 客户端是"新增一个 feature + 一个 utils 子目录"，不改动任何既有功能；风险集中在协议实现细节与服务端兼容性，不在架构层面。

---

## 3. 技术选型与权衡

| 决策点 | 选项 | 结论与理由 |
|---|---|---|
| 传输通道 | `node:http/https` vs 渲染进程 `fetch` | **选 Node**。`fetch` 受 CORS 约束、无法控制 TLS 版本与自签名证书、无法流式落盘；Node 与 `S3Client` 完全一致。代价：**仅桌面端** |
| 协议实现 | 自研 vs 引入 `webdav` npm 包 | **自研**。该包需要 fetch/http 适配器并会打破"零新增运行时依赖"约定；仓库 `src/utils/s3/` 已验证自研可行 |
| 连接存储 | 单 JSON 数组槽 vs 每连接一槽 | **单槽**（`webdav-connections`），读写简单；并发覆盖用串行写盘锁规避（参照 `src/features/gitPush/managers/ProjectStore.ts` 的写锁） |
| UI 形态 | Modal vs Dock | **Modal**（用户已定）。`72vw × 85vh` 常驻弹窗，左连接列表 + 右文件区；`persistent: true` 让关闭后保留状态 |
| 认证 | Basic vs Basic+Digest | **仅 Basic**。Nextcloud / 坚果云 / Alist / dufs / Nginx DAV 均支持 Basic 或应用密码；遇到 `407` 明确报错 |
| 限速 | 客户端节流 | 令牌桶按 MB/s 放行分块读写在客户端生效，属"尽力而为"，不保证链路总带宽 |

---

## 4. 协议支持矩阵

### 4.1 方法与语义

| 操作 | 方法 | 关键请求头 | 成功码 | 备注 |
|---|---|---|---|---|
| 测试连接 | `PROPFIND` | `Depth: 0`、`Content-Type: application/xml; charset=utf-8` | 207（部分服务端 200） | 目标为根路径 |
| 列目录 | `PROPFIND` | `Depth: 1` | 207 | 过滤自身 href |
| 读属性 | `PROPFIND` | `Depth: 0` | 207 | 单文件大小/时间 |
| 新建文件夹 | `MKCOL` | 无 body | 201 | 405 视为"已存在" |
| 删除 | `DELETE` | `Depth: infinity`（目录） | 204 / 200 | 目录递归删除由服务端完成 |
| 上传 | `PUT` | `Content-Type`、`Content-Length` | 201 / 204 | 同名即覆盖 |
| 下载 | `GET` | — | 200 | 流式写盘 |
| 重命名 / 移动 | `MOVE` | `Destination`、`Overwrite: T` | 201 / 204 | 同目录移动即重命名 |
| 复制 | `COPY` | `Destination`、`Depth: infinity`、`Overwrite: T` | 201 / 204 | 目录需 `Depth: infinity` |

### 4.2 认证

```
Authorization: Basic base64(username:password)
```

`anonymous === true` 时不发该头。用户名/密码中的非 ASCII 字符按 UTF-8 编码后再 base64（与服务端实现主流一致）。

### 4.3 状态码与错误归一

| 状态码 | 语义 | 用户可见文案（i18n key） |
|---|---|---|
| 401 | 凭证错误或缺失 | `webdav.errUnauthorized` |
| 403 | 无权限 / 只读目录 | `webdav.errForbidden` |
| 404 | 路径不存在 | `webdav.errNotFound` |
| 405 | 服务端不支持该方法 | `webdav.errMethodNotAllowed` |
| 407 | 要求代理或 Digest/NTLM | `webdav.errAuthUnsupported`（说明 v1 仅支持 Basic） |
| 409 | 父目录不存在 / 目标冲突 | `webdav.errConflict` |
| 423 | 被锁定 | `webdav.errLocked` |
| 507 | 存储空间不足 | `webdav.errInsufficientStorage` |
| 5xx | 服务端错误 | `webdav.errServer`（附状态码与响应首行） |
| 超时 | `req.setTimeout` 触发 | `webdav.errTimeout`（带配置秒数） |

### 4.4 PROPFIND 请求体

```xml
<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:displayname/>
    <d:resourcetype/>
    <d:getcontentlength/>
    <d:getlastmodified/>
    <d:getetag/>
    <d:getcontenttype/>
  </d:prop>
</d:propfind>
```

配额单独发一次 `Depth: 0` 请求（附加 `quota-used-bytes` / `quota-available-bytes`），失败静默忽略，不影响列举。

解析要求（`webdavXml.ts`）：

- 命名空间前缀可能是 `D:` / `d:` / `lp1:` 或默认命名空间；用正则取标签名时剥掉前缀，不假设固定前缀。
- `href` 需 `decodeURIComponent`；部分服务端返回绝对 URL（含 scheme+host），需剥离 origin 只保留 path。
- 目录判定：`<resourcetype>` 内含 `<collection>`。
- 列表首条通常是目录自身，按"规范化路径等于请求路径"过滤。
- 解析失败时抛出可读错误，不返回空列表（避免"目录像是空的"误判）。

### 4.5 路径与 URL 规则

- 内部统一以 `/` 分隔、无尾斜杠的绝对路径（`""` 表示根）。
- 发请求前：目录路径补尾斜杠（`MKCOL`、`PROPFIND`、`DELETE` 目录均需）。
- 路径段编码：`encodeURIComponent` 每段后重新用 `/` 拼接（不能整串 `encodeURI`，否则 `/` 会被保留但 `?`、`#` 处理不一致）。
- `Destination` 头：`${protocol}://${host}:${port}${basePath}/${encodedTarget}`，必须是绝对 URL。

### 4.6 TLS / 超时 / 限速

```ts
// tlsVersion → https.request 选项（"仅该版本"，对齐 RaiDrive 语义）
const TLS_OPTIONS = {
  TLSv1:   { minVersion: "TLSv1",   maxVersion: "TLSv1" },
  "TLSv1.2": { minVersion: "TLSv1.2", maxVersion: "TLSv1.2" },
  "TLSv1.3": { minVersion: "TLSv1.3", maxVersion: "TLSv1.3" },
} as const
```

- `allowSelfSigned === true` 时才设 `rejectUnauthorized: false`（默认 `false`，安全优先；与 S3 的"默认放行"不同，需在 UI 中显式开启）。
- `TLSv1` 选项在 Node 18+ / OpenSSL 3 下可能被运行时直接拒绝（未实测具体思源内置的 Electron 版本），失败时按"TLS 版本不被支持"提示用户改用 TLSv1.2。
- 超时：`req.setTimeout(timeoutSec * 1000)`，默认 100；上传按 `timeoutSec + 文件大小/限速` 估算后放宽（避免大文件被误杀），具体实现为 `max(timeoutSec, 30) * 1000` 加 60 秒缓冲。
- 限速：`createPacer(mbps)` 令牌桶。`mbps <= 0` 时返回直通函数（零开销）。上传在 `PUT` 写流分块前 `await pacer.wait(chunk.length)`；下载在 `res` 的 `data` 回调写盘前同样节流。

### 4.7 配额（RFC 4331）

服务端返回 `quota-used-bytes` / `quota-available-bytes` 时用于用量条；缺失时回退到配置的 `capacityGB`（仅作分母，用量取当前目录树浅层统计不可行，故显示为"未知"而非 0）。

---

## 5. 数据结构设计

### 5.1 `WebdavConnection`

```ts
export type WebdavProtocol = "http" | "https"
export type WebdavTlsVersion = "TLSv1" | "TLSv1.2" | "TLSv1.3"

export interface WebdavConnection {
  /** 稳定 ID（时间戳 + 随机后缀），用于列表 key 与选中态 */
  id: string
  name: string
  protocol: WebdavProtocol
  host: string
  port: number
  /** 根路径："" 表示服务器根；否则以 / 开头、不以 / 结尾 */
  basePath: string
  username: string
  /** 落盘时为 "enc:<iv>.<ciphertext>"；内存中为明文 */
  password: string
  anonymous: boolean
  readOnly: boolean
  tlsVersion: WebdavTlsVersion
  timeoutSec: number
  allowSelfSigned: boolean
  /** 0 = 不限速 */
  uploadLimitMBps: number
  downloadLimitMBps: number
  /** 0 = 不显示用量条 */
  capacityGB: number
}
```

默认值（新建连接时）：`protocol: "https"`、`port: 5006`、`basePath: ""`、`anonymous: false`、`readOnly: false`、`tlsVersion: "TLSv1.2"`、`timeoutSec: 100`、`allowSelfSigned: false`、两个限速 `0`、`capacityGB: 0`。

### 5.2 `WebdavEntry`

```ts
export interface WebdavEntry {
  /** 展示名（末段路径，已解码） */
  name: string
  /** 绝对路径，无尾斜杠，"" 为根 */
  path: string
  isFolder: boolean
  /** 字节；目录为 0 */
  size: number
  /** epoch 毫秒；解析失败为 0 */
  mtime: number
  etag: string
  contentType: string
}
```

### 5.3 偏好与日志

```ts
export interface WebdavPrefs {
  viewMode: "details" | "icons"
  sortField: "name" | "size" | "time"
  sortAsc: boolean
  lastConnectionId: string
}

export interface WebdavOpLog {
  id: string
  type: "upload" | "download" | "delete" | "move" | "copy" | "rename" | "mkdir"
  connectionName: string
  target: string      // 远程路径
  success: boolean
  message?: string    // 失败摘要，截断 200 字符
  bytes?: number
  time: string        // ISO
}
```

日志上限 200 条，整份重写（与 S3 文件管理一致）。

### 5.4 存储槽

| 槽名 | key | 内容 | 属性 |
|---|---|---|---|
| `webdav.connections` | `webdav-connections` | `WebdavConnection[]` | `sensitive: true`、`resettable: false`、`notes: "密码经 AES-GCM 加密落盘"` |
| `webdav.prefs` | `webdav-prefs` | `WebdavPrefs` | 普通 |
| `webdav.logs` | `webdav-logs` | `{ logs: WebdavOpLog[] }` | `growth: true`、`notes: "上限 200 条；整份重写"` |

加密要点：**只在保存瞬间**把明文密码换成 `enc:` 串，加载时解密；禁止对已加密串二次加密（否则换设备/重启后无法解密）。

---

## 6. 目录结构

```
src/utils/webdav/
├── types.ts            # WebdavConfig / WebdavEntry / WebdavTestResult / 默认值 / MSG_DESKTOP_ONLY
├── webdavXml.ts        # PROPFIND 请求体生成 + Multi-Status 解析 + 配额解析
├── webdavClient.ts     # WebdavClient：请求骨架 + 7 个方法 + 错误归一 + 只读拦截
└── webdavThrottle.ts   # 令牌桶节流（createPacer）

src/features/webdav/
├── index.ts            # WebdavManager 类 + registerWebdav（persistent Modal + window 监听）
├── index.vue           # 编排壳：左连接列表 / 右文件区 / 配置弹窗 / 传输条 / 日志
├── types/
│   ├── index.ts        # WebdavPrefs、WebdavOpLog、i18n 键白名单、常量
│   ├── storage.ts      # WebdavStorage：3 个 TypedStorage 槽
│   └── i18n.ts         # getWebdavI18n 白名单取值（避免 undefined 拼进提示）
├── composables/
│   ├── useWebdavManager.ts   # 连接 CRUD（加解密）、选中连接、客户端实例、串行写盘
│   ├── useWebdavBrowse.ts    # PROPFIND 列举 + LRU 缓存 + 排序
│   ├── useWebdavOps.ts       # mkdir / rename / move / copy / delete / upload / download / preview
│   └── useWebdavLogs.ts      # 操作日志读写与截断
├── components/
│   ├── WdConnectionList.vue
│   ├── WdConnectionDialog.vue
│   ├── WdBrowser.vue
│   ├── WdTransferBar.vue
│   └── WdLogPanel.vue
├── styles/
│   ├── index.scss
│   ├── _mixins.scss
│   └── <component>.scss
└── README.md
```

约束：`src/utils/webdav/` 只依赖 Node 内置模块与 `src/utils/nodeModules.ts`，**不得反向 import 任何 feature**；UI 原子组件从 `src/components/*.vue` 全路径导入（无 barrel）。

---

## 7. 实施步骤（M1–M6）

### M1 协议层 + 单测

产出 `src/utils/webdav/{types,webdavXml,webdavClient,webdavThrottle}.ts`。

- `WebdavClient` 构造函数接 `WebdavConfig`，内部维护 `baseUrl`、认证头、TLS/超时/限速配置。
- 统一私有入口 `request(method, path, { headers, body, depth, saveToPath, onProgress })`，返回 `{ ok, status, headers, text() }`，模仿 `S3Client.sendRequest` 的形状以便复用现有调用习惯。
- 只读连接：`put/mkdir/remove/move/copy` 首行抛 `webdav.errReadOnly`。

验收：`webdavXml.spec.ts`（三种命名空间前缀、目录判定、href 解码与 origin 剥离、非 207 响应、配额缺失）、`webdavUrl.spec.ts`（basePath 归一、Destination 生成、中文/空格/`#` 编码）通过。

### M2 功能骨架 + 注册链路

按 §8 清单落地 10 处改动，确保 `pnpm typecheck` 通过（`_AssertAllCovered` 是硬门禁）。

验收：`pnpm typecheck`、`pnpm validate:icons`、`pnpm audit:storage` 全绿；插件加载后超级面板出现卡片，点击"打开"弹出空面板（无连接空态）。

### M3 连接 CRUD + 配置弹窗

- `useWebdavManager`：`add / update / remove / duplicate / select`，保存串行化（`runExclusive` 式写锁）。
- `WdConnectionDialog`：字段按 §1.2 对照表；"测试连接"调用 `client.testConnection()`，用 `Tag`（success/danger）+ `Message` 呈现；保存前校验 host/port/账号。
- 左侧列表：名称、协议徽章、只读标记、连接状态点；右键 `TieredMenu` 提供编辑/复制/删除（删除走 `ConfirmDialog`）。

验收：新建 → 测试成功 → 保存 → 关闭插件重开，连接仍在且密码可用；错误密码显示 `errUnauthorized`。

### M4 浏览

- `useWebdavBrowse`：`list(path)` → `PROPFIND Depth:1` → 过滤自身 → 排序；LRU 缓存 30 个目录；`RENDER_BATCH_SIZE = 200` 增量渲染。
- `WdBrowser`：工具栏（返回上级、刷新、新建文件夹、上传、下载、删除、重命名）+ 面包屑 + 条目表（名称/大小/修改时间，目录排在文件前）。
- 双击目录进入，双击文件按类型预览：图片（`GET` → Blob URL）、文本（`< 5MB` 时解码展示），其余提示下载。

验收：中文目录、含空格路径、深层路径可正常进入/返回；刷新后列表与服务器一致。

### M5 操作 + 传输 + 日志

- 上传：Electron 渲染进程取 `File` → `arrayBuffer()` → `PUT`；`> 200MB` 先提示内存风险并询问是否继续；同名覆盖前 `ConfirmDialog`。
- 下载：`GET` 流式写盘（复用 `s3Client` 的 pipe 顺序：**先 pipe 再挂 data 计数**），默认目录沿用 `diskBrowser` 的桌面路径解析；进度进 `WdTransferBar`。
- 重命名（`MOVE` 同目录）、移动/复制（跨目录 `MOVE`/`COPY`）、新建文件夹（`MKCOL`）、删除（`DELETE` + 确认）。
- 每次操作写 `WebdavOpLog`，失败 `showMessage(..., "error")`。

验收：4 类操作均成功且日志可查；只读连接下按钮禁用、直接调用 API 也抛错。

### M6 校验与联调

跑完 §11 全部静态命令与手工用例，补 `src/features/webdav/README.md`，更新 `docs/README.md` 状态列。

---

## 8. 注册链路清单

| # | 文件 | 改动 | 依据（行号为当前基线） |
|---|---|---|---|
| 1 | `src/features/config.ts` | `FEATURE_CONFIG` 增 `{ id: "webdav", defaultTitle: "WebDAV 客户端", defaultDesc: "连接 WebDAV 服务器浏览、上传、下载与管理远程文件", titleI18nKey: "webdav.title", descI18nKey: "webdav.description", actions: [{ key: "openWebdav", label: "打开" }] }` | 条目范式见 `:324-334`（s3FileManager） |
| 2 | `src/features/config.ts` | `DESKTOP_ONLY_FEATURE_IDS` 增 `"webdav"` | `:403-414` |
| 3 | `src/components/kit/icons.ts` | `FEATURE_ICONS.webdav = { icon: "mdi:folder-cloud", color: "#3b82f6" }` | 只改真源，`src/config/icons.ts` 不新增；样例 `:250` |
| 4 | `src/config/settings.ts` | `PluginSettings` 增 `enableWebdav: boolean`；`DEFAULT_SETTINGS` 设 `true` | 映射函数 `:185-195` 对 `webdav` 天然得 `enableWebdav` |
| 5 | `src/features/index.ts` | `export { registerWebdav } from "./webdav"`；`_Registered` 增 `"webdav"` | `:119-135` 的反向断言会强制此步 |
| 6 | `src/index.ts` | `registerFeatures()` 增 `if (canRegister("webdav", s.enableWebdav)) registerWebdav(this)`；`DESTROYABLE_KEYS` 增 `"__webdav"` | `:262-315`、`:110-142` |
| 7 | `src/features/superPanel/types/index.ts` | `ACTION_EVENT_MAP` 增 `openWebdav: { event: "openWebdav" }` | `:82-97`，仅收录真实 action |
| 8 | `src/App.vue` | `addWindowListener("openWebdav", ...)`：有 `__webdav` 则 `instance.open()`，否则提示未启用 | 照抄 `:189-198` 的 AI 生成分支 |
| 9 | `src/config/storage/jsonSlots.ts` | 增 3 个槽（见 §5.4） | 格式对齐 `:146-155` |
| 10 | `src/i18n/zh_CN/webdav.json`、`src/i18n/en_US/webdav.json` | 单命名空间 `webdav` + 扁平键 | 格式对齐 `src/i18n/zh_CN/diskBrowser.json`；改完跑 `pnpm i18n:merge` |
| 11 | `src/features/webdav/README.md` | 功能说明、协议矩阵、平台限制、已知不支持项 | `AGENTS.md` 每功能 README 硬规则 |

i18n 至少包含：`title`、`description`、`notEnabled`、`connections`、`newConnection`、`editConnection`、`deleteConnection`、`testConnection`、`testSuccess`、`testFailed`、`anonymous`、`readOnly`、字段标签（protocol/host/port/basePath/username/password/tlsVersion/timeout/capacity/uploadLimit/downloadLimit/allowSelfSigned）、操作名（upload/download/mkdir/rename/delete/move/copy/preview/refresh/up/root）、状态与错误（§4.3 全部 key）。

---

## 9. 风险与回退

| 风险 | 影响 | 处置 |
|---|---|---|
| persistent Modal 预热挂载增加启动开销 | 每个用户启动时多一次隐藏 Vue mount（与 s3FileManager 同量级） | 若实测影响明显，把 `DEFAULT_SETTINGS.enableWebdav` 改为 `false`，由用户在超级面板开启 |
| 单槽整份重写在并发保存时互相覆盖 | 连接列表丢失 | `useWebdavManager` 用串行队列（Promise 链）包住所有写操作，并在 UI 保存期间禁用按钮 |
| `allowSelfSigned` 默认关闭导致自签名服务器首次连接失败 | 用户困惑 | 错误文案中直指"证书不受信任，可在连接设置中开启'允许自签名证书'" |
| 密码为应用层加密（内置密钥） | 防偶然泄露，不防反编译 | 与现有 `settingsCrypto.ts` 边界一致；README 明示 |
| 大目录（10k+ 条目）渲染卡顿 | 面板无响应 | 200 条增量渲染 + 分页/加载更多；未实测上限，需在 M6 用生成数据验证 |
| TLSv1 选项被现代 OpenSSL 拒绝 | 连接报错 | 错误归一为"该 TLS 版本不被当前运行环境支持" |
| 上传大文件整读内存 | 内存峰值 | `> 200MB` 前置确认；v1 不做分片 |
| 中文/特殊字符路径编码错误 | 404 | 统一"逐段 `encodeURIComponent`"并有单测覆盖 |

---

## 10. 验证方案

### 10.1 静态检查（必须全绿）

```bash
pnpm typecheck
pnpm lint
pnpm validate:icons
pnpm i18n:merge && pnpm i18n:verify
pnpm audit:storage
pnpm test
pnpm build
```

### 10.2 新增单测

| 文件 | 用例 |
|---|---|
| `src/utils/webdav/webdavXml.spec.ts` | `D:` / `d:` / `lp1:` 三种前缀；`collection` 判目录；href 解码；绝对 href 剥离 origin；非 207 抛错；配额字段缺失返回 `null` |
| `src/utils/webdav/webdavUrl.spec.ts` | `basePath` 归一（`/`、`/a/`、`a`）；`Destination` 绝对 URL；中文/空格/`#` 编码；目录补尾斜杠 |

### 10.3 端到端手工用例

1. 起本地服务端（二选一）：
   ```bash
   # A：rclone（已安装则直接用）
   rclone serve webdav --addr 127.0.0.1:5006 ./tmp-webdav --user kai --pass 123456

   # B：wsgidav
   pip install wsgidav cheroot
   wsgidav --host=127.0.0.1 --port=5006 --root=./tmp-webdav --auth=anonymous
   ```
2. `pnpm dev`（热重载到思源工作区）或 `pnpm build` 后手动安装 `dist/`。

| # | 用例 | 预期 |
|---|---|---|
| 1 | 新建连接 `http://127.0.0.1:5006`，账号 `kai/123456`，测试连接 | 成功徽章 |
| 2 | 错误密码测试 | `401` → 认证失败文案 |
| 3 | 匿名连接（wsgidav） | 可浏览 |
| 4 | 进入多级中文目录后返回上级 | 面包屑与列表正确 |
| 5 | 新建文件夹（中文名） | 服务端出现该目录 |
| 6 | 上传 5MB 文件，下载限速 1MB/s | 进度条推进且耗时约 5 秒量级 |
| 7 | 下载同名到本地 | 文件大小/内容一致 |
| 8 | 重命名、移动、复制 | 目标存在、源状态符合预期 |
| 9 | 删除非空目录 | 递归删除成功（`Depth: infinity`） |
| 10 | 只读连接 | 所有写按钮禁用；越权调用抛错 |
| 11 | 超时设 1 秒访问不通的地址 | 超时文案，非白屏 |
| 12 | 关闭面板再打开、禁用再启用插件 | 状态保留；无残留 Modal DOM；`window` 上 `openWebdav` 监听只有一处 |

### 10.4 回归重点

- `src/config/storage/registry.spec.ts`（槽位 owner/命名/敏感 notes）全绿。
- `src/i18n/i18nCoverage.spec.ts` 全绿（新增分片不破坏既有分组）。
- 超级面板其余卡片 action 不受 `ACTION_EVENT_MAP` 新增项影响。

---

## 11. 参考实现

| 参考 | 用途 | 使用方式 |
|---|---|---|
| RaiDrive（闭源，官方未发布开源版本） | 界面字段与交互参照 | 只对照截图，不依赖源码 |
| `perry-mitchell/webdav-client`（TypeScript） | 方法语义（`getDirectoryContents` / `createDirectory` / `moveFile` / `copyFile` / `putFileContents` / `getFileContents`） | 只借鉴命名与行为，不引入依赖 |
| `rclone` 的 `serve webdav` | 本地联调服务端 + WebDAV 实现细节参照 | 开发期命令行工具 |
| `dufs` | 轻量 WebDAV 服务端，可作兼容性对照 | 可选联调工具 |
| `src/utils/s3/`（本仓库） | 请求骨架、重定向、流式落盘、错误归一 | 直接复用写法 |

> 说明：RaiDrive 为闭源商业软件，官方未提供开源版本；本计划的"参考开源项目"指上表中的协议客户端与服务端实现，均不作为运行时依赖。

---

## 12. 证据索引与完成后动作

### 12.1 关键证据（文件:行号，基线为当前工作区）

| 结论 | 证据 |
|---|---|
| 无 WebDAV 实现 | `src/i18n/zh_CN/gitPush.json:1005`、`:1007`（仅文案） |
| Modal helper | `src/utils/vueAppHelper.ts:198-318` |
| Dock helper（本期不用） | `src/utils/vueAppHelper.ts:61` |
| Node HTTP 直连范式 | `src/utils/s3/s3Client.ts:396-416`、流式写盘 `:458-497` |
| 桌面端判定 | `src/utils/nodeModules.ts:132`；文案 `src/utils/s3/types.ts:73` |
| 凭证加密 | `src/utils/settingsCrypto.ts:57-75` |
| 功能注册门控 | `src/index.ts:262-315`；销毁清单 `:110-142` |
| 存储注册表 | `src/config/storage/jsonSlots.ts:146-155` |
| 桌面端功能清单 | `src/features/config.ts:403-414` |
| 编译时功能覆盖断言 | `src/features/index.ts:119-135` |
| action → 事件映射 | `src/features/superPanel/types/index.ts:82-97` |
| 事件监听入口 | `src/App.vue:189-198` |

### 12.2 实施完成后需同步

1. `docs/README.md`：本文档状态列改为"已实施（日期）"，实施完成后按 `docs/README.md` § 五第 2 条 `git mv` 进 `docs/completed/`。
2. `src/features/webdav/README.md`：记录最终协议支持矩阵与实际限制。
3. `AGENTS.md`：若新增了通用约定（例如远程存储协议层的放置规范），补相应分片。
