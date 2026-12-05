# 资源管理

管理思源笔记资源文件：资源浏览/搜索/排序/统计、重命名、移入回收站删除、上传导出、图片压缩、引用定位、分类整理、丢失/未使用资源检测与索引重建。

> **平台支持：仅桌面端**（`DESKTOP_ONLY_FEATURE_IDS`）。文件枚举与回收站依赖 Electron/Node 能力。

## 数据层（两阶段加载）

```
阶段一 文件清单（services/assetFs.ts）
  Node fs 递归 readdir + stat（并发 32）→ 立即可渲染，带 size/mtime/kind
  失败回退内核 /api/file/readDir（无 size，按 0 展示）
        ↓
阶段二 引用索引（services/assetCatalog.ts）
  一条聚合 SQL：SELECT path, COUNT(DISTINCT block_id), COUNT(DISTINCT root_id)
                FROM assets WHERE path LIKE 'assets/%' GROUP BY path
  ⚠️ 不再调用内核 getUnusedAssets：它需要全库扫描，面板每次打开都跑会明显拖慢首屏；
     权威未使用清单由「未使用资源」页签在用户主动打开时单独获取
        ↓
合并（utils/assetList.ts buildAssetItems）
  以 safeDecodeURI 后的路径为键：磁盘名与 assets 表编码路径对齐
  只在索引中出现的路径保留为占位条目（size=0），交给「丢失资源」页签判定
```

- **缓存**：90s TTL + 单飞（并发调用复用同一轮扫描）；上传/删除/重命名/压缩写回/重建索引后调用 `invalidateAssetCatalog()`。
- **降级**：引用查询失败时 `degraded=true`，列表仍可用，且不会把「引用未知」误标成「未引用」。
- **未引用标记**：「仅未引用」与卡片角标使用索引引用计数为 0 的近似判定；需要权威结果时打开「未使用资源」页签。
- **为什么用 fs 而不是 readDir**：内核 `IResReadDir` 只有 `name/isDir/isSymlink/updated`，没有体积；按体积排序、容量统计、大文件筛选都依赖 size。

## 浏览体验

- **搜索**：关键词匹配文件名与完整路径，空格分词按 AND 组合。
- **筛选**：6 大类（图片/文档/音频/视频/压缩包/其他）、分类目录、仅未引用、大于 1MB。
- **排序**：名称/大小/引用数/修改时间，双向；同值按路径兜底保证稳定。
- **虚拟滚动**：`VirtualAssetGrid` 只渲染可视区 ±2 行，数万资源下 DOM 节点数恒定。
- **统计头**：6 类数量与体积，点击 chip 直接切换大类筛选。
- **统一多选**：压缩/删除/导出共用同一份 `selection`（`useAssetCatalog`）。

## 操作能力

| 操作 | 实现 |
|---|---|
| 复制路径 / 复制 Markdown 引用 | `useAssetActions` |
| 打开所在目录 | `resolveAssetPath` + Electron shell |
| 定位引用 | **`assets` 索引等值查询**（毫秒级）→ blocks 全路径 → 文件名兜底 |
| 引用详情 | 默认索引快查；用户点「深度扫描」才调用内核 `findAssetReferences`（全库读 `.sy`） |
| 移动 | 磁盘 `renameFile` + **索引级 markdown 改写**（快）；仅索引查询失败时才用内核 `relinkAsset` 兜底 |
| 重命名 | 同目录改名，内核 `renameAsset`（同时携带 `name` 与 `newPath`，兼容新老内核），失败回退文件改名 + 索引改写 |
| 删除 | **移入系统回收站**（`trashToRecycleBin`），写审计批次；被引用资源在确认弹窗中提示断链数，不自动改文档 |
| 上传 | 工具栏按钮 + 网格拖拽，`/api/asset/upload`；分类视图下优先传子目录，失败回落 `/assets/` |
| 导出 | 选中项打包 zip 下载（jszip，单次上限 300MB） |
| 压缩 | 图片页签批量压缩 → 统计 → 二次确认写回原图（`services/compressor.ts`） |
| 删除历史 | `services/deletionLog.ts`，FIFO 20 批，可复制待恢复清单 |

## 官方接口能力探测与性能边界

`services/assetReferences.ts` 按会话缓存 `findAssetReferences` / `relinkAsset` 可用性，**不提升 `plugin.json` 的 `minAppVersion`**：老内核自动降级到 `assets` 表 + `blocks.markdown` 正则改写，失败时明确提示「引用更新失败」而非静默成功。

⚠️ **这两个接口内部是 `assetRelinkPlan.scan()`**：递归遍历所有笔记本、逐个读取并解析 `.sy`，再扫 `storage/av`。万级文档的库上一次要几十秒，因此：

- 「定位引用」只用 `assets` 索引，**不调用**它们；
- 「引用详情」默认用索引快查，用户显式点「深度扫描」才调用 `findAssetReferences`；
- 移动/重命名的引用改写以索引级 markdown 改写为主，只有索引查询失败时才用 `relinkAsset` 兜底。

## 文件结构

```
resourceManager/
├── index.ts                          # registerResourceManager — 创建 Dock 面板
├── index.vue                         # 主面板：页签、工具栏、统计、虚拟网格、弹窗编排
├── types/index.ts                    # ResourceManagerI18n + 资源模型 + 删除审计类型
├── utils/
│   ├── index.ts                      # 路径形态变换、SQL 转义、目录扫描、磁盘路径归一
│   ├── assetList.ts                  # 纯函数：kind 判定、合并、筛选/排序、统计、虚拟范围、重命名校验
│   └── assetList.spec.ts             # 上述纯函数的单测
├── services/
│   ├── assetFs.ts                    # 文件枚举（Node fs 快路径 + readDir 回退）
│   ├── assetCatalog.ts               # 两阶段加载 + 单飞 + TTL 缓存
│   ├── assetReferences.ts            # 反向引用查询与引用改写（官方接口 + 回退）
│   ├── assetExport.ts                # zip 导出
│   ├── deletionLog.ts                # 删除审计持久化
│   └── compressor.ts                 # 图片压缩/写回/统计
├── composables/
│   ├── useResourceManager.ts         # 编排入口（对外暴露面板所需状态与动作）
│   ├── useAssetCatalog.ts            # 目录加载 + 搜索/筛选/排序/多选
│   ├── useAssetPanelUi.ts            # 预览/引用详情/删除历史/上传拖拽等纯交互状态
│   ├── useAssetMaintenance.ts        # 丢失/未使用列表 + 回收站删除入口 + 重建索引
│   ├── useAssetRename.ts             # 重命名
│   ├── useAssetDelete.ts             # 回收站删除 + 审计
│   ├── useAssetUpload.ts             # 上传
│   ├── useAssetExport.ts             # 导出
│   ├── useAssetMover.ts              # 移动 + 引用改写
│   ├── useAssetLocator.ts            # 引用定位
│   ├── useAssetActions.ts            # 复制 MD / 打开目录
│   ├── useCategoryManager.ts         # 分类可见性、空分类删除、持久化
│   ├── useImageCompress.ts           # 压缩选中集合与写回
│   └── useDocAssets.ts               # 当前文档资源
└── components/
    ├── AssetStatsHeader.vue          # 6 类统计头
    ├── AssetToolbar.vue              # 搜索/筛选/排序
    ├── AssetSelectionBar.vue         # 全选与批量操作
    ├── VirtualAssetGrid.vue          # 窗口化网格
    ├── AssetCard.vue                 # 资源卡片（缩略图 + 操作浮层）
    ├── AssetMaintenanceTabs.vue      # 文档资源 / 丢失 / 未使用 / 重建索引
    ├── AssetPreviewOverlay.vue       # 图片/视频/音频/PDF 预览
    ├── RenameAssetDialog.vue         # 重命名
    ├── DeleteAssetDialog.vue         # 删除确认（含断链提示）
    ├── AssetReferencesDialog.vue     # 引用详情（按文档分组）
    ├── DeletionHistoryDialog.vue     # 删除历史
    ├── CategoryFilterBar.vue         # 分类 chips + 分类设置入口
    ├── CategorySettingsDialog.vue    # 删除空分类 / 恢复隐藏内置分类
    ├── CompressDialog.vue            # 压缩参数
    ├── MoveAssetDialog.vue           # 移动
    ├── DocAssetsSection.vue          # 文档资源页签
    └── EmptyState.vue                # 空/加载占位
```

## 关键实现约束

- composable 一律 **deps 对象注入**（`AGENTS_ARCH.md § Composable 模式要求`），`useResourceManager` 只做编排。
- 子组件**不得** `@use "../styles/index.scss"`（该文件含真实选择器且只服务 `index.vue`）；共享 mixin 走 `styles/_mixins.scss`，按钮样式用 `@include rm-button`。
- 文案键三处同步：`types/index.ts`、`i18n/zh_CN/resourceManager.json`、`i18n/en_US/resourceManager.json`，改动后跑 `pnpm i18n:verify`。
- 路径合并键用 `safeDecodeURI`，**不做大小写折叠**（Linux 下 `A.png` 与 `a.png` 是两个文件）。
- 删除被引用资源时**不自动删图/删块**：只提示断链数，把正文改写权留给用户。
