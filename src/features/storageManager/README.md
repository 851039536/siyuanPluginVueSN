# 数据管理（storageManager）

统一的插件持久化数据控制台，Dock 侧边栏面板（宽 440px），三个 Tab：

| Tab | 能力 |
|---|---|
| 总览 | 汇总卡片（JSON / 文件 / localStorage / 敏感项）+ 按功能分组的槽位列表（大小、时间、路径），可清空可重置槽位 |
| 备份与还原 | 一键全量 zip 备份、备份列表（还原 / 删除）、上传 zip 还原、按模块导出/导入 JSON（可选是否含敏感项） |
| 诊断 | 增长型槽位超过 150KB 的清理提示 |

## 目录结构

```
storageManager/
├── index.ts                 # registerStorageManager（Dock 创建 + 自挂载）
├── index.vue                # 面板外壳：头部、数据目录、Tabs、清空确认
├── composables/
│   └── useStorageManager.ts # 视图状态 / 刷新 / 通知
├── components/
│   ├── SummaryCards.vue
│   ├── OverviewTab.vue
│   ├── SlotRow.vue
│   ├── BackupTab.vue
│   ├── BackupListItem.vue
│   ├── ModuleTransfer.vue
│   └── DiagnosticsTab.vue
├── modules/
│   ├── context.ts           # 插件数据目录 + Node 模块上下文
│   ├── inventory.ts         # 用量盘点（stat / 递归文件统计）
│   ├── moduleTransfer.ts    # 按模块导出/导入（JSON 槽）
│   ├── backup.ts            # 全量备份 / zip 逻辑还原
│   ├── restorePath.ts       # 可还原文件槽的 zip 路径校验与条目/体积上限（纯函数）
│   ├── restorePath.spec.ts  # 路径逃逸、反斜杠与上限判定的单元测试
│   └── reset.ts             # 单槽清空
├── types/
│   ├── index.ts             # StorageManager 类（对外 API）
│   ├── model.ts             # 领域类型
│   └── i18n.ts
├── utils.ts                 # formatBytes / formatTime / 阈值判定（纯函数）
└── styles/                  # index.scss（外壳/通用）+ 各组件专属样式
```

## 对外 API（`StorageManager`）

```ts
getInventory(force?: boolean): Promise<StorageInventory>
exportModule(owners, { includeSensitive }): Promise<Blob>
importModule(file: File): Promise<ImportReport>
createFullBackup(): Promise<BackupResult>
listBackups(): Promise<PluginBackupListItem[]>
deleteBackup(fileName: string): Promise<boolean>
restoreFromZip(file: File): Promise<ImportReport>
resetSlot(slotId: string): Promise<SlotActionResult>
destroy(): void
```

- 导入/还原前**强制全量备份**，失败即中止。
- 只接受 `src/config/storage/` 注册表内的槽位；未知 key 拒绝。
- 完成后派发 `storageRestored` 事件并提示重载插件，不自动 reload。

## 存储

本功能自身不写业务数据；它读取 `src/config/storage/` 的注册表并操作用户数据。

| 数据 | 位置 | 说明 |
|---|---|---|
| 备份产物 | `<workspace>/data-backup/sn-plugin-*.zip` | 复用 `@/utils/settingsBackup`；整目录原样打包 |
| 导出文件 | 用户下载目录 | `storage-export-<ts>.json`（仅 `slots`） |

插件不使用 SQLite。旧备份中的 `plugin.db` / `-wal` / `-shm` 在还原时跳过并计入报告。

## 安全边界

- 运行中只做**逻辑还原**（JSON 按 key 写回、`git-push-index` 整目录替换）；二进制整目录还原需禁用插件后手动进行（见 `docs/参考/persistence.md`）。
- 还原 `git-push-index` 时只接受该目录下的普通相对路径（按路径段拒绝 `..`、`.`、空段与反斜杠逃逸），所有条目先解压到内存并核对上限后才写入：上传 zip ≤ 128 MiB、条目数 ≤ 5000、解压后总大小 ≤ 256 MiB，超限整体中止并给出对应错误提示；新索引先写入临时目录再整体切换，写入失败保留原目录。
- 备份中存在但运行期不可还原的文件槽（封面图、BFG 二进制等）会在还原结果的跳过原因中逐项提示「需禁用插件后手动还原」。
- JSON 槽批量写回时先快照原值：任一槽位写入失败会把本次已写入的槽位回滚到原值并从 `applied` 移除（回滚也失败时保留在 `applied` 并报告 `rollbackFailed`）；JSON 阶段存在失败时不再继续还原文件槽。
- 盘点读取槽位时只把 `ENOENT` 视为缺失；权限不足等其他读取错误显示为「读取失败」。文件槽扫描达到 5000 项上限时大小显示为 `≥ 值`，不再当作精确统计。
- 敏感槽位（密码哈希、令牌、API Key、请求凭据）导出默认排除，需用户显式勾选；core 槽位与高敏槽位不可清空。

## 平台支持

仅桌面端。清单盘点、备份/还原、按模块导入导出全部经 `createStorageContext()` 的 Node `fs` 读写数据目录，
移动端没有 Node 能力时所有操作都无法完成，因此在 `src/features/config.ts` 的 `DESKTOP_ONLY_FEATURE_IDS`
登记为桌面专属：移动端不注册 Dock、超级面板也不显示开关卡片。
