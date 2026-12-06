# 资源管理功能扩展路线图（对照 famotime/siyuan-assets-manager）

> **日期**：2026-12-05  
> **状态**：未实施（本文件是待办计划，完成后按 `docs/README.md` 规则归档到 `docs/completed/`）  
> **对象**：`src/features/resourceManager/`（当前已完成 P0+P1：目录数据层、搜索排序、虚拟滚动、重命名、回收站删除、上传导出）  
> **依据**：`famotime/siyuan-assets-manager` 仓库 `master` 源码（2026-12-05 抓取）+ 本仓库现有实现走查  
> **方式**：静态源码对照；所有"参考实现"结论均来自该仓库文件名/函数名，未在思源运行时实测的条目已在文中标注「未验证」

---

## 一、结论与边界

当前实现已经覆盖「浏览 + 基础操作」：两阶段目录、6 类统计、搜索/筛选/排序、虚拟滚动、统一多选、重命名、回收站删除 + 审计、上传、zip 导出、图片压缩、引用定位。  
**尚未覆盖**的差异化能力集中在：入口与设置、引用追踪、删除回滚、内容去重、图片二次编辑。

### 三条硬约束（后续所有阶段必须遵守）

1. **热路径禁止读 `.sy`**：内核 `findAssetReferences` / `relinkAsset` 内部是 `assetRelinkPlan.scan()`——遍历全部笔记本、逐个读取解析 `.sy`，再扫 `storage/av`；`getUnusedAssets` 也是全库级扫描。定位、移动、面板加载只能走 `assets` 索引；全量扫描只允许放在用户显式点击的「深度扫描 / 未使用资源」入口。
2. **不新增重型依赖**：去重、悬浮预览、文档分组都用现有栈（Vue + SCSS + jszip）；图片二次编辑需要定制版 `tui-image-editor`（参考项目用 `link:` 本地 fork），属独立立项，不混进常规迭代。
3. **桌面端专属保持不变**：`DESKTOP_ONLY_FEATURE_IDS` 已含 `resourceManager`；新增能力若依赖 Node/Electron（回收站、fs stat、底图归档）继续只对桌面端注册。

---

## 二、功能总清单（按复杂度排序）

图例：现状 ✅ 已完成 / ◐ 部分完成 / ✖ 未做；复杂度 S（≤0.5 人日）/ M（0.5–2）/ L（2–5）/ XL（>5）。

| # | 功能 | 现状 | 复杂度 | 阶段 | 参考源码 |
|---|---|---|---|---|---|
| 1 | 模块设置面板（7 项配置） | ✖ | S | 0 | `utils/plugin-settings.ts` |
| 2 | 命令面板 / 超级面板「打开」入口 | ✖ | S | 0 | `src/index.ts`（`addTab` / `openSetting`） |
| 3 | 编辑器图片右键菜单（重命名 / 引用详情） | ✖ | S | 0 | `src/index.ts`（`open-menu-image`） |
| 4 | 统一请求超时 / 重试守卫 | ◐ | S | 0 | `utils/request-guard.ts` |
| 5 | 批量移动分类 | ✖ | S | 0 | `utils/asset-actions.ts` |
| 6 | 缺失资源处理（重链 / 删除断链） | ✖ | M | 0 | `utils/cleanup-workflow.ts` |
| 7 | 悬浮即预览 | ✖ | S | 1 | `components/AssetsManager.vue`（未验证具体实现） |
| 8 | 按文档分组浏览 | ✖ | M | 1 | `components/DocumentAssetGroupList.vue`、`utils/doc-group-rows.ts` |
| 9 | 引用追踪：打开全部引用文档并高亮 | ◐ | M | 1 | `utils/doc-jump.ts` |
| 10 | 删除历史增强（回收站窗口 / 缩略图 / 上限 / 失败原因） | ◐ | M | 1 | `utils/deletion-logger.ts`、`utils/asset-thumbnail.ts` |
| 11 | 未下载资源与加密笔记本隔离 | ✖ | M | 1 | `utils/host-isolation.ts`、`asset-catalog.ts`（DeferredSyncAssets） |
| 12 | 引用快照采集（markdown / IAL / AV 单元格 / 块锚点） | ✖ | L | 2 | `utils/rollback-anchor.ts`、`utils/attribute-view.ts` |
| 13 | 回滚引擎（exact / approximate / skip） | ✖ | L | 2 | `utils/rollback-engine.ts` |
| 14 | 画布 / 独立数据库引用识别 | ✖ | M | 2 | `utils/canvas-asset.ts`、`utils/asset-model.ts` |
| 15 | SHA-256 精确去重分组 | ✖ | M | 3 | `utils/dedup-hash.ts`、`utils/deduplicate.ts` |
| 16 | dHash 相似图检测 + 并排对比 | ✖ | L | 3 | `utils/dedup-hash.ts`、`components/DeduplicateDialog.vue` |
| 17 | 一键归一化合并（含删除前二次复核） | ✖ | L | 3 | `utils/dedup-normalize.ts` |
| 18 | 去重指纹缓存 / 增量扫描 | ✖ | M | 3 | `utils/dedup-fingerprint-store.ts`、`utils/catalog-snapshot.ts` |
| 19 | 画布 / 属性视图 / PDF 标注引用覆盖 | ◐ | M | 2 | `utils/inverse-reference.ts` |
| 20 | 清理忽略清单 UI | ✖ | S | 2 | 内核 `getAssetCleanupIgnore` / `addAssetCleanupIgnore` |
| 21 | 空块 / 残留引用清理 | ✖ | M | 2 | `utils/cleanup-workflow.ts`（未验证是否含空块处理） |
| 22 | 图片二次编辑（底图归档 + 矢量图层） | ✖ | XL | 4 | `utils/reedit-data.ts`、`components/ImageEditorDialog.vue` |
| 23 | 孤立底图清理 | ✖ | M | 4 | `utils/cleanup-workflow.ts` |
| 24 | 资源全文 / OCR 检索 | ✖ | M | 5 | 内核 `searchAsset` / `getAssetContent` / `ocr` |
| 25 | 单测与性能预算 | ◐ | M | 5 | `tests/*.test.ts`（参考项目约 60 份） |

> 已完成基线（本路线图不再重复）：目录两阶段加载、6 类统计、搜索/筛选/排序、虚拟滚动、统一多选、重命名、回收站删除 + 审计、上传、zip 导出、图片压缩、索引级引用定位。

---

## 三、参考项目源码地图

| 参考文件 | 关键导出 / 结论 | 可直接借鉴的点 |
|---|---|---|
| `src/index.ts` | `addTab({ type: "assets_manager_tab", init/beforeDestroy/destroy })`、`eventBus.on("open-menu-image")`、`openSetting()` | 自定义 Tab 用 `WeakMap` 存 Vue app（禁止塞进 `tab.data`，会被 JSON 序列化）；图片右键菜单用 `getAssetNameFromElement` / `getBlockIdFromElement` 解析元素 |
| `src/utils/plugin-settings.ts` | `PluginSettingsData`：`promptOnDeleteOriginal`、`enableLogging`、`openInTab`、`imageEditorTools`、`deletionHistoryLimit`、`dedupHashConcurrency`、`dedupDecodeConcurrency` | `new Setting({ width })` + `addItem`；数字输入统一 `sanitize`；设置项变更即 `saveData("config.json")` |
| `src/utils/request-guard.ts` | `RequestTimeoutError`、`withTimeoutRetry(operation, { label, timeoutMs, retries, retryDelayMs })` | `Promise.race` 超时；明确"超时只是不再等待，底层请求仍在跑"；重试需退避 |
| `src/utils/asset-catalog.ts` | 两阶段（文件 → 引用）、`CATALOG_CACHE_TTL_MS = 90_000`、单飞、`fetchCatalogBlockDelta` 增量、`fillMissingAssetStats` 并发 32 + 时间节流 | 增量三路查询（`updated` 水位线 / `ial` / 存在性核查）；UI 刷新按 1.2s 节流而非按条数 |
| `src/utils/dedup-hash.ts` | `computeFileHash`（SHA-256）、`computeImageDHash`（9×8 灰度）、`calculateHammingDistance` | 精确去重先比大小再算 hash；图片可加 dHash；`blob.text()` 兜底会破坏二进制，禁止 |
| `src/utils/dedup-normalize.ts` | `normalizeDuplicateGroup(group)`、`batchNormalizeDuplicateGroups` | 合并前实时重查引用（防缓存过期）；改完正文/IAL/AV 后 `verifyAssetZeroReferences` 二次复核；失败也留回退记录 |
| `src/utils/deduplicate.ts` | 去重扫描编排、并发默认值 | 分组模型 `{ id, mode: exact/similar, canonicalAssetName, items }` |
| `src/utils/deletion-logger.ts` | `IDeletionBatch`、`recordDeletionBatch`、历史上限 0–100、写队列串行化 | 批次含 `affectedBlocks` / `originalMarkdownSnippets` / `originalIalSnapshots` / `affectedViews` / `thumbnail` |
| `src/utils/asset-workflow.ts` | `executeRenameAssetWorkflow`、`executeSaveEditedAssetWorkflow` | 改名后引用替换失败要把文件名**补偿改回**（避免半完成态）；保存编辑图失败时清理孤儿新文件 |
| `src/utils/doc-jump.ts` | `OPEN_DOC_TAB_ACTIONS = ["cb-get-hl","cb-get-focus","cb-get-context"]`、`openBlockRefInTab` | 跳转前 `filterExistingBlockIds` 失效预检；画布用 `openCanvasInTab`；独立数据库伪引用不假成功 |
| `src/utils/cleanup-workflow.ts` | `build*ConfirmMessage`、`executeSingle/Batch/UnifiedCleanup` | 三条执行路径；综合清理"复核失败即中止"；部分失败语义（`failedCount`） |
| `src/utils/rollback-engine.ts` / `rollback-anchor.ts` | 回滚执行与块位置锚点 | 快照先于删除；`exact` 整段还原、`approximate` 限量还原、`skip` 不动 |
| `src/utils/attribute-view.ts` | `captureAttributeViewAssetCells`、`replaceAssetInAttributeViews` | AV 单元格按单元格快照，禁止按名全局反替换 |
| `src/utils/asset-thumbnail.ts` / `image-editor.ts` | `captureAssetThumbnail` | 删除历史里存轻量缩略图 DataURL，不存原图 |
| `src/utils/host-isolation.ts` | 加密 box / 宿主隔离 | 加密资源不参与全局去重与索引改写 |
| `src/components/AssetsManager.vue` | 主面板（筛选栏、悬浮预览、选择、批量条） | 悬浮预览、面板级选择态 |
| `src/components/VirtualAssetList.vue` | 虚拟滚动列表 | 行高固定 + overscan，与本仓库 `VirtualAssetGrid` 同思路 |
| `src/components/DocumentAssetGroupList.vue` | 按文档分组 | 文档分组行模型见 `utils/doc-group-rows.ts` |
| `src/components/DeduplicateDialog.vue` | 去重对比与合并 | 左右对比：尺寸/体积/引用文档分布 |
| `src/components/ImageEditorDialog.vue` | 图片编辑器 | 工具集见 `utils/editor-tools.ts`（resize/crop/flip/rotate/draw/eraser/lasso/shape/icon/text/mask/filter/mosaic/annotation） |

---

## 四、实施阶段（从简单到复杂）

### 阶段 0：入口、设置与低风险操作（S，约 2–3 人日）

> 目标：先把"够得着"的地方补齐，不触碰核心数据链路。

#### 0.1 模块设置面板
- **参考**：`utils/plugin-settings.ts`
- **落点**：`src/config/settings.ts`（新增 `resourceManager` 配置对象）+ 新组件 `components/ResourceManagerSettingsDialog.vue`
- **步骤**
  1. 定义配置：`openInTab`（默认 false，当前只有 Dock）、`deletionHistoryLimit`（0–100，默认 20）、`largeFileThreshold`（默认 1MB）、`confirmBeforeDelete`（默认 true）、`defaultSortBy` / `defaultSortDir`、`enableHoverPreview`（阶段 1 用）。
  2. 用思源原生 `Setting` 或项目现有设置弹窗范式渲染；数字输入统一钳位。
  3. 配置读取集中在 `useResourceManager` 初始化，避免各组件散读。
  4. 存储：走 `src/config/settings.ts`（已有整包 `plugin-settings`），不新增 JSON 槽。
- **验收**：改阈值后「大文件筛选」立即生效；改历史条数后旧记录被裁剪；重启后保持。

#### 0.2 打开入口（命令 / 超级面板）
- **参考**：`src/index.ts` 的 `addTab` 与 `openSetting`；本仓库 `src/features/config.ts` 的 `actions` 机制
- **落点**：`src/features/resourceManager/index.ts`、`src/features/config.ts`
- **步骤**
  1. 为 `resourceManager` 增加 `actions: [{ key: "openResourceManager", label: "打开", hotkey? }]`。
  2. 实现 Dock 激活：`plugin.addDock` 保留返回的 dock 实例，提供 `open()` 包装（避免重复 addDock）。
  3. 超级面板按 `actions` 渲染"打开"按钮。
  4. 可选：注册斜杠命令 / 命令面板命令（走 `src/commands/` 现有机制）。
- **验收**：超级面板能直接打开面板；命令面板可检索到；重复打开不产生第二个 Dock。

#### 0.3 编辑器图片右键菜单
- **参考**：`src/index.ts` 的 `eventBus.on("open-menu-image", …)` 子菜单（编辑标注 / 重命名）
- **落点**：`src/features/resourceManager/index.ts` 注册事件；复用现有 `useAssetRename`
- **步骤**
  1. 监听 `open-menu-image`，从 `detail.element` 解析 `assets/...` 路径与 `blockId`（参考 `plugin-entry.ts` 的 DOM 解析思路）。
  2. 子菜单两项：「重命名资源」→ 打开现有 `RenameAssetDialog`；「引用详情」→ 打开 `AssetReferencesDialog`（默认走索引快查）。
  3. 解析不到资源时直接跳过，不挂空菜单。
- **验收**：文档内右键图片出现菜单；重命名后被引用处同步；无资源图片不出现菜单。

#### 0.4 请求守卫统一
- **参考**：`utils/request-guard.ts`
- **落点**：`src/api.ts` 或 `src/features/resourceManager/services/` 内部 helper
- **步骤**
  1. 抽 `withTimeoutRetry`（超时 + 可选一次重试），只用于资源域重查询：`assets` 聚合、`readDir` 递归、`getUnusedAssets`。
  2. 超时错误带 label（如 `asset-catalog` / `unused-scan`），UI 提示可感知。
  3. 不重试写操作（`putFile` / `renameFile` / `trashItem`）。
- **验收**：人为卡住内核时面板不会永久 loading；写操作不出现重复执行。

#### 0.5 批量移动分类
- **参考**：`utils/asset-actions.ts` 的路径校验与 `resolveRenameAssetName`
- **落点**：`components/AssetSelectionBar.vue`、`composables/useAssetMover.ts`、`MoveAssetDialog.vue`
- **步骤**
  1. 选择条新增「移动到分类」，弹窗复用分类 chips，但以**多选集合**为目标。
  2. 逐个执行现有 `handleMoveAsset`，串行（避免并发改引用），汇总成功/失败。
  3. 失败项保留在弹窗，可重试。
- **验收**：多选 10 张图移入 `assets/images/`，引用全部更新，列表与分类计数正确。

#### 0.6 缺失资源处理
- **参考**：`utils/cleanup-workflow.ts` 的 missing 分支与确认文案
- **落点**：`composables/useAssetMaintenance.ts`、`AssetMaintenanceTabs.vue`
- **步骤**
  1. 缺失页签增加「重新指定文件」：Electron 文件选择 → `insertLocalAssets` 或复制到 `data/assets` → 对每个断链引用做 `relink`（索引级路径替换）。
  2. 增加「删除断链引用」：按块清理 `![](missing)` 片段（需先做阶段 2 的快照，或至少二次确认）。
  3. 批量选择 + 批量处理。
- **验收**：缺失项可逐条修复或清理；正文不再残留红叉；有操作日志。

---

### 阶段 1：浏览体验增强（S–M，约 3–4 人日）

#### 1.1 悬浮即预览
- **参考**：`components/AssetsManager.vue`（悬浮预览；具体阈值未验证）
- **落点**：`components/AssetCard.vue` + `AssetPreviewOverlay.vue`
- **步骤**：hover 300ms 后在卡片旁浮出缩略预览（图片/视频首帧）；大图仍走点击浮层；设置面板可关。
- **验收**：移动鼠标不闪烁、不触发大量请求；关闭开关后行为回到点击预览。

#### 1.2 按文档分组浏览
- **参考**：`DocumentAssetGroupList.vue`、`utils/doc-group-rows.ts`
- **落点**：新增页签或视图切换 `AssetDocGroupView.vue`；数据来自 `assets` 表按 `root_id` 聚合 + `blocks.hpath`
- **步骤**：SQL 聚合 `root_id → 资源数/体积` → 分组行（文档名/路径/数量）→ 展开见资源；支持按文档名/体积排序。
- **验收**：能看到"哪篇文档占了多少空间"；展开/折叠不重复查询。

#### 1.3 引用追踪：打开全部文档并高亮
- **参考**：`utils/doc-jump.ts`
- **落点**：`AssetReferencesDialog.vue` + 新 `services/docJump.ts`
- **步骤**
  1. `openTab({ app, doc: { id, action: ["cb-get-hl","cb-get-focus","cb-get-context"] }, keepCursor: true })`。
  2. 打开前用 `assets`/`blocks` 做存在性预检，失效引用提示而不是假成功。
  3. 「打开全部」逐个打开（限制上限，如 10 篇，超出提示）。
- **验收**：点击引用项跳转并高亮；已删除块给出明确提示；画布/独立数据库有专门提示。

#### 1.4 删除历史增强
- **参考**：`utils/deletion-logger.ts`、`utils/asset-thumbnail.ts`
- **落点**：`services/deletionLog.ts`、`DeletionHistoryDialog.vue`、设置面板
- **步骤**：批次加 `thumbnail`（轻量 WebP/DataURL）、失败原因、`canRollback`；历史上限接设置；提供「打开回收站」（Windows 用 `shell.openPath("shell:RecycleBinFolder")`，仅桌面端，失败时只给复制清单）。
- **验收**：历史可看到缩略图与失败原因；上限修改立即裁剪。

#### 1.5 未下载资源与加密笔记本
- **参考**：`utils/host-isolation.ts`、`asset-catalog.ts` 的 `DeferredSyncAssets`
- **落点**：`services/assetFs.ts`、`services/assetCatalog.ts`
- **步骤**：`stat` 失败但索引存在的条目标记 `remote`；加密 box（`?box=`）资源单独标记并禁用重命名/去重/引用改写。
- **验收**：未下载资源不再显示为 0 字节普通文件；加密资源操作被明确拒绝。

---

### 阶段 2：引用快照、回滚与安全（M–L，约 5–8 人日）

> 目标：让"删除/合并/清理"可逆。这一阶段是阶段 3 去重的前置。

#### 2.1 快照采集
- **参考**：`rollback-anchor.ts`、`attribute-view.ts`、`deletion-logger.ts`
- **落点**：`services/rollback.ts`（新）、`services/deletionLog.ts`（扩字段）
- **步骤**
  1. 删除/合并前采集：块 markdown 片段、IAL 中被改属性、AV 单元格快照、块位置锚点（真兄弟 + 两级序号）。
  2. 只记录"实际被改写"的属性/单元格，空快照不落盘。
  3. 快照与审计批次同事务写入（现有串行写队列）。
- **验收**：人为改引用后回滚，能精确还原；未改动内容不被覆盖。

#### 2.2 回滚引擎
- **参考**：`rollback-engine.ts`、`inverse-reference.ts` 的 `exact / approximate / skip` 决策
- **落点**：`services/rollback.ts`、`DeletionHistoryDialog.vue`
- **步骤**：回滚前用快照做正向变换比对 → 一致则整段还原（exact）；不一致按出现处数限量还原（approximate）；已不含目标引用则跳过（skip）；结果如实上报。
- **验收**：三态都有用例；编辑过内容不会被整段覆盖。

#### 2.3 画布 / 属性视图 / PDF 标注引用
- **参考**：`canvas-asset.ts`、`asset-model.ts`、`inverse-reference.ts`
- **落点**：`services/assetReferences.ts`（深度扫描结果分类）
- **步骤**：深度扫描结果按 `type` 分类展示（block / attribute / annotation / canvas）；画布与独立数据库使用专门跳转与提示。
- **验收**：深度扫描后能看到 AV/画布/PDF 引用，且跳转正确。

#### 2.4 清理忽略清单
- **参考**：内核 `getAssetCleanupIgnore` / `setAssetCleanupIgnore` / `addAssetCleanupIgnore`
- **落点**：`services/assetCatalog.ts` 或新 `services/cleanupIgnore.ts`；未使用页签 UI
- **步骤**：读取忽略清单并在未使用列表中标记；提供"加入忽略"与"移除忽略"。
- **验收**：忽略的资源不再出现在批量清理候选。

#### 2.5 空块 / 残留引用清理
- **参考**：`cleanup-workflow.ts`（源码走查显示它清理引用，**未发现空块删除逻辑**，README 的"自动清空块"未验证）
- **落点**：`services/cleanup.ts`（新）
- **步骤**：删除被引用资源时，先移除对应图片/链接节点；若块因此变空，按块类型删除空段落（需二次确认 + 快照）。
- **验收**：删除后文档不残留空段落；非空块绝不被删。

---

### 阶段 3：内容去重（L，约 5–8 人日）

> 依赖阶段 2.1 快照；若接受"合并不提供回滚"，可提前做 3.1/3.2。

#### 3.1 SHA-256 精确去重
- **参考**：`dedup-hash.ts`、`deduplicate.ts`
- **落点**：`services/dedup.ts`（新）、`utils/assetList.ts`（分组纯函数 + 单测）
- **步骤**：先按 `size` 分组，再对同大小文件算 SHA-256（Web Crypto 或 Node crypto）；分组模型对齐参考项目 `{ id, mode: "exact", canonicalAssetName, items, redundantCount, redundantSize }`。
- **验收**：构造重复文件能被分组；大文件不整读进内存（桌面端用 Node stream/hash）。

#### 3.2 dHash 相似图 + 对比
- **参考**：`dedup-hash.ts`（9×8 灰度、汉明距离）、`DeduplicateDialog.vue`
- **落点**：去重页签 + 新 `DeduplicateDialog.vue`
- **步骤**：仅图片；`canvas.drawImage` 到 9×8、转灰度、生成 64bit dHash；阈值（如相似度 ≥0.9）分组；左右对比尺寸/体积/引用文档分布。
- **验收**：缩放/裁剪后的近似图能识别；对比视图能选择保留项。

#### 3.3 归一化合并
- **参考**：`dedup-normalize.ts`（核心是 `verifyAssetZeroReferences` 删除前复核）
- **落点**：`services/dedup.ts` + `services/assetReferences.ts` + `services/deletionLog.ts`
- **步骤**
  1. 合并前实时重查引用（不信缓存）。
  2. 改正文/IAL/AV 引用到主图，采集快照。
  3. 删除冗余文件前**二次复核引用数为 0**；不为 0 则中止并保留回退记录。
  4. 文件进回收站；写 `actionType: "deduplicate"`、`canRollback: true` 批次。
- **验收**：合并后所有引用指向主图；仍有残留引用时拒绝删除；回滚可还原。

#### 3.4 指纹缓存与增量
- **参考**：`dedup-fingerprint-store.ts`、`catalog-snapshot.ts`
- **落点**：`PluginStorage` 新槽（到 `src/config/storage/jsonSlots.ts` 登记）
- **步骤**：按 `path + size + mtime` 缓存 hash/dHash；目录增量变化只重算变动项。
- **验收**：二次扫描明显更快；文件改动后指纹更新。

---

### 阶段 4：图片二次编辑（XL，独立立项）

> 参考项目依赖自维护的 `tui-image-editor` fork（`link:` 依赖），不建议直接并入本插件。

#### 4.1 底图归档 + 元数据
- **参考**：`reedit-data.ts`、`asset-workflow.ts`（`executeSaveEditedAssetWorkflow`）
- **落点**：`data/storage/petal/<plugin>/originals/` + sidecar JSON
- **步骤**：首次编辑前归档干净底图；元数据 `{ version, originalStoragePath, renderedAssetName, canvasSize, vectorData, updatedAt }`；渲染图另存新文件名并更新引用；失败时清理孤儿新文件。
- **验收**：再次编辑能还原底图；引用同步；失败不留垃圾文件。

#### 4.2 编辑器接入
- **参考**：`ImageEditorDialog.vue`、`tui-image-editor-bridge.ts`、`editor-tools.ts`
- **工具集**：resize / crop / flip / rotate / draw / eraser / lasso / shape / icon / text / mask / filter / mosaic / annotation。
- **步骤**：先做依赖评估（包体积、许可证、维护状态）→ 独立分支引入 → 设置面板控制工具显隐。
- **验收**：保存后文档自动刷新；撤销/重做与图层数据可回读。

#### 4.3 孤立底图清理
- **参考**：`cleanup-workflow.ts` 的 `orphan-original-cleanup`
- **步骤**：扫描 `originals/` 中已无渲染图引用的底图，单独入口 + 体积估算 + 确认。
- **验收**：清理后不影响仍被引用的底图。

---

### 阶段 5：工程化收尾（M，约 3 人日）

#### 5.1 单测补齐
参考项目约 60 份 `tests/*.test.ts`，本仓库当前只有 `utils/assetList.spec.ts`。优先补：
- 纯函数：去重分组、dHash 距离、引用快照 diff、回滚三态、批量路径校验。
- 服务层（mock API）：两阶段 catalog、增量、失败降级、去重复核。

#### 5.2 性能预算
- 首屏（阶段一文件清单）≤ 1s（1 万资源以内）。
- 定位 / 移动 ≤ 300ms（不含内核索引刷新）。
- 去重扫描给出进度与可取消；全库扫描类操作禁止放默认路径。

#### 5.3 文档与验收
- 更新 `src/features/resourceManager/README.md` 的"数据层/能力表/性能边界"三节。
- 每个阶段完成后把本文件对应小节改为"已实施"并记录实测数据；全部完成后整体 `git mv` 到 `docs/completed/`。

---

## 五、依赖关系与建议排期

```
阶段 0（入口/设置/小操作）
  └─ 阶段 1（预览/分组/跳转/历史/未下载）
        └─ 阶段 2.1 快照 ── 阶段 2.2 回滚
              └─ 阶段 3 去重（3.3 合并依赖 2.1）
        └─ 阶段 2.3~2.5（引用覆盖/忽略/空块）
              └─ 阶段 4 图片编辑（独立立项）
                    └─ 阶段 5 收尾
```

建议节奏：先做阶段 0 + 1（约 1 周，用户可感知），再评估是否投入阶段 2/3（约 2 周），阶段 4 单独评审。

---

## 六、验收清单（每个阶段通用）

**自动化**
```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm i18n:verify
pnpm build
node scripts/audit-scss.mjs      # 新增样式不得出现 resourceManager 命中
node scripts/audit-storage.mjs   # 新增存储槽必须登记
```

**手工（思源桌面端）**
1. 阶段 0：设置项持久化；超级面板/右键菜单可打开；批量移动后引用正确；缺失资源可修复/删除。
2. 阶段 1：悬浮预览不闪；分组数与体积准确；「打开全部」能高亮；历史缩略图与上限生效。
3. 阶段 2：回滚三态；AV/画布/PDF 引用可见；忽略清单生效；空块清理不误删。
4. 阶段 3：精确/相似分组；合并后引用全指向主图；残留引用时拒绝删除；回滚可用。
5. 阶段 4：底图可还原；保存后文档刷新；孤立底图清理安全。

---

## 七、风险与"不做"

| 风险 | 说明 | 缓解 |
|---|---|---|
| 全库扫描回归 | 再次把 `findAssetReferences`/`relinkAsset`/`getUnusedAssets` 放进热路径 | 代码注释 + README「性能边界」+ 评审 checklist |
| 去重误删 | 多对一合并、AV 单元格按名替换 | 删除前 `verifyAssetZeroReferences` 二次复核；失败即中止 |
| 回滚覆盖新编辑 | 用户合并后又改了正文 | exact/approximate/skip 三态；内容漂移保护 |
| 图片编辑器依赖 | 定制 fork 体积/维护成本 | 独立立项；先评估替代方案 |
| 加密资源 | 改写/去重会破坏密文 | 显式跳过并在 UI 提示 |

**明确不做**
- 移动端支持（fs/回收站/底图归档均依赖桌面）。
- 把图片编辑器塞进常规资源管理面板（独立入口）。
- 自动清理正文引用（除用户显式确认的"删除断链/空块"）。
- 用 PowerShell/cmd 脚本操作回收站（触发安全软件误报）。
