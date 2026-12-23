# S3 备份

将思源笔记工作区备份到 S3 兼容存储（MinIO、Ceph、AWS S3 等），支持手动备份、备份列表管理、下载与删除。

## 功能

- **共享 S3 连接档案**：端点、凭证、桶、区域、路径风格、HTTPS/自签证书由共享注册表维护，可直接选用文件管理或密码箱已建好的档案；备份只保存自己的根前缀、子目录与超时
- **本地 ZIP 备份**：打包 data/ 为 `data-*.zip` 保存到工作区 `data-backup/` 目录（可选按日期建 `data-YYYYMMDD/` 子文件夹）
- **S3 上传**：上传 `data-backup/` 中的备份 ZIP 到 S3；与本地 ZIP 同时勾选时仅上传本次新生成的 ZIP。上传前按云端已有对象去重（全 key 精确匹配 + 文件名尾部匹配兜底）
- **备份管理**：查看云端备份列表，支持下载、删除；本地列表含日期子文件夹内的备份，保留数清理只删除插件生成的 `data-*.zip`（用户手工放入的归档不受影响）。下载中按钮进入 loading 且文案切「下载中」，完成后在面板内常驻展示结果；本地/云端删除均写入操作日志
- **只读对比**：扫描工作区 `data/` 最新修改时间并与云端最新备份时间比较，提示「工作区更新 / 云端已覆盖 / 云端无备份 / 工作区无数据」。只读取文件元信息与 `ListObjects`，不上传、不下载、不删除、不写持久化；云端列表读取失败与本地目录不可读会明确报错，不误报为「无备份」
- **思源内置同步 S3 检查**：读取 `window.siyuan.config.sync` 的 provider/endpoint/bucket（不读密钥），调用内核只读接口 `/api/repo/getCloudRepoSnapshots` 取云端最新同步快照，并与本地最新快照（`/api/repo/getRepoSnapshots`）及用户主动检查时的 `/api/repo/checkSnapshot` 结果交叉判断：快照 ID 相同且本地无未入库改动 → 已同步；ID 不同再区分「本地待上传 / 云端待下载 / 两端都有修改」。后台定时刷新不调用 `checkSnapshot`（文件哈希较重），快照接口不可用时自动回退到 `data/` 最新修改时间比较。只读取配置、快照元数据、`repo/refs/latest` 与本地文件（主动检查时 `checkSnapshot` 会读取文件内容计算哈希），不触发思源同步、不上传下载、不改配置；云端快照读取失败会明确报错。统计范围与思源内核同步规则对齐（`modules/nativeSyncScope.ts`）：跳过 `.siyuan` 本地配置、`storage/view-state.json` / `local.json` / `recent-doc.json` / `ref-used.json`、隐藏文件与 `*.tmp`，只保留真正会被同步的文件（如 `.siyuan/syncignore`），避免内核高频写入造成「本地有未同步修改」误报。检查默认走**增量**：`fs.watch` 递归监听 `data/`，只 stat 监听到的变更路径（O(变更数)）；会话首次检查做一次基线全扫，之后每 10 分钟对账一次，监听不可用或变更集合溢出时回退全量扫描。**可选常驻思源底部状态栏**：勾选后显示一枚状态图标（云勾=已同步、云上传=待上传、云下载=云端更新、云同步=待合并、云问号=无快照、云断开=无数据/非 S3、警告=检查失败），**不含文字**（避免中文占位，文案只在悬停提示与 `aria-label` 里），悬停可看云端快照时间·设备与上次检查时刻，点击打开面板并重新检查；自动刷新间隔可选不刷新 / 5 / 15 / 30 / 60 分钟（默认 15），定时刷新走同一条增量检查路径。状态栏同时监听内核 WebSocket 广播的 `syncPending` / `syncing` 事件（`modules/syncEvents.ts`）：同步开始、成功、失败与「有待同步改动」会即时切换图标，无需等下一次轮询；旧版本无该广播时自动退回纯定时刷新。
- **连接测试**：保存配置前可测试 S3 连接是否正常

## 使用方式

1. 在设置中启用「S3 备份」功能
2. 打开 S3 备份面板，选择已有共享连接或新建 S3 连接（只填写连接信息与备份目录）
3. 点击「测试连接」验证配置正确
4. 点击「保存配置」
5. 确认工作区路径（默认自动取当前思源工作区）后，点击「立即备份」
6. 可在云端备份列表查看、下载或删除历史备份

面板含四个 Tab：**备份**（工作区信息/进度/手动备份/备份列表）、**配置**（备份模式/自动备份/S3 配置）、**日志**、**校验**。

## 存储

- `s3-connections`：共享 S3 连接档案（AK/SK 经 AES-GCM 加密），备份、文件管理与密码箱共用。
- `s3-backup-settings`：备份设置；连接相关字段只有 `s3ProfileId` / `s3BasePrefix` / `s3UploadTimeoutSec`（子目录仍为 `s3SubPrefix`），不含凭证。
- `s3-backup-history` / `s3-backup-log` / `s3-backup-checksums` / `s3-backup-upload-host-map`：备份记录，分别受 50 / 200 / 100 / 200 条上限约束。
- 旧 `s3-backup-config` 只在一次性迁移读取，新档案与各功能范围验证后清除。

## 大文件上传策略

两条上传入口（全量上传 / 手动上传）共用「大文件感知」上传：文件 > 100MB 自动走 S3 Multipart 分片上传（fd 定位读、单分片 16MB、默认 2 片并发，内存峰值按单片并发封顶），≤100MB 保持整读单 PUT；分片失败只重试当前片，重试耗尽/取消时才 abort 会话，不再由外层整文件重传。若存储端（OpenList/Alist 等代理）不支持 Multipart 协议，自动降级为整包单 PUT、按客户端缓存该能力并保留「大文件整体读入内存上传」警告。分片实现位于共享层 `src/utils/s3/s3Multipart.ts`。

## 反馈通道约定（重要）

本面板由 `createModalVueApp` 承载，遮罩固定 `z-index: 10000`（见 `src/utils/vueAppHelper.ts`）；而思源全局提示 `#message`（`.b3-snackbars`）的层级取自运行时自增的 `window.siyuan.zIndex`（基准 10）。**面板打开期间 `showMessage` 的提示会被遮罩完全盖住**。

因此约定：**关键操作结果必须写回面板内状态**（如下载的 `downloadingKey` 按钮 loading + `lastDownloadResult` 常驻结果条，或 `statusTask` 状态栏），`showMessage` 仅作面板关闭后的补充，不得作为唯一反馈。新增交互时请遵循此约定。

配置保存已按此约定改为「配置」Tab 内联提示（成功/失败均写回共享 `Message`），不再依赖被遮罩遮挡的全局 toast。

> 样式拆分（2026-11-14）：原先 `styles/index.scss` 被 16 个子组件以 `scoped` 方式整份 `@use`，导致所有基座规则在每个组件里重复发射。现已按域拆为 `panel.scss`（根面板，仅 index.vue）/ `cards.scss` / `forms.scss` / `paths.scss` / `layout.scss` / `backup.scss`，各组件只引入自己用到的部分。

## S3 兼容性

使用 AWS Signature V4 签名协议，兼容以下 S3 存储：
- MinIO
- Ceph (RADOS Gateway)
- AWS S3
- LocalStack
- DigitalOcean Spaces
- 任何 S3-compatible 存储

## 技术实现

- **签名算法**：AWS Signature V4，基于 Node.js crypto 模块，无外部 SDK 依赖
- **备份方式**：本地 ZIP 打包（JSZip）→ 上传 `data-backup/` 中的 ZIP（上传超时可配置（默认 240s），扫描跳过 temp/.recycle/filesys_status_check 目录）。S3 key 的日期段取备份文件自身日期（日期子目录名或文件名内嵌日期，YYYYMMDD），与本地目录语义一致；手动上传与自动上传共用同一 key 规则（`utils.buildBackupUploadKey`），保证跨备份去重可命中。ZIP 打包中断时自动清理半成品文件（删除失败时改名 `.part`，避免损坏包被当作有效备份）
- **任务互斥**：立即备份/压缩包备份/云端下载以及自动备份触发共用运行守卫，任一任务运行中不并发启动新任务（自动备份遇忙记日志跳过）
- **存储**：PluginStorage + TypedStorage 持久化配置；操作日志上限 200 条、校验值上限 100 条、上传来源映射上限 200 条（均超限丢弃最旧），抑制存储单调膨胀
- **任务编排**：三个入口（立即备份/压缩包备份/云端下载）共用互斥守卫，运行标志在进入时即置位（含目录选择对话框挂起期间），避免并发空窗
- **错误本地化**：模块层（`BackupManager` / `backupScanner`）零文案依赖，只抛 `BackupError`（错误码 + 不含文案的技术细节）；视图层经 `utils.localizeBackupError` 按 `BACKUP_ERROR_KEYS` 映射 i18n 键后拼接展示，模块层保持纯净且文案可翻译
- **工作区路径**：每次初始化以思源 API 返回的当前工作区为准；持久化路径仅作 API 不可用时的兜底，且需通过 `data` 目录存在性校验，避免多机共用同一份插件存储时沿用旧机器路径
- **日志约定**：本模块所有 `console.*` 输出统一以 `[S3备份]` 前缀开头，便于控制台过滤定位；写入操作日志统一使用 `BackupLogInput`（`id` / `time` / `hostname` 由 `useBackupLogs` 补齐）
- **错误文本收敛**：S3 错误的响应体可能是反代返回的整页 HTML；`parseS3Error` / `summarizeS3ErrorBody` 只提取 `<title>` 或去掉标签后的正文摘要，所有错误文案统一折叠空白并截断到 200 字符。服务器未启动等预期内的 S3 连接/操作失败**不写控制台**：面板顶部或卡片内用共享 `Message` 提示条展示「请确认服务器已启动并检查连接配置」的友好建议 + 短摘要，可手动关闭，连接恢复成功后自动清除。S3 文件管理器的上传/下载/批量操作失败同样走面板内提示条，列表加载失败在空态区内展示
- **代码分层**：纯函数集中在 `utils.ts`（`withRetry` / `resolveBackupDir` / `localizeBackupError` / key 构建等），常量与类型在 `types/index.ts`，实例辅助（`persistS3BackupStorage`）在 `instance.ts`，同一规则全模块只有一处定义
- **同步检查性能**：`DataChangeWatcher`（`modules/dataChangeWatcher.ts`，`fs.watch` recursive）收集变更路径，检查时只 `stat` 这些路径（O(变更数)，零变更时零 IO）；基线 / 对账 / 回退走全量扫描，`SCAN_CONCURRENCY`(8) 路并发 stat，并在命中云端快照时间后早退（`scanLatestData({ threshold })`）。路径安全判定与归一化集中在 `modules/watchPaths.ts`（拒绝 `..` / 盘符 / 绝对路径）
- **增量检查的已知盲区**：`fs.watch` 只在插件运行期有效 —— 思源关闭期间或另一设备产生的改动看不到，靠「会话首次基线全扫」+「每 10 分钟对账」兜底；`ReadDirectoryChangesW` 缓冲区溢出 / inotify 句柄耗尽可能漏事件，同样靠对账收敛；网络盘可能完全不产生事件 → `start()` 返回 false，面板提示「文件监听不可用」，此后每次检查均为全量扫描
- **底部状态栏条目**：由 `S3Backup` 实例持有（`plugin.addStatusBar` + `injectStyle`，不在 Vue 组件树内，故样式用注入而非 scoped SCSS）；结论存实例、面板每次检查后回推，因此面板隐藏时刷新照常工作。刷新定时器走 `TimerRegistry`，`applyNativeSyncStatusSettings()` 幂等（设置变更先停旧定时器再重建，不会叠加）；刷新间隔只接受 `NATIVE_SYNC_REFRESH_OPTIONS` 白名单，非法值（旧数据 / 手改存储 / NaN）回退 15 分钟，避免定时器跑在每秒一次上。定时刷新传 `mode="background"`：只走增量、不触发全量对账 —— 否则刷新间隔一旦 ≥ 10 分钟对账间隔，每次刷新都会退化成全扫；对账只发生在用户主动检查（按钮 / 点状态栏 / 浮框 / 启动自动检查）上
- **面板结构**：`index.vue` 仅负责头部、Tab 壳与初始化编排；四个 Tab 各自为独立组件（`BackupTab` / `ConfigTab` / `LogTab` / `ChecksumsTab`），统一接收 `{ orch, i18n }`。操作日志、校验值由 `useBackupRecords` 持久化；`useS3ConfigStorage` 只接线共享档案服务并保存备份自己的目录范围/超时
- **UI**：Vue 3 Modal，Codex 风格；标签栏复用共享组件 `Tabs` 五件套（`lazy` 保持「进入即挂载、离开即卸载」），徽章统一用 `Tag`（日志类型 5 种配色齐全、状态/比对结果走 success/danger），下拉用 `Select`，进度条用 `ProgressBar`（自带 `role="progressbar"` 无障碍语义）
