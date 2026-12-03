# Everything 搜索去外置程序化：可行性评估与实施计划

> **日期**：2026-12-03
> **对象**：`src/features/everythingSearch/`（文件搜索 Tab；缓存清理 Tab 不在本次范围）
> **基线**：`HEAD 2caefc5d`（工作区另有 s3Backup 未提交改动，与本文无关）
> **依据**：静态走查（`文件:行号`）+ 本机只读基准（Windows 11 / Node 24.15.0，**非 Electron 渲染进程**）
> **方式**：只读审查与实测；**未修改任何源代码**
> **状态**：未实施。本文是决策与实施计划，不是已落地结论。

---

## 一、结论摘要

### 1.1 一句话结论

**按「搜索不依赖外置程序」的目标，技术上可行；但无法在「零管理员权限 + 零子进程 + 零原生模块」约束下复刻 Everything 的全盘即时搜索体验。** 可行的是「用户指定搜索根 + 自建受限索引 / 扫描」的内置引擎，Everything 降级为可选加速器。

### 1.2 可行性矩阵

| 目标 | 是否可行 | 结论与代价 |
|---|---|---|
| 去掉对外置 Everything 的**硬依赖**（未安装也能搜索） | ✅ 可行 | 内置引擎 + 可选 Everything 适配器；需要新增索引/扫描基础设施 |
| 保持**全盘（C:/D:）即时搜索**、结果与 Everything 同量级 | ❌ 不可行 | 需要读 NTFS MFT / USN 日志（管理员 + 原生能力）或常驻服务；当前运行环境不具备 |
| 用户指定目录（桌面/文档/项目/下载等）内**秒级搜索** | ✅ 可行 | 首次建索引需数十秒到数分钟；之后查询走内存索引 |
| 完全移除 HTTP 配置、ServiceWarning 等 Everything 专属 UI | ✅ 可行 | 属于 UI/i18n 改造，无技术障碍 |
| 保持现有全部 Everything 语法（`attrib:`/`dupe:`/`child:` 等） | ⚠️ 部分可行 | 常用语法可实现；少数高成本语法需降级或明确不支持 |
| 移动端可用 | ❌ 不建议 | 内置引擎依赖 Node `fs`；应将本功能明确为桌面端专属（现状未做该门控） |

### 1.3 关键数字（本机实测，详见 §四）

| 指标 | 实测值 | 含义 |
|---|---|---|
| 异步目录遍历（只读名称/类型，不含 `stat`） | 约 **1.1 万文件/秒** | 100 万文件首建约 1.5 分钟（理想热缓存） |
| 异步目录遍历 + 每文件 `stat` | 约 **0.5 万文件/秒** | 100 万文件首建约 3.5 分钟（热缓存） |
| 同步 `readdirSync` + `statSync` | 约 **0.3 万文件/秒** | 同步实现会明显更慢，且阻塞渲染进程 |
| 100 万条索引对象内存 | 约 **168 MB**（176 B/条） | 全量对象化索引的内存成本不可忽略 |
| 30 万条索引对象内存（按同口径推算） | 约 **50–65 MB** | 建议首版条目上限设在此量级 |

> 以上为宿主 Node 24 的只读基准，**未在思源 Electron 渲染进程中复测**；冷盘、杀软实时扫描、机械盘会让结果再慢 1–3 倍。数字用于判断数量级，不作为验收承诺。

---

## 二、现状：依赖到底在哪

### 2.1 依赖面

文件搜索 Tab 的完整链路是：

```
Vue 面板 → useFileSearch → api.ts（fetch http://host:port/?search=...）
        → Everything HTTP 服务 → Everything 本地索引（NTFS MFT）
```

也就是说，**代码侧依赖的只是一个 HTTP 查询接口**，真正的索引能力在 Everything 进程内。缓存清理 Tab 已经完全不依赖 Everything（`cacheScan/` 全部走 Node `fs`），本次不需要动。

### 2.2 耦合点清单

| # | 位置 | 内容 | 改造影响 |
|---|---|---|---|
| C1 | [`api.ts:54-57`](../src/features/everythingSearch/api.ts#L54-L57) | `EverythingConfig { host, port }` | 需改为「引擎模式 + 内置引擎配置 + Everything 可选配置」 |
| C2 | [`api.ts:74-91`](../src/features/everythingSearch/api.ts#L74-L91) | `checkEverythingService()` 探活 | 由「服务探活」改为「引擎状态探测」 |
| C3 | [`api.ts:155-218`](../src/features/everythingSearch/api.ts#L155-L218) | `buildSearchPlan()` 组装 Everything URL 参数 | 需抽出结构化查询模型；Everything 仅作适配器 |
| C4 | [`api.ts:256-281`](../src/features/everythingSearch/api.ts#L256-L281) | 针对 Everything 1.4.1.1032 的排序降级重试 | 内置引擎不需要；保留为 Everything 适配器内部细节 |
| C5 | [`api.ts:286-313`](../src/features/everythingSearch/api.ts#L286-L313) | `searchFiles()` 唯一搜索入口 | 改为引擎路由入口 |
| C6 | [`utils.ts:46-87`](../src/features/everythingSearch/utils.ts#L46-L87) | `buildSearchQuery()` 拼 Everything 表达式 | 内置引擎需要结构化查询；该函数降级为 Everything 适配器专用 |
| C7 | [`utils.ts:222-238`](../src/features/everythingSearch/utils.ts#L222-L238) | `parseEverythingDate()` 猜 FILETIME/毫秒/秒 | 内置引擎直接产出 `mtimeMs`，不再需要猜格式 |
| C8 | [`useFileSearch.ts:69-72`](../src/features/everythingSearch/composables/useFileSearch.ts#L69-L72) | `serviceAvailable` / `checkService` | 改为引擎状态（未建索引/构建中/就绪/降级/错误） |
| C9 | [`useFileSearch.ts:83-131`](../src/features/everythingSearch/composables/useFileSearch.ts#L83-L131) | `run()` 搜索状态机 | 保留竞态序号/防抖；搜索实现改走引擎 |
| C10 | [`index.vue:66-70`](../src/features/everythingSearch/index.vue#L66-L70) | `ServiceWarning` 服务未连接提示 | 替换为引擎状态条（Everything 模式下才提示 HTTP） |
| C11 | [`index.vue:81-85`](../src/features/everythingSearch/index.vue#L81-L85) | `DialogFooter` 传 `config`（host/port） | 移入 Everything 高级配置，默认隐藏 |
| C12 | [`index.vue:290-301`](../src/features/everythingSearch/index.vue#L290-L301) | 面板打开时 `checkService()` | 改为 `ensureEngineReady()`（可能触发索引加载） |
| C13 | [`DialogFooter.vue:1-71`](../src/features/everythingSearch/components/DialogFooter.vue#L1-L71) | host/port 输入 | 改为引擎模式切换 + Everything 高级项 |
| C14 | [`ServiceWarning.vue:1-50`](../src/features/everythingSearch/components/ServiceWarning.vue#L1-L50) | Everything HTTP 未启动文案 | 改为通用引擎状态提示 |
| C15 | [`types/storage.ts:14-18`](../src/features/everythingSearch/types/storage.ts#L14-L18) | `DEFAULT_CONFIG`（localhost:80） | 新增引擎模式默认值，保留旧字段用于迁移 |
| C16 | [`types/index.ts:35-50`](../src/features/everythingSearch/types/index.ts#L35-L50) | `SearchOptions` 从 `EverythingSearchOptions` 派生 | 改为从结构化查询选项派生 |
| C17 | [`jsonSlots.ts:236-243`](../src/config/storage/jsonSlots.ts#L236-L243) | 4 个 everythingSearch JSON 槽 | 新增引擎配置槽 |
| C18 | [`src/index.ts:284`](../src/index.ts#L284) | `if (s.enableEverythingSearch) registerEverythingSearch(this)` | 未做桌面端门控；内置引擎依赖 Node fs，应补门控 |
| C19 | [`config.ts:390-401`](../src/features/config.ts#L390-L401) | `DESKTOP_ONLY_FEATURE_IDS` 不含 `everythingSearch` | 建议补入（与 C18 同批） |
| C20 | [`i18n/zh_CN/everythingSearch.json:62-88`](../src/i18n/zh_CN/everythingSearch.json#L62-L88) | 高级语法帮助宣传 `attrib:`/`child:`/`dupe:` 等 | 内置引擎需按实际支持能力裁剪文案 |
| C21 | [`README.md:25`](../src/features/everythingSearch/README.md#L25) | 安全声明「**不递归全盘**」 | 内置索引默认只扫用户指定根，才能与既有安全口径一致 |

### 2.3 可直接复用的部分

| 能力 | 现有实现 | 复用方式 |
|---|---|---|
| 结果操作（打开/定位/复制/移入回收站） | `useResultActions.ts` + `shellChannels.ts` | **完全不动**；引擎只负责返回结果 |
| 删除守卫 | `utils.ts:172-192` `isProtectedPath()` | 扫描默认排除与删除守卫共用同一判定 |
| 递归遍历/取消/让出事件循环 | `cacheScan/fsUtils.ts` | 抽出公共扫描原语（或复制最小实现，避免跨语义耦合） |
| 竞态守卫/防抖/配置持久化 | `useFileSearch.ts`、`useSearchConfig.ts` | 保留骨架，仅替换搜索实现 |
| 大索引落盘范式 | `gitPush/managers/indexIo.ts`（NDJSON + 原子写） | 直接复用模式；**不要引入 SQLite**（见 `docs/参考/persistence.md`） |
| 插件数据目录解析 | `utils/pluginDataDir.ts` | 索引统一放 `<workspace>/data/storage/petal/<plugin>/everything-search-index/` |

---

## 三、技术边界：为什么不能直接复制 Everything

### 3.1 运行环境事实

- 思源插件运行在 Electron 渲染进程，**有 Node `fs`**：`cacheScan` 已在生产使用 `require("node:fs")`（经 [`nodeModules.ts`](../src/utils/nodeModules.ts) 容错加载）。
- 没有管理员权限、没有常驻服务、没有原生扩展机制；插件打包只产出 JS/CSS。
- 模块现有安全模型明确承诺：**零子进程、零 PowerShell/cmd/WMI、不递归全盘**（[`README.md:25`](../src/features/everythingSearch/README.md#L25)）。
- 面板有 overlay 与独立浮动窗口两种承载（[`index.vue:3-24`](../src/features/everythingSearch/index.vue#L3-L24)），是两个渲染上下文，存在并发建索引的可能。

### 3.2 被排除的方案

| 方案 | 为什么不可行 / 不采用 |
|---|---|
| 直接读 NTFS MFT 或 USN Journal | 需要以管理员身份打开卷句柄（`\\.\C:`），并在 JS 中解析 NTFS 结构；当前插件无原生模块、无管理员权限，安全风险与工程量都远超收益 |
| 使用 Everything SDK / `es.exe` / `Everything.exe -search` | 仍是外置程序或 DLL，正是本次要去掉的目标；且会引入子进程/原生加载特征 |
| 调用 PowerShell `Get-ChildItem` / `cmd dir` / `where.exe` | 子进程 + 脚本宿主，直接违反模块安全模型（历史审查 F1 已明令禁止） |
| 走 Windows Search 系统索引（COM / OLE DB） | Node 无 COM 绑定；需要原生 ffi 模块；系统索引未必覆盖用户目标目录 |
| 依赖浏览器/Chromium 文件系统 API | Electron 渲染进程无任意路径遍历能力；`showDirectoryPicker` 也不适用于后台索引 |
| 默认全盘递归扫描 | 与 README 安全承诺冲突；按实测 100 万文件需数分钟，且杀软对大范围磁盘遍历敏感 |
| 引入 SQLite / 原生数据库 | 仓库已于 2026-11-14 移除 SQLite；同步目录持有文件句柄会导致思源同步失败（`docs/参考/persistence.md`） |

> **结论**：可行的只剩下「插件自己遍历用户指定目录，并在内存/裸文件中维护受限索引」这一条路。

---

## 四、本机实测基准

### 4.1 方法

只读脚本（未写入任何项目文件），在 Windows 11 + Node 24.15.0 下执行：

1. **同步遍历 + stat**：`fs.readdirSync(..., { withFileTypes: true })` + `fs.statSync()`，限时 15 秒，根 `C:\Users\<user>`。
2. **异步遍历（名称/类型）**：`fs.promises.readdir(..., { withFileTypes: true })`，限时 12 秒，同一根。
3. **异步遍历 + stat**：同上，并对每个文件 `fs.promises.stat()`，限时 12 秒。
4. **整树完成度对比**：根 `E:\demo`（149,275 文件 / 24,930 目录），比较手动递归与 `fs.readdir({ recursive: true })`。
5. **内存估算**：构造 100 万个 `{name, dirIndex, size, mtime}` 对象，读取 `heapUsed` 增量。

### 4.2 结果

| 实验 | 规模 | 耗时 | 吞吐 |
|---|---|---|---|
| 同步遍历 + `statSync` | 6,740 目录 / 41,847 文件 | 15.0s（超时截断） | ≈ 2,800 文件/秒 |
| 异步遍历（无 stat） | 15,350 目录 / 140,865 文件 | 12.7s（超时截断） | ≈ 11,100 文件/秒 |
| 异步遍历 + `stat` | 6,247 目录 / 60,759 文件 | 12.6s（超时截断） | ≈ 4,800 文件/秒 |
| 手动递归（E:\demo，完整跑完） | 24,931 目录 / 149,275 文件 | 20.0s | ≈ 7,500 文件/秒 |
| `fs.readdir({ recursive: true })`（E:\demo） | 同上 | 48.5s | ≈ 3,100 文件/秒 |
| 100 万索引对象堆内存 | 1,000,000 条 | — | ≈ 168 MB（176 B/条） |

### 4.3 推论

| 场景 | 推算 | 结论 |
|---|---|---|
| 10 万文件（典型项目 + 文档目录） | 名称遍历 ≈ 10s；含 stat ≈ 20s | 首次建索引可接受，需进度与取消 |
| 50 万文件 | 名称遍历 ≈ 45s；含 stat ≈ 2min | 需要持久化，否则每次启动重建不可接受 |
| 100 万文件（接近全盘） | 名称遍历 ≈ 1.5min；含 stat ≈ 3.5min | 全盘默认索引不现实；只适合用户显式选择 |
| 查询 10 万条内存索引 | 字符串匹配 + 排序 ≈ 数十毫秒 | 满足「输入后快速出结果」 |
| 查询 100 万条对象索引 | 内存 ≈ 168MB + 匹配/排序开销 | 不适合作为默认；需紧凑结构或分根加载 |

### 4.4 可信度说明

- 宿主 Node 24 的 `fs` 与 Electron 内置 Node 版本、参数不同；**未在思源渲染进程内实测**。
- 第二次运行会命中系统文件缓存，顺序会影响结果（`recursive: true` 那一项明显受此影响）。
- 杀软实时防护、OneDrive 占位文件、机械盘会让数字显著变差。
- 因此本文只用它判断「分钟级 vs 秒级」「几十 MB vs 几百 MB」，不据此写死验收阈值。

---

## 五、方案对比与推荐

| 方案 | 首次可用 | 查询延迟 | 磁盘占用 | 内存 | 实现复杂度 | 与现有安全模型 |
|---|---|---|---|---|---|---|
| **A. 纯按需扫描**：每次搜索实时遍历根目录 | 立即可用 | 10 万文件 ≈ 10–20s | 0 | 低 | 低 | ✅ 不建持久索引 |
| **B. 会话内存索引**：首次搜索建，关面板即丢 | 首次 10–60s | 数十毫秒 | 0 | 中 | 中 | ✅ 不落盘 |
| **C. 持久化受限索引**：落盘 + 增量刷新（推荐） | 首次 10s–数分钟 | 数十毫秒 | 约 8–10MB/10 万条 | 中 | 高 | ✅ 只扫用户指定根 |
| **D. Everything 可选加速**（叠加在 A/B/C 上） | 已装即秒开 | 秒级 | 0 | 低 | 低 | ✅ 只是 HTTP 查询 |

### 5.1 推荐组合

**C + D，B 作为 C 的降级路径。**

- 默认引擎：`builtin`（C）。
- 用户在设置中显式选择 `everything` 时，走现有 `api.ts` 实现（D）。
- 索引不可用（无 Node / 数据目录不可写 / 索引损坏）时，降级为 B（本次会话内存索引）。
- 用户手动触发「重建索引」或打开面板时索引过期才构建，**不在插件启动时自动全盘扫描**（对齐 README 安全口径）。

### 5.2 为什么不是 A 或 B 单独

- **A 单独不可行**：搜索框是「输入即搜」+ 500ms 防抖；每次按键重扫 10 万文件会持续卡顿，用户体感远差于 Everything。
- **B 单独可接受但不完整**：每次重启插件/思源都要重建；对 10 万以上目录，首次等待会在每次启动重复出现。
- **C 单独可接受但不必要**：如果用户已装 Everything，强制内置索引会浪费磁盘与首次等待；保留 D 作为可选加速更务实。

---

## 六、推荐方案设计

### 6.1 引擎抽象（Phase 0）

新增目录 `src/features/everythingSearch/engines/`：

```
engines/
├── types.ts          # SearchEngine 接口、结构化查询、状态、错误码
├── builtin/
│   ├── index.ts      # BuiltinEngine：实现 SearchEngine
│   ├── scanner.ts    # 只读递归扫描（可取消 / 可让出事件循环）
│   ├── indexStore.ts # 索引落盘/加载/原子写/版本校验
│   ├── query.ts      # 查询解析（关键词 / ext: / type: / size: / path: ...）
│   ├── matcher.ts    # 匹配、过滤、排序、截断
│   └── *.spec.ts
└── everything/
    ├── index.ts      # EverythingEngine：包装现有 api.ts
    └── adapters.ts   # 结构化查询 → Everything 表达式
```

核心接口（示意）：

```ts
export interface FileSearchQuery {
  keyword: string
  matchCase: boolean
  matchWholeWord: boolean
  matchPath: boolean
  regex: boolean
  type: "all" | "file" | "folder"
  emptyFolders: boolean
  minSize: number
  maxSize: number
  includePaths: string[]
  excludePaths: string[]
  maxResults: number
  sort: "name" | "path" | "size" | "date_modified"
  ascending: boolean
}

export interface SearchEngine {
  readonly id: "builtin" | "everything"
  /** 引擎可用性/索引状态（不发起搜索） */
  probe(signal?: AbortSignal): Promise<EngineStatus>
  /** 统一搜索入口；实现内部负责取消与降级 */
  search(query: FileSearchQuery, ctx: { signal?: AbortSignal }): Promise<FileSearchResult[]>
  dispose(): void
}
```

收益：

- `useFileSearch` 只依赖接口，不再出现 `host/port` 概念。
- Everything 专属缺陷（`sort` 降级、FILETIME 解析）被封装在 `engines/everything/`，不污染内置引擎。
- 未来若增加第三种引擎（如系统索引）无需再改 UI。

### 6.2 查询模型与语法支持矩阵

现有实现把用户输入直接当 Everything 表达式透传；内置引擎必须自己解析。建议第一版支持：

| 语法 / 选项 | 第一版 | 说明 |
|---|---|---|
| 普通关键词、空格分词（AND） | ✅ | 与现有体感一致 |
| `"精确名称"` | ✅ | 引号内不拆分 |
| `!` NOT、竖线 OR | ✅ | 需明确优先级：`!` > AND > 竖线 OR |
| `*` / `?` 通配符 | ✅ | 转换为安全正则（转义其余字符） |
| `ext:pdf` / `ext:jpg`、`ext:png` | ✅ | 扩展名精确匹配；多值用竖线分隔 |
| `type:file` / `type:folder` | ✅ | 对应扫描时的 entry 类型 |
| `size:>10mb` / `size:<1gb` | ✅ | 复用现有单位换算 |
| `path:D:\docs` / `parent:D:\docs` | ✅ | 路径前缀匹配（OR 语义） |
| `empty:` | ✅ | 空文件夹模式（现有 UI 已有入口） |
| `len:>260` | ✅ | 路径长度过滤，成本低 |
| `datemodified:today` 等 | ⚠️ 二期 | 需要日期解析与本地时区处理，先不在帮助面板宣传 |
| `attrib:H` | ❌ | Node `fs` 不直接暴露 Windows 属性位；需额外系统调用 |
| `child:*.md` | ❌ | 需要「子项匹配」语义，扫描期成本高 |
| `dupe:` | ❌ | 需要哈希/大小分组，超出文件搜索范畴 |
| 正则（UI 开关） | ⚠️ 有限支持 | 限制 pattern 长度；逐条 `RegExp.test` 有灾难性回溯风险，需在 UI 提示 |

**行为修正**：现有 `buildSearchQuery()` 对多个 `includePaths` 逐条追加 `path:"..."`，在 Everything 里是 AND，两个不同根目录会互相排除。内置引擎按「任一 include 命中」实现（OR），Everything 适配器同步改为 `(path:"a" | path:"b")`。这属于**有意的语义修正**，需在 README/发布说明标注。

### 6.3 内置扫描器

```ts
interface ScanRoot { path: string; label?: string }

interface ScanOptions {
  roots: ScanRoot[]
  excludes: string[]          // 默认系统目录 + 可选 node_modules/.git 等
  maxEntries: number          // 总条目上限，超出即截断并标记
  signal?: AbortSignal
  onProgress?: (p: { root: string; dirs: number; files: number }) => void
}
```

实现要点：

1. `fs.promises.readdir(dir, { withFileTypes: true })`，自建栈式递归；**不要用 `recursive: true`**（实测更慢，且无法中途取消/上报进度）。
2. 跳过符号链接 / junction（`isSymbolicLink()`），防止环与跨盘；深度上限 64。
3. 权限拒绝 / 文件消失 / 路径过长：跳过并计数，不中断整轮扫描。
4. 每处理 N 个目录 `await yieldToEventLoop()`（复用 `cacheScan/fsUtils.ts` 的思路），避免长时间阻塞渲染进程。
5. 默认排除：`C:\Windows`、`Program Files*`、`ProgramData`、`$Recycle.Bin`、`System Volume Information`、`AppData\Local\Packages` 等，直接复用 `isProtectedPath()` 作为「默认跳过」判定；额外排除 `.git` / `node_modules`（可配置开启）。
6. 根目录校验：必须是绝对路径、存在、是目录；拒绝 UNC 网络路径（默认）；拒绝嵌套重复根（父根已存在则忽略子根）；盘符根（`C:\`）需二次确认并给出规模警告。
7. 扫描期不 `stat` 全部文件：先收集 `name + type + parentPath`；索引落盘同样**只存 `p/t`，不存 `size/mtime`**；仅对最终命中的候选结果按需 `stat` 补 `size/mtime`。**这是把首建从「分钟级」压到「几十秒级」的关键**。
   - 但排序/大小过滤需要 size/mtime：对「关键词命中集合」批量 `stat`，命中通常远小于全量；无关键词且无过滤的查询（相当于 `*`）必须限制候选上限（如 5,000 条）后再 `stat`。
   - 若希望「按大小/时间排序」不依赖查询期 `stat`，可在 Phase 2 提供可选的「完整索引」（后台补全 `s/m` 并回写），默认关闭。

### 6.4 索引结构与持久化

位置：`<workspace>/data/storage/petal/<plugin.name>/everything-search-index/`

```
everything-search-index/
├── meta.json              # 版本、根列表、条目数、构建时间、耗时、是否完整
├── <root-slug>.ndjson     # 每个根一份；一行一条
└── <root-slug>.ndjson.tmp # 构建中临时文件（原子 rename 后删除）
```

单行结构（短键减少体积）：

```json
{"p":"C:\\Users\\me\\Documents\\a\\report.pdf","t":0}
```

- `p` 完整路径；`t` 0=文件 / 1=目录。
- `s`（字节数）与 `m`（mtime 毫秒）为**可选字段**：仅在开启「完整索引」或查询期补全后回写；默认不写，以保证首建速度。
- **不引入目录表/字符串池的第一版**，以可维护性优先；条目上限默认 **300,000**（可在设置中调整，最大 500,000）。
- 写入：先写 `.tmp` → `fsync` 可省略 → `rename` 覆盖；`meta.json` 最后写，保证「meta 存在 = 索引完整」。
- 读取：懒加载（首次搜索/打开面板时），按行解析；单行解析失败丢弃该行（与 gitPush 的丢尾行自愈一致），失败率 >1% 视为索引损坏并重建。
- 版本：`meta.version` 与代码常量不一致时自动重建，不做复杂迁移。
- **禁止**长期持有文件句柄；每次读写打开-关闭（`docs/参考/persistence.md` §3）。

### 6.5 内存与规模

| 条目数 | 对象化索引内存（实测口径） | 建议 |
|---|---|---|
| 5 万 | ≈ 9MB | 完全无压力 |
| 30 万 | ≈ 50–65MB | **默认上限** |
| 100 万 | ≈ 168MB | 不建议；需紧凑二进制结构（二期可选） |

- 首版使用普通对象数组，换取可读性与开发速度；达到上限后在 UI 明确提示「索引已截断，请缩小搜索根范围」。
- 上表按「含 `size/mtime`」的对象口径估算；首版索引仅存路径/类型，常驻内存会更低，查询期补全的结果对象数量受 `maxResults` 与候选上限约束。
- 若后续确实需要百万级，再引入「字符串池 + 定长字段类型化数组」，目标降至约 40–60MB/百万条（**未验证**）。

### 6.6 增量刷新

分两期，避免一期过度设计：

| 阶段 | 刷新策略 |
|---|---|
| Phase 1 | 打开面板时若 `meta.builtAt` 超过阈值（默认 10 分钟）或根列表变化 → 后台重建；提供「重建索引」按钮；不自动监视 |
| Phase 2 | `fs.watch(root, { recursive: true })` 监听根目录（Windows 支持递归），事件去抖 500ms 后标记脏；下次搜索前对该根做增量扫描（或延迟重建整根）。监听只在索引启用时开启，面板关闭/插件卸载时 `close()` |

注意：

- `fs.watch` 在大目录（尤其包含 `node_modules`）会产生大量事件，必须有去抖与单根重建上限；默认不监听盘符根。
- 一期不做「目录 mtime 逐级比对」，避免引入第二套一致性逻辑；整根重建在 30 万条内耗时可接受。

### 6.7 双实例与生命周期

- overlay 面板与浮动窗口是两个渲染上下文（`openWindow` 会创建新窗口），**模块级单例不能跨窗口共享**。
- 一期策略：
  - 索引文件写入使用唯一 `.tmp` 文件名 + 原子 rename（同 `gitPush` 的做法），避免半截文件。
  - 构建前尝试创建锁文件 `index.lock`（含 `pid + startedAt + heartbeat`）；已有未过期锁时，另一窗口显示「另一窗口正在构建索引」，不重复扫描。
  - 锁超过 2 分钟无心跳视为陈旧并接管；构建结束/取消时删除锁。
- 二期可改用 `navigator.locks`（Chromium 支持）简化跨窗口互斥，但**需在 Electron 多窗口下实测**，不作为一期依赖。
- 引擎单例挂在 `registerEverythingSearch()` 内，并纳入 `src/index.ts` 的 `DESTROYABLE_KEYS`（现有 `__everythingSearch` 已登记，扩展其 `destroy()` 即可）。

### 6.8 UI 改造

| 区域 | 现状 | 改造 |
|---|---|---|
| 面板标题 | 「Everything搜索」 | 建议改为「本地文件搜索」（`config.ts` 的 `defaultTitle`/`defaultDesc` + i18n；功能 id 不变） |
| 底部配置栏 | host / port 输入 | 引擎模式切换（内置 / Everything）；Everything 模式下展开 host/port |
| 服务警告 | 「Everything HTTP 服务未启动」 | 通用引擎状态条：未建索引 / 构建中（进度 + 取消）/ 就绪（条目数 + 体积）/ 错误（重试）/ 已降级 |
| 搜索选项 | 复用 | 不变（大小/排序/数量/路径过滤继续使用） |
| 高级语法帮助 | 宣传全部 Everything 语法 | 按 §6.2 矩阵裁剪；不支持的语法不展示 |
| 索引管理 | 无 | 新增区块：根列表（添加/删除）、重建、清空、上次构建时间、条目数、索引体积、是否截断 |
| 空态/错误 | Everything 语义 | 改为引擎语义（无索引 / 索引构建中 / 无权限根目录） |

### 6.9 存储注册（按 `docs/参考/persistence.md` §8）

新增 JSON 槽：

```ts
// types/storage.ts
export interface BuiltinEngineSettings {
  mode: "builtin" | "everything"
  roots: string[]
  excludes: string[]
  maxEntries: number
  refreshIntervalMinutes: number
}
```

- 注册到 `src/config/storage/jsonSlots.ts`：`everything-search-engine`（`owners: ["everythingSearch"]`，kebab-case，无 `.json` 后缀）。
- 新增 `TypedStorage` 槽 `everything-search-engine`，初始化用 `loadOrDefault()`。
- 新增文件槽注册 `src/config/storage/fileSlots.ts`：`everything-search-index`（`growth: true`、`resettable: true`，notes 写清「可删除后重建」）。
  - 若要支持备份还原，还需在 `storageManager/modules/backup.ts` 的 `RESTORABLE_FILE_PREFIX` 增加该前缀（一期可不还原，索引可重建）。
- 更新 `everythingSearch/README.md` 的「存储」表（实施阶段）。

### 6.10 i18n

新增键（中英同步，`pnpm i18n:verify` 校验）：

- `engineMode` / `engineBuiltin` / `engineEverything`
- `engineStatusIdle` / `engineIndexing` / `engineReady` / `engineStale` / `engineError` / `engineDegraded`
- `indexTitle` / `indexRoots` / `indexAddRoot` / `indexRemoveRoot` / `indexRebuild` / `indexClear`
- `indexEntries` / `indexSize` / `indexLastBuilt` / `indexTruncated` / `indexBuildCancelled`
- `indexRootInvalid` / `indexRootProtected` / `indexNoPermission` / `indexRootNested`
- `indexBuildProgress`（`{files}` / `{dirs}` 占位符）
- `syntaxUnsupported`（不支持的语法提示）

同步删除/改写 `serviceNotRunning`、`retryConnect` 等 Everything 专属文案的展示位置（键可保留给 Everything 模式）。

### 6.11 安全边界

| 风险点 | 约束 |
|---|---|
| 全盘遍历被安全软件关注 | 默认不扫盘符根；只扫用户显式添加的根；跳过系统目录；不驻留后台服务；只在用户动作时扫描 |
| 子进程/脚本 | 全程零子进程，不调用 PowerShell/cmd/WMI（沿用模块既有红线） |
| 删除能力 | 仍只走 `trashToRecycleBin` + `isProtectedPath` 三重守卫；本次不新增删除路径 |
| 索引内容 | 只存路径/大小/mtime/类型，不读文件内容、不外发 |
| 文件句柄 | 读写即关闭，不长期持有（避免思源同步 rename 失败） |
| 符号链接/junction | 扫描跳过，防环与跨盘 |
| 网络路径 | 默认拒绝；避免扫描 NAS 造成长时间阻塞与凭据问题 |

### 6.12 降级路径

```
索引可用 → 内存索引查询
   ↓ 索引不可读/损坏/数据目录不可写
会话内存索引（B）→ 本次会话可用，重启后重扫
   ↓ 连 Node fs 都不可用（移动端/浏览器）
明确不可用提示（不注册功能或显示「当前环境不支持」）
```

Everything 模式失败时**不自动降级**到内置引擎（避免用户以为在用 Everything 结果）；由状态条引导用户切换。

---

## 七、分阶段实施

### Phase 0：引擎抽象（不改行为）

- 新增 `engines/types.ts`、`engines/everything/`；把 `api.ts`/`utils.ts` 的 Everything 逻辑移入适配器。
- `useFileSearch` 改为调用 `SearchEngine`；默认仍选 Everything，行为与现在一致。
- 验收：`pnpm test`、`pnpm typecheck` 通过；人工回归搜索/排序/服务警告与改造前一致。

### Phase 1：内置引擎（会话内存索引）

- 新增 `engines/builtin/scanner.ts`、`query.ts`、`matcher.ts`；实现 §6.2 第一版语法。
- 新增引擎配置（根列表/上限），UI 增加根管理与状态条。
- 补 `DESKTOP_ONLY_FEATURE_IDS` 门控；移动端不再注册。
- 验收（目标值，实施后实测）：
  - 5 万文件根：首次建索引 ≤ 30s（热缓存），关键词查询 ≤ 150ms；
  - 30 万文件根：首次 ≤ 3min，查询 ≤ 300ms；
  - 取消后 1s 内停止；权限错误不中断整轮扫描。

### Phase 2：持久化索引

- 新增 `indexStore.ts`：NDJSON + `meta.json` + 原子写 + 锁。
- 打开面板懒加载；索引过期后台重建；索引管理 UI（重建/清空/体积）。
- 验收：
  - 重启插件后无需重建即可搜索；
  - 索引损坏/版本不匹配自动重建且不崩溃；
  - 两窗口同时打开不产生半截文件（锁生效）。

### Phase 3：语法与体验收敛

- 补齐 `datemodified:` 或明确不支持；帮助面板按矩阵裁剪；通配符/OR/NOT/引号单测覆盖。
- 多 include 路径改 OR；Everything 适配器同步修正。
- 全部新增文案 i18n 中英同步；README 更新（依赖说明、存储、安全边界、索引管理）。
- 验收：`pnpm i18n:verify`、`pnpm audit:storage` 通过；语法矩阵与帮助面板逐项对齐。

### Phase 4：性能与安全复核

- 用真实目录（10 万 / 30 万 / 100 万）复测首建与查询；记录到本文或新报告。
- 复核扫描行为特征（零子进程、无全盘默认扫描、无外发）。
- 归档本文到 `docs/completed/` 并在 `docs/README.md` 更新引用。

### 7.1 改动文件预估

| 类型 | 文件 |
|---|---|
| 新增 | `engines/types.ts`、`engines/builtin/{index,scanner,indexStore,query,matcher}.ts` + specs、`engines/everything/{index,adapters}.ts`、`composables/useBuiltinIndex.ts`（或并入 useFileSearch）、`components/EngineStatus.vue`、`components/IndexManager.vue` |
| 修改 | `api.ts`（瘦身为 Everything 适配器）、`utils.ts`（表达式组装迁出）、`useFileSearch.ts`、`types/index.ts`、`types/storage.ts`、`index.vue`、`DialogFooter.vue`、`ServiceWarning.vue`、`AdvancedHelpPanel.vue`、`config.ts`、`src/index.ts`、`config/storage/{jsonSlots,fileSlots}.ts`、`i18n/{zh_CN,en_US}/everythingSearch.json`、模块 `README.md` |
| 不动 | `useResultActions.ts`、`shellChannels.ts`、`cacheScan/*`（缓存清理 Tab 保持独立） |

### 7.2 测试计划

| 层级 | 内容 | 命令 |
|---|---|---|
| 单测 | 查询解析（引号/OR/NOT/通配符/ext/type/size/path/len）、匹配（大小写/全词/正则）、排序稳定性、空目录、路径守卫、索引往返序列化、扫描取消/符号链接跳过 | `pnpm test` |
| 类型 | 新接口与类型收窄 | `pnpm typecheck`（`vue-tsc`） |
| i18n | 中英键对齐 | `pnpm i18n:verify` |
| 存储 | JSON/file 槽注册一致性 | `pnpm audit:storage` |
| 人工 | 10 万/30 万目录建索引、取消、断根、权限拒绝、索引损坏、双窗口、Everything 切换 | 手工清单（Phase 4 固化） |
| 构建 | `pnpm lint` / `pnpm build` | 发布前 |

---

## 八、风险与对策

| # | 风险 | 影响 | 对策 |
|---|---|---|---|
| R1 | 首次建索引慢（尤其机械盘/冷缓存） | 用户以为卡死 | 进度条 + 耗时预估 + 可取消；默认根范围小；持久化避免重复 |
| R2 | 内存占用随条目数增长 | 思源整体卡顿/崩溃 | 默认 30 万上限、截断提示；二期紧凑结构 |
| R3 | 索引体积大（100MB+） | 占用工作区磁盘、备份变慢 | 默认上限；「清空索引」入口；不纳入默认备份或单独说明 |
| R4 | 大范围磁盘遍历触发安全软件 | 误报/拦截 | 不扫全盘、跳过系统目录、零子进程、仅用户动作触发；README 明确行为 |
| R5 | 索引与实际文件不一致（外部增删） | 结果含已删除文件 / 漏新文件 | 返回结果仍可能失效（打开/删除时已容错）；过期重建 + Phase 2 `fs.watch` |
| R6 | 双窗口并发构建/写入 | 索引损坏或重复 CPU | 锁文件 + 原子 rename；后写覆盖但内容完整 |
| R7 | 正则灾难性回溯 | 渲染进程假死 | 限制 pattern 长度；UI 提示；后续可限制正则模式或做超时/分片（JS 单线程无法硬中断，需明确残余风险） |
| R8 | 长路径（>260）/ UNC / 中文/Emoji 文件名 | 读取失败或匹配偏差 | 复用 `normalizeWinPath`；必要时加 `\\?\` 前缀；单测覆盖 Unicode；UNC 默认拒绝 |
| R9 | 权限拒绝目录 | 结果不完整 | 跳过并计数，UI 显示「N 个目录无权限」 |
| R10 | 用户预期落差（以为等于 Everything） | 差评/误用 | 文案明确「仅搜索指定范围」；首次使用引导选择根目录；保留 Everything 可选 |
| R11 | Windows 属性/重复文件等语法缺失 | 高级用户不满 | 帮助面板不宣传；README 列明支持矩阵；按反馈迭代 |
| R12 | 修改功能名称/默认引擎引起困惑 | 设置项含义变化 | 功能 id 不变；迁移提示一次性说明；旧配置保留 |

---

## 九、明确不做（本次范围外）

- 读 NTFS MFT / USN Journal、以管理员权限打开卷。
- 引入原生 Node 模块 / FFI / COM 绑定。
- 文件内容全文检索（只搜名称/路径/大小/时间/类型）。
- 默认全盘索引、常驻后台服务、开机自启扫描。
- 网络盘/可移动盘自动索引（用户显式添加也不建议，需单独评估）。
- `attrib:` / `child:` / `dupe:` 语法。
- 改变缓存清理 Tab 的任何行为。

---

## 十、待确认问题（影响后续实施）

1. **范围**：是否接受「默认只搜索用户指定目录」，而不是全盘？若必须全盘即时搜索，本方案不成立，需要重新评估原生方案。
2. **Everything 去向**：完全移除，还是保留为可选加速器（推荐后者）？
3. **索引持久化**：是否接受在工作区数据目录产生约 10–100MB 的索引（可清空/可重建）？
4. **名称**：面板是否从「Everything搜索」改名为「本地文件搜索」？（功能 id 不变）
5. **语法取舍**：`attrib:` / `child:` / `dupe:` 是否有实际使用场景？若无，按 §6.2 明确不支持。

---

## 十一、验证命令（实施阶段使用）

```bash
pnpm test          # 单测（含新增 query/matcher/scanner/indexStore specs）
pnpm typecheck     # vue-tsc --noEmit
pnpm i18n:verify   # 中英键对齐
pnpm audit:storage # JSON/file 槽注册一致性
pnpm lint
pnpm build
```

---

## 附录：基准方法备注

- 实验 1–4 使用 Node 内置 `fs`，只读，未写入项目目录；临时脚本位于系统临时目录，已不在仓库内。
- 实验 5 为纯内存对象构造，不代表索引文件解析时的峰值内存。
- 所有吞吐数字均为「本机、当前缓存状态」的采样值，不是跨机器基准。
